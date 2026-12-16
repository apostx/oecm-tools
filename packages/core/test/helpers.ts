import {
  MemoryLoader,
  resolveRoot,
  validateResolved,
  type Diagnostic,
  type Loader,
  type ModelResult,
  type ValidateOptions,
} from '../src/index.ts';

export const BASE = 'file:///models/';

/**
 * Resolves and validates documents held in memory; the first one is the root. URLs other than
 * file: ones go to `remote` when it is given.
 */
export async function check(
  files: Record<string, string | Uint8Array>,
  options: ValidateOptions & {
    remote?: Loader;
    maxNodes?: number;
    maxDocumentBytes?: number;
    maxTotalBytes?: number;
    roots?: string[];
  } = {},
): Promise<ModelResult> {
  const names = Object.keys(files);
  const memory = new MemoryLoader(
    Object.fromEntries(names.map((name) => [new URL(name, BASE).href, files[name]!])),
  );
  const remote = options.remote;
  const loader: Loader = remote
    ? { load: (url) => (url.protocol === 'file:' ? memory.load(url) : remote.load(url)) }
    : memory;
  const resolution = await resolveRoot(new URL(names[0]!, BASE).href, {
    loader,
    ...(options.maxNodes === undefined ? {} : { maxNodes: options.maxNodes }),
    ...(options.maxDocumentBytes === undefined
      ? {}
      : { maxDocumentBytes: options.maxDocumentBytes }),
    ...(options.maxTotalBytes === undefined ? {} : { maxTotalBytes: options.maxTotalBytes }),
    ...(options.roots === undefined ? {} : { roots: options.roots }),
  });
  return validateResolved(resolution, options);
}

/** Codes of the diagnostics, in order. */
export function codes(result: { diagnostics: readonly Diagnostic[] }): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** "file:line:column code" of every diagnostic, with the file relative to BASE. */
export function where(result: { diagnostics: readonly Diagnostic[] }): string[] {
  return result.diagnostics.map((diagnostic) => {
    const location = diagnostic.location;
    const file = location?.uri.startsWith(BASE) ? location.uri.slice(BASE.length) : location?.uri;
    return `${file}:${location?.line}:${location?.column} ${diagnostic.code}`;
  });
}

/** A root model document with the given YAML body. */
export function model(body: string): string {
  return `oecm: '1.0'\n${body}`;
}
