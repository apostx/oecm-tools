import { describe, expect, it } from 'vitest';
import { assessReliability } from '../src/index.ts';
import { check, codes, model, where } from './helpers.ts';

const SOURCES = `sources:
  wiki: { kind: document, url: 'https://wiki.example.com/billing', capturedAt: '2026-01-01T00:00:00Z' }
  scan: { kind: tool, capturedAt: '2026-06-01T00:00:00Z' }
  talk: { kind: person, author: ana }
people: { ana: { name: Ana } }
`;

describe('knowledge', () => {
  it('accepts sources, citations and alternatives, and qualifies their references', async () => {
    const result = await check({
      'oecm.yaml': model(`${SOURCES}models: [./billing.yaml]\n`),
      'billing.yaml': `namespace: billing
dataStores: { base: {} }
tables:
  invoice:
    store: base
    columns: [{ name: total, type: 'numeric(10,2)' }]
    citations:
      - { source: /scan, basis: observed, about: [/columns/0/type] }
      - { source: /wiki, basis: documented, note: Billing data model page }
    alternatives:
      - member: /columns/0/type
        value: integer
        citations: [{ source: /talk, basis: asserted }]
`,
    });
    expect(result.diagnostics).toEqual([]);
    const tables = result.normalized?.['tables'] as Record<string, Record<string, unknown>>;
    expect(tables['billing/invoice']?.['citations']).toEqual([
      { source: 'scan', basis: 'observed', about: ['/columns/0/type'] },
      { source: 'wiki', basis: 'documented', note: 'Billing data model page' },
    ]);
  });

  it('reports sources that are derived from themselves', async () => {
    const result = await check({
      'oecm.yaml': model(`sources:
  a: { derivedFrom: b }
  b: { derivedFrom: a }
`),
    });
    expect(where(result)).toEqual(['oecm.yaml:3:21 containment-cycle']);
  });

  it('reports citations about nothing, alternatives of knowledge and nested rules', async () => {
    const result = await check({
      'oecm.yaml': model(`${SOURCES}domains:
  a:
    citations: [{ source: wiki, about: [/name] }]
    alternatives: [{ member: /reliability, value: 1 }]
models: [{ reliabilityRules: { contradiction: 0.9 } }]
`),
    });
    expect(codes(result)).toEqual(['unknown-name', 'invalid-value', 'invalid-value']);
    expect(where(result)[0]).toBe('oecm.yaml:9:41 unknown-name');
  });

  it('refuses basis values, reliabilities and pointers that do not fit', async () => {
    const result = await check({
      'oecm.yaml': model(`${SOURCES}domains:
  a:
    reliability: 2
    citations: [{ source: wiki, basis: rumour, about: [name] }]
`),
    });
    expect(codes(result)).toEqual(['invalid-value', 'invalid-value', 'invalid-value']);
  });
});

describe('reliability', () => {
  const at = new Date('2026-07-01T00:00:00Z');

  async function assess(body: string) {
    const result = await check({ 'oecm.yaml': model(`${SOURCES}${body}`) });
    expect(result.diagnostics).toEqual([]);
    return assessReliability(result, { at });
  }

  it('combines the citations of an entity, and lowers it for each contradiction', async () => {
    expect(
      await assess(`domains:
  a: { citations: [{ source: scan, basis: observed }, { source: wiki, basis: documented }] }
  b:
    name: Billing
    citations: [{ source: wiki }]
    alternatives:
      - { member: /name, value: Invoicing, citations: [{ source: talk, basis: asserted }] }
      - { member: /name, value: Billing }
      - { member: /owner, value: ana }
      - { member: /name, value: Accounts, rank: deprecated }
  c: { reliability: 0.25, citations: [{ source: scan }] }
  d: {}
`),
    ).toEqual([
      { id: 'a', reliability: 0.97, given: false, citations: 2, sources: 2, contradictions: [] },
      {
        id: 'b',
        reliability: 0.125,
        given: false,
        citations: 1,
        sources: 1,
        contradictions: [
          { member: '/name', value: 'Billing', claimed: ['Invoicing'] },
          { member: '/owner', value: undefined, claimed: ['ana'] },
        ],
      },
      { id: 'c', reliability: 0.25, given: true, citations: 1, sources: 1, contradictions: [] },
    ]);
  });

  it('counts each underlying source once, with its strongest citation', async () => {
    const result = await check({
      'oecm.yaml': model(`sources:
  wiki: { kind: document }
  copy: { kind: document, derivedFrom: wiki }
  summary: { kind: tool, derivedFrom: copy }
  scan: { kind: tool }
domains:
  a:
    citations:
      - { source: wiki, basis: documented, about: [/name] }
      - { source: wiki, basis: observed }
      - { source: copy, basis: documented }
      - { source: summary, basis: inferred }
      - { source: scan, basis: observed }
    name: A
  b: { citations: [{ source: wiki, basis: documented }, { source: copy, basis: documented }] }
`),
    });
    expect(result.diagnostics).toEqual([]);
    const assessed = assessReliability(result, { at });
    expect(
      assessed.map((item) => [item.id, item.reliability, item.citations, item.sources]),
    ).toEqual([
      ['a', 0.99, 5, 2],
      ['b', 0.7, 2, 1],
    ]);
  });

  it('follows the rules of the model, and halves old citations', async () => {
    const assessed = await assess(`reliabilityRules:
  basis: { documented: 1, observed: 1 }
  halfLifeDays: 181
domains:
  a: { citations: [{ source: wiki, basis: documented }] }
  b: { citations: [{ source: scan, basis: observed, capturedAt: '2026-07-01T00:00:00Z' }] }
  c: { alternatives: [{ member: /name, value: C }] }
`);
    expect(assessed.map((item) => [item.id, item.reliability])).toEqual([
      ['a', 0.5],
      ['b', 1],
      ['c', undefined],
    ]);
  });

  it('counts ages to the time the model was generated', async () => {
    const result = await check({
      'oecm.yaml': model(`${SOURCES}generatedAt: '2026-01-31T00:00:00Z'
reliabilityRules: { halfLifeDays: 30, basis: { documented: 1 } }
domains: { a: { citations: [{ source: wiki, basis: documented }] } }
`),
    });
    expect(assessReliability(result).map((item) => item.reliability)).toEqual([0.5]);
  });

  it('counts the citations of an entity without a source as one source', async () => {
    expect(
      await assess(`domains:
  t:
    name: T
    citations:
      - { basis: inferred, about: [/name] }
      - { basis: declared }
      - { source: scan, basis: observed }
`),
    ).toEqual([
      { id: 't', reliability: 0.98, given: false, citations: 3, sources: 2, contradictions: [] },
    ]);
  });
});

describe('citations and coverage', () => {
  it('needs a source or a basis in each citation, and a level of coverage', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a:
    citations: [{ note: Somewhere }]
    coverage: { note: Little is known. }
  b:
    citations: [{ basis: asserted }]
    coverage: { level: partial, note: Known from its callers. }
`),
    });
    expect(where(result)).toEqual(['oecm.yaml:4:17 invalid-value', 'oecm.yaml:5:5 missing-member']);
  });

  it('keeps coverage out of alternatives, as knowledge about the entity', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { alternatives: [{ member: /coverage, value: { level: covered } }] }
`),
    });
    expect(codes(result)).toEqual(['invalid-value']);
  });
});
