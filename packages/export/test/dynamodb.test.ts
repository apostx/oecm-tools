import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BatchWriteItemCommand,
  CreateTableCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ScanCommand,
  type CreateTableCommandInput,
} from '@aws-sdk/client-dynamodb';
import { loadModel, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { dynamodb, type ExportResult } from '../src/index.ts';
import { attributeType, isDynamoDb, itemValue } from '../src/dynamodb.ts';
import { expectGolden, loadExample, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/dynamodb/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

const DYNAMODB = process.env['OECM_DYNAMODB_URL'];
const CFN_LINT = process.env['OECM_CFN_LINT'];

/** The tables of a template, as the model gives them: those of the store, or the snapshot's. */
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
      { name: table['name'], description: table['description'], ...members },
    ];
  });
}

/** The type of DynamoDB of a column: S for the values of an enum. */
function typeOf(table: Json, enums: Json[], name: string): string | undefined {
  const type = (table['columns'] as Json[]).find((column) => column['name'] === name)?.['type'];
  return enums.some((item) => item['name'] === type) ? 'S' : attributeType(type);
}

/** The items that DynamoDB should hold for a table: the rows with a key, in DynamoDB JSON. */
function expectedItems(table: Json, enums: Json[]): Json[] {
  const records = table['records'] as Json | undefined;
  if (records === undefined || records['example'] === true) return [];
  const key: string[] = table['primaryKey']['columns'];
  const items: Json[] = [];
  for (const row of records['rows'] as Json[]) {
    const item: Json = {};
    for (const [name, value] of Object.entries(row)) {
      if ((value as Json)?.['expression'] !== undefined) continue;
      const typed = itemValue(value, typeOf(table, enums, name));
      if (typed !== undefined) item[name] = typed;
    }
    if (key.every((name) => item[name] !== undefined && item[name]['NULL'] === undefined)) {
      items.push(item);
    }
  }
  return items;
}

const sortBy = (list: Json[], member: string): Json[] =>
  [...list].sort((a, b) => String(a[member]).localeCompare(String(b[member])));

/**
 * Creates the tables of every template in DynamoDB Local, each under a name of its own, writes
 * the items, and checks that DynamoDB holds the keys, indexes and items that the model gives;
 * deletes the tables afterwards. Tables in `leftOut` are not expected.
 */
async function expectServer(
  model: ModelResult,
  result: ExportResult,
  leftOut: string[],
): Promise<number> {
  const client = new DynamoDBClient({
    endpoint: DYNAMODB,
    region: 'us-east-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });
  const normalized = model.normalized as Json;
  const run = `oecm-test-${process.pid}-${Date.now()}`;
  const created: string[] = [];
  let checked = 0;
  try {
    for (const file of result.files.filter((found) => found.path.endsWith('.yaml'))) {
      const fileId = file.path.replace(/\.cloudformation\.yaml$/, '');
      // The tables of each file have names of their own, as a snapshot has the store's tables.
      const prefix = `${run}-${checked}-`;
      const snapshot = normalized['dataSnapshots']?.[fileId] as Json | undefined;
      const enums = ((snapshot ?? normalized['dataStores'][fileId])['enums'] ?? []) as Json[];
      const template = parse(file.content) as Json;
      const resources = Object.values(template['Resources']) as Json[];
      const tables = tablesOf(model, fileId).filter(([id]) => !leftOut.includes(id));
      const nameOf = (id: string, table: Json): string =>
        table['name'] ?? id.slice(id.indexOf('/') + 1);
      expect(resources.map((resource) => resource['Properties']['TableName']).sort()).toEqual(
        tables.map(([id, table]) => nameOf(id, table)).sort(),
      );
      for (const resource of resources) {
        const input = { ...resource['Properties'] } as CreateTableCommandInput;
        input.TableName = prefix + input.TableName!;
        await client.send(new CreateTableCommand(input));
        created.push(input.TableName);
      }
      for (const items of result.files.filter(
        (found) => found.path.startsWith(`${fileId}.items`) && found.path.endsWith('.json'),
      )) {
        const request = JSON.parse(items.content) as Json;
        const answer = await client.send(
          new BatchWriteItemCommand({
            RequestItems: Object.fromEntries(
              Object.entries(request).map(([name, writes]) => [prefix + name, writes]),
            ),
          }),
        );
        expect(answer.UnprocessedItems ?? {}).toEqual({});
      }
      for (const [id, table] of tables) {
        const where = `${file.path}: ${id}`;
        const name = prefix + nameOf(id, table);
        const { Table: found } = await client.send(new DescribeTableCommand({ TableName: name }));
        const key: string[] = table['primaryKey']['columns'];
        expect(found!.KeySchema, where).toEqual(
          key.map((attribute, index) => ({
            AttributeName: attribute,
            KeyType: index === 0 ? 'HASH' : 'RANGE',
          })),
        );
        const resource = resources.find(
          (candidate) => candidate['Properties']['TableName'] === nameOf(id, table),
        )!;
        const indexes = (list: Json[] | undefined): Json[] =>
          sortBy(
            (list ?? []).map((index) => ({
              IndexName: index['IndexName'],
              KeySchema: index['KeySchema'],
              Projection: index['Projection'],
            })),
            'IndexName',
          );
        expect(indexes(found!.GlobalSecondaryIndexes as Json[]), where).toEqual(
          indexes(resource['Properties']['GlobalSecondaryIndexes']),
        );
        expect(indexes(found!.LocalSecondaryIndexes as Json[]), where).toEqual(
          indexes(resource['Properties']['LocalSecondaryIndexes']),
        );
        for (const attribute of found!.AttributeDefinitions!) {
          expect(attribute.AttributeType, `${where}: ${attribute.AttributeName}`).toBe(
            typeOf(table, enums, attribute.AttributeName!),
          );
        }
        const { Items: scanned } = await client.send(new ScanCommand({ TableName: name }));
        // The SDK reads binary values as bytes; the items file has them in base64.
        const Items = (scanned ?? []).map((item) =>
          Object.fromEntries(
            Object.entries(item).map(([attribute, value]) => [
              attribute,
              value.B === undefined ? value : { B: Buffer.from(value.B).toString('base64') },
            ]),
          ),
        );
        const identity = (item: Json): string =>
          key.map((part) => JSON.stringify(item[part])).join();
        expect(
          [...(Items ?? [])].sort((a, b) => identity(a).localeCompare(identity(b))),
          where,
        ).toEqual(
          expectedItems(table, enums).sort((a, b) => identity(a).localeCompare(identity(b))),
        );
        checked++;
      }
    }
    return checked;
  } finally {
    for (const name of created) await client.send(new DeleteTableCommand({ TableName: name }));
    client.destroy();
  }
}

describe('DynamoDB export', () => {
  it('writes nothing for the example, which has no DynamoDB stores', async () => {
    const result = dynamodb.export(await loadExample());
    expect(result.files).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it('exports every construct, and reports what DynamoDB cannot hold', async () => {
    const model = await loadConstructs();
    const result = dynamodb.export(model);
    await expectGolden('dynamodb', result);
    expect(result.files.map((file) => file.path)).toEqual([
      'shop-tables-captured.cloudformation.yaml',
      'shop-tables.cloudformation.yaml',
      'shop-tables.items.1.json',
      'shop-tables.items.2.json',
    ]);
    expect(
      result.diagnostics.map(
        (diagnostic) => `${diagnostic.path} ${diagnostic.code}: ${diagnostic.message}`,
      ),
    ).toEqual([
      '/dataStores/cache/engine export-left-out: A key-value store of Redis 7 is not one of DynamoDB',
      '/tables/bad-key/primaryKey/columns/0 export-left-out: The key attribute "a" needs a type of S, N or B',
      '/tables/bad-name/name export-invalid-name: DynamoDB cannot name a table "bad name": it has other characters than letters, digits, "_", "-" and "."',
      '/tables/customers/kind export-changed: DynamoDB has no collection; it is written as a table',
      '/tables/customers/schema export-changed: DynamoDB has no schemas of tables; the table is named without one',
      '/tables/customers/primaryKey/type export-left-out: DynamoDB has no type of a key',
      '/tables/events/relations/0 export-left-out: DynamoDB has no relations between tables',
      '/tables/nokey export-left-out: A table of DynamoDB has a key of one or two attributes, and the model gives none',
      '/tables/orders/primaryKey/name export-left-out: DynamoDB has no name of a key',
      '/tables/orders/uniqueKeys/0 export-left-out: DynamoDB has no constraints other than the key of a table',
      '/tables/orders/checks/0 export-left-out: DynamoDB has no constraints other than the key of a table',
      '/tables/orders/columns/3/checks/0 export-left-out: DynamoDB has no constraints other than the key of a table',
      '/tables/orders/columns/3/default export-left-out: DynamoDB stores the items as they are written, with no defaults',
      '/tables/orders/columns/12/unique export-left-out: DynamoDB has no constraints other than the key of a table',
      '/tables/orders/columns/13/type export-left-out: DynamoDB has no type "varchar(20)"',
      '/tables/orders/columns/14/defaultExpression export-left-out: DynamoDB stores the items as they are written, with no defaults',
      '/tables/orders/indexes/3 export-left-out: A local secondary index has the partition key of its table and a sort key',
      '/tables/orders/indexes/4/type export-left-out: DynamoDB has no index of type "hash"; it is written as a global secondary index',
      '/tables/orders/indexes/4/unique export-left-out: DynamoDB has no unique indexes',
      '/tables/orders/indexes/5/columns/0/order export-left-out: DynamoDB keeps the items of an index in the order of its sort key, both ways',
      '/tables/orders/indexes/6 export-left-out: The key attribute "paid" needs a type of S, N or B',
      '/tables/orders/indexes/7 export-left-out: An index of DynamoDB has a key of one or two attributes',
      '/tables/orders/indexes/8 export-left-out: DynamoDB indexes attributes, not expressions',
      '/tables/orders/indexes/9/name export-invalid-name: DynamoDB cannot name an index "x": it is shorter than 3 characters',
      '/tables/orders/records/rows/0/created/expression export-left-out: DynamoDB items hold values, not the expressions of the model',
      '/tables/orders/records/rows/2 export-left-out: An item of DynamoDB has its key, and the row has no "placed"',
      '/tables/orders/records/rows/3/total export-left-out: The value is not one of type N',
      '/dataStores/shop-tables/enums/1 export-left-out: DynamoDB has enums only as the values of attributes, and no attribute has enum "unused"',
    ]);
  });

  it('keeps the texts of tables and attributes in Metadata', async () => {
    const result = dynamodb.export(await loadConstructs());
    const template = parse(
      result.files.find((file) => file.path === 'shop-tables.cloudformation.yaml')!.content,
    ) as Json;
    expect(template['Description']).toBe('Shop tables');
    expect(template['Metadata']['Description']).toBe(
      'The key-value store of the shop.\nIt holds "orders" and C:\\data paths.',
    );
    const orders = template['Resources']['OrdersTable'];
    expect(orders['Metadata']['Title']).toBe('Orders');
    expect(orders['Metadata']['Attributes'][8]).toEqual({
      AttributeName: 'address',
      AttributeType: 'M',
      Description: 'Where it goes.',
      Fields: [
        { AttributeName: 'city', AttributeType: 'S', Description: 'The city.' },
        {
          AttributeName: 'lines',
          AttributeType: 'L',
          Items: { AttributeType: 'S', Description: 'A line.' },
        },
      ],
    });
  });

  it('writes the same bytes for the same model', async () => {
    const first = dynamodb.export(await loadConstructs());
    expect(dynamodb.export(await loadConstructs()).files).toEqual(first.files);
  });

  it('takes the stores of DynamoDB', async () => {
    expect(isDynamoDb({ engine: 'Amazon DynamoDB' })).toBe(true);
    expect(isDynamoDb({ engine: 'DynamoDB Local' })).toBe(true);
    expect(isDynamoDb({ kind: 'key-value' })).toBe(false);
    expect(isDynamoDb({ kind: 'key-value', engine: 'Redis' })).toBe(false);
  });

  it('writes values in the JSON of DynamoDB by the type of their attribute', () => {
    expect(itemValue('a', 'S')).toEqual({ S: 'a' });
    expect(itemValue(1.5, 'N')).toEqual({ N: '1.5' });
    expect(itemValue('2', 'N')).toEqual({ N: '2' });
    expect(itemValue('two', 'N')).toBeUndefined();
    expect(itemValue('aGk=', 'B')).toEqual({ B: 'aGk=' });
    expect(itemValue('not base64!', 'B')).toBeUndefined();
    expect(itemValue(true, 'BOOL')).toEqual({ BOOL: true });
    expect(itemValue(null, 'S')).toEqual({ NULL: true });
    expect(itemValue(3, undefined)).toEqual({ N: '3' });
    expect(itemValue([1], 'L')).toBeUndefined();
  });

  it('writes texts as YAML strings, which no text can turn into a tag or a key', async () => {
    const result = dynamodb.export(
      await modelOf(`dataStores:
  s:
    engine: DynamoDB
    description: "!Ref Other\\nResources: {}"
tables:
  things:
    store: s
    description: "{ x: 1 } # not a comment"
    columns: [{ name: id, type: S }]
    primaryKey: { columns: [id] }
`),
    );
    const template = parse(result.files[0]!.content) as Json;
    expect(template['Metadata']['Description']).toBe('!Ref Other\nResources: {}');
    expect(template['Resources']['ThingsTable']['Metadata']['Description']).toBe(
      '{ x: 1 } # not a comment',
    );
    expect(Object.keys(template['Resources'])).toEqual(['ThingsTable']);
  });

  it.skipIf(CFN_LINT === undefined)('writes templates that cfn-lint passes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'oecm-dynamodb-'));
    try {
      const result = dynamodb.export(await loadConstructs());
      const templates = result.files.filter((file) => file.path.endsWith('.yaml'));
      for (const file of templates) writeFileSync(join(directory, file.path), file.content);
      // cfn-lint exits with a status other than 0 for any error, warning or note.
      execFileSync(CFN_LINT!, ['--', ...templates.map((file) => join(directory, file.path))], {
        encoding: 'utf8',
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  describe.skipIf(DYNAMODB === undefined)('on DynamoDB Local', { timeout: 60_000 }, () => {
    it('creates the tables and writes the items that the model gives', async () => {
      const model = await loadConstructs();
      const leftOut = ['nokey', 'bad-key', 'bad-name'];
      expect(await expectServer(model, dynamodb.export(model), leftOut)).toBe(7);
    });
  });
});
