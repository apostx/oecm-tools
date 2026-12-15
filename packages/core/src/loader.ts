// Reads included documents: local files inside the allowed directories, and https content only
// when pinned in the lock file, within size and time limits.

import { createHash } from 'node:crypto';
import { mkdir, open, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiagnosticCode } from './diagnostics.ts';

export type LoadResult =
  { ok: true; bytes: Uint8Array } | { ok: false; code: DiagnosticCode; message: string };

export interface Loader {
  load(url: URL): Promise<LoadResult>;
}

export interface Lockfile {
  lockfileVersion: 1;
  resources: Record<string, { integrity: string }>;
}

export const LOCKFILE_NAME = 'oecm.lock.json';

/** The largest document a loader reads by default: 16 MiB. */
export const DEFAULT_MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
/** How long a loader waits for remote content by default, in milliseconds. */
export const DEFAULT_TIMEOUT = 30_000;
/** How many redirects a loader follows by default. */
export const DEFAULT_MAX_REDIRECTS = 5;

export function emptyLockfile(): Lockfile {
  return { lockfileVersion: 1, resources: {} };
}

/** Reads a lock file; a missing file gives an empty one. */
export async function readLockfile(path: string): Promise<Lockfile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyLockfile();
    throw error;
  }
  let parsed: Partial<Lockfile>;
  try {
    parsed = JSON.parse(text) as Partial<Lockfile>;
  } catch (error) {
    throw new LockfileError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  const resources = parsed.resources;
  if (
    parsed.lockfileVersion !== 1 ||
    typeof resources !== 'object' ||
    resources === null ||
    Object.values(resources).some((entry) => typeof entry?.integrity !== 'string')
  ) {
    throw new LockfileError(`${path} is not an OECM lock file of version 1`);
  }
  return { lockfileVersion: 1, resources };
}

/** A lock file that cannot be read. */
export class LockfileError extends Error {}

export async function writeLockfile(path: string, lockfile: Lockfile): Promise<void> {
  const resources: Lockfile['resources'] = {};
  for (const url of Object.keys(lockfile.resources).sort()) {
    resources[url] = { integrity: lockfile.resources[url]!.integrity };
  }
  await writeFile(path, `${JSON.stringify({ lockfileVersion: 1, resources }, null, 2)}\n`);
}

const ALGORITHMS = { sha256: 'sha256', sha384: 'sha384', sha512: 'sha512' } as const;
type Algorithm = keyof typeof ALGORITHMS;

/** Subresource Integrity string of some bytes, such as "sha256-…". */
export function integrityOf(bytes: Uint8Array, algorithm: Algorithm = 'sha256'): string {
  return `${algorithm}-${createHash(algorithm).update(bytes).digest('base64')}`;
}

function parseIntegrity(integrity: string): { algorithm: Algorithm; digest: string } | undefined {
  const match = /^(sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/.exec(integrity.trim());
  return match ? { algorithm: match[1] as Algorithm, digest: match[2]! } : undefined;
}

function matches(bytes: Uint8Array, integrity: string): boolean {
  const parsed = parseIntegrity(integrity);
  return parsed !== undefined && integrityOf(bytes, parsed.algorithm) === integrity.trim();
}

export interface DefaultLoaderOptions {
  lockfile?: Lockfile;
  /** Directory of the content cache, keyed by digest. Without it nothing is cached. */
  cacheDirectory?: string;
  /** Use only the cache for remote content. */
  offline?: boolean;
  /** Fetch and pin remote content that has no lock entry, instead of refusing it. */
  pinNew?: boolean;
  fetch?: typeof globalThis.fetch;
  /**
   * Directories that local files must be in, after symbolic links are followed. Without it, any
   * local file can be read; the resolver also checks the directories, before links are followed.
   */
  roots?: readonly string[];
  /** The largest document to read, in bytes. */
  maxDocumentBytes?: number;
  /** How long to wait for remote content, redirects included, in milliseconds. */
  timeout?: number;
  /** How many redirects to follow; each stays on the https origin it starts from. */
  maxRedirects?: number;
  /**
   * The hosts that remote content may come from, such as "schemas.example.com", or
   * "*.example.com" for its subdomains. Without it, any host whose content is pinned.
   */
  allowedHosts?: readonly string[];
}

/** Whether `host` is one of `allowed`: a host name, or `*.` and a domain for its subdomains. */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  return allowed.some((entry) => {
    const pattern = entry.trim().toLowerCase().replace(/\.$/, '');
    return pattern.startsWith('*.') ? name.endsWith(pattern.slice(1)) : name === pattern;
  });
}

/** Loads file: URLs from disk and https: URLs through the lock file. */
export class DefaultLoader implements Loader {
  readonly lockfile: Lockfile;
  /** Lock entries added by this loader when `pinNew` is set. */
  readonly pinned = new Map<string, string>();
  readonly #options: DefaultLoaderOptions;

  constructor(options: DefaultLoaderOptions = {}) {
    this.#options = options;
    this.lockfile = options.lockfile ?? emptyLockfile();
  }

  async load(url: URL): Promise<LoadResult> {
    if (url.protocol === 'file:') return this.#loadFile(url);
    if (url.protocol === 'https:') return this.#loadRemote(url);
    return {
      ok: false,
      code: 'include-unsupported-scheme',
      message: `"${url.protocol}" references are not supported; use a local file or https`,
    };
  }

  async #loadRemote(url: URL): Promise<LoadResult> {
    const key = url.href;
    const hosts = this.#options.allowedHosts;
    if (hosts !== undefined && !hostAllowed(url.hostname, hosts)) {
      return {
        ok: false,
        code: 'include-not-allowed',
        message: `${url.hostname} is not an allowed host (${hosts.join(', ') || 'none'})`,
      };
    }
    const entry = this.lockfile.resources[key];
    if (!entry) {
      if (!this.#options.pinNew) {
        return {
          ok: false,
          code: 'include-unpinned',
          message: `${key} is not pinned in the lock file; run "oecm lock" to pin it`,
        };
      }
      const fetched = await this.#fetch(url);
      if (!fetched.ok) return fetched;
      const integrity = integrityOf(fetched.bytes);
      this.lockfile.resources[key] = { integrity };
      this.pinned.set(key, integrity);
      await this.#store(integrity, fetched.bytes);
      return fetched;
    }
    if (!parseIntegrity(entry.integrity)) {
      return {
        ok: false,
        code: 'include-integrity-mismatch',
        message: `the lock entry of ${key} has an invalid integrity value`,
      };
    }
    const cached = await this.#cached(entry.integrity);
    if (cached) return { ok: true, bytes: cached };
    if (this.#options.offline) {
      return {
        ok: false,
        code: 'include-not-found',
        message: `${key} is not in the cache (offline)`,
      };
    }
    const fetched = await this.#fetch(url);
    if (!fetched.ok) return fetched;
    if (!matches(fetched.bytes, entry.integrity)) {
      return {
        ok: false,
        code: 'include-integrity-mismatch',
        message: `${key} does not match its lock entry ${entry.integrity}`,
      };
    }
    await this.#store(entry.integrity, fetched.bytes);
    return fetched;
  }

  async #fetch(url: URL): Promise<LoadResult> {
    if (this.#options.offline) {
      return {
        ok: false,
        code: 'include-not-found',
        message: `${url.href} cannot be fetched offline`,
      };
    }
    const fetch = this.#options.fetch ?? globalThis.fetch;
    const signal = AbortSignal.timeout(this.#options.timeout ?? DEFAULT_TIMEOUT);
    const maxRedirects = this.#options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
    let current = url;
    try {
      for (let redirects = 0; ; redirects++) {
        const response = await fetch(current, { redirect: 'manual', signal });
        const location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && location !== null) {
          await response.body?.cancel();
          const next = new URL(location, current);
          if (next.protocol !== 'https:' || next.origin !== url.origin) {
            return {
              ok: false,
              code: 'include-not-allowed',
              message: `${url.href} redirects to ${next.href}, outside ${url.origin}`,
            };
          }
          if (redirects >= maxRedirects) {
            return {
              ok: false,
              code: 'include-not-found',
              message: `${url.href} redirects more than ${maxRedirects} times`,
            };
          }
          current = next;
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          return {
            ok: false,
            code: 'include-not-found',
            message: `${url.href} answered ${response.status}`,
          };
        }
        return await this.#readBody(url, response);
      }
    } catch (error) {
      const reason =
        error instanceof Error && error.name === 'TimeoutError'
          ? `took longer than ${this.#options.timeout ?? DEFAULT_TIMEOUT} ms`
          : error instanceof Error
            ? error.message
            : String(error);
      return {
        ok: false,
        code: 'include-not-found',
        message: `${url.href} cannot be fetched: ${reason}`,
      };
    }
  }

  /** The body of a response, read up to the size limit. */
  async #readBody(url: URL, response: Response): Promise<LoadResult> {
    const limit = this.#options.maxDocumentBytes ?? DEFAULT_MAX_DOCUMENT_BYTES;
    const tooLarge: LoadResult = {
      ok: false,
      code: 'include-too-large',
      message: `${url.href} is larger than ${limit} bytes`,
    };
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > limit) {
      await response.body?.cancel();
      return tooLarge;
    }
    if (!response.body) return { ok: true, bytes: new Uint8Array() };
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return tooLarge;
      }
      chunks.push(value);
    }
    return { ok: true, bytes: new Uint8Array(Buffer.concat(chunks)) };
  }

  /** A local file inside the allowed directories, after symbolic links, up to the size limit. */
  async #loadFile(url: URL): Promise<LoadResult> {
    const path = fileURLToPath(url);
    const limit = this.#options.maxDocumentBytes ?? DEFAULT_MAX_DOCUMENT_BYTES;
    try {
      const roots = this.#options.roots;
      if (roots !== undefined) {
        const real = await realpath(path);
        const inside = await Promise.all(
          roots.map(async (root) => isInside(await realpath(root).catch(() => root), real)),
        );
        if (!inside.includes(true)) {
          return {
            ok: false,
            code: 'include-not-allowed',
            message: `${path} leads to ${real}, outside the allowed directories`,
          };
        }
      }
      const handle = await open(path, 'r');
      try {
        const { size } = await handle.stat();
        if (size > limit) {
          return {
            ok: false,
            code: 'include-too-large',
            message: `${path} is larger than ${limit} bytes`,
          };
        }
        return { ok: true, bytes: new Uint8Array(await handle.readFile()) };
      } finally {
        await handle.close();
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return {
        ok: false,
        code: 'include-not-found',
        message:
          code === 'ENOENT'
            ? `${path} does not exist`
            : `${path} cannot be read (${code ?? String(error)})`,
      };
    }
  }

  #cachePath(integrity: string): string | undefined {
    const parsed = parseIntegrity(integrity);
    if (!parsed || !this.#options.cacheDirectory) return undefined;
    const hex = Buffer.from(parsed.digest, 'base64').toString('hex');
    return join(this.#options.cacheDirectory, parsed.algorithm, hex);
  }

  async #cached(integrity: string): Promise<Uint8Array | undefined> {
    const path = this.#cachePath(integrity);
    if (!path) return undefined;
    try {
      const bytes = new Uint8Array(await readFile(path));
      return matches(bytes, integrity) ? bytes : undefined;
    } catch {
      return undefined;
    }
  }

  async #store(integrity: string, bytes: Uint8Array): Promise<void> {
    const path = this.#cachePath(integrity);
    if (!path) return;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
}

/** Whether `path` is `directory` or inside it. */
function isInside(directory: string, path: string): boolean {
  const way = relative(directory, path);
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way));
}

/** Decodes UTF-8 text, removing a byte order mark and normalizing line endings to LF. */
export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes).replace(/\r\n?/g, '\n');
}

/** Serves documents from memory, keyed by URL; for tests and for tools without a file system. */
export class MemoryLoader implements Loader {
  readonly #files = new Map<string, Uint8Array>();

  constructor(files: Record<string, string | Uint8Array> = {}) {
    for (const [url, content] of Object.entries(files)) this.set(url, content);
  }

  set(url: string | URL, content: string | Uint8Array): void {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    this.#files.set(new URL(url).href, bytes);
  }

  async load(url: URL): Promise<LoadResult> {
    const bytes = this.#files.get(url.href);
    return bytes
      ? { ok: true, bytes }
      : { ok: false, code: 'include-not-found', message: `${url.href} does not exist` };
  }
}
