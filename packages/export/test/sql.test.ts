import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { sql, type ExportResult } from '../src/index.ts';
import { dialectOf, wholeExpression } from '../src/sql.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Dialect = 'postgresql' | 'mysql';

/** A model with every construct of the export, and the cases it leaves out. */
async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(join(repository, 'packages/export/test/fixtures/sql/oecm.yaml'));
  expect(result.diagnostics).toEqual([]);
  return result;
}

const POSTGRES = process.env['OECM_POSTGRES_URL'];
const MYSQL = process.env['OECM_MYSQL_URL'];

/** What a database should hold for a table that a script writes, as the model gives it. */
interface ExpectedTable {
  schema: string | undefined;
  name: string;
  comment: string | undefined;
  columns: Array<{
    name: string;
    nullable: boolean | undefined;
    increments: boolean;
    defaulted: boolean;
    comment: string | undefined;
    enumValues: string[] | undefined;
  }>;
  primaryKey: string[] | undefined;
  uniques: string[][];
  namedIndexes: string[];
  indexes: number;
  checks: number;
  rows: number;
  foreignKeys: Array<{ columns: string[]; table: string; onDelete?: string; onUpdate?: string }>;
}

const ACTION_NAMES: Record<string, string> = {
  cascade: 'CASCADE',
  restrict: 'RESTRICT',
  'set-null': 'SET NULL',
  'set-default': 'SET DEFAULT',
  'no-action': 'NO ACTION',
};

const localId = (id: string): string => id.slice(id.indexOf('/') + 1);
const clean = (value: string | undefined): string | undefined => value?.replace(/\u0000/g, '');

/**
 * The tables that a script of a store or snapshot writes, as the model gives them: those with
 * columns whose types are written, other than those in `leftOut`.
 */
function expectedTables(
  model: ModelResult,
  fileId: string,
  dialect: Dialect,
  leftOut: string[],
): Map<string, ExpectedTable> {
  const normalized = model.normalized as Json;
  const snapshot = normalized['dataSnapshots']?.[fileId] as Json | undefined;
  const storeId = snapshot === undefined ? fileId : (snapshot['store'] as string);
  const enums = ((snapshot ?? normalized['dataStores'][storeId])['enums'] ?? []) as Json[];
  const enumOf = (type: string): Json | undefined =>
    enums.find((item) => type === item['name'] || type === `${item['schema']}.${item['name']}`);
  const sources: Array<[string, Json]> =
    snapshot === undefined
      ? (Object.entries(normalized['tables'] ?? {}) as Array<[string, Json]>).filter(
          ([, table]) => table['store'] === storeId,
        )
      : (snapshot['tables'] as Json[]).map((structure, index) => {
          const { table: tableId, ...members } = structure;
          const table: Json = tableId === undefined ? {} : normalized['tables'][tableId];
          return [
            tableId ?? `${fileId}#${index}`,
            {
              name: table['name'],
              schema: table['schema'],
              description: table['description'],
              summary: table['summary'],
              ...members,
            },
          ];
        });
  const written = new Map<string, ExpectedTable>();
  for (const [id, table] of sources) {
    if (leftOut.includes(id) || (table['columns'] ?? []).length === 0) continue;
    const whole = (value: string): boolean => wholeExpression(value, dialect);
    const columns = table['columns'] as Json[];
    const checks = [
      ...(table['checks'] ?? []),
      ...columns.flatMap((column) => column['checks'] ?? []),
    ].filter((check: Json) => whole(check['expression'])).length;
    const indexes = ((table['indexes'] ?? []) as Json[]).filter((index) =>
      (index['columns'] as unknown[]).every(
        (part) =>
          typeof part === 'string' ||
          (part as Json)['expression'] === undefined ||
          whole((part as Json)['expression']),
      ),
    );
    const records = table['records'] as Json | undefined;
    written.set(id, {
      schema: table['schema'],
      name: table['name'] ?? localId(id),
      comment: clean(table['description'] ?? table['summary']),
      columns: columns.map((column) => ({
        name: column['name'],
        nullable: column['nullable'],
        increments: column['autoIncrement'] === true,
        defaulted:
          column['autoIncrement'] !== true &&
          (Object.hasOwn(column, 'default') || column['defaultExpression'] !== undefined) &&
          column['default'] !== null,
        comment: clean(column['description']),
        enumValues: enumOf(column['type'])?.['values'].map((value: Json) => value['name']),
      })),
      primaryKey: table['primaryKey']?.['columns'],
      uniques: [
        ...columns.filter((column) => column['unique'] === true).map((column) => [column['name']]),
        ...((table['uniqueKeys'] ?? []) as Json[]).map((unique) => unique['columns']),
      ],
      namedIndexes: indexes.flatMap((index) =>
        index['name'] === undefined ? [] : [index['name']],
      ),
      indexes: indexes.length,
      checks,
      rows: records === undefined || records['example'] === true ? 0 : records['rows'].length,
      foreignKeys: [],
    });
  }
  for (const [id, table] of sources) {
    const expected = written.get(id);
    if (expected === undefined) continue;
    for (const relation of (table['relations'] ?? []) as Json[]) {
      const target = written.get(relation['table']);
      if (relation['enforced'] === false || target === undefined) continue;
      const action = (member: string): string | undefined => {
        const value = relation[member];
        // NO ACTION is what a foreign key does without an action.
        if (value === undefined || value === 'no-action') return undefined;
        if (dialect === 'mysql' && value === 'set-default') return undefined;
        return ACTION_NAMES[value];
      };
      expected.foreignKeys.push({
        columns: relation['columns'],
        table: target.name,
        ...(action('onDelete') === undefined ? {} : { onDelete: action('onDelete') }),
        ...(action('onUpdate') === undefined ? {} : { onUpdate: action('onUpdate') }),
      });
    }
  }
  return written;
}

/**
 * A table in an order that does not depend on how the database lists keys, indexes and foreign
 * keys, with columns of the primary key and identity columns nullable as the model says: they are
 * NOT NULL in SQL.
 */
function canonical(table: ExpectedTable, model: ExpectedTable): ExpectedTable {
  const sorted = <T>(items: T[]): T[] =>
    [...items].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    ...table,
    columns: table.columns.map((column, index) =>
      (table.primaryKey?.includes(column.name) || column.increments) && column.nullable === false
        ? { ...column, nullable: model.columns[index]?.nullable }
        : column,
    ),
    uniques: sorted(table.uniques),
    namedIndexes: sorted(table.namedIndexes),
    foreignKeys: sorted(table.foreignKeys),
  };
}

/** Runs each script in a database of its own and reads back what it holds. */
async function expectDatabases(
  model: ModelResult,
  result: ExportResult,
  dialect: Dialect,
  leftOut: string[] = [],
): Promise<number> {
  const normalized = model.normalized as Json;
  let checked = 0;
  for (const file of result.files) {
    const fileId = file.path.replace(/\.sql$/, '');
    const snapshot = normalized['dataSnapshots']?.[fileId] as Json | undefined;
    const store = normalized['dataStores'][snapshot?.['store'] ?? fileId] as Json;
    if (dialectOf(store['engine']) !== dialect) continue;
    const expected = [...expectedTables(model, fileId, dialect, leftOut).values()];
    const actual =
      dialect === 'postgresql'
        ? await readPostgres(file.content, expected)
        : await readMysql(file.content, expected);
    const key = (table: { schema?: string | undefined; name: string }): string =>
      `${table.schema ?? (dialect === 'postgresql' ? 'public' : '')}.${table.name}`;
    expect([...actual.keys()].sort(), file.path).toEqual(expected.map(key).sort());
    for (const table of expected) {
      const read = actual.get(key(table))!;
      expect(canonical(read, table), `${file.path}: ${key(table)}`).toEqual(
        canonical(table, table),
      );
      checked++;
    }
  }
  return checked;
}

/** The tables of a PostgreSQL database after the script, in the shape of ExpectedTable. */
async function readPostgres(
  script: string,
  expected: ExpectedTable[],
): Promise<Map<string, ExpectedTable>> {
  const admin = new pg.Client({ connectionString: POSTGRES });
  await admin.connect();
  const name = `oecm_test_${process.pid}_${Date.now()}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(POSTGRES!);
  url.pathname = `/${name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  try {
    await client.connect();
    await client.query(script);
    const query = async (text: string, values: unknown[] = []): Promise<Json[]> =>
      (await client.query(text, values)).rows as Json[];
    const tables = new Map<string, ExpectedTable>();
    const rows = await query(`
      SELECT c.oid, n.nspname, c.relname, obj_description(c.oid, 'pg_class') AS comment
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema')`);
    for (const row of rows) {
      const columns = await query(
        `SELECT a.attnum, a.attname, a.attnotnull, a.attidentity, d.adbin IS NOT NULL AS defaulted,
           col_description(a.attrelid, a.attnum) AS comment,
           (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e
            WHERE e.enumtypid = a.atttypid) AS labels
         FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
        [row['oid']],
      );
      const nameOf = (numbers: number[]): string[] =>
        numbers.map((number) => columns.find((column) => column['attnum'] === number)!['attname']);
      const constraints = await query(
        `SELECT conname, contype, conkey, confrelid::regclass::text AS target, confrelid,
           confdeltype, confupdtype
         FROM pg_constraint WHERE conrelid = $1 ORDER BY conname`,
        [row['oid']],
      );
      const actions: Record<string, string | undefined> = {
        a: undefined,
        r: 'RESTRICT',
        c: 'CASCADE',
        n: 'SET NULL',
        d: 'SET DEFAULT',
      };
      const indexes = await query(
        `SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
         WHERE i.indrelid = $1
           AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid)`,
        [row['oid']],
      );
      const count = await query(
        `SELECT count(*)::int AS n FROM ${quote(row['nspname'])}.${quote(row['relname'])}`,
      );
      const foreignKeys = [];
      for (const constraint of constraints.filter((item) => item['contype'] === 'f')) {
        const [target] = await query(`SELECT relname FROM pg_class WHERE oid = $1`, [
          constraint['confrelid'],
        ]);
        foreignKeys.push({
          columns: nameOf(constraint['conkey']),
          table: target!['relname'],
          ...(actions[constraint['confdeltype']] === undefined
            ? {}
            : { onDelete: actions[constraint['confdeltype']] }),
          ...(actions[constraint['confupdtype']] === undefined
            ? {}
            : { onUpdate: actions[constraint['confupdtype']] }),
        });
      }
      const primaryKey = constraints.find((item) => item['contype'] === 'p');
      const modelTable = expected.find(
        (table) => table.name === row['relname'] && (table.schema ?? 'public') === row['nspname'],
      );
      // A database keeps whether a column is NOT NULL, not whether the script said NULL.
      const modelColumn = (columnName: string) =>
        modelTable?.columns.find((item) => item.name === columnName);
      tables.set(`${row['nspname']}.${row['relname']}`, {
        schema: row['nspname'] === 'public' ? undefined : row['nspname'],
        name: row['relname'],
        comment: row['comment'] ?? undefined,
        columns: columns.map((column) => ({
          name: column['attname'],
          nullable: column['attnotnull']
            ? false
            : modelColumn(column['attname'])?.nullable === true
              ? true
              : undefined,
          increments: column['attidentity'] === 'd',
          defaulted: column['defaulted'] && column['attidentity'] === '',
          comment: column['comment'] ?? undefined,
          enumValues: column['labels'] ?? undefined,
        })),
        primaryKey: primaryKey === undefined ? undefined : nameOf(primaryKey['conkey']),
        uniques: constraints
          .filter((item) => item['contype'] === 'u')
          .map((item) => nameOf(item['conkey'])),
        // Unnamed indexes get names of the database's making, which are not checked.
        namedIndexes: indexes
          .map((index) => index['relname'] as string)
          .filter((index) => modelTable?.namedIndexes.includes(index)),
        indexes: indexes.length,
        checks: constraints.filter((item) => item['contype'] === 'c').length,
        rows: count[0]!['n'],
        foreignKeys,
      });
    }
    return tables;
  } finally {
    await client.end();
    await admin.query(`DROP DATABASE ${name}`);
    await admin.end();
  }
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** The tables of a MySQL database after the script, in the shape of ExpectedTable. */
async function readMysql(
  script: string,
  expected: ExpectedTable[],
): Promise<Map<string, ExpectedTable>> {
  const name = `oecm_test_${process.pid}_${Date.now()}`;
  const schemas = [
    ...new Set(expected.flatMap((table) => (table.schema === undefined ? [] : [table.schema]))),
  ];
  const connection = await mysql.createConnection({ uri: MYSQL!, multipleStatements: true });
  try {
    await connection.query(`CREATE DATABASE \`${name}\``);
    await connection.query(`USE \`${name}\``);
    await connection.query(script);
    const query = async (text: string, values: unknown[] = []): Promise<Json[]> =>
      (await connection.query(text, values))[0] as Json[];
    const tables = new Map<string, ExpectedTable>();
    const rows = await query(
      `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_COMMENT FROM information_schema.TABLES
       WHERE TABLE_SCHEMA IN (?) AND TABLE_TYPE = 'BASE TABLE'`,
      [[name, ...schemas]],
    );
    for (const row of rows) {
      const where = [row['TABLE_SCHEMA'], row['TABLE_NAME']];
      const columns = await query(
        `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLUMN_COMMENT, COLUMN_TYPE, DATA_TYPE
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION`,
        where,
      );
      const statistics = await query(
        `SELECT INDEX_NAME, COLUMN_NAME, NON_UNIQUE FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
        where,
      );
      const constraints = await query(
        `SELECT CONSTRAINT_NAME, CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
        where,
      );
      const references = await query(
        `SELECT r.CONSTRAINT_NAME, r.REFERENCED_TABLE_NAME, r.DELETE_RULE, r.UPDATE_RULE
         FROM information_schema.REFERENTIAL_CONSTRAINTS r
         WHERE r.CONSTRAINT_SCHEMA = ? AND r.TABLE_NAME = ? ORDER BY r.CONSTRAINT_NAME`,
        where,
      );
      const usage = await query(
        `SELECT CONSTRAINT_NAME, COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY CONSTRAINT_NAME, ORDINAL_POSITION`,
        where,
      );
      const count = await query(
        `SELECT count(*) AS n FROM \`${row['TABLE_SCHEMA']}\`.\`${row['TABLE_NAME']}\``,
      );
      const indexColumns = (index: string): string[] =>
        statistics
          .filter((item) => item['INDEX_NAME'] === index)
          .map((item) => item['COLUMN_NAME']);
      const unique = constraints
        .filter((item) => item['CONSTRAINT_TYPE'] === 'UNIQUE')
        .map((item) => item['CONSTRAINT_NAME'] as string);
      const foreign = new Set(references.map((item) => item['CONSTRAINT_NAME']));
      const expectedTable = expected.find(
        (table) =>
          table.name === row['TABLE_NAME'] && (table.schema ?? name) === row['TABLE_SCHEMA'],
      );
      // MySQL makes an index for a unique key, and for the columns of a foreign key without one.
      const keyIndexes = new Set(['PRIMARY', ...unique, ...foreign]);
      const indexNames = [
        ...new Set(statistics.map((item) => item['INDEX_NAME'] as string)),
      ].filter(
        (index) =>
          !keyIndexes.has(index) &&
          !(
            !expectedTable?.namedIndexes.includes(index) &&
            references.some(
              (reference) =>
                usage
                  .filter((item) => item['CONSTRAINT_NAME'] === reference['CONSTRAINT_NAME'])
                  .map((item) => item['COLUMN_NAME'])
                  .join() === indexColumns(index).join(),
            )
          ),
      );
      const parseEnum = (type: string): string[] | undefined => {
        if (!type.startsWith('enum(')) return undefined;
        return [...type.slice(5, -1).matchAll(/'((?:[^'\\]|''|\\.)*)'/g)].map((match) =>
          match[1]!.replace(/''/g, "'").replace(/\\\\/g, '\\'),
        );
      };
      tables.set(
        `${row['TABLE_SCHEMA'] === name ? '' : row['TABLE_SCHEMA']}.${row['TABLE_NAME']}`,
        {
          schema: row['TABLE_SCHEMA'] === name ? undefined : row['TABLE_SCHEMA'],
          name: row['TABLE_NAME'],
          comment: row['TABLE_COMMENT'] === '' ? undefined : row['TABLE_COMMENT'],
          columns: columns.map((column, index) => {
            const model = expectedTable?.columns[index];
            return {
              name: column['COLUMN_NAME'],
              // MySQL reads a primary key column as NOT NULL; the model need not say so.
              // A database keeps whether a column is NOT NULL, not whether the script said NULL.
              nullable:
                column['IS_NULLABLE'] === 'NO'
                  ? false
                  : model?.nullable === true
                    ? true
                    : undefined,
              increments: /auto_increment/.test(column['EXTRA']),
              defaulted: column['COLUMN_DEFAULT'] !== null,
              comment: column['COLUMN_COMMENT'] === '' ? undefined : column['COLUMN_COMMENT'],
              enumValues: parseEnum(column['COLUMN_TYPE']),
            };
          }),
          primaryKey: indexColumns('PRIMARY').length === 0 ? undefined : indexColumns('PRIMARY'),
          uniques: unique.map(indexColumns),
          // Unnamed indexes get names of the database's making, which are not checked.
          namedIndexes: indexNames.filter((index) => expectedTable?.namedIndexes.includes(index)),
          indexes: indexNames.length,
          checks: constraints.filter((item) => item['CONSTRAINT_TYPE'] === 'CHECK').length,
          rows: Number(count[0]!['n']),
          foreignKeys: references.map((reference) => ({
            columns: usage
              .filter((item) => item['CONSTRAINT_NAME'] === reference['CONSTRAINT_NAME'])
              .map((item) => item['COLUMN_NAME']),
            table: reference['REFERENCED_TABLE_NAME'],
            ...(reference['DELETE_RULE'] === 'NO ACTION'
              ? {}
              : { onDelete: reference['DELETE_RULE'] }),
            ...(reference['UPDATE_RULE'] === 'NO ACTION'
              ? {}
              : { onUpdate: reference['UPDATE_RULE'] }),
          })),
        },
      );
    }
    // Unnamed MySQL indexes take the name of their first column; those are not checked.
    return tables;
  } finally {
    for (const schema of [name, ...schemas])
      await connection.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    await connection.end();
  }
}

describe('SQL DDL export', () => {
  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = sql.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['orders/orders-data.sql']);
    await expectGolden('platform/sql', result);
  });

  it('exports every construct, and reports what each dialect cannot hold', async () => {
    const model = await loadConstructs();
    const result = sql.export(model);
    await expectGolden('sql', result);
    expect(result.files.map((file) => file.path)).toEqual([
      'empty-store.sql',
      'legacy/old-db.sql',
      'shop-db-production.sql',
      'shop-db.sql',
      'shop-mysql-expected.sql',
      'shop-mysql.sql',
    ]);
    expect(
      result.diagnostics.map(
        (diagnostic) => `${diagnostic.path} ${diagnostic.code}: ${diagnostic.message}`,
      ),
    ).toEqual([
      '/dataStores/oracle-db/engine export-left-out: SQL DDL is written for PostgreSQL and MySQL, not for Oracle 19c',
      '/tables/empty export-left-out: SQL needs the columns of a table, which the model does not give',
      '/tables/long-name/name export-invalid-name: PostgreSQL keeps names of up to 63 bytes, without NUL characters, and cannot keep "a_table_name_that_is_longer_than_the_sixty_three_bytes_postgresql_keeps"',
      '/tables/public-invoices/name export-invalid-name: PostgreSQL reads table "invoices" as "public.invoices", which table "invoices" also is',
      '/tables/unsafe/columns/0/type export-left-out: SQL DDL takes an expression or a type only when its quotes and parentheses close and it has no ";" or comment outside them',
      '/tables/daily-sales/kind export-changed: SQL DDL has no view without its query, which the model does not give; it is written as a table',
      '/tables/invoices/primaryKey/type export-left-out: PostgreSQL has no primary key of type "hash"',
      '/tables/orders/columns/6/description export-changed: PostgreSQL strings cannot hold NUL characters; they are left out',
      '/tables/orders/columns/10/default export-left-out: PostgreSQL has no default for a column that it numbers',
      '/tables/orders/uniqueKeys/1/description export-left-out: PostgreSQL has comments only on named constraints, and this one has no name',
      '/tables/orders/checks/2/expression export-left-out: SQL DDL takes an expression or a type only when its quotes and parentheses close and it has no ";" or comment outside them',
      '/tables/orders/indexes/3/type export-left-out: PostgreSQL has no index of type "my method"',
      '/tables/orders/indexes/4/description export-left-out: PostgreSQL has comments only on named indexes, and this one has no name',
      '/tables/orders/indexes/5/columns/0/expression export-left-out: SQL DDL takes an expression or a type only when its quotes and parentheses close and it has no ";" or comment outside them',
      '/tables/invoices/relations/1/description export-left-out: PostgreSQL has comments only on named constraints, and this one has no name',
      '/tables/invoices/relations/3/table export-left-out: A foreign key cannot point to table "customers" of another data store',
      '/tables/invoices/relations/4/table export-left-out: Table "empty" is not written',
      '/tables/customers/primaryKey/name export-left-out: MySQL names every primary key PRIMARY',
      '/tables/customers/checks/0/expression export-left-out: SQL DDL takes an expression or a type only when its quotes and parentheses close and it has no ";" or comment outside them',
      '/tables/customers/checks/1/expression export-left-out: SQL DDL takes an expression or a type only when its quotes and parentheses close and it has no ";" or comment outside them',
      '/tables/customers/indexes/3/type export-left-out: MySQL has no index of type "gin"',
      '/dataStores/shop-mysql/enums/1 export-left-out: MySQL has enums only as the types of columns, and no column has enum "unused"',
      '/tables/customer-orders/relations/0/onDelete export-left-out: MySQL does not take SET DEFAULT as a referential action',
      '/dataSnapshots/shop-db-production/tables/3 export-left-out: SQL needs the columns of a table, which the model does not give',
      '/dataSnapshots/shop-db-production/tables/1/relations/1/table export-left-out: The snapshot does not give the structure of table "counters"',
    ]);
  });

  it('writes the same bytes for the same model', async () => {
    const first = sql.export(await loadConstructs());
    const second = sql.export(await loadConstructs());
    expect(second.files).toEqual(first.files);
  });

  it('gives no files for a model without relational data stores', async () => {
    expect(sql.export(await modelOf('dataStores:\n  docs: { kind: document }\n')).files).toEqual(
      [],
    );
  });

  it('takes expressions that stay one part of a statement', () => {
    for (const value of [
      'now()',
      "a = 'x;y'",
      'lower("Name")',
      "'it''s'",
      'varchar(20)',
      "x ~ '\\d'",
    ]) {
      expect(wholeExpression(value, 'postgresql'), value).toBe(true);
      expect(wholeExpression(value, 'mysql'), value).toBe(true);
    }
    for (const value of ['', 'a; b', 'a -- b', 'a /* b */', '(a', 'a)', "'a", "'\\''", "'\\\\'"]) {
      expect(wholeExpression(value, 'postgresql'), value).toBe(false);
      expect(wholeExpression(value, 'mysql'), value).toBe(false);
    }
    expect(wholeExpression('$$ x $$', 'postgresql')).toBe(false);
    expect(wholeExpression('$1 + 1', 'postgresql')).toBe(true);
    expect(wholeExpression('a # b', 'mysql')).toBe(false);
    expect(wholeExpression('a # b', 'postgresql')).toBe(true);
  });

  describe.skipIf(POSTGRES === undefined)('on PostgreSQL', () => {
    it('runs the scripts, and the database holds what the model gives', async () => {
      const model = await loadConstructs();
      const leftOut = ['unsafe', 'long-name', 'public-invoices'];
      expect(await expectDatabases(model, sql.export(model), 'postgresql', leftOut)).toBe(9);
      const example = await loadExample();
      expect(await expectDatabases(example, sql.export(example), 'postgresql')).toBe(2);
    });
  });

  describe.skipIf(MYSQL === undefined)('on MySQL', () => {
    it('runs the scripts, and the database holds what the model gives', async () => {
      const model = await loadConstructs();
      expect(await expectDatabases(model, sql.export(model), 'mysql')).toBe(4);
    });
  });
});
