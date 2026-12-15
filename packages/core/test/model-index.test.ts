// Reading some entities of a model through its index (spec/composition.md#index).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  buildIndex,
  canonicalize,
  entitiesForm,
  loadEntities,
  loadModel,
  MemoryLoader,
  parseIndex,
  type ModelIndex,
} from '../src/index.ts';
import { BASE, check, codes, model } from './helpers.ts';

const repository = join(import.meta.dirname, '../../..');
const INDEX = new URL('oecm.index.json', BASE).href;

/** An index of documents in memory, and a loader of them that may give other contents. */
async function indexed(files: Record<string, string>) {
  const result = await check(files);
  expect(result.diagnostics).toEqual([]);
  const index = buildIndex(result, INDEX);
  const loader = (changed: Record<string, string> = {}) =>
    new MemoryLoader(
      Object.fromEntries(
        Object.entries({ ...files, ...changed }).map(([name, text]) => [
          new URL(name, BASE).href,
          text,
        ]),
      ),
    );
  return { result, index, loader };
}

describe('model index', () => {
  it('reads every entity of the example as the normalized form has it', async () => {
    const file = join(repository, 'examples/platform/oecm.yaml');
    const result = await loadModel(file);
    expect(result.valid).toBe(true);
    const indexUri = pathToFileURL(join(repository, 'examples/platform/oecm.index.json')).href;
    const index = buildIndex(result, indexUri);
    expect(index.model).toBe('oecm.yaml');
    expect(Object.keys(index.documents)).toContain('orders/contracts.yaml');
    expect(Object.keys(index.entities)).toEqual([...result.entities.keys()]);
    const schema = JSON.parse(
      readFileSync(join(repository, 'schemas/0.1/index.schema.json'), 'utf8'),
    ) as object;
    const validate = new Ajv2020({ strict: true }).compile(schema);
    expect(validate(index), JSON.stringify(validate.errors)).toBe(true);
    // The index survives being written as JSON.
    const parsed = parseIndex(JSON.stringify(index), indexUri);
    expect(parsed.diagnostics).toEqual([]);
    const read = await loadEntities(parsed.index!, indexUri, Object.keys(index.entities));
    expect(read.diagnostics).toEqual([]);
    for (const [id, entity] of read.entities) {
      const collection = result.normalized?.[entity.collection] as Record<string, unknown>;
      expect(canonicalize(entity.value), id).toBe(canonicalize(collection[id]));
    }
    for (const [collection, entities] of Object.entries(entitiesForm(read.entities))) {
      expect(canonicalize(entities), collection).toBe(
        canonicalize(result.normalized?.[collection]),
      );
    }
  });

  it('reads only the documents that hold the entities, and those they refer to', async () => {
    const { index, loader } = await indexed({
      'oecm.yaml': model(`language: fr
groups: { $include: ./groups.yaml }
domains: { $include: ./domains.yaml }
models: [./billing.yaml]
`),
      'groups.yaml': 'team: { name: Équipe }\nother: {}\n',
      'domains.yaml': 'sales: { owner: team, formerIds: [ventes] }\n',
      'billing.yaml': `namespace: billing
domains:
  invoices: { owner: /team, parent: /sales, description: { $includeText: ./invoices.md } }
`,
      'invoices.md': 'Les factures.\n',
    });
    expect(index.entities['billing/invoices']).toEqual({
      type: 'domain',
      collection: 'domains',
      at: 'billing.yaml#/domains/invoices',
      references: { '/owner': 'team', '/parent': 'sales' },
      set: { '/language': 'fr' },
    });
    const one = await loadEntities(index, INDEX, ['billing/invoices'], { loader: loader() });
    expect(one.diagnostics).toEqual([]);
    expect([...one.entities.keys()]).toEqual(['billing/invoices']);
    expect(one.documents.map((uri) => uri.slice(BASE.length))).toEqual([
      'billing.yaml',
      'invoices.md',
    ]);
    expect(one.entities.get('billing/invoices')?.value).toEqual({
      description: 'Les factures.\n',
      language: 'fr',
      owner: 'team',
      parent: 'sales',
    });
    const near = await loadEntities(index, INDEX, ['billing/invoices'], {
      loader: loader(),
      depth: 1,
    });
    expect([...near.entities.keys()]).toEqual(['billing/invoices', 'team', 'sales']);
    expect(near.entities.get('sales')?.value).toEqual({
      formerIds: ['ventes'],
      language: 'fr',
      owner: 'team',
    });
    expect(entitiesForm(near.entities)).toEqual({
      domains: {
        'billing/invoices': near.entities.get('billing/invoices')?.value,
        sales: near.entities.get('sales')?.value,
      },
      groups: { team: { language: 'fr', name: 'Équipe' } },
    });
  });

  it('writes references to documents and nodes that need escaping', async () => {
    const { index, loader } = await indexed({
      'oecm.yaml': model('domains: { $include: "./a%20b.yaml#/x~1y" }\n'),
      'a b.yaml': "'x/y': { d: { name: D } }\n",
    });
    expect(index.entities['d']?.at).toBe('a%20b.yaml#/x~1y/d');
    const read = await loadEntities(index, INDEX, ['d'], { loader: loader() });
    expect(read.diagnostics).toEqual([]);
    expect(read.entities.get('d')?.value).toEqual({ name: 'D' });
  });

  it('reports entities that it does not have, documents that changed, and invalid indexes', async () => {
    const { index, loader } = await indexed({
      'oecm.yaml': model('domains: { a: {}, b: { $include: ./b.yaml } }\n'),
      'b.yaml': 'name: B\n',
    });
    const unknown = await loadEntities(index, INDEX, ['a', 'nope'], { loader: loader() });
    expect(codes(unknown)).toEqual(['index-unknown-entity']);
    expect(unknown.valid).toBe(false);
    expect([...unknown.entities.keys()]).toEqual(['a']);
    const stale = await loadEntities(index, INDEX, ['b'], {
      loader: loader({ 'b.yaml': 'name: Bee\n' }),
    });
    expect(codes(stale)).toEqual(['index-stale']);
    expect(stale.diagnostics[0]?.message).toBe(
      'b.yaml changed since the index was made; make the index again',
    );
    const elsewhere: ModelIndex = { ...index, documents: {} };
    const unlisted = await loadEntities(elsewhere, INDEX, ['a'], { loader: loader() });
    expect(unlisted.diagnostics.map((item) => item.message)).toEqual([
      'oecm.yaml is not a document of the index; make the index again',
    ]);
    for (const text of [
      '[',
      '{}',
      '{"indexVersion":1,"model":"m","documents":{},"entities":{"a":{}}}',
    ]) {
      expect(codes(parseIndex(text, INDEX))).toEqual(['index-invalid']);
    }
  });
});
