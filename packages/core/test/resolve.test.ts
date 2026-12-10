import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decodeText, DefaultLoader, integrityOf } from '../src/index.ts';
import { BASE, check, codes, model, where } from './helpers.ts';

describe('$include', () => {
  it('includes whole documents, nodes, scalars and list items', async () => {
    const result = await check({
      'oecm.yaml': model(`name: { $include: ./meta.yaml#/name }
domains:
  payments: { $include: ./domains.yaml#/payments }
  cards:
    name: Cards
    tags: [a, { $include: ./meta.yaml#/tags/1 }]
groups: { $include: ./groups.yaml }
`),
      'meta.yaml': 'name: Example\ntags: [x, y]\n',
      'domains.yaml': 'payments: { name: Payments }\n',
      'groups.yaml': 'team: { name: Team }\n',
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized).toEqual({
      oecm: '0.1',
      name: 'Example',
      domains: { cards: { name: 'Cards', tags: ['a', 'y'] }, payments: { name: 'Payments' } },
      groups: { team: { name: 'Team' } },
    });
    expect(result.documents).toEqual([
      `${BASE}oecm.yaml`,
      `${BASE}meta.yaml`,
      `${BASE}domains.yaml`,
      `${BASE}groups.yaml`,
    ]);
  });

  it('resolves references against the including document', async () => {
    const result = await check({
      'oecm.yaml': model('domains: { $include: ./parts/domains.yaml }\n'),
      'parts/domains.yaml': 'payments: { $include: ./payments.yaml }\n',
      'parts/payments.yaml': 'name: { $include: ../names.yaml#/payments }\n',
      'names.yaml': 'payments: Payments\n',
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized?.['domains']).toEqual({ payments: { name: 'Payments' } });
  });

  it('selects nodes of the including document with "#" fragments', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { name: A, summary: Shared summary. }
  b: { name: B, summary: { $include: '#/domains/a/summary' } }
  c: { $include: '#/domains/a' }
`),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized?.['domains']).toMatchObject({
      b: { summary: 'Shared summary.' },
      c: { name: 'A' },
    });
  });

  it('percent-decodes fragments and resolves includes on the pointer path', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { name: { $include: './data.yaml#/two%20words/inner/name' } }
`),
      'data.yaml': 'two words: { $include: ./more.yaml }\n',
      'more.yaml': 'inner: { name: Deep }\n',
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized?.['domains']).toEqual({ a: { name: 'Deep' } });
  });

  it('includes text, without a byte order mark and with LF line endings', async () => {
    const result = await check({
      'oecm.yaml': model('description: { $includeText: ./intro.md }\n'),
      'intro.md': new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('A\r\nB\rC\n')]),
    });
    expect(result.normalized?.['description']).toBe('A\nB\nC\n');
    expect(decodeText(new TextEncoder().encode('x\r\n'))).toBe('x\n');
  });

  it('includes the same content in several places', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { name: A, links: [{ $include: ./link.yaml }] }
  b: { name: B, links: [{ $include: ./link.yaml }] }
`),
      'link.yaml': 'url: https://docs.example.com/\n',
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('locates problems in included documents', async () => {
    const result = await check({
      'oecm.yaml': model('domains:\n  a: { $include: ./a.yaml }\n'),
      'a.yaml': 'name: A\nbogus: 1\n',
    });
    expect(where(result)).toEqual(['a.yaml:2:1 unknown-member']);
  });

  it('reports invalid includes', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { $include: ./x.yaml, name: A }
  b: { $include: 1 }
  c: { $include: '' }
  d: { name: { $includeText: ./x.md#frag } }
  e: { $include: './x.yaml#/a~2' }
  f: { $include: './x.yaml#nopointer' }
`),
      'x.yaml': 'a: 1\n',
      'x.md': 'text',
    });
    expect(where(result)).toEqual([
      'oecm.yaml:3:6 include-invalid',
      'oecm.yaml:4:6 include-invalid',
      'oecm.yaml:5:6 include-invalid',
      'oecm.yaml:6:14 include-invalid',
      'oecm.yaml:7:6 include-invalid',
      'oecm.yaml:8:6 include-invalid',
    ]);
  });

  it('reports missing documents and pointers that select nothing', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { $include: ./missing.yaml }
  b: { $include: './x.yaml#/nope' }
  c: { $include: './x.yaml#/list/01' }
  d: { $include: './x.yaml#/list/-' }
  e: { $include: './x.yaml#/a/deeper' }
`),
      'x.yaml': 'a: 1\nlist: [{ name: L }]\n',
    });
    expect(codes(result)).toEqual([
      'include-not-found',
      'include-pointer-not-found',
      'include-pointer-not-found',
      'include-pointer-not-found',
      'include-pointer-not-found',
    ]);
  });

  it('reports parse errors of included documents once', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { $include: ./bad.yaml }
  b: { $include: ./bad.yaml }
`),
      'bad.yaml': 'a: 1\na: 2\n',
    });
    expect(where(result)).toEqual([
      'bad.yaml:2:1 duplicate-key',
      'oecm.yaml:3:6 include-not-found',
      'oecm.yaml:4:6 include-not-found',
    ]);
  });

  it('suppresses follow-up errors of failed includes', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { $include: ./missing.yaml }
  b: { name: { $includeText: ./missing.md } }
relationships: { $include: ./missing.yaml }
`),
    });
    expect(codes(result)).toEqual(['include-not-found', 'include-not-found', 'include-not-found']);
  });

  describe('cycles', () => {
    it('reports a document that includes itself', async () => {
      const result = await check({ 'oecm.yaml': model('x-self: { $include: "#" }\n') });
      expect(where(result)).toEqual(['oecm.yaml:2:9 include-cycle']);
    });

    it('reports an include of an ancestor node', async () => {
      const result = await check({
        'oecm.yaml': model('domains:\n  a: { name: A, x-up: { $include: "#/domains" } }\n'),
      });
      expect(codes(result)).toEqual(['include-cycle']);
    });

    it('reports cycles across documents', async () => {
      const result = await check({
        'oecm.yaml': model('domains: { $include: ./a.yaml }\n'),
        'a.yaml': 'x: { $include: ./b.yaml }\n',
        'b.yaml': 'name: { $include: ./a.yaml#/x/name }\n',
      });
      expect(codes(result)).toContain('include-cycle');
    });

    it('reports models that aggregate themselves', async () => {
      const direct = await check({ 'oecm.yaml': model('models: [./oecm.yaml]\n') });
      expect(where(direct)).toEqual(['oecm.yaml:2:10 include-cycle']);
      const indirect = await check({
        'oecm.yaml': model('models: [./a.yaml]\n'),
        'a.yaml': model('models: [./oecm.yaml]\n'),
      });
      expect(codes(indirect)).toEqual(['include-cycle']);
      const throughValue = await check({
        'oecm.yaml': model('models: [./a.yaml]\n'),
        'a.yaml': model('x-root: { $include: ./oecm.yaml }\n'),
      });
      expect(codes(throughValue)).toEqual(['include-cycle']);
    });
  });

  it('refuses schemes other than file and https', async () => {
    const result = await check(
      {
        'oecm.yaml': model(`domains:
  a: { $include: 'http://models.example.com/a.yaml' }
  b: { $include: 'ftp://models.example.com/b.yaml' }
`),
      },
      { remote: new DefaultLoader() },
    );
    expect(codes(result)).toEqual(['include-unsupported-scheme', 'include-unsupported-scheme']);
  });

  it('refuses models that grow too large', async () => {
    const result = await check(
      {
        'oecm.yaml': model(`domains:
  a: { $include: ./big.yaml }
  b: { $include: ./big.yaml }
  c: { $include: ./big.yaml }
`),
        'big.yaml': 'name: A\ntags: [a, b, c, d, e, f]\n',
      },
      { maxNodes: 20 },
    );
    expect(codes(result)).toEqual(['model-too-large']);
  });
});

describe('remote content', () => {
  const remote = 'https://models.example.com/v1/shared.yaml';
  const content = 'payments: { name: Payments }\n';
  const bytes = new TextEncoder().encode(content);
  let cacheDirectory: string;
  let fetches: string[];

  const fetch = (async (url: string | URL | Request) => {
    fetches.push(String(url));
    return String(url) === remote ? new Response(bytes) : new Response('', { status: 404 });
  }) as typeof globalThis.fetch;

  const root = { 'oecm.yaml': model(`domains: { $include: '${remote}' }\n`) };

  beforeEach(async () => {
    cacheDirectory = await mkdtemp(join(tmpdir(), 'oecm-cache-'));
    fetches = [];
  });
  afterEach(async () => {
    await rm(cacheDirectory, { recursive: true, force: true });
  });

  it('refuses content that is not pinned', async () => {
    const result = await check(root, { remote: new DefaultLoader({ fetch }) });
    expect(codes(result)).toEqual(['include-unpinned']);
    expect(fetches).toEqual([]);
  });

  it('reads pinned content and caches it by digest', async () => {
    const lockfile = {
      lockfileVersion: 1 as const,
      resources: { [remote]: { integrity: integrityOf(bytes) } },
    };
    const online = await check(root, {
      remote: new DefaultLoader({ lockfile, cacheDirectory, fetch }),
    });
    expect(online.diagnostics).toEqual([]);
    expect(online.normalized?.['domains']).toEqual({ payments: { name: 'Payments' } });
    expect(fetches).toEqual([remote]);
    const offline = await check(root, {
      remote: new DefaultLoader({ lockfile, cacheDirectory, offline: true, fetch }),
    });
    expect(offline.diagnostics).toEqual([]);
    expect(fetches).toEqual([remote]);
  });

  it('refuses content that differs from its lock entry', async () => {
    const lockfile = {
      lockfileVersion: 1 as const,
      resources: { [remote]: { integrity: integrityOf(new TextEncoder().encode('other')) } },
    };
    const result = await check(root, { remote: new DefaultLoader({ lockfile, fetch }) });
    expect(codes(result)).toEqual(['include-integrity-mismatch']);
  });

  it('cannot read uncached content offline', async () => {
    const lockfile = {
      lockfileVersion: 1 as const,
      resources: { [remote]: { integrity: integrityOf(bytes) } },
    };
    const result = await check(root, {
      remote: new DefaultLoader({ lockfile, cacheDirectory, offline: true, fetch }),
    });
    expect(codes(result)).toEqual(['include-not-found']);
    expect(fetches).toEqual([]);
  });

  it('pins new content when asked to', async () => {
    const loader = new DefaultLoader({ pinNew: true, fetch });
    const result = await check(root, { remote: loader });
    expect(result.diagnostics).toEqual([]);
    expect(loader.lockfile.resources).toEqual({ [remote]: { integrity: integrityOf(bytes) } });
    expect([...loader.pinned.keys()]).toEqual([remote]);
  });
});
