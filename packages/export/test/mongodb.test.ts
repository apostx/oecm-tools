import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { mongodb, type ExportResult } from '../src/index.ts';
import { BSON_TYPES, isMongo } from '../src/mongodb.ts';
import { expectGolden, loadExample, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/mongodb/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

const MONGODB = process.env['OECM_MONGODB_URL'];
const MONGOSH = process.env['OECM_MONGOSH'] ?? 'mongosh';

/** Runs mongosh with a script on a database of the server; returns what it prints. */
function mongosh(database: string, file: string): string {
  const url = new URL(MONGODB!);
  url.pathname = `/${database}`;
  return execFileSync(MONGOSH, ['--quiet', '--norc', url.toString(), file], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** What a collection holds, as mongosh reads it from the server. */
interface Collection {
  schema: Json | undefined;
  indexes: Array<{ key: Json; name: string; unique?: boolean }>;
  count: number;
}

/**
 * Runs a script in a new database and reads back the collections of it and of the databases that
 * tables name, by database and name; drops them afterwards. `probe` is run on the database too,
 * and what it prints is returned.
 */
function runScript(
  script: string,
  databases: string[],
  probe = '',
): { collections: Map<string, Collection>; probed: string } {
  const directory = mkdtempSync(join(tmpdir(), 'oecm-mongodb-'));
  const name = `oecm_test_${process.pid}_${Date.now()}`;
  try {
    writeFileSync(join(directory, 'script.js'), script);
    mongosh(name, join(directory, 'script.js'));
    const all = [name, ...databases];
    writeFileSync(
      join(directory, 'read.js'),
      `const found = {};
for (const name of ${JSON.stringify(all)}) {
  const database = db.getSiblingDB(name);
  for (const info of database.getCollectionInfos()) {
    const collection = database.getCollection(info.name);
    found[(name === ${JSON.stringify(name)} ? '' : name) + '.' + info.name] = {
      schema: info.options?.validator?.$jsonSchema ?? undefined,
      indexes: collection.getIndexes().map((index) => ({ key: index.key, name: index.name, unique: index.unique })),
      count: collection.countDocuments(),
    };
  }
}
print(EJSON.stringify(found, { relaxed: true }));
${probe}`,
    );
    const [found, ...rest] = mongosh(name, join(directory, 'read.js')).trim().split('\n');
    const collections = new Map(Object.entries(JSON.parse(found!) as Record<string, Collection>));
    return { collections, probed: rest.join('\n') };
  } finally {
    writeFileSync(
      join(directory, 'drop.js'),
      `for (const name of ${JSON.stringify([name, ...databases])}) db.getSiblingDB(name).dropDatabase();`,
    );
    mongosh(name, join(directory, 'drop.js'));
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Checks the schema of a value against the model: its type, title, description, the fields that
 * are required, and the schemas of its fields and items, at any depth.
 */
function expectValue(schema: Json, value: Json, enums: Json[], where: string): void {
  const type = String(value['type']);
  const nullable = value['nullable'] === true;
  const found = enums.find((item) => item['name'] === type);
  if (found !== undefined) {
    const values = found['values'].map((entry: Json) => entry['name']);
    expect(schema['enum'], where).toEqual(nullable ? [...values, null] : values);
  } else if (BSON_TYPES.has(type)) {
    expect(schema['bsonType'], where).toEqual(nullable && type !== 'null' ? [type, 'null'] : type);
  } else {
    expect(schema['bsonType'], where).toBeUndefined();
  }
  expect(schema['title'], where).toBe(value['title']);
  expect(schema['description'], where).toBe(value['description']);
  if (value['fields'] !== undefined) expectFields(schema, value['fields'], enums, where);
  if (value['items'] !== undefined) {
    expectValue(schema['items'], value['items'], enums, `${where}[]`);
  }
}

function expectFields(schema: Json, fields: Json[], enums: Json[], where: string): void {
  const required = fields
    .filter((field) => field['nullable'] === false)
    .map((field) => field['name']);
  expect(schema['required'] ?? [], `${where} required`).toEqual(required);
  expect(Object.keys(schema['properties']), `${where} properties`).toEqual(
    fields.map((field) => field['name']),
  );
  for (const field of fields) {
    expectValue(schema['properties'][field['name']], field, enums, `${where}.${field['name']}`);
  }
}

/** The tables of a script, as the model gives them: those of the store, or the snapshot's. */
function tablesOf(model: ModelResult, fileId: string): Array<[string, Json]> {
  const normalized = model.normalized as Json;
  const snapshot = normalized['dataSnapshots']?.[fileId] as Json | undefined;
  if (snapshot === undefined) {
    return (Object.entries(normalized['tables'] ?? {}) as Array<[string, Json]>).filter(
      ([, table]) => table['store'] === fileId,
    );
  }
  return (snapshot['tables'] as Json[]).map((structure, index) => {
    const { table: tableId, ...members } = structure;
    const table: Json = tableId === undefined ? {} : normalized['tables'][tableId];
    return [
      tableId ?? `${fileId}#${index}`,
      {
        name: table['name'],
        schema: table['schema'],
        description: table['description'],
        ...members,
      },
    ];
  });
}

/**
 * Runs every script and checks that the server holds what the model gives: the collections, the
 * schemas of their documents, their indexes and documents. Tables in `leftOut` are not expected.
 */
function expectServer(model: ModelResult, result: ExportResult, leftOut: string[]): number {
  const normalized = model.normalized as Json;
  let checked = 0;
  for (const file of result.files) {
    const fileId = file.path.replace(/\.mongodb\.js$/, '');
    const snapshot = normalized['dataSnapshots']?.[fileId] as Json | undefined;
    const enums = ((snapshot ?? normalized['dataStores'][fileId])['enums'] ?? []) as Json[];
    const tables = tablesOf(model, fileId).filter(([id]) => !leftOut.includes(id));
    const databases = [
      ...new Set(tables.flatMap(([, table]) => (table['schema'] ? [table['schema']] : []))),
    ];
    const { collections } = runScript(file.content, databases);
    const key = (id: string, table: Json): string =>
      `${table['schema'] ?? ''}.${table['name'] ?? id.slice(id.indexOf('/') + 1)}`;
    expect([...collections.keys()].sort(), file.path).toEqual(
      tables.map(([id, table]) => key(id, table)).sort(),
    );
    for (const [id, table] of tables) {
      const collection = collections.get(key(id, table))!;
      const where = `${file.path}: ${id}`;
      if (table['columns'] === undefined) {
        const titled = table['title'] ?? table['description'] ?? table['summary'];
        if (titled === undefined) expect(collection.schema ?? undefined, where).toBeUndefined();
        else {
          expect(collection.schema!['bsonType'], where).toBeUndefined();
          expect(collection.schema!['title'], where).toBe(table['title']);
          expect(collection.schema!['description'], where).toBe(
            table['description'] ?? table['summary'],
          );
        }
      } else {
        expect(collection.schema!['bsonType'], where).toBe('object');
        expect(collection.schema!['title'], where).toBe(table['title']);
        expect(collection.schema!['description'], where).toBe(
          table['description'] ?? table['summary'],
        );
        expectFields(collection.schema!, table['columns'], enums, where);
      }
      const records = table['records'] as Json | undefined;
      const rows =
        records === undefined || records['example'] === true ? 0 : records['rows'].length;
      expect(collection.count, where).toBe(rows);
      const names = collection.indexes.map((index) => index.name);
      for (const named of [
        ...(table['indexes'] ?? []),
        ...(table['uniqueKeys'] ?? []),
        ...(table['primaryKey'] ? [table['primaryKey']] : []),
      ] as Json[]) {
        if (named['name'] !== undefined) expect(names, where).toContain(named['name']);
      }
      const uniques = collection.indexes.filter((index) => index.unique).map((index) => index.key);
      for (const unique of (table['uniqueKeys'] ?? []) as Json[]) {
        expect(uniques, where).toContainEqual(
          Object.fromEntries(unique['columns'].map((column: string) => [column, 1])),
        );
      }
      checked++;
    }
  }
  return checked;
}

describe('MongoDB export', () => {
  it('writes nothing for the example, which has no document stores', async () => {
    const result = mongodb.export(await loadExample());
    expect(result.files).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it('exports every construct, and reports what MongoDB cannot hold', async () => {
    const model = await loadConstructs();
    const result = mongodb.export(model);
    await expectGolden('mongodb', result);
    expect(result.files.map((file) => file.path)).toEqual([
      'catalog.mongodb.js',
      'shop-docs-captured.mongodb.js',
      'shop-docs.mongodb.js',
    ]);
    expect(
      result.diagnostics.map(
        (diagnostic) => `${diagnostic.path} ${diagnostic.code}: ${diagnostic.message}`,
      ),
    ).toEqual([
      '/dataStores/couch/engine export-left-out: A document store of CouchDB 3 is not one of MongoDB',
      '/tables/bad-db/schema export-invalid-name: MongoDB cannot name a database "my.db": it has one of /\\. "$*<>:|? or NUL',
      '/tables/bad-name/name export-invalid-name: MongoDB cannot name a collection "$cmd": it has "$"',
      '/tables/order-summary/kind export-changed: MongoDB has no view without its pipeline, which the model does not give; it is written as a collection',
      '/tables/orders/columns/3/checks/0/expression export-left-out: MongoDB checks documents with query operators, not with the expressions of the model',
      '/tables/orders/columns/9/type export-left-out: MongoDB has no type "varchar(20)"; the value can have any type',
      '/tables/orders/checks/0/expression export-left-out: MongoDB checks documents with query operators, not with the expressions of the model',
      '/tables/orders/primaryKey/type export-left-out: MongoDB has no types of keys',
      '/tables/orders/indexes/6/type export-left-out: MongoDB has no index of type "gin"',
      '/tables/orders/indexes/7/columns/0/expression export-left-out: MongoDB indexes fields, not expressions',
      '/tables/orders/indexes/5 export-left-out: MongoDB has one index for the same keys, and an earlier one has them',
      '/tables/orders/indexes/6 export-left-out: MongoDB has one index for the same keys, and an earlier one has them',
      '/tables/orders/records/rows/0/created/expression export-left-out: MongoDB documents hold values, not the expressions of the model',
      '/dataStores/shop-docs/enums/1 export-left-out: MongoDB has enums only as the values of fields, and no field has enum "unused"',
    ]);
  });

  it('writes the same bytes for the same model', async () => {
    const first = mongodb.export(await loadConstructs());
    expect(mongodb.export(await loadConstructs()).files).toEqual(first.files);
  });

  it('takes the stores of MongoDB and of databases that speak its protocol', async () => {
    expect(isMongo({ engine: 'MongoDB 8.0' })).toBe(true);
    expect(isMongo({ engine: 'Amazon DocumentDB' })).toBe(true);
    expect(isMongo({ engine: 'Azure Cosmos DB for MongoDB' })).toBe(true);
    expect(isMongo({ kind: 'document' })).toBe(true);
    expect(isMongo({ kind: 'document', engine: 'Couchbase' })).toBe(false);
    expect(isMongo({ kind: 'relational' })).toBe(false);
    const result = mongodb.export(await modelOf('dataStores:\n  db: { kind: relational }\n'));
    expect(result.files).toEqual([]);
  });

  it('writes strings as JSON, which no text can end', async () => {
    const result = mongodb.export(
      await modelOf(`dataStores:
  s:
    kind: document
    description: "Ends here\\u2028db.dropDatabase()"
tables:
  t:
    store: s
    name: 't"); db.dropDatabase(); ("'
    columns: [{ name: '"); x(); //', type: string, description: "\\u2028x()" }]
`),
    );
    const content = result.files[0]!.content;
    expect(content).toContain('// Ends here\n// db.dropDatabase()');
    expect(content).toContain('db.createCollection("t\\"); db.dropDatabase(); (\\"",');
    expect(content).not.toMatch(/\u2028/);
  });

  describe.skipIf(MONGODB === undefined)('on MongoDB', { timeout: 60_000 }, () => {
    it('runs the scripts, and the server holds what the model gives', async () => {
      const model = await loadConstructs();
      const leftOut = ['bad-name', 'bad-db'];
      expect(expectServer(model, mongodb.export(model), leftOut)).toBe(9);
    });

    it('rejects documents that the schema does not allow', async () => {
      const model = await loadConstructs();
      const script = mongodb
        .export(model)
        .files.find((file) => file.path === 'shop-docs.mongodb.js')!;
      const { probed } = runScript(
        script.content,
        ['crm'],
        `for (const document of [{}, { number: 'B', status: 'gone', customer: { name: 'x' } },
  { number: 'B', status: 'paid', customer: {}, lines: [{ quantity: 1 }] },
  { number: 'B', status: 'paid', customer: { name: 'x' }, lines: [{ sku: 'a', quantity: 1 }], tags: ['a', null] }]) {
  try { db.getCollection('orders').insertOne(document); print('accepted'); }
  catch (error) { print(error.code); }
}`,
      );
      expect(probed.split('\n')).toEqual(['121', '121', '121', 'accepted']);
    });
  });
});
