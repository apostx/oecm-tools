// The index of a model: where each entity is written, so that tools can read some entities without
// resolving the whole model (spec/composition.md#index).

import { readFileSync } from 'node:fs';
import { relative as relativePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import { canonicalize, cloneJson, sortMembers } from './canonical.ts';
import { createDiagnostic, type Diagnostic } from './diagnostics.ts';
import { DefaultLoader, LOCKFILE_NAME, readLockfile, type Loader } from './loader.ts';
import { defineMember, isContainer, isPlainObject } from './parse.ts';
import { escapeToken, formatPointer, parsePointer } from './pointer.ts';
import { resolveFragments } from './resolve.ts';
import { schemaPath } from './schema.ts';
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
  /**
   * JSON Pointers into each entity, such as "/description": reads only these parts of the
   * entities, and only the documents on the way to them. A part an entity lacks is left out.
   */
  select?: readonly string[];
  /** Reads documents; by default local files, and https content pinned in the lock file. */
  loader?: Loader;
  /**
   * The allowed directories, as paths; by default the directory of the index. The model and every
   * entity that the index points to must be in them.
   */
  roots?: readonly string[];
  /** The hosts that remote content may come from; by default any host whose content is pinned. */
  allowedHosts?: readonly string[];
  /** Path of the lock file; by default oecm.lock.json next to the root document. */
  lockfile?: string;
  /** Read remote content only from the cache. */
  offline?: boolean;
  fetch?: typeof globalThis.fetch;
}

export interface LoadedEntity {
  type: string;
  collection: string;
  /** The entity as the normalized form has it; undefined when parts of it were selected. */
  value?: unknown;
  /** The selected parts of the entity that it has, by JSON Pointer, as the normalized form has them. */
  parts?: Record<string, unknown>;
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
  const entities = new Map<string, LoadedEntity>();
  const modelUri = new URL(index.model, indexUri).href;
  const local = modelUri.startsWith('file:');
  const base = local ? new URL('.', modelUri) : undefined;
  // The index is data like any other: by default it reaches only the directory it is in.
  const roots = (
    options.roots?.map((root) => pathToFileURL(root).href) ??
    (indexUri.startsWith('file:') ? [new URL('.', indexUri).href] : [])
  ).map((root) => (root.endsWith('/') ? root : `${root}/`));
  if (local && !roots.some((root) => modelUri.startsWith(root))) {
    diagnostics.push(
      createDiagnostic(
        'index-invalid',
        `the model of the index, ${fileURLToPath(modelUri)}, is outside the allowed directories`,
        { uri: indexUri },
      ),
    );
    return { entities, documents: [], diagnostics, valid: false };
  }
  const loader =
    options.loader ??
    new DefaultLoader({
      lockfile: await readLockfile(
        options.lockfile ?? (base ? fileURLToPath(new URL(LOCKFILE_NAME, base)) : LOCKFILE_NAME),
      ),
      ...(base ? { cacheDirectory: fileURLToPath(new URL('.oecm/cache/', base)) } : {}),
      roots: roots.map((root) => fileURLToPath(root)),
      ...(options.allowedHosts === undefined ? {} : { allowedHosts: options.allowedHosts }),
      ...(options.offline === undefined ? {} : { offline: options.offline }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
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
  const select = options.select?.map((pointer) => formatPointer(parsePointer(pointer)));
  if (select?.includes('')) select.splice(0, select.length);
  const digests = new Map<string, string>();
  for (let step = 0; wave.length > 0; step++) {
    // What to read of each entity: the whole of it, or the selected parts that the index does not give.
    const requests: { id: string; pointer: string; uri: string }[] = [];
    for (const id of wave) {
      const entry = index.entities[id]!;
      for (const pointer of select?.length ? select : ['']) {
        if (pointer !== '' && setMember(entry, pointer) !== undefined) continue;
        requests.push({
          id,
          pointer,
          uri: new URL(`${entry.at}${pointerToFragment(pointer)}`, indexUri).href,
        });
      }
    }
    const read = await resolveFragments(
      requests.map((request) => request.uri),
      { loader, roots },
    );
    // A selected part that an entity lacks is not an error.
    const asked = new Set(
      requests.filter((request) => request.pointer !== '').map((request) => request.uri),
    );
    diagnostics.push(
      ...read.diagnostics.filter(
        (item) =>
          !(
            item.code === 'include-pointer-not-found' &&
            asked.has(item.location?.uri ?? '') &&
            item.message.endsWith('selects nothing')
          ),
      ),
    );
    for (const [uri, digest] of read.digests) digests.set(uri, digest);
    const values = new Map<string, Map<string, unknown>>();
    requests.forEach((request, position) => {
      const value = read.values[position];
      if (value === undefined) return;
      const map = values.get(request.id) ?? new Map<string, unknown>();
      map.set(request.pointer, value);
      values.set(request.id, map);
    });
    const next: string[] = [];
    for (const id of wave) {
      const entry = index.entities[id]!;
      const found = values.get(id);
      let targets: string[];
      if (select?.length) {
        const parts: Record<string, unknown> = {};
        for (const pointer of select) {
          const given = setMember(entry, pointer);
          const value = given ?? found?.get(pointer);
          if (value === undefined) continue;
          defineMember(
            parts,
            pointer,
            given === undefined
              ? normalizePart(value, pointer, entry)
              : sortMembers(cloneJson(given)),
          );
        }
        entities.set(id, { type: entry.type, collection: entry.collection, parts });
        targets = Object.entries(entry.references ?? {})
          .filter(([at]) =>
            select.some((pointer) => at === pointer || at.startsWith(`${pointer}/`)),
          )
          .map(([, target]) => target);
      } else {
        const value = found?.get('');
        if (value === undefined) continue;
        let normalized = withReferences(cloneJson(value), entry.references ?? {});
        for (const [pointer, member] of Object.entries(entry.set ?? {})) {
          if (isPlainObject(normalized))
            defineMember(normalized, parsePointer(pointer)[0]!, cloneJson(member));
        }
        normalized = sortMembers(normalized);
        entities.set(id, { type: entry.type, collection: entry.collection, value: normalized });
        targets = Object.values(entry.references ?? {});
      }
      if (step >= (options.depth ?? 0)) continue;
      for (const target of targets) {
        if (!entities.has(target) && !next.includes(target) && index.entities[target]) {
          next.push(target);
        }
      }
    }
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

/**
 * The entities as in the normalized form: by collection, then by identifier, sorted. Entities read
 * in part have their parts, by JSON Pointer.
 */
export function entitiesForm(entities: ReadonlyMap<string, LoadedEntity>): Record<string, unknown> {
  const form: Record<string, Record<string, unknown>> = {};
  for (const [id, entity] of entities) {
    form[entity.collection] ??= {};
    defineMember(form[entity.collection]!, id, entity.parts ?? entity.value);
  }
  return sortMembers(form);
}

/** The value that `set` of an entry gives at a pointer into the entity, if it gives one. */
function setMember(entry: IndexEntry, pointer: string): unknown {
  const tokens = parsePointer(pointer);
  const key = `/${escapeToken(tokens[0]!)}`;
  if (!entry.set || !Object.hasOwn(entry.set, key)) return undefined;
  return valueAt(entry.set[key], tokens.slice(1));
}

/** A part of an entity read at `pointer`, with its references in qualified form. */
function normalizePart(value: unknown, pointer: string, entry: IndexEntry): unknown {
  const references = entry.references ?? {};
  if (Object.hasOwn(references, pointer)) return references[pointer];
  const inside: Record<string, string> = {};
  for (const [at, target] of Object.entries(references)) {
    if (at.startsWith(`${pointer}/`)) inside[at.slice(pointer.length)] = target;
  }
  return sortMembers(withReferences(cloneJson(value), inside));
}

let indexValidator: ValidateFunction | undefined;

/** The validator of index.schema.json. */
function validateIndex(value: unknown): string[] {
  if (!indexValidator) {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    indexValidator = ajv.compile(
      JSON.parse(readFileSync(schemaPath('index.schema.json'), 'utf8')) as object,
    );
  }
  if (indexValidator(value)) return [];
  return (indexValidator.errors ?? []).map(
    (error) => `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`,
  );
}

/**
 * An index read from JSON text, checked against its schema; undefined, with diagnostics, when it
 * is not one. Its URI references must be relative, or https, and its pointers well formed.
 */
export function parseIndex(
  text: string,
  uri: string,
): { index?: ModelIndex; diagnostics: Diagnostic[] } {
  const invalid = (...messages: string[]) => ({
    diagnostics: messages.map((message) => createDiagnostic('index-invalid', message, { uri })),
  });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return invalid(`the index is not JSON: ${(error as Error).message}`);
  }
  if (isPlainObject(value) && value['indexVersion'] !== INDEX_VERSION) {
    return invalid(`the index must have "indexVersion": ${INDEX_VERSION}`);
  }
  const errors = validateIndex(value);
  if (errors.length > 0) return invalid(...errors.map((error) => `the index: ${error}`));
  const index = value as unknown as ModelIndex;
  const problems: string[] = [];
  const checkReference = (reference: string, where: string, fragment: boolean): void => {
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(reference)?.[1]?.toLowerCase();
    if (scheme !== undefined && scheme !== 'https') {
      problems.push(`${where}: "${reference}" must be a relative reference or an https URI`);
    } else if (scheme === undefined && (reference.startsWith('/') || reference.startsWith('\\'))) {
      problems.push(`${where}: "${reference}" must be relative to the index`);
    }
    const hash = reference.indexOf('#');
    if (fragment && (hash < 0 || !isPointer(decodeFragment(reference.slice(hash + 1))))) {
      problems.push(`${where}: "${reference}" needs a JSON Pointer as its fragment`);
    }
  };
  checkReference(index.model, '/model', false);
  for (const key of Object.keys(index.documents)) checkReference(key, '/documents', false);
  for (const [id, entry] of Object.entries(index.entities)) {
    const where = `/entities/${escapeToken(id)}`;
    checkReference(entry.at, `${where}/at`, true);
    for (const pointer of Object.keys(entry.references ?? {})) {
      if (!isPointer(pointer) || pointer === '') {
        problems.push(`${where}/references: "${pointer}" is not a JSON Pointer into the entity`);
      }
    }
  }
  if (problems.length > 0) return invalid(...problems.map((problem) => `the index: ${problem}`));
  return { index, diagnostics: [] };
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return '\u0000';
  }
}

function isPointer(text: string): boolean {
  try {
    parsePointer(text);
    return true;
  } catch {
    return false;
  }
}

/** Puts the qualified references in place of the written ones; only members the value has. */
function withReferences(value: unknown, references: Record<string, string>): unknown {
  for (const [pointer, target] of Object.entries(references)) {
    const tokens = parsePointer(pointer);
    const parent = valueAt(value, tokens.slice(0, -1));
    const key = tokens[tokens.length - 1];
    if (key !== undefined && isContainer(parent) && Object.hasOwn(parent, key)) {
      defineMember(parent as Record<string, unknown>, key, target);
    }
  }
  return value;
}

/** The value at some tokens, through own members only. */
function valueAt(value: unknown, tokens: readonly string[]): unknown {
  let current = value;
  for (const token of tokens) {
    if (!isContainer(current) || !Object.hasOwn(current, token)) return undefined;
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
