import { join } from 'node:path';
import { loadModel } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { oecm, parseQuery } from '../src/index.ts';
import { expectGolden, loadExample, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const own = join(repository, 'packages/export/test/fixtures/oecm/oecm.yaml');

const QUERY = `
  # The architecture, with what a viewer of it shows.
  systems { name owner }
  components { name system }
  tables { name columns { name type } }
  nestedModels
  name
`;

const content = (query?: string) => async (): Promise<string> => {
  const exported = oecm.export(await loadExample(), query === undefined ? {} : { query });
  expect(exported.diagnostics).toEqual([]);
  expect(exported.files.map((file) => file.path)).toEqual(['oecm.json']);
  return exported.files[0]!.content;
};

describe('OECM export', () => {
  it('writes the normalized form of the platform example', async () => {
    const result = await loadExample();
    const exported = oecm.export(result);
    expect(JSON.parse(exported.files[0]!.content)).toEqual(result.normalized);
    await expectGolden('platform/oecm', exported);
  });

  it('writes the nested models, the format blocks and the members of the root', async () => {
    const result = await loadModel(own);
    expect(result.diagnostics).toEqual([]);
    const exported = oecm.export(result);
    const written = JSON.parse(exported.files[0]!.content) as Json;
    expect(written).toEqual(result.normalized);
    expect(written['nestedModels']).toEqual([{ name: 'Billing', namespace: 'billing' }]);
    expect(written['components']['billing/invoices']['system']).toBe('shop');
    expect(Object.keys(written['formats'])).toEqual(['graphql']);
    await expectGolden('oecm', exported);
  });

  it('writes the same bytes twice, compact and with sorted members', async () => {
    const first = await content()();
    expect(await content()()).toBe(first);
    expect(first.endsWith('}\n')).toBe(true);
    expect(first.slice(0, -1)).not.toMatch(/\n/);
    const keys = Object.keys(JSON.parse(first) as Json);
    expect(keys).toEqual([...keys].sort());
  });

  it('keeps only what a query selects, and the version', async () => {
    const result = await loadExample();
    const normalized = result.normalized as Json;
    const full = await content()();
    const exported = oecm.export(result, { query: `{${QUERY}}` });
    await expectGolden('oecm/query', exported);
    const kept = JSON.parse(exported.files[0]!.content) as Json;
    expect(Object.keys(kept).sort()).toEqual(
      ['components', 'name', 'nestedModels', 'oecm', 'systems', 'tables'].sort(),
    );
    expect(kept['oecm']).toBe(normalized['oecm']);
    expect(kept['nestedModels']).toEqual(normalized['nestedModels']);
    // Every entity of a collection, with only the selected members that it has.
    expect(Object.keys(kept['systems'])).toEqual(Object.keys(normalized['systems']));
    for (const [id, system] of Object.entries(kept['systems'] as Json)) {
      const { name, owner } = normalized['systems'][id];
      expect(system).toEqual(JSON.parse(JSON.stringify({ name, owner })));
    }
    // Lists keep what the selection keeps of each item.
    for (const [id, table] of Object.entries(kept['tables'] as Json)) {
      const columns = normalized['tables'][id]['columns'] ?? [];
      expect(table['columns'] ?? []).toEqual(
        columns.map(({ name, type }: Json) => JSON.parse(JSON.stringify({ name, type }))),
      );
    }
    expect(exported.files[0]!.content.length).toBeLessThan(full.length / 2);
  });

  it('keeps a member whole without a selection of its own', async () => {
    const result = await loadExample();
    const kept = JSON.parse(await content('{ interfaces "x-example-review" }')()) as Json;
    expect(kept['interfaces']).toEqual((result.normalized as Json)['interfaces']);
    expect(kept['x-example-review']).toEqual((result.normalized as Json)['x-example-review']);
  });

  it('writes no member that the model does not have', async () => {
    const kept = JSON.parse(await content('{ glossaries terms { name } }')()) as Json;
    expect(kept).toEqual({ oecm: '1.0' });
  });

  it.each([
    ['', ['the query needs "{" at its end']],
    ['systems', ['the query needs "{" at 1']],
    ['{ systems', ['the query needs "}" at its end']],
    ['{ systems { } } }', ['the query has more after its selection set, at 17']],
    ['{ { name } }', ['the query needs a member name before "{" at 3']],
    ['{ systems systems }', ['the query selects "systems" twice in a selection set']],
    ['{ systems(first: 1) }', ['the query cannot have "(" at 10']],
    ['{ "a\\q" }', ['the query has a name in quotes that JSON does not allow, at 3']],
    [
      '{ system models $schema }',
      [
        'OECM 1.0 has no collection or model member "system"',
        'OECM 1.0 has no collection or model member "models"',
        'OECM 1.0 has no collection or model member "$schema"',
      ],
    ],
  ])('refuses the query %j', async (query, problems) => {
    expect(parseQuery(query, '1.0')).toEqual({ problems });
    const result = await loadExample();
    expect(() => oecm.export(result, { query })).toThrow(problems.join('; '));
  });

  it('reads names in quotes, commas and comments', () => {
    const { selection, problems } = parseQuery(
      '{ "systems" { name, "x-team" } # the rest\n terms }',
      '1.1',
    );
    expect(problems).toEqual([]);
    expect([...selection!.keys()]).toEqual(['systems', 'terms']);
    expect([...selection!.get('systems')!.keys()]).toEqual(['name', 'x-team']);
    expect(selection!.get('terms')).toBeUndefined();
  });

  it('knows the collections of the version of the model', () => {
    expect(parseQuery('{ terms }', '1.0').problems).toEqual([]);
    expect(parseQuery('{ revision formats language }', '1.1').problems).toEqual([]);
  });
});
