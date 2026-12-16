import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { elasticsearch, type ExportResult } from '../src/index.ts';
import { FIELD_TYPES, isElasticsearch } from '../src/elasticsearch.ts';
import { expectGolden, loadExample, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/elasticsearch/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

const ELASTICSEARCH = process.env['OECM_ELASTICSEARCH_URL'];
/** A Kibana of that Elasticsearch, such as http://localhost:5601. */
const KIBANA = process.env['OECM_KIBANA_URL'];

/** A request of a Console file: its method, path and the lines of its body. */
interface Request {
  method: string;
  path: string;
  body: string[];
}

/**
 * The requests of a file in the syntax of the Console of Kibana Dev Tools: a line with the method
 * and path starts each, the lines up to the next empty line are its body; `#` starts a comment.
 */
function parseConsole(content: string): Request[] {
  const requests: Request[] = [];
  let current: Request | undefined;
  for (const line of content.split('\n')) {
    if (line === '') {
      current = undefined;
      continue;
    }
    const start = /^(GET|PUT|POST|DELETE|HEAD) (\/\S*)$/.exec(line);
    if (current === undefined) {
      if (line.startsWith('#')) continue;
      expect(start, line).not.toBeNull();
      current = { method: start![1]!, path: start![2]!, body: [] };
      requests.push(current);
    } else {
      expect(start, line).toBeNull();
      current.body.push(line);
    }
  }
  return requests;
}

async function send(method: string, path: string, body?: string): Promise<Json> {
  const response = await fetch(new URL(path, ELASTICSEARCH), {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/x-ndjson' },
    body,
  });
  const answer = (await response.json()) as Json;
  expect(response.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
  return answer;
}

/** What an index holds, as Elasticsearch reads it back. */
interface Index {
  mappings: Json;
  count: number;
  documents: Json[];
}

/**
 * Runs the requests of a file, with each index name prefixed so that the test has indexes of its
 * own, and reads back the indexes by the name the file gives; deletes them afterwards.
 */
async function runRequests(content: string): Promise<Map<string, Index>> {
  const prefix = `oecm-test-${process.pid}-${Date.now()}-`;
  const names = new Set<string>();
  try {
    for (const request of parseConsole(content)) {
      const [, index, rest] = /^\/([^/]+)(.*)$/.exec(request.path)!;
      names.add(decodeURIComponent(index!));
      const bulk = rest === '/_bulk';
      const answer = await send(
        request.method,
        `/${prefix}${index}${rest}${bulk ? '?refresh=true' : ''}`,
        bulk ? `${request.body.join('\n')}\n` : request.body.join('\n'),
      );
      if (bulk) expect(answer['errors'], JSON.stringify(answer)).toBe(false);
    }
    const found = new Map<string, Index>();
    for (const name of names) {
      const index = encodeURIComponent(prefix + name);
      const mapping = await send('GET', `/${index}/_mapping`);
      const { count } = await send('GET', `/${index}/_count`);
      const search = await send('GET', `/${index}/_search?size=100&sort=_doc`);
      found.set(name, {
        mappings: mapping[prefix + name]['mappings'],
        count,
        documents: search['hits']['hits'],
      });
    }
    return found;
  } finally {
    for (const name of names) {
      await fetch(new URL(`/${encodeURIComponent(prefix + name)}`, ELASTICSEARCH), {
        method: 'DELETE',
      });
    }
  }
}

/** The tables of a file, as the model gives them: those of the store, or the snapshot's. */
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

/**
 * The mapping and `_meta` that Elasticsearch should hold for a table, as the coverage matrix gives
 * them: fields by their types, arrays by their items, objects and nested fields with properties,
 * enums as keywords, texts in `_meta`; and no field for what the exporter reports.
 */
function expected(table: Json, enums: Json[]): Json {
  const fields: Json = {};
  const used: Json = {};
  const describe = (value: Json, path: string): void => {
    const described: Json = {};
    if (value['title'] !== undefined) described['title'] = value['title'];
    if (value['description'] !== undefined) described['description'] = value['description'];
    if (Object.keys(described).length > 0) fields[path] = { ...fields[path], ...described };
  };
  const mapping = (value: Json, path: string): Json | undefined => {
    describe(value, path);
    const type = value['type'];
    if (type === 'array') {
      return value['items'] === undefined ? undefined : mapping(value['items'], `${path}[]`);
    }
    const found = enums.find((item) => item['name'] === type);
    if (found !== undefined) {
      used[found['name']] = {
        ...(found['description'] === undefined ? {} : { description: found['description'] }),
        values: found['values'].map((entry: Json) => ({
          name: entry['name'],
          ...(entry['description'] === undefined ? {} : { description: entry['description'] }),
        })),
      };
      fields[path] = { ...fields[path], enum: found['name'] };
      return { type: 'keyword' };
    }
    if ((type === 'object' || type === 'nested') && value['fields'] !== undefined) {
      const properties = object(value['fields'], path);
      return type === 'object' ? { properties } : { type, properties };
    }
    return FIELD_TYPES.has(type) ? { type } : undefined;
  };
  const object = (columns: Json[], path: string): Json => {
    const properties: Json = {};
    for (const column of columns) {
      const name: string = column['name'];
      const at = path === '' ? name : `${path}.${name}`;
      if (path === '' && name === '_id') {
        describe(column, name);
        continue;
      }
      if (name.includes('.') || (path === '' && name.startsWith('_'))) continue;
      const found = mapping(column, at);
      if (found !== undefined) properties[name] = found;
    }
    return properties;
  };
  const properties = table['columns'] === undefined ? undefined : object(table['columns'], '');
  const meta: Json = {};
  if (table['title'] !== undefined) meta['title'] = table['title'];
  const description = table['description'] ?? table['summary'];
  if (description !== undefined) meta['description'] = description;
  if (Object.keys(fields).length > 0) meta['fields'] = fields;
  if (Object.keys(used).length > 0) meta['enums'] = used;
  return {
    ...(Object.keys(meta).length === 0 ? {} : { _meta: meta }),
    ...(properties === undefined || Object.keys(properties).length === 0 ? {} : { properties }),
  };
}

/**
 * A mapping as the model gives it: the server adds the defaults of parameters to some fields,
 * such as the analyzer of a completion field, which the model does not have.
 */
function written(mappings: Json): Json {
  const fields = (properties: Json): Json =>
    Object.fromEntries(
      Object.entries(properties).map(([name, field]) => [
        name,
        {
          ...(field['type'] === undefined ? {} : { type: field['type'] }),
          ...(field['properties'] === undefined ? {} : { properties: fields(field['properties']) }),
        },
      ]),
    );
  return {
    ...(mappings['_meta'] === undefined ? {} : { _meta: mappings['_meta'] }),
    ...(mappings['properties'] === undefined ? {} : { properties: fields(mappings['properties']) }),
  };
}

/**
 * Runs every file and checks that the server holds what the model gives: the indexes, their
 * mappings and `_meta`, and their documents. Tables in `leftOut` are not expected.
 */
async function expectServer(
  model: ModelResult,
  result: ExportResult,
  leftOut: string[],
): Promise<number> {
  const normalized = model.normalized as Json;
  let checked = 0;
  for (const file of result.files) {
    const fileId = file.path.replace(/\.elasticsearch\.txt$/, '');
    const snapshot = normalized['dataSnapshots']?.[fileId] as Json | undefined;
    const enums = ((snapshot ?? normalized['dataStores'][fileId])['enums'] ?? []) as Json[];
    const tables = tablesOf(model, fileId).filter(([id]) => !leftOut.includes(id));
    const indexes = await runRequests(file.content);
    const nameOf = (id: string, table: Json): string =>
      table['name'] ?? id.slice(id.indexOf('/') + 1);
    expect([...indexes.keys()].sort(), file.path).toEqual(
      tables.map(([id, table]) => nameOf(id, table)).sort(),
    );
    for (const [id, table] of tables) {
      const index = indexes.get(nameOf(id, table))!;
      const where = `${file.path}: ${id}`;
      expect(written(index.mappings), where).toEqual(expected(table, enums));
      const records = table['records'] as Json | undefined;
      const rows: Json[] =
        records === undefined || records['example'] === true ? [] : records['rows'];
      expect(index.count, where).toBe(rows.length);
      rows.forEach((row, position) => {
        const document = index.documents[position]!;
        const values = Object.fromEntries(
          Object.entries(row).filter(
            ([name, value]) => name !== '_id' && (value as Json)?.['expression'] === undefined,
          ),
        );
        expect(document['_source'], where).toEqual(values);
        if (row['_id'] !== undefined) expect(document['_id'], where).toBe(row['_id']);
      });
      checked++;
    }
  }
  return checked;
}

describe('Elasticsearch export', () => {
  it('writes nothing for the example, which has no search stores', async () => {
    const result = elasticsearch.export(await loadExample());
    expect(result.files).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it('exports every construct, and reports what Elasticsearch cannot hold', async () => {
    const model = await loadConstructs();
    const result = elasticsearch.export(model);
    await expectGolden('elasticsearch', result);
    expect(result.files.map((file) => file.path)).toEqual([
      'logs.elasticsearch.txt',
      'shop-search-captured.elasticsearch.txt',
      'shop-search.elasticsearch.txt',
    ]);
    for (const file of result.files) parseConsole(file.content);
    expect(
      result.diagnostics.map(
        (diagnostic) => `${diagnostic.path} ${diagnostic.code}: ${diagnostic.message}`,
      ),
    ).toEqual([
      '/dataStores/solr/engine export-left-out: A search store of Apache Solr 9 is not one of Elasticsearch',
      '/tables/bad-name/name export-invalid-name: Elasticsearch cannot name an index "Bad-Name": it has capital letters',
      '/tables/customers/schema export-changed: Elasticsearch has no schemas of indexes; the index is named without one',
      '/tables/order-summary/kind export-changed: Elasticsearch has no view without its query, which the model does not give; it is written as an index',
      '/tables/orders/columns/1/nullable export-left-out: Elasticsearch has no fields that a document must have',
      '/tables/orders/columns/3/checks/0 export-left-out: Elasticsearch has no keys or constraints; every document has its own _id',
      '/tables/orders/columns/3/default export-left-out: Elasticsearch stores the documents as they are sent, with no defaults',
      '/tables/orders/columns/5/fields/1/unique export-left-out: Elasticsearch has no keys or constraints; every document has its own _id',
      '/tables/orders/columns/9 export-left-out: Elasticsearch has no field type "varchar(20)"; it maps the field from the documents',
      '/tables/orders/columns/10 export-left-out: Elasticsearch needs the scaling_factor of a field of type "scaled_float", which the model does not give; it maps the field from the documents',
      '/tables/orders/columns/11 export-left-out: Elasticsearch has no arrays of their own, and the items have no type',
      '/tables/orders/columns/12/name export-invalid-name: Elasticsearch cannot name a field "a.b": a "." makes it a field of an object',
      '/tables/orders/columns/13/name export-invalid-name: Elasticsearch cannot name a field "_source": it is a metadata field of each document',
      '/tables/orders/columns/14/fields export-left-out: Elasticsearch has fields only of objects and nested fields, not of "keyword"',
      '/tables/orders/columns/15/defaultExpression export-left-out: Elasticsearch stores the documents as they are sent, with no defaults',
      '/tables/orders/columns/16/items export-left-out: Elasticsearch has items only of arrays',
      '/tables/orders/primaryKey export-left-out: Elasticsearch has no keys or constraints; every document has its own _id',
      '/tables/orders/uniqueKeys/0 export-left-out: Elasticsearch has no keys or constraints; every document has its own _id',
      '/tables/orders/checks/0 export-left-out: Elasticsearch has no keys or constraints; every document has its own _id',
      '/tables/orders/indexes/0 export-left-out: Elasticsearch indexes every field, and has no indexes of its own',
      '/tables/orders/records/rows/0/created/expression export-left-out: Elasticsearch documents hold values, not the expressions of the model',
      '/dataStores/shop-search/enums/1 export-left-out: Elasticsearch has enums only as the values of fields, and no field has enum "unused"',
    ]);
  });

  it('writes the same bytes for the same model', async () => {
    const first = elasticsearch.export(await loadConstructs());
    expect(elasticsearch.export(await loadConstructs()).files).toEqual(first.files);
  });

  it('takes the stores of Elasticsearch and of OpenSearch', async () => {
    expect(isElasticsearch({ engine: 'Elasticsearch 8.17' })).toBe(true);
    expect(isElasticsearch({ engine: 'OpenSearch 2' })).toBe(true);
    expect(isElasticsearch({ kind: 'search' })).toBe(true);
    expect(isElasticsearch({ kind: 'search', engine: 'Apache Solr' })).toBe(false);
    expect(isElasticsearch({ kind: 'document' })).toBe(false);
    const result = elasticsearch.export(await modelOf('dataStores:\n  db: { kind: relational }\n'));
    expect(result.files).toEqual([]);
  });

  it('writes strings as JSON on one line, which no text can end', async () => {
    const result = elasticsearch.export(
      await modelOf(`dataStores:
  s:
    kind: search
    description: "Ends here\\u2028DELETE /orders"
tables:
  t:
    store: s
    name: 'x/../_all'
  u:
    store: s
    columns: [{ name: a, type: keyword }]
    records:
      rows: [{ a: "one\\n\\nDELETE /orders\\n" }]
`),
    );
    const content = result.files[0]!.content;
    expect(content).toContain('# Ends here\n# DELETE /orders');
    expect(content).not.toContain('PUT /x');
    expect(content).toContain('{"a":"one\\n\\nDELETE /orders\\n"}');
    expect(content).not.toMatch(/\u2028/);
    expect(parseConsole(content).map((request) => request.path)).toEqual(['/u', '/u/_bulk']);
  });

  // The requests go through the Console of Kibana Dev Tools; a data view of each index shows its
  // fields in Discover.
  describe.skipIf(KIBANA === undefined)('in Kibana', { timeout: 60_000 }, () => {
    it('runs the requests in the Console, and Discover shows every field and document', async () => {
      const kibana = async (method: string, path: string, body?: string): Promise<Json> => {
        const response = await fetch(new URL(path, KIBANA), {
          method,
          headers: { 'kbn-xsrf': 'oecm', 'content-type': 'application/json' },
          body,
        });
        const answer = (await response.json()) as Json;
        expect(response.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
        return answer;
      };
      const consoleRequest = (method: string, path: string, body?: string): Promise<Json> =>
        kibana(
          'POST',
          `/api/console/proxy?path=${encodeURIComponent(path)}&method=${method}`,
          body,
        );
      const prefix = `oecm-kibana-${process.pid}-${Date.now()}-`;
      let checked = 0;
      for (const file of elasticsearch.export(await loadConstructs()).files) {
        const names = new Set<string>();
        const views: string[] = [];
        try {
          for (const request of parseConsole(file.content)) {
            const [, index, rest] = /^\/([^/]+)(.*)$/.exec(request.path)!;
            names.add(decodeURIComponent(index!));
            const bulk = rest === '/_bulk';
            const answer = await consoleRequest(
              request.method,
              `/${prefix}${index}${rest}${bulk ? '?refresh=true' : ''}`,
              bulk ? `${request.body.join('\n')}\n` : request.body.join('\n'),
            );
            if (bulk) expect(answer['errors'], JSON.stringify(answer)).toBe(false);
          }
          for (const name of names) {
            const index = prefix + name;
            const mapping = await consoleRequest('GET', `/${encodeURIComponent(index)}/_mapping`);
            const created = await kibana(
              'POST',
              '/api/data_views/data_view',
              JSON.stringify({ data_view: { title: index, name: index } }),
            );
            views.push(created['data_view']['id']);
            const shown = Object.keys(created['data_view']['fields']);
            const lacking = leaves(mapping[index]['mappings']).filter((f) => !shown.includes(f));
            expect(lacking, `${file.path}: ${name}`).toEqual([]);
            const { count } = await consoleRequest('GET', `/${encodeURIComponent(index)}/_count`);
            const search = await kibana(
              'POST',
              '/internal/search/es',
              JSON.stringify({ params: { index, body: { size: 0, track_total_hits: true } } }),
            );
            // Kibana gives the total as a number, as Elasticsearch did before version 7.
            const total = search['rawResponse']['hits']['total'];
            expect(typeof total === 'number' ? total : total['value'], name).toBe(count);
            checked++;
          }
        } finally {
          for (const view of views) {
            await fetch(new URL(`/api/data_views/data_view/${view}`, KIBANA), {
              method: 'DELETE',
              headers: { 'kbn-xsrf': 'oecm' },
            });
          }
          for (const name of names) {
            await consoleRequest('DELETE', `/${encodeURIComponent(prefix + name)}`);
          }
        }
      }
      expect(checked).toBeGreaterThan(0);
    });
  });

  describe.skipIf(ELASTICSEARCH === undefined)('on Elasticsearch', { timeout: 60_000 }, () => {
    it('runs the requests, and the server holds what the model gives', async () => {
      const model = await loadConstructs();
      const result = elasticsearch.export(model);
      expect(await expectServer(model, result, ['bad-name'])).toBe(10);
    });
  });
});

/**
 * The fields of a mapping that Discover lists: the leaves, by their paths, with their multi-fields;
 * an object that is not indexed has none.
 */
function leaves(mapping: Json, prefix = ''): string[] {
  const out: string[] = [];
  for (const [name, field] of Object.entries((mapping['properties'] ?? {}) as Json)) {
    const path = `${prefix}${name}`;
    if (field['properties'] !== undefined) {
      if (field['enabled'] !== false) out.push(...leaves(field, `${path}.`));
    } else if (field['type'] !== 'object' && field['type'] !== 'nested') {
      out.push(path);
      for (const sub of Object.keys(field['fields'] ?? {})) out.push(`${path}.${sub}`);
    }
  }
  return out;
}
