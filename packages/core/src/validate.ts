// Validation of a resolved model (versions, schema, identifiers, references, containment) and its
// normalized form.

import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ErrorObject } from 'ajv/dist/2020.js';
import { canonicalize, cloneJson, sortMembers } from './canonical.ts';
import {
  createDiagnostic,
  hasErrors,
  sortDiagnostics,
  type Diagnostic,
  type DiagnosticCode,
  type RelatedLocation,
} from './diagnostics.ts';
import { DefaultLoader, LOCKFILE_NAME, readLockfile, type Loader } from './loader.ts';
import { defineMember, isContainer, isPlainObject, type SourceMap } from './parse.ts';
import { formatPointer, parsePointer } from './pointer.ts';
import { resolveRoot, type ResolveResult } from './resolve.ts';
import { checkRules } from './rules.ts';
import {
  evaluatesMember,
  SPEC_VERSION,
  validateSchema,
  type CollectionAnnotation,
  type ReferenceAnnotation,
} from './schema.ts';

const LOCAL_ID = /^[a-z0-9]+([._-][a-z0-9]+)*$/;
const REFERENCE =
  /^(\/?[a-z0-9]+([._-][a-z0-9]+)*|[a-z0-9]+([._-][a-z0-9]+)*\/[a-z0-9]+([._-][a-z0-9]+)*)$/;

export function isLocalId(value: string): boolean {
  return value.length <= 100 && LOCAL_ID.test(value);
}

export function isReference(value: string): boolean {
  return value.length <= 164 && REFERENCE.test(value);
}

/** The qualified identifier of a local identifier in a namespace (undefined: the root namespace). */
export function qualify(namespace: string | undefined, localId: string): string {
  return namespace === undefined ? localId : `${namespace}/${localId}`;
}

/** A model of the resolved root model: the root itself or a nested model. */
/** Members of a nested model that describe it, kept in the normalized form. */
const NESTED_MODEL_MEMBERS: readonly string[] = [
  'id',
  'name',
  'title',
  'description',
  'links',
  'revision',
  'generatedAt',
  'generator',
];

export interface ModelInfo {
  /** JSON Pointer of the model in the resolved root model; "" for the root model. */
  path: string;
  /** Namespace of the model's entities; undefined for the root namespace. */
  namespace?: string;
  value: Record<string, unknown>;
}

export interface Entity {
  /** Qualified identifier. */
  id: string;
  namespace?: string;
  localId: string;
  /** Entity type, such as "domain". */
  type: string;
  /** Collection member that holds the entity, such as "domains". */
  collection: string;
  /** JSON Pointer of the entity in the resolved root model. */
  path: string;
  /** JSON Pointer of the model that defines the entity. */
  model: string;
  value: unknown;
}

/** A reference that names an entity. */
export interface Reference {
  /** JSON Pointer of the reference in the resolved root model. */
  path: string;
  /** The reference as written. */
  value: string;
  /** Qualified identifier of the entity it names. */
  target: string;
  /** Qualified identifier of the entity that holds the reference. */
  owner?: string;
  containment: boolean;
}

export interface ValidateOptions {
  /**
   * The model is checked without the models that define some of the entities it refers to:
   * references to missing entities are warnings.
   */
  partial?: boolean;
}

export interface ModelResult {
  rootUri: string;
  /** URIs of the documents that were read. */
  documents: string[];
  /** The SHA-256 integrity of each document read, by URI. */
  digests: Map<string, string>;
  /** Sorted diagnostics. */
  diagnostics: Diagnostic[];
  /** Whether the model has no errors. */
  valid: boolean;
  /** The resolved root model. */
  resolved?: unknown;
  sourceMap: SourceMap;
  /** The root model and the nested models, each once, in document order. */
  models: ModelInfo[];
  /** Entities by qualified identifier, in document order. */
  entities: Map<string, Entity>;
  /** References that name an entity. */
  references: Reference[];
  /** The normalized form; set when the model is valid and every reference resolves. */
  normalized?: Record<string, unknown>;
}

export interface LoadOptions extends ValidateOptions {
  /** Reads documents; by default local files, and https content pinned in the lock file. */
  loader?: Loader;
  /** Path of the lock file; by default oecm.lock.json next to the root document. */
  lockfile?: string;
  /** Directory of the remote content cache; by default .oecm/cache next to the root document. */
  cacheDirectory?: string;
  /** Read remote content only from the cache. */
  offline?: boolean;
  /** Largest number of nodes of the resolved model, counted with repetitions. */
  maxNodes?: number;
  /** Directories that local documents must be in; by default that of a local root document. */
  roots?: readonly string[];
  /** The largest document, in bytes. */
  maxDocumentBytes?: number;
  /** The largest total of the documents read, in bytes. */
  maxTotalBytes?: number;
  /** The hosts that remote content may come from; by default any host whose content is pinned. */
  allowedHosts?: readonly string[];
  fetch?: typeof globalThis.fetch;
  /** Changes the content of each document after it is read, as `oecm migrate` does. */
  transform?: (url: URL, bytes: Uint8Array) => Uint8Array;
}

/**
 * Whether this tool reads models of a version: the version of the specification it implements, or
 * an earlier minor version of the same major version.
 */
export function isSupportedVersion(version: string): boolean {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  const [major, minor] = SPEC_VERSION.split('.').map(Number) as [number, number];
  return match !== null && Number(match[1]) === major && major > 0 && Number(match[2]) <= minor;
}

/** The URI of a model given as a URL, a URI string or a file path. */
export function toUri(entry: string | URL, cwd = process.cwd()): string {
  if (entry instanceof URL) return entry.href;
  if (/^[a-z][a-z0-9+.-]+:/i.test(entry)) return new URL(entry).href;
  return pathToFileURL(resolvePath(cwd, entry)).href;
}

/** Reads, resolves and validates a model. */
export async function loadModel(
  entry: string | URL,
  options: LoadOptions = {},
): Promise<ModelResult> {
  const rootUri = toUri(entry);
  const local = rootUri.startsWith('file:');
  const base = local ? dirname(fileURLToPath(rootUri)) : process.cwd();
  const roots = options.roots?.map((root) => resolvePath(root)) ?? (local ? [base] : []);
  const limits = {
    ...(options.maxDocumentBytes === undefined
      ? {}
      : { maxDocumentBytes: options.maxDocumentBytes }),
  };
  let loader = options.loader;
  if (!loader) {
    loader = new DefaultLoader({
      lockfile: await readLockfile(options.lockfile ?? join(base, LOCKFILE_NAME)),
      cacheDirectory: options.cacheDirectory ?? join(base, '.oecm', 'cache'),
      roots,
      ...limits,
      ...(options.allowedHosts === undefined ? {} : { allowedHosts: options.allowedHosts }),
      ...(options.offline === undefined ? {} : { offline: options.offline }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }
  const transform = options.transform;
  if (transform) {
    const inner = loader;
    loader = {
      async load(url: URL) {
        const result = await inner.load(url);
        return result.ok ? { ok: true, bytes: transform(url, result.bytes) } : result;
      },
    };
  }
  const resolution = await resolveRoot(rootUri, {
    loader,
    roots: roots.map((root) => pathToFileURL(root).href),
    ...limits,
    ...(options.maxTotalBytes === undefined ? {} : { maxTotalBytes: options.maxTotalBytes }),
    ...(options.maxNodes === undefined ? {} : { maxNodes: options.maxNodes }),
  });
  return validateResolved(resolution, options);
}

/** Validates a resolved model and, when it is valid, builds its normalized form. */
export function validateResolved(
  resolution: ResolveResult,
  options: ValidateOptions = {},
): ModelResult {
  const validator = new ModelValidator(resolution, options);
  validator.run();
  const diagnostics = sortDiagnostics([...resolution.diagnostics, ...validator.diagnostics]);
  const result: ModelResult = {
    rootUri: resolution.rootUri,
    documents: resolution.documents,
    digests: resolution.digests,
    diagnostics,
    valid: !hasErrors(diagnostics),
    resolved: resolution.root,
    sourceMap: resolution.sourceMap,
    models: validator.models,
    entities: validator.entities,
    references: validator.references,
  };
  if (result.valid && validator.complete && validator.unresolved === 0) {
    result.normalized = validator.normalize();
  }
  return result;
}

interface ContainmentEdge {
  from: string;
  to: string;
  tokens: string[];
}

interface OwnedReference {
  reference: Reference;
  /** Tokens of the reference below its entity, or below its model for one outside entities. */
  relative: string[];
}

class ModelValidator {
  readonly diagnostics: Diagnostic[] = [];
  readonly models: ModelInfo[] = [];
  readonly entities = new Map<string, Entity>();
  readonly references: Reference[] = [];
  /** Whether every step ran: the root is an object of a supported version. */
  complete = false;
  /** References that name no entity. */
  unresolved = 0;
  readonly #root: unknown;
  readonly #resolution: ResolveResult;
  readonly #options: ValidateOptions;
  /** Models by JSON Pointer; only the first place a model is reached at. */
  readonly #placements = new Map<string, ModelInfo>();
  /** JSON Pointers of the other places models are reached at; their problems repeat. */
  readonly #repeated = new Set<string>();
  /** JSON Pointers of the includes that failed. */
  readonly #failed = new Set<string>();
  readonly #collections = new Map<string, CollectionAnnotation>();
  readonly #entitiesByPath = new Map<string, Entity>();
  readonly #containment: ContainmentEdge[] = [];
  readonly #owned = new Map<string, OwnedReference[]>();
  /** Entities by the qualified identifiers they had before. */
  readonly #formerIds = new Map<string, Entity>();
  /** The references outside entities, such as in format blocks, by the pointer of their model. */
  readonly #modelReferences = new Map<string, OwnedReference[]>();
  /** The format blocks of all models, merged: those of the logical model; none without any. */
  #formats: Record<string, unknown> | undefined;
  /** The version of the root model. */
  #version: string = SPEC_VERSION;

  constructor(resolution: ResolveResult, options: ValidateOptions) {
    this.#root = resolution.root;
    this.#resolution = resolution;
    this.#options = options;
  }

  run(): void {
    const root = this.#root;
    if (root === undefined) return;
    if (!isPlainObject(root)) {
      this.#report('invalid-type', 'a model must be an object', []);
      return;
    }
    if (this.#resolution.failedIncludes.size > 0) this.#collectFailed(root, []);
    if (!this.#checkVersion(root)) return;
    this.#collectModels(root, [], undefined, new Map());
    const schema = validateSchema(root, this.#version);
    for (const collection of schema.collections) this.#collections.set(collection.path, collection);
    for (const error of schema.errors) this.#reportSchemaError(error);
    this.#indexEntities();
    this.#resolveReferences(schema.references);
    this.#mergeFormats();
    this.#checkContainment();
    this.#checkRules();
    this.complete = true;
  }

  // Includes that failed stay in place; problems within them only repeat the include's error.
  #collectFailed(value: unknown, tokens: string[]): void {
    if (!isContainer(value)) return;
    if (this.#resolution.failedIncludes.has(value)) {
      this.#failed.add(formatPointer(tokens));
      return;
    }
    for (const [key, child] of Object.entries(value)) this.#collectFailed(child, [...tokens, key]);
  }

  #isFailed(tokens: readonly string[]): boolean {
    if (this.#failed.size === 0) return false;
    for (let length = 0; length <= tokens.length; length++) {
      if (this.#failed.has(formatPointer(tokens.slice(0, length)))) return true;
    }
    return false;
  }

  #checkVersion(root: Record<string, unknown>): boolean {
    const version = root['oecm'];
    if (version === undefined) {
      this.#report(
        'missing-version',
        `the root model must state its version, such as oecm: "${SPEC_VERSION}"`,
        [],
      );
      return false;
    }
    if (typeof version !== 'string') {
      this.#report(
        'invalid-type',
        `the version must be a string, such as "${SPEC_VERSION}"; quote it in YAML`,
        ['oecm'],
      );
      return false;
    }
    if (!isSupportedVersion(version)) {
      const hint = version.startsWith('0.') ? '; "oecm migrate" rewrites it' : '';
      this.#report(
        'unsupported-version',
        `version "${version}" is not supported; this tool reads version "${SPEC_VERSION}" and ` +
          `the earlier minor versions of it${hint}`,
        ['oecm'],
      );
      return false;
    }
    this.#version = version;
    return true;
  }

  #collectModels(
    value: unknown,
    tokens: string[],
    parentNamespace: string | undefined,
    seen: Map<object, ModelInfo>,
  ): void {
    if (!isPlainObject(value) || this.#isFailed(tokens)) return;
    const own = value['namespace'];
    const namespace = typeof own === 'string' ? own : parentNamespace;
    const known = seen.get(value);
    if (known) {
      this.#repeated.add(formatPointer(tokens));
      if (known.namespace !== namespace) {
        this.#report(
          'model-namespace-conflict',
          `this model is aggregated in ${describeNamespace(known.namespace)} already; ` +
            `here it would be in ${describeNamespace(namespace)}`,
          tokens,
          'site',
          [
            {
              message: `first aggregated here, in ${describeNamespace(known.namespace)}`,
              location: this.#locate(parsePointer(known.path), 'site'),
            },
          ],
        );
      }
      return;
    }
    const path = formatPointer(tokens);
    const info: ModelInfo = namespace === undefined ? { path, value } : { path, namespace, value };
    seen.set(value, info);
    this.#placements.set(path, info);
    this.models.push(info);
    const version = value['oecm'];
    if (tokens.length > 0 && version !== undefined && typeof version !== 'string') {
      this.#report(
        'invalid-type',
        `the version must be a string, such as "${SPEC_VERSION}"; quote it in YAML`,
        [...tokens, 'oecm'],
      );
    } else if (tokens.length > 0 && version !== undefined && version !== this.#version) {
      this.#report(
        'version-mismatch',
        `this model states version "${version}"; the root model is version "${this.#version}"`,
        [...tokens, 'oecm'],
      );
    }
    const models = value['models'];
    if (!Array.isArray(models)) return;
    models.forEach((item, index) =>
      this.#collectModels(item, [...tokens, 'models', String(index)], namespace, seen),
    );
  }

  /** Whether a path lies in a model that is aggregated at an earlier place too. */
  #isRepeated(tokens: readonly string[]): boolean {
    if (this.#repeated.size === 0) return false;
    const { model } = splitModelPath(tokens);
    for (let length = 2; length <= model.length; length += 2) {
      if (this.#repeated.has(formatPointer(model.slice(0, length)))) return true;
    }
    return false;
  }

  #reportSchemaError(error: ErrorObject): void {
    const base = parsePointer(error.instancePath);
    if (error.keyword === 'propertyNames') return; // reported through the failing name
    if (error.keyword === 'if') return; // reported through the failing branch
    // Errors of the branches of "oneOf" and "anyOf" are summed up by the error of the keyword.
    if (/\/(oneOf|anyOf)\/\d+\//.test(error.schemaPath)) return;
    if (isModelPath(base) === 'version') return; // reported by the version checks
    if (this.#isRepeated(base)) return;
    if (error.propertyName !== undefined) {
      const tokens = [...base, error.propertyName];
      if (this.#isFailed(tokens)) return;
      if (this.#collections.has(error.instancePath)) {
        this.#report(
          'invalid-identifier',
          `"${error.propertyName}" is not a valid identifier: use lowercase letters and digits, ` +
            'in groups separated by a single "-", "_" or ".", at most 100 characters',
          tokens,
          'key',
        );
      } else {
        this.#report(
          'invalid-value',
          `the member name "${error.propertyName}" ${message(error)}`,
          tokens,
          'key',
        );
      }
      return;
    }
    switch (error.keyword) {
      case 'required':
      case 'dependentRequired': {
        if (this.#isFailed(base)) return;
        const member = String(error.params['missingProperty']);
        const reason =
          error.keyword === 'dependentRequired'
            ? ` when it has "${String(error.params['property'])}"`
            : '';
        this.#report(
          'missing-member',
          `${this.#subject(base, true)} needs the member "${member}"${reason}`,
          base,
          'key',
        );
        return;
      }
      case 'oneOf':
      case 'not': {
        if (this.#isFailed(base)) return;
        const members = alternativeMembers(error);
        if (!members) break;
        const quoted = members.map((member) => `"${member}"`);
        const none = error.keyword === 'oneOf' && error.params['passingSchemas'] === null;
        this.#report(
          none ? 'missing-member' : 'invalid-value',
          none
            ? `${this.#subject(base, true)} needs one of the members ${quoted.join(' or ')}`
            : `${this.#subject(base, true)} cannot have both ${quoted.join(' and ')}`,
          base,
          'key',
        );
        return;
      }
      case 'additionalProperties':
      case 'unevaluatedProperties': {
        const member = String(
          error.params['additionalProperty'] ?? error.params['unevaluatedProperty'],
        );
        const tokens = [...base, member];
        if (this.#isFailed(tokens)) return;
        if (
          error.keyword === 'unevaluatedProperties' &&
          evaluatesMember(error.parentSchema, member)
        ) {
          return; // a subschema failed; that error is reported
        }
        this.#report(
          'unknown-member',
          `"${member}" is not a member of ${this.#subject(base, true)}`,
          tokens,
          'key',
        );
        return;
      }
      case 'type': {
        if (this.#isFailed(base)) return;
        this.#report(
          'invalid-type',
          `${this.#subject(base)} must be ${typeName(error.params['type'])}`,
          base,
        );
        return;
      }
    }
    if (this.#isFailed(base)) return;
    this.#report('invalid-value', `${this.#subject(base)} ${message(error)}`, base);
  }

  /**
   * The format blocks of the models hold for the whole logical model: they are merged member by
   * member, those of the root model first, with their references in qualified form. A member that
   * two models give different values is an error.
   */
  #mergeFormats(): void {
    /** Where the members of the merged blocks are, by their pointer in the blocks. */
    const origins = new Map<string, string[]>();
    /** Where a member of the merged blocks is in the model that gave it first. */
    const origin = (within: readonly string[]): string[] => {
      for (let given = within.length; given > 0; given--) {
        const tokens = origins.get(formatPointer(within.slice(0, given)));
        if (tokens) return [...tokens, ...within.slice(given)];
      }
      return [];
    };
    const merge = (
      target: Record<string, unknown>,
      source: Record<string, unknown>,
      tokens: readonly string[],
      inner: readonly string[],
    ): void => {
      for (const [key, value] of Object.entries(source)) {
        const at = [...tokens, key];
        const within = [...inner, key];
        const existing = target[key];
        if (existing === undefined) {
          defineMember(target, key, cloneJson(value));
          origins.set(formatPointer(within), at);
        } else if (isPlainObject(existing) && isPlainObject(value)) {
          merge(existing, value, at, within);
        } else if (canonicalize(existing) !== canonicalize(value)) {
          this.#report(
            'format-block-conflict',
            `"${formatPointer(within)}" of the format blocks has another value in another model; the format blocks of the models are merged`,
            at,
            'value',
            [
              {
                message: 'the value in the other model',
                location: this.#locate(origin(within), 'value'),
              },
            ],
          );
        }
      }
    };
    for (const model of this.models) {
      const formats = model.value['formats'];
      const tokens = [...parsePointer(model.path), 'formats'];
      if (!isPlainObject(formats) || this.#isFailed(tokens)) continue;
      // References are compared, and kept, in qualified form.
      const qualified = cloneJson(formats);
      for (const { reference, relative } of this.#modelReferences.get(model.path) ?? []) {
        if (relative[0] === 'formats') setAt(qualified, relative.slice(1), reference.target);
      }
      this.#formats ??= {};
      merge(this.#formats, qualified, tokens, []);
    }
  }

  #indexEntities(): void {
    for (const model of this.models) {
      const modelTokens = parsePointer(model.path);
      for (const member of Object.keys(model.value)) {
        const tokens = [...modelTokens, member];
        const collection = this.#collections.get(formatPointer(tokens));
        if (!collection || !isPlainObject(collection.value) || this.#isFailed(tokens)) continue;
        for (const [localId, value] of Object.entries(collection.value)) {
          if (!isLocalId(localId)) continue; // reported by the schema
          const entityTokens = [...tokens, localId];
          const id = qualify(model.namespace, localId);
          const existing = this.entities.get(id);
          if (existing) {
            this.#report('duplicate-id', `"${id}" is defined more than once`, entityTokens, 'key', [
              {
                message: `"${id}" is first defined here`,
                location: this.#locate(parsePointer(existing.path), 'key'),
              },
            ]);
            continue;
          }
          const entity: Entity = {
            id,
            ...(model.namespace === undefined ? {} : { namespace: model.namespace }),
            localId,
            type: collection.entityType,
            collection: member,
            path: formatPointer(entityTokens),
            model: model.path,
            value,
          };
          this.entities.set(id, entity);
          this.#entitiesByPath.set(entity.path, entity);
        }
      }
    }
    this.#indexFormerIds();
  }

  /** Former identifiers name no current entity and only one entity. */
  #indexFormerIds(): void {
    for (const entity of this.entities.values()) {
      const formerIds = isPlainObject(entity.value) ? entity.value['formerIds'] : undefined;
      if (!Array.isArray(formerIds)) continue;
      formerIds.forEach((formerId, index) => {
        if (typeof formerId !== 'string' || !isReference(formerId)) return; // the schema reports it
        const id = qualifyFormer(formerId, entity.namespace);
        const tokens = [...parsePointer(entity.path), 'formerIds', String(index)];
        const other = this.entities.get(id) ?? this.#formerIds.get(id);
        if (other) {
          const what = other.id === id ? 'the identifier' : 'a former identifier';
          this.#report(
            'duplicate-id',
            `"${id}" is ${what} of "${other.id}" already`,
            tokens,
            'value',
            [
              {
                message: `"${other.id}" is defined here`,
                location: this.#locate(parsePointer(other.path), 'key'),
              },
            ],
          );
          return;
        }
        this.#formerIds.set(id, entity);
      });
    }
  }

  #resolveReferences(annotations: readonly ReferenceAnnotation[]): void {
    for (const annotation of annotations) {
      const tokens = parsePointer(annotation.path);
      const split = splitModelPath(tokens);
      const model = this.#placements.get(formatPointer(split.model));
      if (!model || this.#isFailed(tokens)) continue; // a repeated model, or a failed include
      const value = annotation.value;
      if (typeof value !== 'string' || !isReference(value)) continue; // reported by the schema
      const [collection, key] = split.rest;
      const owner =
        collection !== undefined && key !== undefined
          ? this.#entitiesByPath.get(formatPointer([...split.model, collection, key]))
          : undefined;
      let found = this.#lookup(value, model.namespace);
      const former = found.entity
        ? undefined
        : found.candidates.map((id) => this.#formerIds.get(id)).find((entity) => entity);
      if (former) {
        this.#report(
          'former-identifier',
          `"${value}" is a former identifier of "${former.id}"; refer to it by its identifier`,
          tokens,
        );
        found = { entity: former, candidates: [former.id] };
      }
      if (!found.entity) {
        this.unresolved++;
        const names = found.candidates.map((candidate) => `"${candidate}"`).join(' or ');
        const diagnostic = createDiagnostic(
          'unknown-reference',
          `"${value}" names no entity (there is no ${names})`,
          this.#locate(tokens, 'value'),
          { path: annotation.path },
        );
        if (this.#options.partial) diagnostic.severity = 'warning';
        this.diagnostics.push(diagnostic);
        continue;
      }
      const target = found.entity;
      if (annotation.types.length > 0 && !annotation.types.includes(target.type)) {
        this.#report(
          'wrong-reference-type',
          `"${value}" names ${article(target.type)}; ${this.#subject(tokens)} must name ` +
            `${annotation.types.map(article).join(' or ')}`,
          tokens,
        );
        continue;
      }
      if (found.shadowed) {
        this.#report(
          'ambiguous-reference',
          `"${value}" names "${target.id}" here, and the root namespace also has "${value}"; ` +
            `write "${target.id}" or "/${value}"`,
          tokens,
        );
      }
      const reference: Reference = {
        path: annotation.path,
        value,
        target: target.id,
        ...(owner ? { owner: owner.id } : {}),
        containment: annotation.containment,
      };
      this.references.push(reference);
      if (owner) {
        const relative = tokens.slice(parsePointer(owner.path).length);
        const list = this.#owned.get(owner.id) ?? [];
        list.push({ reference, relative });
        this.#owned.set(owner.id, list);
        if (annotation.containment)
          this.#containment.push({ from: owner.id, to: target.id, tokens });
      } else {
        const at = formatPointer(split.model);
        const list = this.#modelReferences.get(at) ?? [];
        list.push({ reference, relative: split.rest });
        this.#modelReferences.set(at, list);
      }
    }
  }

  #lookup(
    value: string,
    namespace: string | undefined,
  ): { entity?: Entity; candidates: string[]; shadowed?: boolean } {
    const found = (id: string): Entity | undefined => this.entities.get(id);
    if (value.startsWith('/')) {
      const id = value.slice(1);
      return withEntity(found(id), [id]);
    }
    if (value.includes('/') || namespace === undefined) return withEntity(found(value), [value]);
    const local = found(qualify(namespace, value));
    if (local) {
      return { entity: local, candidates: [local.id], shadowed: this.entities.has(value) };
    }
    return withEntity(found(value), [qualify(namespace, value), value]);
  }

  #checkContainment(): void {
    if (this.#containment.length === 0) return;
    const successors = new Map<string, ContainmentEdge[]>();
    for (const edge of this.#containment) {
      const list = successors.get(edge.from) ?? [];
      list.push(edge);
      successors.set(edge.from, list);
    }
    const nodes = [...successors.keys()].sort();
    for (const component of stronglyConnected(nodes, successors)) {
      const members = new Set(component);
      const start = [...component].sort()[0]!;
      const startEdges = (successors.get(start) ?? []).filter((edge) => members.has(edge.to));
      if (component.length === 1 && !startEdges.some((edge) => edge.to === start)) continue;
      const cycle = findCycle(start, successors, members);
      this.#report(
        'containment-cycle',
        `"${start}" leads back to itself: ${[...cycle.path, start].map((id) => `"${id}"`).join(' → ')}`,
        cycle.first.tokens,
      );
    }
  }

  #checkRules(): void {
    const targets = new Map(this.references.map((reference) => [reference.path, reference.target]));
    checkRules({
      root: this.#root,
      entities: this.entities,
      referenced: (path) => {
        const target = targets.get(path);
        return target === undefined ? undefined : this.entities.get(target);
      },
      language: (entity) => {
        const own = isPlainObject(entity.value) ? entity.value['language'] : undefined;
        return typeof own === 'string' ? own : (this.#modelLanguage(entity.model) ?? 'en');
      },
      report: (code, text, tokens, prefer) => this.#report(code, text, tokens, prefer),
    });
  }

  normalize(): Record<string, unknown> {
    const root = this.#root as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};
    for (const key of Object.keys(root)) {
      if (key === '$schema' || key === 'namespace' || key === 'models') continue;
      if (key === 'formats') continue; // merged
      // Given to the entities, and kept as the language of the model's name.
      if (key === 'language' && root['name'] === undefined) continue;
      if (this.#collections.has(formatPointer([key]))) continue;
      defineMember(normalized, key, cloneJson(root[key]));
    }
    if (this.#formats) defineMember(normalized, 'formats', cloneJson(this.#formats));
    const nested = this.#nestedModels();
    if (nested.length > 0) defineMember(normalized, 'nestedModels', nested);
    for (const entity of this.entities.values()) {
      let collection = normalized[entity.collection] as Record<string, unknown> | undefined;
      if (!collection) {
        collection = {};
        defineMember(normalized, entity.collection, collection);
      }
      const copy = cloneJson(entity.value);
      for (const { reference, relative } of this.#owned.get(entity.id) ?? []) {
        setAt(copy, relative, reference.target);
      }
      if (isPlainObject(copy) && Array.isArray(copy['formerIds'])) {
        copy['formerIds'] = copy['formerIds'].map((formerId) =>
          typeof formerId === 'string' ? qualifyFormer(formerId, entity.namespace) : formerId,
        );
      }
      const language = this.#modelLanguage(entity.model);
      if (language !== undefined && isPlainObject(copy) && copy['language'] === undefined) {
        defineMember(copy, 'language', language);
      }
      defineMember(collection, entity.id, copy);
    }
    return sortMembers(normalized);
  }

  /**
   * What the nested models say about themselves, such as their name and description, with their
   * namespace and the language of their name: one item for each model that says anything, in
   * canonical order.
   */
  #nestedModels(): Record<string, unknown>[] {
    const items: Record<string, unknown>[] = [];
    for (const model of this.models) {
      if (model.path === '') continue;
      const item: Record<string, unknown> = {};
      if (model.namespace !== undefined) item['namespace'] = model.namespace;
      let described = false;
      for (const [key, value] of Object.entries(model.value)) {
        if (!NESTED_MODEL_MEMBERS.includes(key) && !key.startsWith('x-')) continue;
        defineMember(item, key, cloneJson(value));
        described = true;
      }
      if (!described) continue;
      const language = this.#modelLanguage(model.path);
      if (item['name'] !== undefined && language !== undefined) item['language'] = language;
      items.push(item);
    }
    return items
      .map((item) => ({ item, key: canonicalize(item) }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map(({ item }) => item);
  }

  /** The language that a model states, or that the models it is nested in state. */
  #modelLanguage(path: string): string | undefined {
    const tokens = parsePointer(path);
    for (let length = tokens.length; length >= 0; length -= 2) {
      const language = (valueAt(this.#root, tokens.slice(0, length)) as Record<string, unknown>)?.[
        'language'
      ];
      if (typeof language === 'string') return language;
    }
    return undefined;
  }

  #subject(tokens: readonly string[], container = false): string {
    if (tokens.length === 0) return 'the model';
    const split = splitModelPath(tokens);
    if (container && split.rest.length === 0) return 'a model';
    const last = tokens[tokens.length - 1]!;
    const parent = valueAt(this.#root, tokens.slice(0, -1));
    if (Array.isArray(parent)) {
      const owner = tokens[tokens.length - 2];
      return owner === undefined ? `item ${last}` : `"${owner}[${last}]"`;
    }
    if (container && split.rest.length === 2) {
      const collection = this.#collections.get(formatPointer(tokens.slice(0, -1)));
      if (collection) return `${collection.entityType} "${last}"`;
    }
    return `"${last}"`;
  }

  #locate(tokens: readonly string[], prefer: 'key' | 'value' | 'site') {
    return this.#resolution.sourceMap.locate(this.#root, tokens, prefer, this.#resolution.rootUri);
  }

  #report(
    code: DiagnosticCode,
    text: string,
    tokens: readonly string[],
    prefer: 'key' | 'value' | 'site' = 'value',
    related?: RelatedLocation[],
  ): void {
    this.diagnostics.push(
      createDiagnostic(code, text, this.#locate(tokens, prefer), {
        path: formatPointer(tokens),
        ...(related ? { related } : {}),
      }),
    );
  }
}

function withEntity(
  entity: Entity | undefined,
  candidates: string[],
): { entity?: Entity; candidates: string[] } {
  return entity ? { entity, candidates } : { candidates };
}

/** Splits a path into the model it lies in (leading "models/<index>" pairs) and the rest. */
function splitModelPath(tokens: readonly string[]): { model: string[]; rest: string[] } {
  let index = 0;
  while (
    index + 1 < tokens.length &&
    tokens[index] === 'models' &&
    /^(0|[1-9][0-9]*)$/.test(tokens[index + 1]!)
  ) {
    index += 2;
  }
  return { model: tokens.slice(0, index), rest: tokens.slice(index) };
}

function isModelPath(tokens: readonly string[]): 'version' | undefined {
  const split = splitModelPath(tokens);
  return split.rest.length === 1 && split.rest[0] === 'oecm' ? 'version' : undefined;
}

/** The qualified identifier that a former identifier, written as a reference, names. */
function qualifyFormer(formerId: string, namespace: string | undefined): string {
  if (formerId.startsWith('/')) return formerId.slice(1);
  return formerId.includes('/') ? formerId : qualify(namespace, formerId);
}

function valueAt(root: unknown, tokens: readonly string[]): unknown {
  let current = root;
  for (const token of tokens) {
    if (!isContainer(current)) return undefined;
    current = (current as Record<string, unknown>)[token];
  }
  return current;
}

function setAt(root: unknown, tokens: readonly string[], value: unknown): void {
  const parent = valueAt(root, tokens.slice(0, -1));
  const last = tokens[tokens.length - 1];
  if (isContainer(parent) && last !== undefined) (parent as Record<string, unknown>)[last] = value;
}

function describeNamespace(namespace: string | undefined): string {
  return namespace === undefined ? 'the root namespace' : `namespace "${namespace}"`;
}

function article(noun: string): string {
  return /^[aeiou]/.test(noun) ? `an ${noun}` : `a ${noun}`;
}

function typeName(type: unknown): string {
  const names = (Array.isArray(type) ? type : String(type).split(',')).map(String);
  const named = names.map((name) => (name === 'null' ? 'null' : article(name)));
  return named.length === 1
    ? named[0]!
    : `${named.slice(0, -1).join(', ')} or ${named[named.length - 1]}`;
}

const LOCAL_ID_SOURCE = LOCAL_ID.source;
const REFERENCE_SOURCE = REFERENCE.source.replace(/\\\//g, '/');

/**
 * The members of "oneOf" branches or of a "not" that only require members: the members of which
 * exactly one, or not all, may be present.
 */
function alternativeMembers(error: ErrorObject): string[] | undefined {
  const schema: unknown = error.schema;
  const branches = error.keyword === 'oneOf' ? schema : [schema];
  if (!Array.isArray(branches)) return undefined;
  const members: string[] = [];
  for (const branch of branches) {
    const required = (branch as { required?: unknown } | null)?.required;
    if (!Array.isArray(required) || Object.keys(branch as object).length !== 1) return undefined;
    members.push(...required.map(String));
  }
  return members;
}

function message(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>;
  switch (error.keyword) {
    case 'pattern':
      if (params['pattern'] === LOCAL_ID_SOURCE) {
        return 'must be an identifier: lowercase letters and digits, in groups separated by a single "-", "_" or "."';
      }
      if (params['pattern'] === REFERENCE_SOURCE) {
        return 'must be a reference: "local-id", "namespace/local-id" or "/local-id"';
      }
      {
        const description = (error.parentSchema as { description?: unknown } | undefined)
          ?.description;
        return typeof description === 'string'
          ? `does not have the expected form. ${description}`
          : `must match the pattern ${String(params['pattern'])}`;
      }
    case 'const':
      return `must be ${JSON.stringify(params['allowedValue'])}`;
    case 'enum':
      return `must be one of ${(params['allowedValues'] as unknown[]).map((value) => JSON.stringify(value)).join(', ')}`;
    case 'format':
      return `must be ${FORMAT_NAMES[String(params['format'])] ?? `a valid "${String(params['format'])}"`}`;
    case 'uniqueItems':
      return `must not contain the same item twice (items ${String(params['j'])} and ${String(params['i'])})`;
    case 'minLength':
      return params['limit'] === 1
        ? 'must not be empty'
        : `must have at least ${String(params['limit'])} characters`;
    case 'maxLength':
      return `must have at most ${String(params['limit'])} characters`;
    default:
      return error.message ?? `breaks the "${error.keyword}" rule of the schema`;
  }
}

const FORMAT_NAMES: Record<string, string> = {
  uri: 'an absolute URI',
  'uri-reference': 'a URI reference',
  email: 'an email address',
  date: 'a date (YYYY-MM-DD)',
  'date-time': 'a date and time (RFC 3339)',
};

/** Tarjan's algorithm, iteratively; components in reverse topological order. */
function stronglyConnected(
  nodes: readonly string[],
  successors: ReadonlyMap<string, readonly ContainmentEdge[]>,
): string[][] {
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  const enter = (node: string): void => {
    index.set(node, counter);
    low.set(node, counter);
    counter++;
    stack.push(node);
    onStack.add(node);
  };
  for (const start of nodes) {
    if (index.has(start)) continue;
    enter(start);
    const work: Array<{ node: string; next: number }> = [{ node: start, next: 0 }];
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const edges = successors.get(frame.node) ?? [];
      if (frame.next < edges.length) {
        const next = edges[frame.next++]!.to;
        if (!index.has(next)) {
          enter(next);
          work.push({ node: next, next: 0 });
        } else if (onStack.has(next)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(next)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);
        components.push(component);
      }
    }
  }
  return components;
}

/** A shortest cycle from `start` back to itself within `members`. */
function findCycle(
  start: string,
  successors: ReadonlyMap<string, readonly ContainmentEdge[]>,
  members: ReadonlySet<string>,
): { path: string[]; first: ContainmentEdge } {
  const previous = new Map<string, ContainmentEdge>();
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!;
    for (const edge of successors.get(node) ?? []) {
      if (!members.has(edge.to)) continue;
      if (edge.to === start) {
        const path = [node];
        let back = previous.get(node);
        while (back) {
          path.unshift(back.from);
          back = previous.get(back.from);
        }
        const first = path.length > 1 ? previous.get(path[1]!)! : edge;
        return { path, first };
      }
      if (!previous.has(edge.to) && edge.to !== start) {
        previous.set(edge.to, edge);
        queue.push(edge.to);
      }
    }
  }
  throw new Error(`no cycle through "${start}"`);
}
