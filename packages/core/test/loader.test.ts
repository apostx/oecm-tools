// The limits of reading documents: allowed directories, remote content, redirects, sizes and time.

import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DefaultLoader, integrityOf, loadModel, type LoadResult } from '../src/index.ts';
import { check, codes, model } from './helpers.ts';

const remote = 'https://models.example.com/shared.yaml';
const lockOf = (content: string) => ({
  lockfileVersion: 1 as const,
  resources: { [remote]: { integrity: integrityOf(new TextEncoder().encode(content)) } },
});

/** A fetch that answers from a table of URLs, recording what it was asked. */
function server(answers: Record<string, () => Response>): {
  fetch: typeof globalThis.fetch;
  asked: string[];
} {
  const asked: string[] = [];
  const fetch = (async (input: URL | string) => {
    const url = String(input);
    asked.push(url);
    const answer = answers[url];
    return answer ? answer() : new Response('', { status: 404 });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, asked };
}

const redirect = (location: string) => () =>
  new Response(null, { status: 302, headers: { location } });

async function load(loader: DefaultLoader, url: string): Promise<LoadResult> {
  return loader.load(new URL(url));
}

describe('remote content', () => {
  it('comes only from the allowed hosts', async () => {
    const content = 'domains: {}\n';
    const { fetch, asked } = server({ [remote]: () => new Response(content) });
    for (const hosts of [['models.example.com'], ['*.example.com'], ['MODELS.example.com.']]) {
      const loader = new DefaultLoader({ lockfile: lockOf(content), fetch, allowedHosts: hosts });
      expect((await load(loader, remote)).ok, hosts.join()).toBe(true);
    }
    for (const hosts of [[], ['example.com'], ['other.example.com'], ['*.models.example.com']]) {
      const loader = new DefaultLoader({ lockfile: lockOf(content), fetch, allowedHosts: hosts });
      expect(await load(loader, remote), hosts.join()).toMatchObject({
        ok: false,
        code: 'include-not-allowed',
      });
    }
    expect(asked).toHaveLength(3);
  });

  it('follows redirects on the same origin', async () => {
    const content = 'domains: {}\n';
    const { fetch, asked } = server({
      [remote]: redirect('/v2/shared.yaml'),
      'https://models.example.com/v2/shared.yaml': () => new Response(content),
    });
    const loader = new DefaultLoader({ lockfile: lockOf(content), fetch });
    expect((await load(loader, remote)).ok).toBe(true);
    expect(asked).toEqual([remote, 'https://models.example.com/v2/shared.yaml']);
  });

  it('refuses redirects to other origins and to http', async () => {
    for (const location of ['https://internal.example.com/a.yaml', 'http://models.example.com/a']) {
      const { fetch, asked } = server({ [remote]: redirect(location) });
      const result = await load(new DefaultLoader({ lockfile: lockOf(''), fetch }), remote);
      expect(result).toMatchObject({ ok: false, code: 'include-not-allowed' });
      expect(asked).toEqual([remote]);
    }
  });

  it('stops after too many redirects', async () => {
    const { fetch } = server({ [remote]: redirect(remote) });
    const result = await load(
      new DefaultLoader({ lockfile: lockOf(''), fetch, maxRedirects: 2 }),
      remote,
    );
    expect(result).toMatchObject({ ok: false, code: 'include-not-found' });
    expect(!result.ok && result.message).toContain('more than 2 times');
  });

  it('refuses content larger than the limit, declared or streamed', async () => {
    const declared = server({
      [remote]: () => new Response('a'.repeat(10), { headers: { 'content-length': '1000' } }),
    });
    const streamed = server({ [remote]: () => new Response('a'.repeat(1000)) });
    for (const { fetch } of [declared, streamed]) {
      const loader = new DefaultLoader({ lockfile: lockOf(''), fetch, maxDocumentBytes: 100 });
      expect(await load(loader, remote)).toMatchObject({ ok: false, code: 'include-too-large' });
    }
  });

  it('gives up after the time limit', async () => {
    const fetch = ((_: URL, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as unknown as typeof globalThis.fetch;
    const result = await load(
      new DefaultLoader({ lockfile: lockOf(''), fetch, timeout: 20 }),
      remote,
    );
    expect(result).toMatchObject({ ok: false, code: 'include-not-found' });
    expect(!result.ok && result.message).toContain('took longer than 20 ms');
  });

  it('includes no local files', async () => {
    const content = 'domains: { a: { description: { $includeText: "file:///etc/hostname" } } }\n';
    const { fetch } = server({ [remote]: () => new Response(content) });
    const result = await check(
      { 'oecm.yaml': model(`models: ['${remote}']\n`) },
      { remote: new DefaultLoader({ lockfile: lockOf(content), fetch }) },
    );
    expect(codes(result)).toEqual(['include-not-allowed']);
    expect(result.diagnostics[0]?.message).toBe(
      'remote content cannot include the local file file:///etc/hostname',
    );
  });
});

describe('local files', () => {
  function directory(): string {
    const root = mkdtempSync(join(tmpdir(), 'oecm-loader-'));
    mkdirSync(join(root, 'model'));
    writeFileSync(join(root, 'secret.txt'), 'secret');
    return root;
  }

  it('reads only inside the directory of the model, or the roots given', async () => {
    const root = directory();
    writeFileSync(join(root, 'model/oecm.yaml'), model('name: { $includeText: ../secret.txt }\n'));
    const entry = join(root, 'model/oecm.yaml');
    const refused = await loadModel(entry);
    expect(codes(refused)).toEqual(['include-not-allowed']);
    expect(refused.diagnostics[0]?.message).toContain('is outside the allowed directories');
    const allowed = await loadModel(entry, { roots: [root] });
    expect(codes(allowed)).toEqual([]);
    expect((allowed.normalized as { name: string }).name).toBe('secret');
  });

  it('follows no symbolic link out of the allowed directories', async () => {
    const root = directory();
    symlinkSync(join(root, 'secret.txt'), join(root, 'model/link.txt'));
    writeFileSync(join(root, 'model/oecm.yaml'), model('name: { $includeText: ./link.txt }\n'));
    const result = await loadModel(join(root, 'model/oecm.yaml'));
    expect(codes(result)).toEqual(['include-not-allowed']);
    expect(result.diagnostics[0]?.message).toContain('outside the allowed directories');
  });

  it('refuses files larger than the limit, and models larger than the total', async () => {
    const root = directory();
    writeFileSync(join(root, 'model/a.txt'), 'a'.repeat(300));
    writeFileSync(join(root, 'model/b.txt'), 'b'.repeat(300));
    writeFileSync(
      join(root, 'model/oecm.yaml'),
      model('name: { $includeText: ./a.txt }\ndescription: { $includeText: ./b.txt }\n'),
    );
    const entry = join(root, 'model/oecm.yaml');
    expect(codes(await loadModel(entry, { maxDocumentBytes: 200 }))).toEqual([
      'include-too-large',
      'include-too-large',
    ]);
    expect(codes(await loadModel(entry, { maxTotalBytes: 500 }))).toEqual(['model-too-large']);
    expect(codes(await loadModel(pathToFileURL(entry)))).toEqual([]);
  });
});
