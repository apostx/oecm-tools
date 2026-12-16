import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { openlineage } from '../src/index.ts';
import { expectGolden, loadExample, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A Marquez server, such as http://localhost:5000, which loads the events and draws the lineage. */
const MARQUEZ = process.env['OECM_MARQUEZ_URL'];

async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/openlineage/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

const schemas = join(repository, 'packages/export/test/parsers/openlineage');
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
for (const file of readdirSync(schemas).filter((name) => name.endsWith('.json'))) {
  ajv.addSchema(JSON.parse(readFileSync(join(schemas, file), 'utf8')));
}

/** The definition of each facet, by the key that OpenLineage gives it in `facets`. */
const FACET_KEYS = new Map<string, Set<string>>();
for (const file of readdirSync(schemas).filter((name) => name.endsWith('Facet.json'))) {
  const schema = JSON.parse(readFileSync(join(schemas, file), 'utf8')) as Json;
  for (const [key, value] of Object.entries(schema['properties'] ?? {}) as Array<[string, Json]>) {
    FACET_KEYS.set(
      key,
      new Set([...(FACET_KEYS.get(key) ?? []), `${schema['$id']}${value['$ref']}`]),
    );
  }
}

/**
 * Validates an event, and each of its facets, with the schemas of OpenLineage; each facet is
 * under the key that OpenLineage gives it.
 */
function expectValid(event: Json): void {
  const check = (uri: string, value: unknown): void => {
    const validate = ajv.getSchema(uri);
    expect(validate, uri).toBeDefined();
    expect(validate!(value), `${uri}: ${JSON.stringify(validate!.errors)}`).toBe(true);
  };
  check(event['schemaURL'], event);
  const facets = (owner: Json | undefined): void => {
    for (const [key, value] of Object.entries(owner?.['facets'] ?? {}) as Array<[string, Json]>) {
      expect([...(FACET_KEYS.get(key) ?? [])], key).toContain(value['_schemaURL']);
      check(value['_schemaURL'], value);
    }
  };
  facets(event['dataset']);
  facets(event['job']);
  for (const dataset of [...(event['inputs'] ?? []), ...(event['outputs'] ?? [])]) {
    facets(dataset);
  }
}

const datasetKey = (dataset: Json): string => `${dataset['namespace']} ${dataset['name']}`;

/** The dataset of a table, as the coverage matrix gives it. */
function tableDataset(model: Json, id: string): string {
  const table = model['tables'][id];
  const name = table['name'] ?? id.slice(id.lastIndexOf('/') + 1);
  return `${table['store']} ${table['schema'] === undefined ? name : `${table['schema']}.${name}`}`;
}

/**
 * Reads the events back into the lineage that they hold and checks it against the model: the
 * datasets of stores and tables with their schemas, the jobs of derivations with their inputs and
 * the lineage of columns, and the jobs of what reads and writes data.
 */
function expectLineage(result: ModelResult, events: Json[]): void {
  const model = result.normalized as Json;
  const datasets = new Map(
    events
      .filter((event) => event['dataset'])
      .map((event) => [datasetKey(event['dataset']), event['dataset']]),
  );
  const jobs = new Map(
    events.filter((event) => event['job']).map((event) => [event['job']['name'], event]),
  );
  const tables = Object.entries(model['tables'] ?? {}) as Array<[string, Json]>;
  const stores = Object.keys(model['dataStores'] ?? {});
  expect(datasets.size).toBe(tables.length + stores.length);
  const fieldOf = (value: Json, name: string): Json => ({
    name,
    type: value['type'],
    ...(value['description'] === undefined ? {} : { description: value['description'] }),
    ...((value['fields'] ?? []).length > 0 || value['items'] !== undefined
      ? {
          fields: [
            ...(value['fields'] ?? []).map((inner: Json) => fieldOf(inner, inner['name'])),
            ...(value['items'] === undefined ? [] : [fieldOf(value['items'], '_element')]),
          ],
        }
      : {}),
  });
  for (const [id, table] of tables) {
    const dataset = datasets.get(tableDataset(model, id))!;
    expect(dataset, id).toBeDefined();
    expect(dataset['facets']['documentation']?.['description'], id).toBe(
      table['description'] ?? table['summary'],
    );
    expect(dataset['facets']['schema']?.['fields'], id).toEqual(
      table['columns']?.map((column: Json) => fieldOf(column, column['name'])),
    );
    expect(
      dataset['facets']['tags']?.['tags'].map((tag: Json) => tag['key']),
      id,
    ).toEqual(table['tags']);
    (table['lineage'] ?? []).forEach((derivation: Json, index: number) => {
      const job = jobs.get(`${id}/lineage/${derivation['name'] ?? index + 1}`)!;
      expect(job, id).toBeDefined();
      expect(job['inputs'].map(datasetKey).sort(), id).toEqual(
        [
          ...new Set(
            derivation['from'].map((source: Json) => tableDataset(model, source['table'])),
          ),
        ].sort(),
      );
      expect(job['outputs'].map(datasetKey), id).toEqual([tableDataset(model, id)]);
      const lineage = job['outputs'][0]['facets']?.['columnLineage'];
      for (const source of derivation['from'] as Json[]) {
        const from = tableDataset(model, source['table']);
        for (const sourceColumn of source['sourceColumns'] ?? []) {
          const input = expect.objectContaining({
            namespace: from.split(' ')[0],
            name: from.split(' ')[1],
            field: sourceColumn,
          });
          if (source['columns'] === undefined) expect(lineage['dataset'], id).toContainEqual(input);
          for (const column of source['columns'] ?? []) {
            expect(lineage['fields'][column]['inputFields'], id).toContainEqual(input);
          }
        }
      }
    });
  }
  // What each system or component reads and writes.
  const reads = new Map<string, Set<string>>();
  const writes = new Map<string, Set<string>>();
  const add = (to: Map<string, Set<string>>, subject: string, dataset: string): void => {
    to.set(subject, new Set([...(to.get(subject) ?? []), dataset]));
  };
  const target = (id: string): string =>
    model['tables']?.[id] === undefined
      ? `${id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'default'} ${id}`
      : tableDataset(model, id);
  for (const relationship of Object.values(model['relationships'] ?? {}) as Json[]) {
    if (relationship['type'] === 'reads')
      add(reads, relationship['source'], target(relationship['target']));
    if (relationship['type'] === 'writes')
      add(writes, relationship['source'], target(relationship['target']));
  }
  for (const interaction of Object.values(model['interactions'] ?? {}) as Json[]) {
    for (const access of interaction['dataAccess'] ?? []) {
      const dataset = tableDataset(model, access['table']);
      if (access['mode'] !== 'write') add(reads, interaction['source'], dataset);
      if (access['mode'] !== 'read') add(writes, interaction['source'], dataset);
    }
  }
  for (const subject of new Set([...reads.keys(), ...writes.keys()])) {
    const job = jobs.get(subject)!;
    expect(job, subject).toBeDefined();
    expect(job['inputs'].map(datasetKey).sort(), subject).toEqual(
      [...(reads.get(subject) ?? [])].sort(),
    );
    expect(job['outputs'].map(datasetKey).sort(), subject).toEqual(
      [...(writes.get(subject) ?? [])].sort(),
    );
  }
}

describe('OpenLineage export', () => {
  it('writes the lineage of the example, which every schema of OpenLineage takes', async () => {
    const model = await loadExample();
    const result = openlineage.export(model);
    await expectGolden('platform/openlineage', result);
    expect(result.diagnostics).toEqual([]);
    const events = JSON.parse(result.files[0]!.content) as Json[];
    for (const event of events) expectValid(event);
    expectLineage(model, events);
  });

  it('exports every construct, and reports what OpenLineage cannot hold', async () => {
    const model = await loadConstructs();
    const result = openlineage.export(model);
    await expectGolden('openlineage', result);
    expect(result.files.map((file) => file.path)).toEqual(['openlineage.json']);
    const events = JSON.parse(result.files[0]!.content) as Json[];
    for (const event of events) expectValid(event);
    expectLineage(model, events);
    expect(
      result.diagnostics.map(
        (diagnostic) => `${diagnostic.path} ${diagnostic.code}: ${diagnostic.message}`,
      ),
    ).toEqual([
      '/tables/daily-sales/lineage/1/from/1/columns export-left-out: OpenLineage has the lineage of columns from columns, and the source gives no columns',
      '/relationships/orders-api-reads-shop-db/description export-left-out: OpenLineage has no texts of what reads or writes a dataset',
      '/interactions/loader-to-api/dataAccess/1/columns export-left-out: OpenLineage has no columns of what a job reads or writes',
      '/interactions/loader-to-api/dataAccess/2/description export-left-out: OpenLineage has no texts of what a job reads or writes',
    ]);
  });

  it('writes the same bytes for the same model', async () => {
    const first = openlineage.export(await loadConstructs());
    expect(openlineage.export(await loadConstructs()).files).toEqual(first.files);
  });

  it('writes nothing for a model without data', async () => {
    const result = openlineage.export(await modelOf('systems:\n  s: { name: S }\n'));
    expect(result.files).toEqual([]);
  });

  describe.skipIf(MARQUEZ === undefined)('on Marquez', () => {
    it('loads every event, and draws the lineage that the events give', async () => {
      const events: Json[] = [];
      for (const result of [await loadExample(), await loadConstructs()]) {
        events.push(...(JSON.parse(openlineage.export(result).files[0]!.content) as Json[]));
      }
      for (const event of events) {
        const response = await fetch(`${MARQUEZ}/api/v1/lineage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(event),
        });
        expect(response.status, JSON.stringify(event).slice(0, 200)).toBeLessThan(300);
      }
      const key = (kind: string, node: Json): string =>
        `${kind}:${node['namespace']}:${node['name']}`;
      for (const event of events) {
        if (event['dataset'] !== undefined) {
          // Each dataset, with the fields of its schema.
          const dataset = event['dataset'] as Json;
          const path = `${encodeURIComponent(dataset['namespace'])}/datasets/${encodeURIComponent(dataset['name'])}`;
          const stored = (await (
            await fetch(`${MARQUEZ}/api/v1/namespaces/${path}`)
          ).json()) as Json;
          const fields = ((dataset['facets']?.['schema']?.['fields'] ?? []) as Json[]).map(
            (field) => field['name'],
          );
          expect((stored['fields'] as Json[]).map((field) => field['name'])).toEqual(
            expect.arrayContaining(fields),
          );
        } else {
          // Each job, with the datasets it reads and writes as the edges of the graph.
          const job = key('job', event['job']);
          const graph = (await (
            await fetch(`${MARQUEZ}/api/v1/lineage?nodeId=${encodeURIComponent(job)}&depth=1`)
          ).json()) as Json;
          const node = (graph['graph'] as Json[]).find((item) => item['id'] === job)!;
          const inputs = (node['inEdges'] as Json[]).map((edge) => edge['origin']);
          const outputs = (node['outEdges'] as Json[]).map((edge) => edge['destination']);
          for (const input of event['inputs'] ?? [])
            expect(inputs, job).toContain(key('dataset', input));
          for (const output of event['outputs'] ?? []) {
            expect(outputs, job).toContain(key('dataset', output));
          }
        }
      }
    });
  });
});
