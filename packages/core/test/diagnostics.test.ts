// Every diagnostic code has a model that triggers it.

import { describe, expect, it } from 'vitest';
import {
  DefaultLoader,
  DIAGNOSTIC_SEVERITY,
  integrityOf,
  type DiagnosticCode,
} from '../src/index.ts';
import { check, codes, model } from './helpers.ts';

const remote = 'https://models.example.com/shared.yaml';
const fetch = (async () => new Response('domains: {}\n')) as unknown as typeof globalThis.fetch;
const wrongLock = {
  lockfileVersion: 1 as const,
  resources: { [remote]: { integrity: integrityOf(new TextEncoder().encode('other')) } },
};

type ModelCode = Exclude<
  DiagnosticCode,
  `export-${string}` | `index-${string}` | `migrate-${string}`
>;

// Exporters report the export-* codes, reading through an index the index-* codes, and migrations
// the migrate-* codes; their tests cover them.
const cases: Record<ModelCode, Parameters<typeof check>> = {
  'parse-error': [{ 'oecm.yaml': 'oecm: [\n' }],
  'duplicate-key': [{ 'oecm.yaml': model('name: a\nname: b\n') }],
  'unsupported-yaml': [{ 'oecm.yaml': model('name: &a A\n') }],
  'include-invalid': [{ 'oecm.yaml': model('name: { $include: ./a.yaml, x: 1 }\n') }],
  'include-not-found': [{ 'oecm.yaml': model('name: { $include: ./missing.yaml }\n') }],
  'include-pointer-not-found': [
    { 'oecm.yaml': model('name: { $include: "./a.yaml#/nope" }\n'), 'a.yaml': 'a: 1\n' },
  ],
  'include-cycle': [{ 'oecm.yaml': model('x-a: { $include: "#" }\n') }],
  'include-unsupported-scheme': [
    { 'oecm.yaml': model('name: { $include: "http://models.example.com/a.yaml" }\n') },
    { remote: new DefaultLoader() },
  ],
  'include-unpinned': [
    { 'oecm.yaml': model(`models: ['${remote}']\n`) },
    { remote: new DefaultLoader({ fetch }) },
  ],
  'include-integrity-mismatch': [
    { 'oecm.yaml': model(`models: ['${remote}']\n`) },
    { remote: new DefaultLoader({ lockfile: wrongLock, fetch }) },
  ],
  'include-not-allowed': [
    { 'oecm.yaml': model('name: { $includeText: ../secret.txt }\n'), '../secret.txt': 'secret' },
  ],
  'include-too-large': [
    { 'oecm.yaml': model('name: { $includeText: ./a.txt }\n'), 'a.txt': 'a'.repeat(200) },
    { maxDocumentBytes: 100 },
  ],
  'model-too-large': [
    { 'oecm.yaml': model('domains: { a: { tags: [a, b, c] } }\n') },
    { maxNodes: 4 },
  ],
  'missing-version': [{ 'oecm.yaml': 'name: A\n' }],
  'unsupported-version': [{ 'oecm.yaml': "oecm: '9.0'\n" }],
  'version-mismatch': [{ 'oecm.yaml': model("models: [{ oecm: '0.2' }]\n") }],
  'model-namespace-conflict': [
    {
      'oecm.yaml': model('models: [./a.yaml, { namespace: b, models: [./a.yaml] }]\n'),
      'a.yaml': 'domains: {}\n',
    },
  ],
  'format-block-conflict': [
    {
      'oecm.yaml': model(
        'formats: { protobuf: { files: { shop: { path: a.proto } } } }\nmodels: [./a.yaml]\n',
      ),
      'a.yaml': 'formats: { protobuf: { files: { shop: { path: b.proto } } } }\n',
    },
  ],
  'unknown-member': [{ 'oecm.yaml': model('colour: blue\n') }],
  'missing-member': [
    { 'oecm.yaml': model('relationships: { r: { type: depends-on, source: r } }\n') },
  ],
  'invalid-type': [{ 'oecm.yaml': model('name: 1\n') }],
  'invalid-value': [{ 'oecm.yaml': model("name: ''\n") }],
  'invalid-identifier': [{ 'oecm.yaml': model('domains: { Payments: {} }\n') }],
  'duplicate-id': [{ 'oecm.yaml': model('domains: { a: {} }\ngroups: { a: {} }\n') }],
  'unknown-reference': [{ 'oecm.yaml': model('domains: { a: { parent: b } }\n') }],
  'wrong-reference-type': [{ 'oecm.yaml': model('domains: { a: { owner: a } }\n') }],
  'ambiguous-reference': [
    {
      'oecm.yaml': model(
        'groups: { t: {} }\nmodels: [{ namespace: n, groups: { t: {} }, domains: { a: { owner: t } } }]\n',
      ),
    },
  ],
  'former-identifier': [
    {
      'oecm.yaml': model(
        'groups: { team: { formerIds: [squad] } }\ndomains: { a: { owner: squad } }\n',
      ),
    },
  ],
  'containment-cycle': [{ 'oecm.yaml': model('domains: { a: { parent: a } }\n') }],
  'duplicate-name': [
    {
      'oecm.yaml': model(
        'dataStores: { s: {} }\ntables: { t: { store: s, columns: [{ name: a, type: int }, { name: a, type: text }] } }\n',
      ),
    },
  ],
  'unknown-name': [
    {
      'oecm.yaml': model(
        'dataStores: { s: {} }\ntables: { t: { store: s, columns: [{ name: a, type: int }], primaryKey: { columns: [b] } } }\n',
      ),
    },
  ],
};

describe('diagnostic codes', () => {
  it('has a case for every code', () => {
    expect(Object.keys(cases).sort()).toEqual(
      Object.keys(DIAGNOSTIC_SEVERITY)
        .filter((code) => !/^(export|index|migrate)-/.test(code))
        .sort(),
    );
  });

  for (const [code, [files, options]] of Object.entries(cases)) {
    it(`reports ${code}`, async () => {
      const result = await check(files, options);
      expect(codes(result)).toEqual([code]);
      expect(result.diagnostics[0]?.severity).toBe(DIAGNOSTIC_SEVERITY[code as DiagnosticCode]);
      expect(result.diagnostics[0]?.location?.line).toBeGreaterThan(0);
    });
  }
});
