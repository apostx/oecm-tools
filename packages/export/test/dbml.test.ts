import { join } from 'node:path';
import { Parser } from '@dbml/core';
import { loadModel, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { dbml, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A model with every construct of the export, and the cases it leaves out. */
async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(join(repository, 'packages/export/test/fixtures/dbml/oecm.yaml'));
  expect(result.diagnostics).toEqual([]);
  return result;
}

/** The normalized database that @dbml/core reads from a file; it throws on any error. */
function parse(content: string): Json {
  return (Parser.parse(content, 'dbmlv2') as unknown as { normalize(): Json }).normalize();
}

const localId = (id: string): string => id.slice(id.indexOf('/') + 1);
const isArchitecture = (path: string): boolean => /^_?architecture\.dbml$/.test(path);
const values = (map: Json | undefined): Json[] => Object.values(map ?? {});

/**
 * The tables of a snapshot file, as the model gives them: the structures with columns, with the
 * name, schema and describing members of the model's table; keyed by the table, else by position.
 */
function snapshotTables(normalized: Json, id: string, snapshot: Json): Array<[string, Json]> {
  return (snapshot['tables'] as Json[]).flatMap((structure, index) => {
    if (structure['columns'] === undefined) return [];
    const { table: tableId, ...members } = structure;
    const table: Json = tableId === undefined ? {} : normalized['tables'][tableId];
    const merged: Json = {
      name: structure['name'] ?? table['name'] ?? (tableId && localId(tableId)),
      schema: structure['schema'] ?? table['schema'],
      description: table['description'],
      summary: table['summary'],
      domain: table['domain'],
      ...members,
    };
    for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
    return [[tableId ?? `${id}#${index}`, merged] as [string, Json]];
  });
}

/**
 * Parses every file with @dbml/core and checks that it holds what the model gives: the store or
 * snapshot, enums, tables, columns, keys, indexes, checks, records, relations, groups and lineage.
 * Tables in `leftOut` are not expected. Returns the number of tables checked.
 */
function expectReadBack(model: ModelResult, result: ExportResult, leftOut: string[] = []): number {
  const normalized = model.normalized as Json;
  let checked = 0;
  for (const file of result.files.filter((item) => !isArchitecture(item.path))) {
    const fileId = file.path.replace(/\.dbml$/, '');
    const snapshot = normalized['dataSnapshots']?.[fileId] as Json | undefined;
    const storeId = snapshot === undefined ? fileId : (snapshot['store'] as string);
    const store = normalized['dataStores'][storeId] as Json;
    const described = snapshot ?? store;
    const tables = (
      snapshot === undefined
        ? Object.entries(normalized['tables'] ?? {})
        : snapshotTables(normalized, fileId, snapshot)
    ) as Array<[string, Json]>;
    const tableById = new Map(tables);
    const db = parse(file.content);
    const database = values(db['database'])[0]!;
    expect(database['name']).toBe(described['name'] ?? localId(fileId));
    expect(database['databaseType'] ?? undefined).toBe(store['engine']);
    expect(database['note'] ?? undefined).toBe(described['description'] ?? described['summary']);

    const schemaOf = (item: Json): string => db['schemas'][item['schemaId']]['name'];
    expect(
      values(db['enums']).map((item) => ({
        name: item['name'],
        ...(schemaOf(item) === 'public' ? {} : { schema: schemaOf(item) }),
        values: item['valueIds'].map((valueId: number) => {
          const value = db['enumValues'][valueId];
          return value['note'] === null
            ? { name: value['name'] }
            : { name: value['name'], description: value['note'] };
        }),
      })),
    ).toEqual(described['enums'] ?? []);

    const written = tables.filter(
      ([id, table]) =>
        (snapshot !== undefined || table['store'] === storeId) && !leftOut.includes(id),
    );
    expect(values(db['tables'])).toHaveLength(written.length);
    const tableOf = new Map<string, Json>();
    for (const [id, table] of written) {
      const found = values(db['tables']).find(
        (item) =>
          item['name'] === (table['name'] ?? localId(id)) &&
          schemaOf(item) === (table['schema'] ?? 'public'),
      )!;
      expect(found, id).toBeDefined();
      tableOf.set(id, found);
      expectTable(db, table, found);
      checked++;
    }

    // Relations to written tables of the file, once for each pair of ends.
    const refs = values(db['refs']).map((ref) =>
      ref['endpointIds'].map((endpointId: number) => db['endpoints'][endpointId]),
    );
    const expected = new Set<string>();
    const unenforced = new Set<string>();
    for (const [id, table] of written) {
      for (const relation of table['relations'] ?? []) {
        const target = tableById.get(relation['table'])!;
        if (!tableOf.has(relation['table'])) continue;
        const targetColumns = relation['targetColumns'] ?? target['primaryKey']['columns'];
        const ends = [
          `${tableOf.get(id)!['name']}(${[...relation['columns']].sort().join(',')})`,
          `${tableOf.get(relation['table'])!['name']}(${[...targetColumns].sort().join(',')})`,
        ].sort();
        expected.add(JSON.stringify(ends));
        if (relation['enforced'] === false) unenforced.add(JSON.stringify(ends));
      }
    }
    const keyOf = (ends: Json[]): string =>
      JSON.stringify(
        ends.map((end) => `${end['tableName']}(${[...end['fieldNames']].sort().join(',')})`).sort(),
      );
    expect(new Set(refs.map(keyOf))).toEqual(expected);
    // Relations that the database does not enforce are the inactive references.
    expect(
      new Set(
        values(db['refs'])
          .filter((ref) => ref['inactive'] === true)
          .map((ref) =>
            keyOf(ref['endpointIds'].map((endpointId: number) => db['endpoints'][endpointId])),
          ),
      ),
    ).toEqual(unenforced);

    // A group for each domain of the written tables.
    const groups = new Map<string, string[]>();
    for (const [id, table] of written) {
      if (table['domain'] === undefined) continue;
      const domain = normalized['domains'][table['domain']] as Json;
      const name = domain['name'] ?? localId(table['domain']);
      groups.set(name, [...(groups.get(name) ?? []), tableOf.get(id)!['name']]);
    }
    expect(
      new Map(
        values(db['tableGroups']).map((group) => [
          group['name'],
          group['tableIds'].map((tableId: number) => db['tables'][tableId]['name']),
        ]),
      ),
    ).toEqual(groups);

    // One lineage edge for each column, or table, the model derives from another.
    const edges = new Set<string>();
    for (const [id, table] of written) {
      for (const derivation of table['lineage'] ?? []) {
        for (const source of derivation['from']) {
          if (!tableOf.has(source['table'])) continue;
          const upstreams: string[] = (source['sourceColumns'] ?? ['']).map(
            (column: string) => `${tableOf.get(source['table'])!['name']}.${column}`,
          );
          const downstreams: string[] = (source['columns'] ?? ['']).map(
            (column: string) => `${tableOf.get(id)!['name']}.${column}`,
          );
          for (const up of upstreams) for (const down of downstreams) edges.add(`${up}>${down}`);
        }
      }
    }
    const end = (side: Json): string => `${side['tableName']}.${side['fieldNames'][0] ?? ''}`;
    expect(
      new Set(
        values(db['depEdges']).map((edge) => `${end(edge['upstream'])}>${end(edge['downstream'])}`),
      ),
    ).toEqual(edges);
  }
  return checked;
}

function expectTable(db: Json, table: Json, found: Json): void {
  expect(found['note'] ?? undefined).toBe(table['description'] ?? table['summary']);
  const fields: Json[] = found['fieldIds'].map((fieldId: number) => db['fields'][fieldId]);
  const columns: Json[] = table['columns'];
  expect(fields.map((field) => field['name'])).toEqual(columns.map((column) => column['name']));
  const key: Json | undefined = table['primaryKey'];
  const onColumn =
    key !== undefined && key['columns'].length === 1 && Object.keys(key).length === 1;
  columns.forEach((column, index) => {
    const field = fields[index]!;
    const type = field['type'];
    expect(
      `${type['schemaName'] === null ? '' : `${type['schemaName']}.`}${type['type_name']}`,
    ).toBe(column['type']);
    expect(field['pk']).toBe(onColumn && key['columns'][0] === column['name']);
    expect(field['not_null']).toBe(
      column['nullable'] === undefined ? undefined : !column['nullable'],
    );
    expect(field['unique']).toBe(column['unique'] === true);
    expect(field['increment'] ?? false).toBe(column['autoIncrement'] === true);
    expect(field['note'] ?? undefined).toBe(column['description']);
    if (Object.hasOwn(column, 'default')) {
      expect(String(field['dbdefault']['value'])).toBe(String(column['default']));
    } else if (column['defaultExpression'] !== undefined) {
      expect(field['dbdefault']).toEqual({
        type: 'expression',
        value: column['defaultExpression'],
      });
    } else {
      expect(field['dbdefault']).toBeUndefined();
    }
    const unnamed = (column['checks'] ?? []).filter((check: Json) => check['name'] === undefined);
    expect(field['checkIds'].map((checkId: number) => db['checks'][checkId]['expression'])).toEqual(
      unnamed.map((check: Json) => check['expression']),
    );
  });
  const indexes: Json[] = found['indexIds'].map((indexId: number) => db['indexes'][indexId]);
  const uniqueKeys: Json[] = table['uniqueKeys'] ?? [];
  expect(indexes).toHaveLength(
    (table['indexes'] ?? []).length + uniqueKeys.length + (key && !onColumn ? 1 : 0),
  );
  // Unique keys are unique indexes, written after the primary key.
  const unique = indexes.filter((index) => index['pk'] !== true).slice(0, uniqueKeys.length);
  expect(
    unique.map((index) => ({
      columns: index['columnIds'].map((columnId: number) => db['indexColumns'][columnId]['value']),
      unique: index['unique'],
      name: index['name'] ?? undefined,
      description: index['note'] ?? undefined,
    })),
  ).toEqual(
    uniqueKeys.map((item) => ({
      columns: item['columns'],
      unique: true,
      name: item['name'],
      description: item['description'],
    })),
  );
  if (key && !onColumn) {
    const pk = indexes.find((index) => index['pk'] === true)!;
    expect(
      pk['columnIds'].map((columnId: number) => db['indexColumns'][columnId]['value']),
    ).toEqual(key['columns']);
    expect([pk['name'] ?? undefined, pk['type'] ?? undefined, pk['note'] ?? undefined]).toEqual([
      key['name'],
      key['type'],
      key['description'],
    ]);
  }
  // Named checks of columns join the checks of the table.
  const named = [
    ...columns.flatMap((column) => (column['checks'] ?? []).filter((check: Json) => check['name'])),
    ...(table['checks'] ?? []),
  ];
  expect(
    values(db['checks'])
      .filter((check) => check['tableId'] === found['id'] && check['columnId'] === null)
      .map((check) => ({
        ...(check['name'] ? { name: check['name'] } : {}),
        expression: check['expression'],
      })),
  ).toEqual(named);
  const rows: Json[] = table['records']?.['rows'] ?? [];
  const records = found['recordIds'].map((recordId: number) => db['records'][recordId]);
  expect(records).toHaveLength(rows.length > 0 ? 1 : 0);
  if (rows.length === 0) return;
  const record = records[0];
  rows.forEach((row, index) => {
    record['columns'].forEach((column: string, position: number) => {
      const cell = record['values'][index][position];
      const value = row[column];
      if (value !== null && typeof value === 'object') {
        expect(cell).toMatchObject({ type: 'expression', value: value['expression'] });
      } else {
        expect(String(cell['value'])).toBe(String(value ?? null));
      }
    });
  });
}

describe('DBML export', () => {
  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = dbml.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual([
      'architecture.dbml',
      'orders/orders-data.dbml',
    ]);
    await expectGolden('platform/dbml', result);
    expect(expectReadBack(model, result)).toBe(2);
  });

  it('exports every construct, and reports what DBML cannot hold', async () => {
    const model = await loadConstructs();
    const result = dbml.export(model);
    await expectGolden('dbml', result);
    expect(result.files.map((file) => file.path)).toEqual([
      'architecture.dbml',
      'archive.dbml',
      'empty-store.dbml',
      'legacy/old-db.dbml',
      'shop-db-expected.dbml',
      'shop-db-production.dbml',
      'shop-db.dbml',
    ]);
    expect(messages(result)).toEqual([
      'export-left-out: a DBML file holds one data store, and table "orders" is in another one',
      'export-left-out: DBML has no place for "description" of a diagram view; it is left out',
      'export-left-out: DBML needs at least one column in a table',
      'export-left-out: DBML allows one relation between the same columns',
      'export-left-out: a DBML file holds one data store, and table "archived-orders" is in another one',
      'export-left-out: DBML allows one lineage edge between the same ends; edges that an earlier step has are left out',
      'export-left-out: the DBML file has no table "empty", so the diagram view leaves it out',
      'export-left-out: DBML needs at least one column in a table',
      'export-left-out: the snapshot does not give table "labels", so the DBML file leaves this out',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/tables/archived-orders/relations/0',
      '/views/archive-view/description',
      '/tables/empty',
      '/tables/order-lines/relations/1',
      '/tables/daily-sales/lineage/1/from/2',
      '/tables/daily-sales/lineage/1',
      '/views/sales-view/include/tables/2',
      '/dataSnapshots/shop-db-production/tables/3',
      '/dataSnapshots/shop-db-production/tables/1/relations/1',
    ]);
    expect(expectReadBack(model, result, ['empty'])).toBe(12);
  });

  it('writes the members of stores and tables without a DBML place as front matter and properties', async () => {
    const result = dbml.export(await loadConstructs());
    const db = parse(result.files.find((file) => file.path === 'shop-db.dbml')!.content);
    expect(values(db['database'])[0]!['frontMatter']).toEqual({
      aliases: 'shopdb',
      empty: '',
      encrypted: 'true',
      kind: 'relational',
      lifecycle: 'active',
      links: '[{"title":"Console","url":"https://db.example.com/shop"}]',
      owner: 'data-team',
      padded: ' spaced ',
      provider: 'api',
      quoted: "'single'",
      region: 'eu-west-1',
      replicas: '2',
      summary: 'The main store.',
      tags: 'orders, pii',
      'x-example': '{"reviewed":true}',
    });
    const orders = values(db['tables']).find((table) => table['name'] === 'orders')!;
    const metadata = (item: Json): Json =>
      Object.fromEntries(
        Object.entries(item['metadata']).map(([key, value]) => [key, (value as Json)['value']]),
      );
    expect(metadata(orders)).toEqual({
      _1st_party: true,
      aliases: 'purchases',
      data_class: 'internal',
      kind: 'table',
      lifecycle: 'active',
      links: '[{"url":"https://docs.example.com/orders"}]',
      owner: 'data-team',
      rows: 120000,
      summary: 'Orders',
      tags: 'core, finance',
      x_review: '{"by":"data-team"}',
    });
    const code = values(db['fields']).find((field) => field['name'] === 'code')!;
    expect(metadata(code)).toEqual({ masking: 'none', pii: false, x_source: 'erp' });
    const ref = values(db['refs']).find((item) => item['name'] === 'lines_order_fk')!;
    expect([ref['onDelete'], ref['onUpdate'], ref['note'], ref['color'], metadata(ref)]).toEqual([
      'cascade',
      'no action',
      'The order of the line.',
      '#79ad51',
      { enforced: true, owner_team: 'data', tags: 'critical' },
    ]);
    const dep = values(db['deps']).find((item) => item['name'] === 'daily_rollup')!;
    expect([dep['note'], dep['color'], metadata(dep)]).toEqual([
      'Counted each night.',
      '#123456',
      { schedule: 'nightly', tags: 'nightly' },
    ]);
    const group = values(db['tableGroups']).find((item) => item['name'] === 'Sales')!;
    expect([group['note'], group['color'], metadata(group)]).toEqual([
      'What customers buy: "orders" and their lines.',
      '#3498db',
      { kind: 'subdomain', owner: 'data-team', sla_hours: 24, tags: 'core' },
    ]);
  });

  it('writes the notes of data views as sticky notes, and data views as diagram views', async () => {
    const result = dbml.export(await loadConstructs());
    const content = result.files.find((file) => file.path === 'shop-db.dbml')!.content;
    const db = parse(content);
    const metadata = (item: Json): Json =>
      Object.fromEntries(
        Object.entries(item['metadata']).map(([key, value]) => [key, (value as Json)['value']]),
      );
    expect(
      values(db['notes']).map((note) => [
        note['name'],
        note['content'],
        note['color'],
        metadata(note),
      ]),
    ).toEqual([
      [
        'reminder',
        "Check the 'orders' index.\nTwice.",
        '#f4d03f',
        { author: 'docs', tags: 'sticky' },
      ],
      ['floating', 'Plain text.', 'none', { tags: 'floating' }],
    ]);
    // A category of all items is an empty list, one that the view does not show is null.
    const views = (Parser.parse(content, 'dbmlv2') as unknown as Json)['diagramViews'] as Json[];
    const all = { tables: [], stickyNotes: [], tableGroups: [], schemas: [] };
    expect(views.map((item) => [item['name'], item['visibleEntities']])).toEqual([
      ['everything', all],
      ['nothing', { tables: null, stickyNotes: null, tableGroups: null, schemas: null }],
      [
        'sales_view',
        {
          tables: [
            { name: 'orders', schemaName: 'shop' },
            { name: 'order lines', schemaName: 'shop' },
          ],
          stickyNotes: [{ name: 'reminder' }],
          tableGroups: [{ name: 'Sales' }],
          schemas: [{ name: 'shop' }],
        },
      ],
      ['Overview', all],
    ]);
    // The data views of other stores are in their files.
    const archive = result.files.find((file) => file.path === 'archive.dbml')!.content;
    expect((Parser.parse(archive, 'dbmlv2') as unknown as Json)['diagramViews']).toHaveLength(1);
  });

  it('writes an architecture file with the elements, groups and links of the model', async () => {
    const model = await loadModel(
      join(repository, 'packages/export/test/fixtures/dbml/architecture/oecm.yaml'),
    );
    expect(model.diagnostics).toEqual([]);
    const result = dbml.export(model);
    await expectGolden('dbml/architecture', result);
    expect(messages(result)).toEqual([
      'export-left-out: DBML draws a dashed border or a solid one; "dotted" is left out',
      'export-left-out: DBML reads the property "type" as its setting "type"; "type" is left out',
      'export-left-out: DBML has no role "Spaceship"; the element is a Service',
      'export-left-out: DBML has no background "none" for groups; it is left out',
      'export-left-out: a system with components or systems in it is a DBML group, which has no role; it is left out',
      'export-left-out: a DBML link joins two different elements or groups; it is left out',
      'export-left-out: DBML links the same two ends once; the link has the label and protocol of this one, and leaves out its other members',
      'export-left-out: DBML draws a dashed line or a solid one; "dotted" is left out',
    ]);
    expect(result.files.map((file) => file.path)).toEqual([
      'architecture.dbml',
      'orders-db.dbml',
      'search.dbml',
    ]);
    const db = parse(result.files[0]!.content);
    const metadata = (item: Json): Json =>
      Object.fromEntries(
        Object.entries(item['metadata']).map(([key, value]) => [key, (value as Json)['value']]),
      );
    const nodes = new Map(values(db['nodes']).map((node) => [node['alias'] ?? node['name'], node]));
    const groups = new Map(values(db['groups']).map((group) => [group['alias'], group]));
    expect(
      [...nodes].map(([alias, node]) => [alias, node['name'], node['role'], node['type']]),
    ).toEqual([
      ['ops', 'Operations', 'Team', null],
      ['partner', 'Partner', 'Team', null],
      ['shopper', 'Shopper', 'User', null],
      ['payments', 'Payments provider', 'Gateway', 'stripe'],
      ['api', 'Orders API', 'Service', 'nodejs'],
      ['node_1', 'Node 1', 'Server', null],
      ['node_2', 'Node 2', 'Server', null],
      ['odd', 'Odd', 'Service', null],
      ['queue_', 'Order queue', 'Queue', null],
      ['shop_mcp', 'Shop MCP', 'MCP', null],
      ['web', 'Web shop', 'Browser', null],
      ['worker', 'worker', 'Function', null],
      ['orders_db', 'Orders database', 'Database', 'postgres'],
      ['search_', 'Search index', 'Search', null],
    ]);
    const web = nodes.get('web')!;
    expect([web['icon'], web['settings']['color'], web['settings']['style']]).toEqual([
      'https://example.com/web.png',
      '#336791',
      'dashed',
    ]);
    const api = nodes.get('api')!;
    expect([api['note'], metadata(api)]).toEqual([
      'Takes orders.',
      { kind: 'service', technologies: '[{"name":"Node.js","version":"22"}]' },
    ]);
    expect(metadata(nodes.get('shop_mcp')!)).toEqual({ kind: 'mcp-server', parent: 'api' });
    // Systems with components or systems in them are groups, nested as the systems are.
    const children = (group: Json): string[] =>
      group['childIds'].map((childId: number, index: number) =>
        group['childTypes'][index] === 'group'
          ? db['groups'][childId]['alias']
          : (db['nodes'][childId]['alias'] ?? db['nodes'][childId]['name']),
      );
    expect([...groups].map(([alias, group]) => [alias, group['name'], children(group)])).toEqual([
      ['platform', 'Platform', ['node_1', 'node_2']],
      ['shop_core', 'Shop core', ['api', 'worker']],
      ['shop', 'Shop', ['web', 'shop_core']],
    ]);
    expect(groups.get('platform')!['settings']).toEqual({ color: '#2e7d32', stacked: true });
    const shop = groups.get('shop')!;
    expect([shop['settings'], shop['note'], metadata(shop)]).toEqual([
      { color: '#eeeeee', style: 'dashed', label: 'bottom' },
      'The online shop.',
      { tags: 'boundary', tier: 'gold' },
    ]);
    // One link for each pair of ends; an interaction to an interface ends at its provider.
    const end = (id: number, type: string): string =>
      type === 'group'
        ? db['groups'][id]['alias']
        : (db['nodes'][id]['alias'] ?? db['nodes'][id]['name']);
    expect(
      values(db['links']).map((link) => [
        end(link['fromId'], link['fromType']),
        link['op'],
        end(link['toId'], link['toType']),
        link['settings'],
      ]),
    ).toEqual([
      ['queue_', '<>', 'worker', { label: 'acknowledges; consumes' }],
      ['shopper', '>', 'web', { label: 'browses', proto: 'https' }],
      [
        'web',
        '>',
        'api',
        {
          label: 'Places orders',
          proto: 'https',
          host: 'api.example.com',
          color: '#f38020',
          style: 'dashed',
          interaction_style: 'synchronous',
          tags: 'critical',
        },
      ],
      ['api', '>', 'queue_', { label: 'enqueues', pattern: 'point-to-point', tags: 'async' }],
      ['api', '>', 'payments', { label: 'pays', proto: 'https' }],
      ['ops', '>', 'platform', { label: 'watches' }],
      ['api', '-', 'orders_db', { label: 'reads' }],
      ['partner', '-', 'shop', { label: 'uses', color: '#000000', tags: 'contract' }],
      ['search_', '-', 'orders_db', { label: 'mirrors', type: 'copies' }],
    ]);
  });

  it('writes cardinality and optional ends as DBML reads them', async () => {
    const result = dbml.export(await loadConstructs());
    const db = parse(result.files.find((file) => file.path === 'shop-db.dbml')!.content);
    const ends = values(db['refs']).map((ref) =>
      ref['endpointIds']
        .map((endpointId: number) => db['endpoints'][endpointId])
        .map((end: Json) => `${end['tableName']}.${end['fieldNames'].join('+')} ${end['relation']}`)
        .join(' / '),
    );
    expect(ends).toEqual([
      // one-to-one, optional target: the referring end is the second one
      'orders.id 0..1 / invoices.order_id 1',
      // composite ends
      'invoices.order_id+line * / order lines.order_id+line 1',
      // many-to-many, both ends optional
      'invoices.label_id 0..* / note.label 0..*',
      'order lines.order_id * / orders.id 1',
      // many-to-one, optional source
      'stock-items.parent_id 0..* / stock-items.id 1',
      // one-to-many
      'stock-items.warehouse 1 / stock-items.sku *',
    ]);
  });

  it('writes the background of table styles as the header colour', async () => {
    const model = await modelOf(`dataStores: { s: { kind: postgresql } }
tables:
  a: { store: s, tags: [core], columns: [{ name: id, type: int }] }
  b: { store: s, columns: [{ name: id, type: int }] }
styles:
  core: { target: element, tag: core, background: '#112233' }
  core-later: { target: element, tag: core, background: '#445566' }
  lines: { target: relationship, tag: core, color: '#000000' }
`);
    const result = dbml.export(model);
    expect(messages(result)).toEqual([]);
    const tables = values(parse(result.files[0]!.content)['tables']);
    expect(tables.map((table) => [table['name'], table['headerColor']])).toEqual([
      ['a', '#445566'],
      ['b', undefined],
    ]);
  });

  it('writes the same bytes for the same model', async () => {
    const contents = (result: ExportResult): string[] => result.files.map((file) => file.content);
    expect(contents(dbml.export(await loadExample()))).toEqual(
      contents(dbml.export(await loadExample())),
    );
    expect(contents(dbml.export(await loadConstructs()))).toEqual(
      contents(dbml.export(await loadConstructs())),
    );
  });

  it('quotes names and escapes strings so that DBML reads them unchanged', async () => {
    const model = await modelOf(`dataStores:
  s: { name: 'Say "hi"', description: "Tab\\there, back\\\\slash, quote ' and\\u0001control" }
tables:
  t:
    store: s
    schema: my schema
    name: 'a "quoted" \\ name'
    columns:
      - { name: "line\\nbreak", type: 'character varying(10)', description: "it's" }
      - { name: table, type: 'my "type"' }
      - { name: ok_name, type: note }
    records: { rows: [{ ok_name: "x'y\\\\z" }] }
`);
    const result = dbml.export(model);
    expect(messages(result)).toEqual([]);
    expect(expectReadBack(model, result)).toBe(1);
    expect(result.files[0]!.content).toContain('Table "my schema"."a \\"quoted\\" \\\\ name" {');
  });

  it('reports names and values that DBML cannot hold', async () => {
    const model = await modelOf(`domains:
  a: { name: Same }
  b: { name: Same }
dataStores:
  s:
    properties: { 'key: colon': x, diagram_type: arch, multi: "a\\nb", ' padded': x }
    enums:
      - { name: e, values: [{ name: x }] }
      - { name: e, schema: public, values: [{ name: y }] }
tables:
  t:
    store: s
    domain: a
    properties: { note: x, a-b: 1, a_b: 2 }
    columns:
      - { name: c, type: int, defaultExpression: 'x \` y', checks: [{ expression: '\`', name: n }] }
    indexes: [{ columns: [{ expression: 'f(\`)' }] }]
    records: { rows: [{ c: { expression: '\`' } }] }
  u: { store: s, domain: b, schema: public, name: t, columns: [{ name: c, type: int }] }
  v:
    store: s
    domain: b
    columns: [{ name: c, type: int, properties: { ref: x } }]
    relations: [{ columns: [c], table: t, targetColumns: [c], properties: { inactive: true } }]
`);
    const result = dbml.export(model);
    expect(messages(result)).toEqual([
      'export-left-out: DBML front matter cannot have the key " padded"; it is left out',
      'export-left-out: DBML reads the front matter key "diagram_type" as the kind of the file; it is left out',
      'export-left-out: DBML front matter cannot have the key "key: colon"; it is left out',
      'export-left-out: DBML front matter values are single lines; "multi" is left out',
      'export-invalid-name: DBML reads enum "e" as "public.e", which another enum of the data store also is',
      'export-invalid-name: DBML reads table "t" as "public.t", which table "t" also is',
      'export-left-out: "a_b" and "a-b" become the same DBML property "a_b"; "a_b" is left out',
      'export-left-out: DBML reads the property "note" as its setting "note"; "note" is left out',
      'export-left-out: DBML cannot write an expression with a backtick; it is left out',
      'export-left-out: DBML cannot write an expression with a backtick; it is left out',
      'export-left-out: DBML cannot write an expression with a backtick; it is left out',
      'export-left-out: DBML cannot write an expression with a backtick; it is left out',
      'export-left-out: DBML reads the property "ref" as its setting "ref"; "ref" is left out',
      'export-left-out: DBML reads the property "inactive" as its setting "inactive"; "inactive" is left out',
      'export-left-out: DBML names a table group by the name of its domain, and domain "a" also has the name "Same"; the tables are left ungrouped',
    ]);
    // Only the names that DBML reads as the same are errors; what is left out is a warning.
    const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    expect(errors.map((diagnostic) => diagnostic.code)).toEqual([
      'export-invalid-name',
      'export-invalid-name',
    ]);
    // What is left is still DBML.
    expect(() => parse(result.files[0]!.content)).not.toThrow();
  });

  it('gives no files for a model without data stores or elements', async () => {
    const result = dbml.export(await modelOf('domains: { d: {} }\n'));
    expect(result).toEqual({ files: [], diagnostics: [] });
  });
});
