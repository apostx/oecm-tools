// The index of a model: where each entity is written, so that tools can read some entities without
// resolving the whole model (spec/composition.md#index).

import { relative as relativePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalize, cloneJson, sortMembers } from './canonical.ts';
import { createDiagnostic, type Diagnostic } from './diagnostics.ts';
import { DefaultLoader, LOCKFILE_NAME, readLockfile, type Loader } from './loader.ts';
import { defineMember, isContainer, isPlainObject } from './parse.ts';
import { escapeToken, formatPointer, parsePointer } from './pointer.ts';
import { resolveFragments } from './resolve.ts';
import type { ModelResult } from './validate.ts';

export const INDEX_VERSION = 1;
export const INDEX_NAME = 'oecm.index.json';

export interface IndexEntry {
  /** The entity type, such as "component". */
  type: string;
  /** The collection, such as "components". */
  collection: string;
  /** Where the entity is written: a URI reference to its node, relative to the index. */
  at: string;
  /** The references of the entity in qualified form, by JSON Pointer from the entity. */
  references?: Record<string, string>;
  /** Members that the normalized form gives otherwise, such as an inherited language. */
  set?: Record<string, unknown>;
}

export interface ModelIndex {
  indexVersion: typeof INDEX_VERSION;
  /** The root document of the model, relative to the index. */
  model: string;
  /** The SHA-256 integrity of every document of the model, by URI reference. */
  documents: Record<string, string>;
  /** The entities, by qualified identifier, in document order. */
  entities: Record<string, IndexEntry>;
}

/** The index of a valid model, to be written at `indexUri`. */
export function buildIndex(result: ModelResult, indexUri: string): ModelIndex {
  const normalized = result.normalized;
  if (!normalized) throw new Error('only valid models are indexed');
  const documents: Record<string, string> = {};
  for (const uri of [...result.digests.keys()].sort()) {
    documents[reference(indexUri, uri)] = result.digests.get(uri)!;
  }
  const references = new Map<string, Record<string, string>>();
  for (const item of result.references) {
    if (item.owner === undefined) continue;
    const owner = result.entities.get(item.owner)!;
    const relative = item.path.slice(owner.path.length);
    const map = references.get(item.owner) ?? {};
    map[relative] = item.target;
    references.set(item.owner, map);
  }
  const entities: Record<string, IndexEntry> = {};
  for (const entity of result.entities.values()) {
    const tokens = parsePointer(entity.path);
    const key = tokens[tokens.length - 1]!;
    const collection = valueAt(result.resolved, tokens.slice(0, -1));
    const origin = isContainer(collection) ? result.sourceMap.container(collection) : undefined;
    if (!origin) continue;
    const pointer = `${origin.pointer}/${escapeToken(key)}`;
    const entry: IndexEntry = {
      type: entity.type,
      collection: entity.collection,
      at: `${reference(indexUri, origin.document.uri)}#${pointerToFragment(pointer)}`,
    };
    const owned = references.get(entity.id);
    if (owned) entry.references = owned;
    // What the normalized form gives otherwise than the written entity with qualified references.
    const written = withReferences(cloneJson(entity.value), owned ?? {});
    const wanted = (normalized[entity.collection] as Record<string, unknown>)[entity.id];
    if (isPlainObject(wanted) && isPlainObject(written)) {
      const set: Record<string, unknown> = {};
      for (const [member, value] of Object.entries(wanted)) {
        const own = written[member];
        if (own === undefined || canonicalize(value) !== canonicalize(own)) {
          set[`/${escapeToken(member)}`] = value;
        }
      }
      if (Object.keys(set).length > 0) entry.set = set;
    }
    entities[entity.id] = entry;
  }
  return {
    indexVersion: INDEX_VERSION,
    model: reference(indexUri, result.rootUri),
    documents,
    entities,
  };
}

export interface LoadEntitiesOptions {
  /** Also reads the entities that the chosen ones refer to, this many steps away; 0 by default. */
  depth?: number;
  /** Reads documents; by default local files, and https content pinned in the lock file. */
  loader?: Loader;
  /** The allowed directories, as paths; by default the directory of the model. */
  roots?: readonly string[];
  /** Path of the lock file; by default oecm.lock.json next to the root document. */
  lockfile?: string;
  /** Read remote content only from the cache. */
  offline?: boolean;
  fetch?: typeof globalThis.fetch;
}

export interface LoadedEntity {
  type: string;
  collection: string;
  /** The entity as the normalized form has it. */
  value: unknown;
}

export interface EntitiesResult {
  /** The entities read, by qualified identifier: the chosen ones, then those they refer to. */
  entities: Map<string, LoadedEntity>;
  /** URIs of the documents that were read. */
  documents: string[];
  diagnostics: Diagnostic[];
  /** Whether nothing went wrong. */
  valid: boolean;
}

/**
 * Reads some entities of a model through its index, as its normalized form has them, reading only
 * the documents that hold them. Documents that changed since the index was made are reported.
 */
export async function loadEntities(
  index: ModelIndex,
  indexUri: string,
  ids: readonly string[],
  options: LoadEntitiesOptions = {},
): Promise<EntitiesResult> {
  const diagnostics: Diagnostic[] = [];
  const modelUri = new URL(index.model, indexUri).href;
  const local = modelUri.startsWith('file:');
  const base = local ? new URL('.', modelUri) : undefined;
  const roots = options.roots?.map((root) => pathToFileURL(root).href) ?? (base ? [base.href] : []);
  const loader =
    options.loader ??
    new DefaultLoader({
      lockfile: await readLockfile(
        options.lockfile ?? (base ? fileURLToPath(new URL(LOCKFILE_NAME, base)) : LOCKFILE_NAME),
      ),
      ...(base ? { cacheDirectory: fileURLToPath(new URL('.oecm/cache/', base)) } : {}),
      roots: roots.map((root) => fileURLToPath(root)),
      ...(options.offline === undefined ? {} : { offline: options.offline }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  const entities = new Map<string, LoadedEntity>();
  let wave = [...new Set(ids)];
  for (const id of wave) {
    if (index.entities[id] === undefined) {
      diagnostics.push(
        createDiagnostic('index-unknown-entity', `the index has no entity "${id}"`, {
          uri: indexUri,
        }),
      );
    }
  }
  wave = wave.filter((id) => index.entities[id] !== undefined);
  const digests = new Map<string, string>();
  for (let step = 0; wave.length > 0; step++) {
    const entries = wave.map((id) => index.entities[id]!);
    const read = await resolveFragments(
      entries.map((entry) => new URL(entry.at, indexUri).href),
      { loader, roots },
    );
    diagnostics.push(...read.diagnostics);
    for (const [uri, digest] of read.digests) digests.set(uri, digest);
    const next: string[] = [];
    wave.forEach((id, position) => {
      const entry = entries[position]!;
      const value = read.values[position];
      if (value === undefined) return;
      let normalized = withReferences(cloneJson(value), entry.references ?? {});
      for (const [pointer, member] of Object.entries(entry.set ?? {})) {
        if (isPlainObject(normalized))
          defineMember(normalized, parsePointer(pointer)[0]!, cloneJson(member));
      }
      normalized = sortMembers(normalized);
      entities.set(id, { type: entry.type, collection: entry.collection, value: normalized });
      if (step >= (options.depth ?? 0)) return;
      for (const target of Object.values(entry.references ?? {})) {
        if (!entities.has(target) && !next.includes(target) && index.entities[target]) {
          next.push(target);
        }
      }
    });
    wave = next.filter((id) => !entities.has(id));
  }
  for (const [uri, digest] of digests) {
    const key = reference(indexUri, uri);
    const known = index.documents[key];
    if (known === digest) continue;
    diagnostics.push(
      createDiagnostic(
        'index-stale',
        known === undefined
          ? `${key} is not a document of the index; make the index again`
          : `${key} changed since the index was made; make the index again`,
        { uri },
      ),
    );
  }
  return {
    entities,
    documents: [...digests.keys()],
    diagnostics,
    valid: !diagnostics.some((item) => item.severity === 'error'),
  };
}

/** The entities as in the normalized form: by collection, then by identifier, sorted. */
export function entitiesForm(entities: ReadonlyMap<string, LoadedEntity>): Record<string, unknown> {
  const form: Record<string, Record<string, unknown>> = {};
  for (const [id, entity] of entities) {
    form[entity.collection] ??= {};
    defineMember(form[entity.collection]!, id, entity.value);
  }
  return sortMembers(form);
}

/** An index read from JSON text; undefined, with a diagnostic, when it is not one. */
export function parseIndex(
  text: string,
  uri: string,
): { index?: ModelIndex; diagnostics: Diagnostic[] } {
  const invalid = (message: string) => ({
    diagnostics: [createDiagnostic('index-invalid', message, { uri })],
  });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return invalid(`the index is not JSON: ${(error as Error).message}`);
  }
  if (!isPlainObject(value)) return invalid('the index must be an object');
  if (value['indexVersion'] !== INDEX_VERSION) {
    return invalid(`the index must have "indexVersion": ${INDEX_VERSION}`);
  }
  if (typeof value['model'] !== 'string') return invalid('the index needs "model"');
  if (!isPlainObject(value['documents']) || !isPlainObject(value['entities'])) {
    return invalid('the index needs "documents" and "entities"');
  }
  for (const [id, entry] of Object.entries(value['entities'])) {
    if (
      !isPlainObject(entry) ||
      typeof entry['type'] !== 'string' ||
      typeof entry['collection'] !== 'string' ||
      typeof entry['at'] !== 'string'
    ) {
      return invalid(`the entry of "${id}" needs "type", "collection" and "at"`);
    }
  }
  return { index: value as unknown as ModelIndex, diagnostics: [] };
}

function withReferences(value: unknown, references: Record<string, string>): unknown {
  for (const [pointer, target] of Object.entries(references)) {
    const tokens = parsePointer(pointer);
    const parent = valueAt(value, tokens.slice(0, -1));
    if (isContainer(parent))
      (parent as Record<string, unknown>)[tokens[tokens.length - 1]!] = target;
  }
  return value;
}

function valueAt(value: unknown, tokens: readonly string[]): unknown {
  let current = value;
  for (const token of tokens) {
    if (!isContainer(current)) return undefined;
    current = (current as Record<string, unknown>)[token];
  }
  return current;
}

/** A URI reference to `uri` from the index: a relative path for local files, else the URI. */
function reference(indexUri: string, uri: string): string {
  if (!indexUri.startsWith('file:') || !uri.startsWith('file:')) return uri;
  const from = fileURLToPath(new URL('.', indexUri));
  const path = relativePath(from, fileURLToPath(uri)).split(/[\\/]/);
  return path.map((segment) => encodeURIComponent(segment)).join('/');
}

/** A JSON Pointer in the fragment form of a URI, percent-encoded where it needs to be. */
function pointerToFragment(pointer: string): string {
  return formatPointer(parsePointer(pointer)).replace(
    /[^A-Za-z0-9\-._~!$&'()*+,;=:@/?]/g,
    (character) =>
      [...new TextEncoder().encode(character)]
        .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)
        .join(''),
  );
}
