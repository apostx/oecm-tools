import { describe, expect, it } from 'vitest';
import { backstage, calm, dbml, structurizr } from '../src/index.ts';
import { modelOf } from './helpers.ts';

describe('knowledge about entities', () => {
  it('is not written as properties of the entities', async () => {
    const model = await modelOf(`sources: { wiki: { kind: document } }
groups: { team: { kind: team } }
systems:
  shop:
    owner: team
    citations: [{ source: wiki, basis: documented }]
    alternatives: [{ member: /name, value: Store }]
    reliability: 0.5
    formerIds: [store]
components: { api: { owner: team, system: shop, kind: service, citations: [{ source: wiki }] } }
dataStores: { base: { citations: [{ source: wiki }] } }
tables:
  t: { store: base, columns: [{ name: c, type: int }], citations: [{ source: wiki }] }
`);
    for (const exporter of [backstage, calm, structurizr, dbml]) {
      const result = exporter.export(model);
      expect(result.diagnostics).toEqual([]);
      for (const file of result.files)
        expect(file.content).not.toMatch(/citations|reliability|wiki|formerIds/);
    }
  });
});
