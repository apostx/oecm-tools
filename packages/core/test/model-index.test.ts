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
  SPEC_VERSION,
  type ModelIndex,
} from '../src/index.ts';
import { BASE, check, codes, model } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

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
    const file = join(repository, 'packages/specification/examples/platform/oecm.yaml');
    const result = await loadModel(file);
    expect(result.valid).toBe(true);
    const indexUri = pathToFileURL(
      join(repository, 'packages/specification/examples/platform/oecm.index.json'),
    ).href;
    const index = buildIndex(result, indexUri);
    expect(index.model).toBe('oecm.yaml');
    expect(Object.keys(index.documents)).toContain('orders/contracts.yaml');
    expect(Object.keys(index.entities)).toEqual([...result.entities.keys()]);
    const schema = JSON.parse(
      readFileSync(
        join(repository, `packages/specification/schemas/${SPEC_VERSION}/index.schema.json`),
        'utf8',
      ),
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

  it('reads parts of entities, and only the documents on the way to them', async () => {
    const { index, loader } = await indexed({
      'oecm.yaml': model(`language: fr
models: [./billing.yaml]
groups: { team: { name: Équipe } }
`),
      'billing.yaml': `namespace: billing
domains:
  invoices:
    name: Factures
    owner: /team
    description: { $includeText: ./invoices.md }
    links: { $include: ./links.yaml }
  payments: { name: Paiements, parent: invoices }
`,
      'invoices.md': 'Les factures.\n',
      'links.yaml': '- { url: "https://docs.example.com/invoices", title: Docs }\n',
    });
    const read = (ids: string[], select: string[], depth = 0) =>
      loadEntities(index, INDEX, ids, { loader: loader(), select, depth });
    const names = await read(['billing/payments'], ['/name', '/parent', '/language', '/summary']);
    expect(names.diagnostics).toEqual([]);
    expect(names.documents.map((uri) => uri.slice(BASE.length))).toEqual(['billing.yaml']);
    // References in qualified form, inherited members from the index, missing parts left out.
    expect(names.entities.get('billing/payments')).toEqual({
      type: 'domain',
      collection: 'domains',
      parts: { '/name': 'Paiements', '/parent': 'billing/invoices', '/language': 'fr' },
    });
    const near = await read(['billing/payments'], ['/name', '/parent', '/owner'], 1);
    expect(entitiesForm(near.entities)).toEqual({
      domains: {
        'billing/invoices': { '/name': 'Factures', '/owner': 'team' },
        'billing/payments': { '/name': 'Paiements', '/parent': 'billing/invoices' },
      },
    });
    expect(near.documents.map((uri) => uri.slice(BASE.length))).toEqual(['billing.yaml']);
    const deep = await read(['billing/invoices'], ['/links/0/url', '/description']);
    expect(deep.diagnostics).toEqual([]);
    expect(deep.entities.get('billing/invoices')?.parts).toEqual({
      '/links/0/url': 'https://docs.example.com/invoices',
      '/description': 'Les factures.\n',
    });
    expect(deep.documents.map((uri) => uri.slice(BASE.length)).sort()).toEqual([
      'billing.yaml',
      'invoices.md',
      'links.yaml',
    ]);
    // Selecting the whole entity is the same as selecting nothing.
    const whole = await read(['billing/payments'], ['']);
    expect(whole.entities.get('billing/payments')?.value).toEqual({
      language: 'fr',
      name: 'Paiements',
      parent: 'billing/invoices',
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
      const parsed = parseIndex(text, INDEX);
      expect(parsed.index).toBeUndefined();
      expect(new Set(codes(parsed))).toEqual(new Set(['index-invalid']));
    }
  });

  it('checks an index against its schema, and keeps it to its own directory', async () => {
    const { index, loader } = await indexed({ 'oecm.yaml': model('domains: { a: {} }\n') });
    const text = (change: (copy: Json) => void) => {
      const copy = structuredClone(index) as unknown as Json;
      change(copy);
      return JSON.stringify(copy);
    };
    const messages = (change: (copy: Json) => void) =>
      parseIndex(text(change), INDEX).diagnostics.map((item) => item.message);
    expect(messages((copy) => (copy['extra'] = 1))).toEqual([
      'the index: / must NOT have additional properties',
    ]);
    expect(messages((copy) => (copy['entities']['a']['set'] = { '/a/b': 1 }))).toContain(
      'the index: /entities/a/set must match pattern "^/[^/]*$"',
    );
    expect(messages((copy) => (copy['documents']['oecm.yaml'] = 'md5-x'))).toEqual([
      'the index: /documents/oecm.yaml must match pattern "^sha256-[A-Za-z0-9+/]+={0,2}$"',
    ]);
    expect(messages((copy) => (copy['model'] = 'file:///etc/oecm.yaml'))).toEqual([
      'the index: /model: "file:///etc/oecm.yaml" must be a relative reference or an https URI',
    ]);
    expect(messages((copy) => (copy['entities']['a']['at'] = '/etc/passwd#'))).toEqual([
      'the index: /entities/a/at: "/etc/passwd#" must be relative to the index',
    ]);
    expect(messages((copy) => (copy['entities']['a']['at'] = 'oecm.yaml'))).toEqual([
      'the index: /entities/a/at: "oecm.yaml" needs a JSON Pointer as its fragment',
    ]);
    expect(messages((copy) => (copy['entities']['a']['references'] = { x: 'b' }))).toEqual([
      'the index: /entities/a/references: "x" is not a JSON Pointer into the entity',
    ]);
    // Relative references that leave the directory of the index are refused when read.
    const outside: ModelIndex = { ...index, model: '../elsewhere/oecm.yaml' };
    const refused = await loadEntities(outside, INDEX, ['a'], { loader: loader() });
    expect(codes(refused)).toEqual(['index-invalid']);
    expect(refused.diagnostics[0]?.message).toBe(
      'the model of the index, /elsewhere/oecm.yaml, is outside the allowed directories',
    );
    const away: ModelIndex = {
      ...index,
      entities: { a: { ...index.entities['a']!, at: '../secret.yaml#/domains/a' } },
    };
    const files = loader({ '../secret.yaml': 'domains: { a: { name: Secret } }\n' });
    const kept = await loadEntities(away, INDEX, ['a'], { loader: files });
    expect(codes(kept)).toEqual(['include-not-allowed']);
    expect(kept.entities.size).toBe(0);
  });

  it('writes references only into members the entity has', async () => {
    const { index, loader } = await indexed({ 'oecm.yaml': model('domains: { a: {} }\n') });
    const entry = index.entities['a']!;
    const hostile: ModelIndex = {
      ...index,
      entities: {
        a: { ...entry, references: { '/__proto__/polluted': 'x', '/constructor/x': 'y' } },
      },
    };
    const parsed = parseIndex(JSON.stringify(hostile), INDEX);
    expect(parsed.diagnostics).toEqual([]);
    const read = await loadEntities(parsed.index!, INDEX, ['a'], { loader: loader() });
    expect(read.diagnostics).toEqual([]);
    expect(({} as Json)['polluted']).toBeUndefined();
    expect(read.entities.get('a')?.value).toEqual({});
  });
});
