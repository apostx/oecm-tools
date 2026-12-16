// SQL DDL: one script for each relational data store, and one for each data snapshot of one, in the
// dialect of PostgreSQL or of MySQL, by the engine of the store: schemas, enums, tables with their
// columns, keys and checks, indexes, rows, foreign keys and comments. spec/formats/sql.md has the
// coverage matrix.

import type { Exporter } from './index.ts';
import { tableOfStructure, type TableSource } from './dbml.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

type Dialect = 'postgresql' | 'mysql';

const INDENT = '  ';

const ACTIONS: Record<string, string> = {
  cascade: 'CASCADE',
  restrict: 'RESTRICT',
  'set-null': 'SET NULL',
  'set-default': 'SET DEFAULT',
  'no-action': 'NO ACTION',
};

/** The longest names that the databases keep: bytes for PostgreSQL, characters for MySQL. */
const NAME_LIMIT: Record<Dialect, number> = { postgresql: 63, mysql: 64 };

const DIALECT_NAME: Record<Dialect, string> = { postgresql: 'PostgreSQL', mysql: 'MySQL' };

/** The dialect of a store's engine; without an engine, PostgreSQL's, the closest to standard SQL. */
export function dialectOf(engine: string | undefined): Dialect | undefined {
  if (engine === undefined) return 'postgresql';
  if (/postgres/i.test(engine)) return 'postgresql';
  if (/mysql|mariadb/i.test(engine)) return 'mysql';
  return undefined;
}

export const sql: Exporter = {
  id: 'sql',
  name: 'SQL DDL',
  target: 'SQL DDL for PostgreSQL 16 and MySQL 8.0',
  export(result) {
    const view = new View(result);
    const dialects = new Map<string, Dialect>();
    for (const [id, store] of view.all('dataStores')) {
      const kind = text(store['kind']);
      if (kind !== undefined && kind !== 'relational') continue;
      const engine = text(store['engine']);
      const dialect = dialectOf(engine);
      if (dialect === undefined) {
        const message = `SQL DDL is written for PostgreSQL and MySQL, not for ${engine}`;
        view.report('export-left-out', message, id, 'engine');
        continue;
      }
      dialects.set(id, dialect);
    }
    const byStore = new Map<string, TableSource[]>();
    for (const [key, table] of view.all('tables')) {
      const store = String(table['store']);
      byStore.set(store, [...(byStore.get(store) ?? []), { key, table }]);
    }
    const files: Array<{ path: string; content: string }> = [];
    for (const [id, dialect] of dialects) {
      const source = { id, entity: view.get(id)!, store: id, enums: view.get(id)!['enums'] };
      const writer = new SqlWriter(view, dialect, source, byStore.get(id) ?? []);
      files.push({ path: pathOf(id), content: writer.write() });
    }
    for (const [id, snapshot] of view.all('dataSnapshots')) {
      const store = String(snapshot['store']);
      const dialect = dialects.get(store);
      if (dialect === undefined) continue;
      const tables = list(snapshot['tables']).map((structure, index) =>
        tableOfStructure(view, id, structure, index),
      );
      const source = { id, entity: snapshot, store, enums: snapshot['enums'], snapshot: true };
      files.push({
        path: pathOf(id),
        content: new SqlWriter(view, dialect, source, tables).write(),
      });
    }
    files.sort((a, b) => compare(a.path, b.path));
    return { files, diagnostics: view.diagnostics };
  },
};

function pathOf(id: string): string {
  const { namespace, localId } = splitId(id);
  return namespace === undefined ? `${localId}.sql` : `${namespace}/${localId}.sql`;
}

/** What a script writes: a data store, or a data snapshot of one. */
interface ScriptSource {
  id: string;
  entity: Json;
  store: string;
  enums: unknown;
  snapshot?: boolean;
}

type At = Array<string | number>;

class SqlWriter {
  readonly #view: View;
  readonly #dialect: Dialect;
  readonly #file: ScriptSource;
  readonly #tables: TableSource[];
  readonly #sources = new Map<string, TableSource>();
  /** How the script names each written table, by the key that relations name it by. */
  readonly #names = new Map<string, string>();
  /** The enums of the script that columns name, by the type names that refer to them. */
  readonly #enums = new Map<string, { item: Json; index: number }>();
  readonly #usedEnums = new Set<number>();
  readonly #sections: string[][] = [];

  constructor(view: View, dialect: Dialect, file: ScriptSource, tables: TableSource[]) {
    this.#view = view;
    this.#dialect = dialect;
    this.#file = file;
    this.#tables = tables;
    for (const source of tables) this.#sources.set(source.key, source);
    list(file.enums).forEach((item, index) => {
      const enumName = String(item['name']);
      const schema = text(item['schema']);
      this.#enums.set(enumName, { item, index });
      if (schema !== undefined) this.#enums.set(`${schema}.${enumName}`, { item, index });
    });
  }

  write(): string {
    this.#header();
    this.#settings();
    const tables = this.#tables.filter((source) => this.#claim(source));
    this.#schemas(tables);
    this.#enumTypes();
    for (const source of tables) this.#table(source);
    this.#unusedEnums();
    for (const source of tables) this.#records(source);
    for (const source of tables) this.#foreignKeys(source);
    return `${this.#sections.map((lines) => lines.join('\n')).join('\n\n')}\n`;
  }

  /** Reports a problem at a member of a written table, of the script's entity, or of another. */
  #report(
    code: 'export-left-out' | 'export-invalid-name' | 'export-changed',
    message: string,
    id: string,
    at: At,
  ): void {
    const source = this.#sources.get(id);
    if (source?.entity === undefined) {
      this.#view.reportIn(code, message, id, at);
      return;
    }
    const inner = at.length === 1 && !Object.hasOwn(source.table, at[0]!) ? [] : at;
    this.#view.reportIn(code, message, source.entity, [...source.at!, ...inner]);
  }

  // The script

  /** A comment with the name, summary and description of the store or snapshot. */
  #header(): void {
    const entity = this.#file.entity;
    const paragraphs = [this.#view.name(this.#file.id)];
    if (this.#file.snapshot === true) {
      const facts = ['origin', 'environment', 'capturedAt', 'revision']
        .filter((member) => entity[member] !== undefined)
        .map((member) => `${member}: ${String(entity[member])}`);
      const store = this.#view.name(this.#file.store);
      paragraphs.push([`A snapshot of ${store}`, ...facts].join('; '));
    }
    for (const member of ['summary', 'description']) {
      const value = text(entity[member]);
      if (value !== undefined) paragraphs.push(value);
    }
    paragraphs.push(`For ${DIALECT_NAME[this.#dialect]}.`);
    const lines = paragraphs
      .join('\n\n')
      .split(/\r\n|\r|\n/)
      .map((line) => (line === '' ? '--' : `-- ${line}`));
    this.#sections.push(lines);
  }

  /** Settings that the script needs to be read as written. */
  #settings(): void {
    // Backslashes in strings are themselves, as since PostgreSQL 9.1 by default.
    if (this.#dialect === 'postgresql')
      this.#sections.push(['SET standard_conforming_strings = on;']);
  }

  /** The schemas that tables and enums are in, other than the default one. */
  #schemas(tables: TableSource[]): void {
    const schemas = new Set<string>();
    for (const source of tables) {
      const schema = text(source.table['schema']);
      if (schema !== undefined) schemas.add(schema);
    }
    if (this.#dialect === 'postgresql') {
      for (const item of list(this.#file.enums)) {
        const schema = text(item['schema']);
        if (schema !== undefined) schemas.add(schema);
      }
    }
    const lines = [...schemas]
      .filter((schema) => !(this.#dialect === 'postgresql' && schema === 'public'))
      .sort(compare)
      .flatMap((schema) => {
        const name = this.#name(schema, this.#file.id, []);
        if (name === undefined) return [];
        return this.#dialect === 'postgresql'
          ? [`CREATE SCHEMA IF NOT EXISTS ${name};`]
          : [`CREATE DATABASE IF NOT EXISTS ${name};`];
      });
    if (lines.length > 0) this.#sections.push(lines);
  }

  /** The enums: types of their own in PostgreSQL; in MySQL, written in the columns that use them. */
  #enumTypes(): void {
    const at = ['enums'];
    list(this.#file.enums).forEach((item, index) => {
      const enumName = String(item['name']);
      const schema = text(item['schema']);
      if (this.#dialect === 'mysql') return;
      const name = this.#qualified(schema, enumName, this.#file.id, [...at, index]);
      if (name === undefined) return;
      const values = list(item['values']).map((value, position) =>
        this.#string(String(value['name']), [...at, index, 'values', position, 'name']),
      );
      const lines = [`CREATE TYPE ${name} AS ENUM (${values.join(', ')});`];
      const description = text(item['description']);
      if (description !== undefined) {
        const comment = this.#string(description, [...at, index, 'description']);
        lines.push(`COMMENT ON TYPE ${name} IS ${comment};`);
      }
      this.#sections.push(lines);
    });
  }

  /** In MySQL, enums are column types only: one that no column uses has no place. */
  #unusedEnums(): void {
    if (this.#dialect !== 'mysql') return;
    list(this.#file.enums).forEach((item, index) => {
      if (this.#usedEnums.has(index)) return;
      const message = `MySQL has enums only as the types of columns, and no column has enum "${String(item['name'])}"`;
      this.#view.reportIn('export-left-out', message, this.#file.id, ['enums', index]);
    });
  }

  // Tables

  /** Whether the table can be written; records how the script names it. */
  #claim(source: TableSource): boolean {
    const { key, table } = source;
    if (list(table['columns']).length === 0) {
      const message = 'SQL needs the columns of a table, which the model does not give';
      this.#report('export-left-out', message, key, []);
      return false;
    }
    const tableName = text(table['name']) ?? splitId(key).localId;
    const schema = text(table['schema']);
    const name = this.#qualified(schema, tableName, key, [
      Object.hasOwn(table, 'name') ? 'name' : 'schema',
    ]);
    if (name === undefined) return false;
    const read = this.#readName(key);
    for (const other of this.#names.keys()) {
      if (this.#readName(other) !== read) continue;
      const message = `${DIALECT_NAME[this.#dialect]} reads table "${tableName}" as "${read}", which table "${other}" also is`;
      this.#report('export-invalid-name', message, key, ['name']);
      return false;
    }
    for (const [index, column] of list(table['columns']).entries()) {
      if (this.#name(String(column['name']), key, ['columns', index, 'name']) === undefined) {
        return false;
      }
      const type = String(column['type']);
      if (
        !this.#enums.has(type) &&
        this.#expression(key, ['columns', index, 'type'], type) === undefined
      ) {
        return false;
      }
    }
    this.#names.set(key, name);
    return true;
  }

  /** The schema and name that the database reads for a written table. */
  #readName(key: string): string {
    const table = this.#sources.get(key)!.table;
    const tableName = text(table['name']) ?? splitId(key).localId;
    const schema = text(table['schema']);
    return this.#dialect === 'postgresql'
      ? `${schema ?? 'public'}.${tableName}`
      : `${schema ?? ''}.${tableName}`;
  }

  #table(source: TableSource): void {
    const { key, table } = source;
    const name = this.#names.get(key)!;
    const kind = text(table['kind']);
    if (kind !== undefined && kind !== 'table') {
      const message = `SQL DDL has no ${kind} without its query, which the model does not give; it is written as a table`;
      this.#report('export-changed', message, key, ['kind']);
    }
    const mysql = this.#dialect === 'mysql';
    const parts: string[] = [];
    const comments: string[] = [];
    const columnNames = new Map<string, string>();
    list(table['columns']).forEach((column, index) => {
      const columnName = this.#name(String(column['name']), key, ['columns', index, 'name'])!;
      columnNames.set(String(column['name']), columnName);
      parts.push(this.#column(key, index, column, columnName, name, comments));
    });
    const column = (value: string): string => columnNames.get(value) ?? this.#quote(value);
    const keyOf = record(table['primaryKey']);
    if (keyOf !== undefined) parts.push(this.#primaryKey(key, keyOf, column, name, comments));
    list(table['uniqueKeys']).forEach((unique, index) => {
      const at = ['uniqueKeys', index];
      const constraint = this.#constraintName(unique, key, at);
      const columns = texts(unique['columns']).map(column).join(', ');
      const description = text(unique['description']);
      let line = `${constraint}UNIQUE (${columns})`;
      if (description !== undefined) {
        line += this.#describe(key, at, description, constraint, name, comments);
      }
      parts.push(line);
    });
    list(table['checks']).forEach((check, index) => {
      const line = this.#check(key, ['checks', index], check);
      if (line !== undefined) parts.push(line);
    });
    const indexes: string[] = [];
    list(table['indexes']).forEach((index, position) => {
      const written = this.#index(key, position, index, column, name, schemaOf(table), comments);
      if (written === undefined) return;
      if (mysql) parts.push(written);
      else indexes.push(written);
    });
    const lines = [`CREATE TABLE ${name} (`, parts.map((part) => INDENT + part).join(',\n'), ')'];
    const tableComment = this.#tableComment(key, table);
    if (tableComment !== undefined) {
      if (mysql) lines[lines.length - 1] += ` COMMENT = ${tableComment}`;
      else comments.unshift(`COMMENT ON TABLE ${name} IS ${tableComment};`);
    }
    lines[lines.length - 1] += ';';
    this.#sections.push([...lines, ...indexes, ...comments]);
  }

  /** The table's description, else its summary, as a string literal. */
  #tableComment(key: string, table: Json): string | undefined {
    for (const member of ['description', 'summary']) {
      const value = text(table[member]);
      if (value !== undefined) return this.#stringIn(key, [member], value);
    }
    return undefined;
  }

  #column(
    key: string,
    index: number,
    column: Json,
    columnName: string,
    tableName: string,
    comments: string[],
  ): string {
    const at = ['columns', index];
    const mysql = this.#dialect === 'mysql';
    const parts = [columnName, this.#type(String(column['type']))];
    if (column['nullable'] === false) parts.push('NOT NULL');
    if (column['nullable'] === true) parts.push('NULL');
    const increments = column['autoIncrement'] === true;
    const hasDefault =
      Object.hasOwn(column, 'default') || column['defaultExpression'] !== undefined;
    if (increments && hasDefault) {
      const member = Object.hasOwn(column, 'default') ? 'default' : 'defaultExpression';
      const message = `${DIALECT_NAME[this.#dialect]} has no default for a column that it numbers`;
      this.#report('export-left-out', message, key, [...at, member]);
    } else if (Object.hasOwn(column, 'default')) {
      parts.push(`DEFAULT ${this.#literal(key, [...at, 'default'], column['default'])}`);
    } else if (column['defaultExpression'] !== undefined) {
      const at2 = [...at, 'defaultExpression'];
      const expression = this.#expression(key, at2, String(column['defaultExpression']));
      if (expression !== undefined)
        parts.push(mysql ? `DEFAULT (${expression})` : `DEFAULT ${expression}`);
    }
    if (increments) parts.push(mysql ? 'AUTO_INCREMENT' : 'GENERATED BY DEFAULT AS IDENTITY');
    if (column['unique'] === true) parts.push('UNIQUE');
    const description = text(column['description']);
    if (description !== undefined) {
      const comment = this.#stringIn(key, [...at, 'description'], description);
      if (mysql) parts.push(`COMMENT ${comment}`);
      else comments.push(`COMMENT ON COLUMN ${tableName}.${columnName} IS ${comment};`);
    }
    list(column['checks']).forEach((check, position) => {
      const line = this.#check(key, [...at, 'checks', position], check);
      if (line !== undefined) parts.push(line);
    });
    return parts.join(' ');
  }

  /** The column type; the name of an enum of the store is the enum, as the dialect writes it. */
  #type(value: string): string {
    const found = this.#enums.get(value);
    // #claim has checked the types that are not enums.
    if (found === undefined) return value;
    this.#usedEnums.add(found.index);
    const { item, index } = found;
    if (this.#dialect === 'postgresql') {
      return this.#qualified(text(item['schema']), String(item['name']), this.#file.id, [
        'enums',
        index,
      ])!;
    }
    const values = list(item['values']).map((entry, position) =>
      this.#string(String(entry['name']), ['enums', index, 'values', position, 'name']),
    );
    return `ENUM(${values.join(', ')})`;
  }

  #primaryKey(
    key: string,
    primaryKey: Json,
    column: (value: string) => string,
    tableName: string,
    comments: string[],
  ): string {
    const at = ['primaryKey'];
    const mysql = this.#dialect === 'mysql';
    let constraint = '';
    if (mysql && text(primaryKey['name']) !== undefined) {
      const message = 'MySQL names every primary key PRIMARY';
      this.#report('export-left-out', message, key, [...at, 'name']);
    } else {
      constraint = this.#constraintName(primaryKey, key, at);
    }
    const type = text(primaryKey['type']);
    let using = '';
    if (type !== undefined) {
      if (mysql && /^(btree|hash)$/i.test(type)) using = ` USING ${type.toUpperCase()}`;
      else if (!(this.#dialect === 'postgresql' && /^btree$/i.test(type))) {
        const message = `${DIALECT_NAME[this.#dialect]} has no primary key of type "${type}"`;
        this.#report('export-left-out', message, key, [...at, 'type']);
      }
    }
    const columns = texts(primaryKey['columns']).map(column).join(', ');
    let line = `${constraint}PRIMARY KEY${using} (${columns})`;
    const description = text(primaryKey['description']);
    if (description !== undefined) {
      line += this.#describe(key, at, description, constraint, tableName, comments);
    }
    return line;
  }

  /**
   * The comment of a key: in MySQL, after it; in PostgreSQL, a comment on its constraint, which
   * needs a name.
   */
  #describe(
    key: string,
    at: At,
    description: string,
    constraint: string,
    tableName: string,
    comments: string[],
  ): string {
    const comment = this.#stringIn(key, [...at, 'description'], description);
    if (this.#dialect === 'mysql') return ` COMMENT ${comment}`;
    if (constraint === '') {
      const message = 'PostgreSQL has comments only on named constraints, and this one has no name';
      this.#report('export-left-out', message, key, [...at, 'description']);
      return '';
    }
    const name = constraint.slice('CONSTRAINT '.length, -1);
    comments.push(`COMMENT ON CONSTRAINT ${name} ON ${tableName} IS ${comment};`);
    return '';
  }

  /** `CONSTRAINT name ` for a named key, check or relation; empty without a name. */
  #constraintName(entity: Json, key: string, at: At): string {
    const value = text(entity['name']);
    if (value === undefined) return '';
    const name = this.#name(value, key, [...at, 'name']);
    return name === undefined ? '' : `CONSTRAINT ${name} `;
  }

  #check(key: string, at: At, check: Json): string | undefined {
    const expression = this.#expression(key, [...at, 'expression'], String(check['expression']));
    if (expression === undefined) return undefined;
    return `${this.#constraintName(check, key, at)}CHECK (${expression})`;
  }

  /**
   * An index: in PostgreSQL, a statement of its own; in MySQL, a part of the table. An index with
   * a part that cannot be written is left out; the part is reported.
   */
  #index(
    key: string,
    position: number,
    index: Json,
    column: (value: string) => string,
    tableName: string,
    schema: string | undefined,
    comments: string[],
  ): string | undefined {
    const at = ['indexes', position];
    const mysql = this.#dialect === 'mysql';
    const items: unknown[] = Array.isArray(index['columns']) ? index['columns'] : [];
    // MySQL needs an expression of an index in parentheses of its own.
    const wrap = mysql ? (expression: string) => `((${expression}))` : (e: string) => `(${e})`;
    const parts = items.map((part, place) => {
      const partAt = [...at, 'columns', place];
      if (typeof part === 'string') return column(part);
      const item = record(part) ?? {};
      const order = text(item['order']);
      const suffix = order === undefined ? '' : ` ${order.toUpperCase()}`;
      if (item['column'] !== undefined) return column(String(item['column'])) + suffix;
      const expression = this.#expression(
        key,
        [...partAt, 'expression'],
        String(item['expression']),
      );
      if (expression === undefined) return undefined;
      return wrap(expression) + suffix;
    });
    if (parts.some((part) => part === undefined)) return undefined;
    const indexName = text(index['name']);
    const name = indexName === undefined ? undefined : this.#name(indexName, key, [...at, 'name']);
    const type = text(index['type']);
    let prefix = index['unique'] === true ? 'UNIQUE ' : '';
    let using = '';
    if (type !== undefined) {
      if (mysql && /^(fulltext|spatial)$/i.test(type) && prefix === '') {
        prefix = `${type.toUpperCase()} `;
      } else if (mysql && /^(btree|hash)$/i.test(type)) {
        using = ` USING ${type.toUpperCase()}`;
      } else if (!mysql && /^[A-Za-z_][A-Za-z0-9_]*$/.test(type)) {
        using = ` USING ${type}`;
      } else {
        const message = `${DIALECT_NAME[this.#dialect]} has no index of type "${type}"`;
        this.#report('export-left-out', message, key, [...at, 'type']);
      }
    }
    const description = text(index['description']);
    const comment =
      description === undefined
        ? undefined
        : this.#stringIn(key, [...at, 'description'], description);
    if (mysql) {
      const named = name === undefined ? '' : ` ${name}`;
      const commented = comment === undefined ? '' : ` COMMENT ${comment}`;
      return `${prefix}INDEX${named} (${parts.join(', ')})${using}${commented}`;
    }
    const named = name === undefined ? '' : ` ${name}`;
    if (comment !== undefined) {
      if (name === undefined) {
        const message = 'PostgreSQL has comments only on named indexes, and this one has no name';
        this.#report('export-left-out', message, key, [...at, 'description']);
      } else {
        const qualified = schema === undefined ? name : `${this.#quote(schema)}.${name}`;
        comments.push(`COMMENT ON INDEX ${qualified} IS ${comment};`);
      }
    }
    return `CREATE ${prefix}INDEX${named} ON ${tableName}${using} (${parts.join(', ')});`;
  }

  // Rows

  /** The rows of the table's data; example rows are not data that the database holds. */
  #records(source: TableSource): void {
    const { key, table } = source;
    const records = record(table['records']);
    if (records === undefined || records['example'] === true) return;
    const rows = list(records['rows']);
    if (rows.length === 0) return;
    const order = list(table['columns']).map((column) => String(column['name']));
    const given = new Set(rows.flatMap((row) => Object.keys(row)));
    const columns = [
      ...order.filter((name) => given.has(name)),
      ...[...given].filter((name) => !order.includes(name)),
    ];
    const tableName = this.#names.get(key)!;
    if (columns.length === 0) {
      const statement =
        this.#dialect === 'postgresql'
          ? `INSERT INTO ${tableName} DEFAULT VALUES;`
          : `INSERT INTO ${tableName} () VALUES ();`;
      this.#sections.push(rows.map(() => statement));
      return;
    }
    const names = columns.map((name) => this.#quote(name)).join(', ');
    const values = rows.map((row, index) => {
      const cells = columns.map((name) => {
        if (!Object.hasOwn(row, name)) return 'DEFAULT';
        const at = ['records', 'rows', index, name];
        const value = row[name];
        const expression = record(value)?.['expression'];
        if (expression !== undefined) {
          return this.#expression(key, [...at, 'expression'], String(expression)) ?? 'DEFAULT';
        }
        return this.#literal(key, at, value);
      });
      return `${INDENT}(${cells.join(', ')})`;
    });
    this.#sections.push([`INSERT INTO ${tableName} (${names}) VALUES`, `${values.join(',\n')};`]);
  }

  // Foreign keys

  /** The relations that the database enforces, as foreign keys once every table is written. */
  #foreignKeys(source: TableSource): void {
    const { key, table } = source;
    const lines: string[] = [];
    const tableName = this.#names.get(key)!;
    list(table['relations']).forEach((relation, index) => {
      if (relation['enforced'] === false) return;
      const at = ['relations', index];
      const target = String(relation['table']);
      const targetName = this.#names.get(target);
      if (targetName === undefined) {
        this.#report('export-left-out', this.#missing(target), key, [...at, 'table']);
        return;
      }
      const constraint = this.#constraintName(relation, key, at);
      const columns = texts(relation['columns'])
        .map((name) => this.#quote(name))
        .join(', ');
      const targetTable = this.#sources.get(target)!.table;
      const targetColumns = Object.hasOwn(relation, 'targetColumns')
        ? texts(relation['targetColumns'])
        : texts(record(targetTable['primaryKey'])?.['columns']);
      const referenced =
        targetColumns.length === 0
          ? ''
          : ` (${targetColumns.map((name) => this.#quote(name)).join(', ')})`;
      let line = `ALTER TABLE ${tableName} ADD ${constraint}FOREIGN KEY (${columns}) REFERENCES ${targetName}${referenced}`;
      for (const [member, clause] of [
        ['onDelete', 'ON DELETE'],
        ['onUpdate', 'ON UPDATE'],
      ] as const) {
        const action = text(relation[member]);
        if (action === undefined) continue;
        if (this.#dialect === 'mysql' && action === 'set-default') {
          const message = 'MySQL does not take SET DEFAULT as a referential action';
          this.#report('export-left-out', message, key, [...at, member]);
          continue;
        }
        line += ` ${clause} ${ACTIONS[action]}`;
      }
      lines.push(`${line};`);
      const description = text(relation['description']);
      if (description !== undefined && this.#dialect === 'postgresql') {
        const comments: string[] = [];
        this.#describe(key, at, description, constraint, tableName, comments);
        lines.push(...comments);
      }
    });
    if (lines.length > 0) this.#sections.push(lines);
  }

  /** Why a relation to a table that the script does not write is left out. */
  #missing(target: string): string {
    const table = this.#view.get(target);
    if (
      this.#file.snapshot === true &&
      table !== undefined &&
      table['store'] === this.#file.store
    ) {
      return `The snapshot does not give the structure of table "${target}"`;
    }
    if (table !== undefined && table['store'] !== this.#file.store) {
      return `A foreign key cannot point to table "${target}" of another data store`;
    }
    return `Table "${target}" is not written`;
  }

  // Names, strings and expressions

  /** A name of the database, quoted; undefined, reported, when the database cannot keep it. */
  #name(value: string, key: string, at: At): string | undefined {
    const length =
      this.#dialect === 'postgresql' ? Buffer.byteLength(value, 'utf8') : [...value].length;
    if (value.includes('\u0000') || length > NAME_LIMIT[this.#dialect]) {
      const unit = this.#dialect === 'postgresql' ? 'bytes' : 'characters';
      const message = `${DIALECT_NAME[this.#dialect]} keeps names of up to ${NAME_LIMIT[this.#dialect]} ${unit}, without NUL characters, and cannot keep "${value}"`;
      this.#report('export-invalid-name', message, key, at);
      return undefined;
    }
    return this.#quote(value);
  }

  #qualified(schema: string | undefined, value: string, key: string, at: At): string | undefined {
    const name = this.#name(value, key, [...at, 'name']);
    if (name === undefined) return undefined;
    if (schema === undefined) return name;
    const schemaName = this.#name(schema, key, [...at, 'schema']);
    return schemaName === undefined ? undefined : `${schemaName}.${name}`;
  }

  #quote(value: string): string {
    return this.#dialect === 'postgresql'
      ? `"${value.replace(/"/g, '""')}"`
      : `\`${value.replace(/`/g, '``')}\``;
  }

  /** A string literal of the script's entity. */
  #string(value: string, at: At): string {
    return this.#stringIn(this.#file.id, at, value);
  }

  /**
   * A string literal. PostgreSQL strings cannot hold NUL, which is left out; MySQL reads
   * backslashes as escapes, which are doubled.
   */
  #stringIn(key: string, at: At, value: string): string {
    if (this.#dialect === 'mysql') {
      return `'${value
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "''")
        .replace(/\u0000/g, '\\0')}'`;
    }
    if (value.includes('\u0000')) {
      const message = 'PostgreSQL strings cannot hold NUL characters; they are left out';
      this.#report('export-changed', message, key, at);
    }
    return `'${value.replace(/\u0000/g, '').replace(/'/g, "''")}'`;
  }

  #literal(key: string, at: At, value: unknown): string {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    if (typeof value === 'number') return String(value);
    return this.#stringIn(key, at, String(value));
  }

  /**
   * An expression or a type, written as the model has it, when it is one part of a statement:
   * its quotes and parentheses close, and it has no `;` and no comment outside its quotes.
   * Others could end the statement or change what follows, and are left out.
   */
  #expression(key: string, at: At, value: string): string | undefined {
    if (wholeExpression(value, this.#dialect)) return value;
    const message =
      'SQL DDL takes an expression or a type only when its quotes and parentheses close and it has no ";" or comment outside them';
    this.#report('export-left-out', message, key, at);
    return undefined;
  }
}

function schemaOf(table: Json): string | undefined {
  return text(table['schema']);
}

/** Whether an expression stays one part of a statement, as `#expression` says. */
export function wholeExpression(value: string, dialect: Dialect): boolean {
  if (value.trim() === '') return false;
  let depth = 0;
  let quote: string | undefined;
  for (let i = 0; i < value.length; i++) {
    const char = value[i]!;
    const next = value[i + 1];
    if (quote !== undefined) {
      if (char === '\\' && (next === "'" || next === '"' || next === '`' || next === '\\')) {
        return false;
      }
      if (char === quote) {
        if (next === quote) i++;
        else quote = undefined;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === '`') quote = char;
    else if (char === '(') depth++;
    else if (char === ')') {
      depth--;
      if (depth < 0) return false;
    } else if (char === ';' || char === '\u0000') return false;
    else if (char === '-' && next === '-') return false;
    else if (char === '/' && next === '*') return false;
    else if (char === '#' && dialect === 'mysql') return false;
    else if (char === '$' && dialect === 'postgresql' && /^\$[A-Za-z_]*\$/.test(value.slice(i))) {
      return false;
    }
  }
  return quote === undefined && depth === 0;
}
