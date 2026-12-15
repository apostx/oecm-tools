// Resolves $include and $includeText, and the string shorthand of nested models.

import { createDiagnostic, type Diagnostic, type Location } from './diagnostics.ts';
import { fileURLToPath } from 'node:url';
import {
  decodeText,
  DEFAULT_MAX_DOCUMENT_BYTES,
  integrityOf,
  type Loader,
  type LoadResult,
} from './loader.ts';
import { LineCounter } from 'yaml';
import {
  isContainer,
  isPlainObject,
  nodeLocation,
  parseSource,
  SourceMap,
  type ContainerOrigin,
  type SlotOrigin,
  type SourceDocument,
} from './parse.ts';
import {
  escapeToken,
  fragmentToPointer,
  isWithin,
  parsePointer,
  PointerSyntaxError,
} from './pointer.ts';

export const INCLUDE = '$include';
export const INCLUDE_TEXT = '$includeText';

export interface ResolveOptions {
  loader: Loader;
  /** Largest number of nodes of the resolved model, counted with repetitions. */
  maxNodes?: number;
  /**
   * The directories, as file: URLs, that local documents must be in; by default the directory of
   * a local root document. The root document itself is always read.
   */
  roots?: readonly string[];
  /** The largest document, in bytes. */
  maxDocumentBytes?: number;
  /** The largest total of the documents read, in bytes. */
  maxTotalBytes?: number;
}

export interface ResolveResult {
  /** The resolved root value; undefined when the root document cannot be read. */
  root?: unknown;
  rootUri: string;
  sourceMap: SourceMap;
  diagnostics: Diagnostic[];
  /** Include objects that could not be resolved and stay in place. */
  failedIncludes: ReadonlySet<object>;
  /** URIs of the documents that were read. */
  documents: string[];
  /** The SHA-256 integrity of each document read, by URI, as in the lock file. */
  digests: Map<string, string>;
}

const FAILED = Symbol('failed');
type Outcome = unknown | typeof FAILED;

interface LoadedDocument {
  document?: SourceDocument;
  value?: unknown;
  failure?: { code: Diagnostic['code']; message: string };
  /** Parse problems are reported once, at the first include of the document. */
  diagnostics: Diagnostic[];
}

/** Where a node sits in the document it was written in, for cycle detection. */
interface Position {
  uri: string;
  pointer: string;
}

export const DEFAULT_MAX_NODES = 1_000_000;
/** The largest total of the documents of a model by default: 256 MiB. */
export const DEFAULT_MAX_TOTAL_BYTES = 256 * 1024 * 1024;

export async function resolveRoot(
  rootUri: string,
  options: ResolveOptions,
): Promise<ResolveResult> {
  const resolver = new Resolver(options);
  const root = await resolver.resolveRoot(rootUri);
  return {
    root: root === FAILED ? undefined : root,
    rootUri,
    sourceMap: resolver.sourceMap,
    diagnostics: resolver.diagnostics,
    failedIncludes: resolver.failedIncludes,
    documents: [...resolver.documents.keys()],
    digests: resolver.digests,
  };
}

export interface FragmentsResult {
  /** The resolved nodes, in the order of the URIs; undefined for those that failed. */
  values: unknown[];
  diagnostics: Diagnostic[];
  /** URIs of the documents that were read. */
  documents: string[];
  digests: Map<string, string>;
}

/**
 * Resolves nodes of documents, such as `file:///m/orders.yaml#/components/api`, with the includes
 * they hold, as includes of those URIs would: for reading parts of a model. Documents are read
 * once. The directory of the first URI is the allowed one unless `roots` says otherwise.
 */
export async function resolveFragments(
  uris: readonly string[],
  options: ResolveOptions,
): Promise<FragmentsResult> {
  const resolver = new Resolver(options);
  const values: unknown[] = [];
  for (const uri of uris) {
    const value = await resolver.resolveFragment(uri);
    values.push(value === FAILED ? undefined : value);
  }
  return {
    values,
    diagnostics: resolver.diagnostics,
    documents: [...resolver.documents.keys()],
    digests: resolver.digests,
  };
}

class Resolver {
  readonly sourceMap = new SourceMap();
  readonly diagnostics: Diagnostic[] = [];
  readonly failedIncludes = new Set<object>();
  readonly documents = new Map<string, Promise<LoadedDocument>>();
  readonly digests = new Map<string, string>();
  readonly #options: ResolveOptions;
  /** Results per include object, so that every include is resolved once. */
  readonly #includeResults = new WeakMap<object, Outcome>();
  /** Include objects being resolved; meeting one again is a cycle. */
  readonly #pending = new WeakSet<object>();
  /** Containers whose includes have been, or are being, resolved. */
  readonly #walked = new WeakSet<object>();
  /** Positions of the containers being walked, innermost last. */
  readonly #active: Position[] = [];
  /** The directories that local documents must be in, as file: URLs ending with "/". */
  #roots: string[] | undefined;
  /** The bytes read so far. */
  #bytes = 0;

  constructor(options: ResolveOptions) {
    this.#options = options;
  }

  /** The URIs of the includes that resolveFragment makes. */
  readonly #fragments = new WeakMap<object, string>();

  async resolveFragment(uri: string): Promise<Outcome> {
    if (this.#roots === undefined) this.#setRoots(uri);
    const include = { [INCLUDE]: uri };
    this.#fragments.set(include, uri);
    return this.#resolveInclude(include, uri);
  }

  #setRoots(rootUri: string): void {
    const roots =
      this.#options.roots ?? (rootUri.startsWith('file:') ? [new URL('.', rootUri).href] : []);
    this.#roots = roots.map((root) => (root.endsWith('/') ? root : `${root}/`));
  }

  async resolveRoot(rootUri: string): Promise<Outcome> {
    this.#setRoots(rootUri);
    const loaded = await this.#document(rootUri);
    this.diagnostics.push(...loaded.diagnostics);
    loaded.diagnostics = [];
    if (loaded.failure) {
      this.diagnostics.push(
        createDiagnostic(loaded.failure.code, loaded.failure.message, { uri: rootUri }),
      );
      return FAILED;
    }
    if (loaded.value === undefined) return FAILED;
    let root = await this.#resolveValue(loaded.value, { uri: rootUri, pointer: '' });
    if (root === FAILED) return FAILED;
    root = await this.#resolveModels(root, []);
    const limit = this.#options.maxNodes ?? DEFAULT_MAX_NODES;
    if (countNodes(root, limit) > limit) {
      this.diagnostics.push(
        createDiagnostic('model-too-large', `the resolved model has more than ${limit} nodes`, {
          uri: rootUri,
          line: 1,
          column: 1,
        }),
      );
      return FAILED;
    }
    return root;
  }

  #document(uri: string): Promise<LoadedDocument> {
    let pending = this.documents.get(uri);
    if (!pending) {
      pending = this.#loadDocument(uri);
      this.documents.set(uri, pending);
    }
    return pending;
  }

  async #loadDocument(uri: string): Promise<LoadedDocument> {
    const result = await this.#load(uri);
    if (!result.ok)
      return { failure: { code: result.code, message: result.message }, diagnostics: [] };
    const parsed = parseSource(uri, decodeText(result.bytes), this.sourceMap);
    return { document: parsed.document, value: parsed.value, diagnostics: parsed.diagnostics };
  }

  async #loadText(uri: string): Promise<{ text?: string; failure?: LoadedDocument['failure'] }> {
    const result = await this.#load(uri);
    if (!result.ok) return { failure: { code: result.code, message: result.message } };
    return { text: decodeText(result.bytes) };
  }

  /** Loads a document within the size limits. */
  async #load(uri: string): Promise<LoadResult> {
    const result = await this.#options.loader.load(new URL(uri));
    if (!result.ok) return result;
    const limit = this.#options.maxDocumentBytes ?? DEFAULT_MAX_DOCUMENT_BYTES;
    if (result.bytes.byteLength > limit) {
      return {
        ok: false,
        code: 'include-too-large',
        message: `${uri} is larger than ${limit} bytes`,
      };
    }
    this.#bytes += result.bytes.byteLength;
    const total = this.#options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
    if (this.#bytes > total) {
      return {
        ok: false,
        code: 'model-too-large',
        message: `the documents of the model are larger than ${total} bytes together`,
      };
    }
    this.digests.set(uri, integrityOf(result.bytes));
    return result;
  }

  /**
   * Whether a document may include `target`: remote content includes no local files, and local
   * files are inside the allowed directories.
   */
  #refusal(target: URL, baseUri: string): string | undefined {
    if (target.protocol !== 'file:') return undefined;
    if (!baseUri.startsWith('file:'))
      return `remote content cannot include the local file ${target.href}`;
    const roots = this.#roots ?? [];
    if (roots.some((root) => target.href.startsWith(root))) return undefined;
    const allowed = roots.map((root) => fileURLToPath(root)).join(', ');
    return `${fileURLToPath(target)} is outside the allowed directories (${allowed})`;
  }

  /** Replaces the includes in `value`, which sits at `position` of its own document. */
  async #resolveValue(value: unknown, position: Position): Promise<Outcome> {
    if (isPlainObject(value) && isIncludeLike(value)) {
      return this.#resolveInclude(value, position.uri);
    }
    if (!isContainer(value) || this.#walked.has(value)) return value;
    this.#walked.add(value);
    const home = this.sourceMap.container(value);
    const here: Position = home ? { uri: home.document.uri, pointer: home.pointer } : position;
    this.#active.push(here);
    try {
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        const child = record[key];
        if (!isContainer(child)) continue;
        const childPosition = { uri: here.uri, pointer: `${here.pointer}/${escapeToken(key)}` };
        const resolved = await this.#resolveValue(child, childPosition);
        if (resolved === FAILED || resolved === child) continue;
        record[key] = resolved;
        this.sourceMap.setSlot(value, key, this.#slotOrigin(child, resolved));
      }
    } finally {
      this.#active.pop();
    }
    return value;
  }

  #slotOrigin(include: object, resolved: unknown): SlotOrigin {
    const recorded = this.#includeOrigins.get(include);
    if (recorded) return recorded;
    const origin = isContainer(resolved) ? this.sourceMap.container(resolved) : undefined;
    if (origin) return { kind: 'node', document: origin.document, node: origin.node };
    const home = this.sourceMap.container(include);
    return { kind: 'node', document: home!.document, node: home!.node };
  }

  readonly #includeOrigins = new WeakMap<object, SlotOrigin>();

  async #resolveInclude(include: Record<string, unknown>, baseUri: string): Promise<Outcome> {
    if (this.#pending.has(include)) {
      return this.#fail(
        'include-cycle',
        'this include depends on itself',
        this.#locateInclude(include),
      );
    }
    if (this.#includeResults.has(include)) return this.#includeResults.get(include);
    this.#pending.add(include);
    let outcome: Outcome;
    try {
      outcome = await this.#doResolveInclude(include, baseUri);
    } finally {
      this.#pending.delete(include);
    }
    this.#includeResults.set(include, outcome);
    if (outcome === FAILED) this.failedIncludes.add(include);
    return outcome;
  }

  async #doResolveInclude(include: Record<string, unknown>, baseUri: string): Promise<Outcome> {
    const site = this.#locateInclude(include);
    const keys = Object.keys(include);
    const keyword = keys.includes(INCLUDE) ? INCLUDE : INCLUDE_TEXT;
    const reference = include[keyword];
    if (keys.length !== 1) {
      return this.#fail(
        'include-invalid',
        `an include must have no members besides "${keyword}"`,
        site,
      );
    }
    if (typeof reference !== 'string' || reference.trim() === '') {
      return this.#fail('include-invalid', `"${keyword}" must be a non-empty URI reference`, site);
    }
    let target: URL;
    try {
      target = new URL(reference, baseUri);
    } catch {
      return this.#fail('include-invalid', `"${reference}" is not a valid URI reference`, site);
    }
    const refusal = this.#refusal(target, baseUri);
    if (refusal !== undefined) return this.#fail('include-not-allowed', refusal, site);
    const fragment = target.hash === '' ? undefined : target.hash.slice(1);
    target.hash = '';
    const uri = target.href;
    if (keyword === INCLUDE_TEXT) {
      if (fragment !== undefined || reference.includes('#')) {
        return this.#fail(
          'include-invalid',
          '"$includeText" references cannot have a fragment',
          site,
        );
      }
      const loaded = await this.#loadText(uri);
      if (loaded.failure) return this.#fail(loaded.failure.code, loaded.failure.message, site);
      const lineCounter = new LineCounter();
      lineCounter.addNewLine(0);
      this.#includeOrigins.set(include, { kind: 'text', document: { uri, lineCounter } });
      return loaded.text!;
    }
    let pointer: string;
    let tokens: string[];
    try {
      pointer = fragment === undefined ? '' : fragmentToPointer(fragment);
      tokens = parsePointer(pointer);
    } catch (error) {
      const message = error instanceof PointerSyntaxError ? error.message : String(error);
      return this.#fail('include-invalid', message, site);
    }
    const loaded = await this.#document(uri);
    if (loaded.diagnostics.length > 0) {
      this.diagnostics.push(...loaded.diagnostics);
      loaded.diagnostics = [];
    }
    if (loaded.failure) return this.#fail(loaded.failure.code, loaded.failure.message, site);
    if (loaded.value === undefined) {
      return this.#fail('include-not-found', `${uri} could not be parsed`, site);
    }
    // Walk the pointer; includes on the way are resolved first.
    let current: unknown = loaded.value;
    let position: Position = { uri, pointer: '' };
    let parent: unknown;
    let parentKey: string | undefined;
    for (const token of tokens) {
      if (isPlainObject(current) && isIncludeLike(current)) {
        const resolved = await this.#resolveInclude(current, position.uri);
        if (resolved === FAILED)
          return this.#fail(
            'include-pointer-not-found',
            `${describe(uri, pointer)} passes through an include that failed`,
            site,
          );
        current = resolved;
        const home = isContainer(current) ? this.sourceMap.container(current) : undefined;
        if (home) position = { uri: home.document.uri, pointer: home.pointer };
      }
      if (
        !isContainer(current) ||
        !Object.hasOwn(current, token) ||
        (Array.isArray(current) && !/^(0|[1-9][0-9]*)$/.test(token))
      ) {
        return this.#fail(
          'include-pointer-not-found',
          `${describe(uri, pointer)} selects nothing`,
          site,
        );
      }
      parent = current;
      parentKey = token;
      current = (current as Record<string, unknown>)[token];
      const home = isContainer(current) ? this.sourceMap.container(current) : undefined;
      position = home
        ? { uri: home.document.uri, pointer: home.pointer }
        : { uri: position.uri, pointer: `${position.pointer}/${escapeToken(token)}` };
    }
    if (this.#isCycle(position)) {
      return this.#fail(
        'include-cycle',
        `including ${describe(uri, pointer)} creates a cycle`,
        site,
      );
    }
    const resolved = await this.#resolveValue(current, position);
    if (resolved === FAILED) return FAILED;
    if (isContainer(parent) && parentKey !== undefined && resolved !== current) {
      (parent as Record<string, unknown>)[parentKey] = resolved;
      if (isContainer(current))
        this.sourceMap.setSlot(parent, parentKey, this.#slotOrigin(current, resolved));
    }
    if (!isContainer(resolved) && isContainer(parent) && parentKey !== undefined) {
      const origin = this.sourceMap.container(parent);
      const node = origin?.values.get(parentKey) ?? null;
      if (origin)
        this.#includeOrigins.set(include, { kind: 'node', document: origin.document, node });
    } else if (!isContainer(resolved) && loaded.document) {
      this.#includeOrigins.set(include, { kind: 'text', document: loaded.document });
    }
    return resolved;
  }

  /** A target is a cycle when a container being walked lies within it. */
  #isCycle(target: Position): boolean {
    return this.#active.some(
      (active) => active.uri === target.uri && isWithin(active.pointer, target.pointer),
    );
  }

  /** Nested models given as strings are includes, relative to the document of their list. */
  async #resolveModels(model: unknown, chain: object[]): Promise<unknown> {
    if (!isPlainObject(model)) return model;
    if (chain.includes(model)) return model;
    const models = model['models'];
    if (!Array.isArray(models)) return model;
    const listOrigin = this.sourceMap.container(models);
    // The models being aggregated count as walked, so that including one of them is a cycle.
    const positions = [model, models].flatMap((container) => {
      const origin = this.sourceMap.container(container);
      return origin ? [{ uri: origin.document.uri, pointer: origin.pointer }] : [];
    });
    this.#active.push(...positions);
    try {
      await this.#resolveModelList(model, models, listOrigin, chain);
    } finally {
      this.#active.splice(this.#active.length - positions.length, positions.length);
    }
    return model;
  }

  async #resolveModelList(
    model: Record<string, unknown>,
    models: unknown[],
    listOrigin: ContainerOrigin | undefined,
    chain: object[],
  ): Promise<void> {
    for (let index = 0; index < models.length; index++) {
      let item = models[index];
      if (typeof item === 'string' && listOrigin) {
        const include: Record<string, unknown> = { [INCLUDE]: item };
        this.sourceMap.setContainer(include, {
          ...listOrigin,
          node: listOrigin.values.get(String(index)) ?? listOrigin.node,
          keys: new Map(),
          values: new Map(),
        });
        // The include object takes the string's place, so a failure is reported once.
        models[index] = include;
        const resolved = await this.#resolveInclude(include, listOrigin.document.uri);
        if (resolved === FAILED) continue;
        if (resolved === model || chain.includes(resolved as object)) {
          this.failedIncludes.add(include);
          this.diagnostics.push(
            createDiagnostic(
              'include-cycle',
              'a model cannot aggregate itself',
              this.#locateInclude(include),
            ),
          );
          continue;
        }
        models[index] = resolved;
        this.sourceMap.setSlot(models, String(index), this.#slotOrigin(include, resolved));
        item = resolved;
      }
      if (isPlainObject(item) && !isIncludeLike(item)) {
        if (item === model || chain.includes(item)) {
          this.diagnostics.push(
            createDiagnostic(
              'include-cycle',
              'a model cannot aggregate itself',
              this.sourceMap.locate(models, [String(index)], 'value'),
            ),
          );
          continue;
        }
        await this.#resolveModels(item, [...chain, model]);
      }
    }
  }

  #locateInclude(include: object): Location {
    const origin = this.sourceMap.container(include);
    if (origin) return nodeLocation(origin.document, origin.node);
    // A fragment read on its own: the place it names.
    return { uri: this.#fragments.get(include) ?? '' };
  }

  #fail(code: Diagnostic['code'], message: string, location: Location): typeof FAILED {
    this.diagnostics.push(createDiagnostic(code, message, location));
    return FAILED;
  }
}

function isIncludeLike(value: Record<string, unknown>): boolean {
  return Object.hasOwn(value, INCLUDE) || Object.hasOwn(value, INCLUDE_TEXT);
}

function describe(uri: string, pointer: string): string {
  return pointer === '' ? uri : `${uri}#${pointer}`;
}

/** Counts nodes with repetitions, stopping early once `limit` is exceeded. */
function countNodes(value: unknown, limit: number): number {
  const sizes = new WeakMap<object, number>();
  const size = (node: unknown): number => {
    if (!isContainer(node)) return 1;
    const known = sizes.get(node);
    if (known !== undefined) return known;
    sizes.set(node, limit + 1); // a cycle counts as too large
    let total = 1;
    for (const child of Object.values(node as Record<string, unknown>)) {
      total += size(child);
      if (total > limit) break;
    }
    sizes.set(node, total);
    return total;
  };
  return size(value);
}
