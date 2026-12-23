// Read access to the normalized form of a valid model, for exporters.

import {
  contractName,
  contractPackage,
  createDiagnostic,
  formatPointer,
  parsePointer,
  type Diagnostic,
  type DiagnosticCode,
  type ModelResult,
} from '@oecm/core';

export type Json = Record<string, unknown>;

export function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function texts(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** The technologies of an element as text: each name, with its version when it has one. */
export function technologyNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item === 'string') return [item];
    const technology = record(item);
    const name = text(technology?.['name']);
    if (name === undefined) return [];
    const version = text(technology?.['version']);
    return [version === undefined ? name : `${name} ${version}`];
  });
}

export function record(value: unknown): Json | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

export function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(record).filter((item) => item !== undefined) : [];
}

export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The namespace and local identifier of a qualified identifier. */
export function splitId(id: string): { namespace?: string; localId: string } {
  const slash = id.indexOf('/');
  return slash < 0
    ? { localId: id }
    : { namespace: id.slice(0, slash), localId: id.slice(slash + 1) };
}

export class View {
  readonly normalized: Json;
  readonly diagnostics: Diagnostic[] = [];
  readonly #result: ModelResult;

  constructor(result: ModelResult) {
    if (!result.normalized) throw new Error('only valid models can be exported');
    this.normalized = result.normalized;
    this.#result = result;
  }

  /** The entities of a collection, ordered by qualified identifier. */
  all(collection: string): Array<[string, Json]> {
    const entities = record(this.normalized[collection]) ?? {};
    return Object.entries(entities)
      .flatMap(([id, value]) => {
        const entity = record(value);
        return entity ? [[id, entity] as [string, Json]] : [];
      })
      .sort(([a], [b]) => compare(a, b));
  }

  /** The qualified identifiers of all entities, sorted. */
  ids(): string[] {
    return [...this.#result.entities.keys()].sort(compare);
  }

  get(id: string): Json | undefined {
    const entity = this.#result.entities.get(id);
    return entity ? record(record(this.normalized[entity.collection])?.[id]) : undefined;
  }

  /**
   * Where a code location can be browsed: the repository's URL, or the directory at the revision
   * (else the default branch) and path, in the /tree/ form of the common Git hosts.
   */
  sourceUrl(source: unknown): string | undefined {
    const location = record(source);
    const repository = location ? this.get(String(location['repository'])) : undefined;
    const url = text(repository?.['url'])?.replace(/\/+$/, '');
    if (!location || url === undefined) return undefined;
    const path = text(location['path'])?.replace(/^\/+|\/+$/g, '');
    if (path === undefined) return `${url}/`;
    const revision = text(location['revision']) ?? text(repository?.['defaultBranch']) ?? 'HEAD';
    return `${url}/tree/${revision}/${path}/`;
  }

  /** The entity type of an entity, such as "component". */
  type(id: string): string | undefined {
    return this.#result.entities.get(id)?.type;
  }

  /** The name of an entity, falling back to its local identifier. */
  name(id: string): string {
    return text(this.get(id)?.['name']) ?? splitId(id).localId;
  }

  /** The contract name of a type, message or operation: its name, else one derived from its id. */
  contractName(id: string): string {
    return contractName({
      type: this.type(id) ?? '',
      localId: splitId(id).localId,
      value: this.get(id),
    });
  }

  /** The package of a type or interface: its package, else its namespace. */
  contractPackage(id: string): string | undefined {
    return contractPackage({ namespace: splitId(id).namespace, value: this.get(id) });
  }

  /** The format block of an entity, or of the root model when `id` is undefined. */
  block(id: string | undefined, format: string): Json {
    const owner = id === undefined ? this.normalized : this.get(id);
    return record(record(owner?.['formats'])?.[format]) ?? {};
  }

  /**
   * Reports the members of format blocks that the format has no place for: `applies` gives the
   * members that apply to an entity type, or to the root model for `undefined`.
   */
  checkBlocks(
    format: string,
    name: string,
    applies: (type: string | undefined) => readonly string[],
  ): void {
    for (const id of [undefined, ...this.ids()]) {
      const type = id === undefined ? undefined : this.type(id);
      const allowed = applies(type);
      for (const member of Object.keys(this.block(id, format))) {
        if (allowed.includes(member)) continue;
        const what = type === undefined ? 'the model' : article(type);
        const tokens = ['formats', format, member];
        this.#reportAt(
          'export-ignored-member',
          `${name} has no place for "${member}" of ${what}; it is left out`,
          id === undefined ? this.#blockPath(tokens) : [...this.#path(id), ...tokens],
        );
      }
    }
  }

  /** A diagnostic about an entity, or one of its members, located where the entity is written. */
  report(code: DiagnosticCode, message: string, id: string, member?: string): void {
    const tokens = this.#path(id);
    const value = record(this.#result.entities.get(id)?.value);
    const memberTokens =
      member !== undefined && value && Object.hasOwn(value, member) ? [...tokens, member] : tokens;
    this.#reportAt(code, message, memberTokens);
  }

  /**
   * A diagnostic about a value inside an entity, or inside the root model for `undefined`, located
   * at the deepest step of `inner` that it has, such as ["columns", 2, "name"].
   */
  reportIn(
    code: DiagnosticCode,
    message: string,
    id: string | undefined,
    inner: ReadonlyArray<string | number>,
  ): void {
    if (id === undefined && inner[0] === 'formats') {
      this.#reportAt(code, message, this.#blockPath(inner));
      return;
    }
    const tokens = this.#path(id);
    const value = id === undefined ? this.#result.resolved : this.#result.entities.get(id)?.value;
    this.#reportAt(code, message, [...tokens, ...reach(value, inner)]);
  }

  /**
   * Where a member of the format blocks of the logical model is: in the model that gives it, the
   * first one of those that reach deepest into `inner`, such as ["formats", "protobuf", "files"].
   */
  #blockPath(inner: ReadonlyArray<string | number>): string[] {
    let best: string[] = [];
    let depth = 0;
    for (const model of this.#result.models) {
      const reached = reach(model.value, inner);
      if (reached.length > depth) {
        depth = reached.length;
        best = [...parsePointer(model.path), ...reached];
      }
    }
    return best;
  }

  /**
   * The JSON Pointer tokens of where an entity is in the resolved model, such as
   * ["models", "0", "types", "money"]; those of the model it is in are all but the last two.
   */
  path(id: string): string[] {
    return this.#path(id);
  }

  /** The path of an entity in the resolved model; the root model for `undefined`. */
  #path(id: string | undefined): string[] {
    const entity = id === undefined ? undefined : this.#result.entities.get(id);
    return entity ? parsePointer(entity.path) : [];
  }

  #reportAt(code: DiagnosticCode, message: string, tokens: string[]): void {
    const location = this.#result.sourceMap.locate(
      this.#result.resolved,
      tokens,
      'key',
      this.#result.rootUri,
    );
    this.diagnostics.push(
      createDiagnostic(code, message, location, { path: formatPointer(tokens) }),
    );
  }
}

/** The steps of `inner` that a value has, from the first one on. */
function reach(start: unknown, inner: ReadonlyArray<string | number>): string[] {
  const tokens: string[] = [];
  let value = start;
  for (const token of inner) {
    const child = Array.isArray(value)
      ? (value[Number(token)] as unknown)
      : record(value)?.[String(token)];
    if (child === undefined) break;
    tokens.push(String(token));
    value = child;
  }
  return tokens;
}

/** The tags of an entity and its kind, which element styles name. */
export function elementTags(entity: Json): string[] {
  return [...texts(entity['tags']), ...texts([entity['kind']])];
}

/**
 * The members of the styles of a target with one of the tags, in the order of their identifiers;
 * later styles add to earlier ones.
 */
export function styleOf(view: View, target: string, tags: readonly string[]): Json {
  const merged: Json = {};
  for (const [, style] of view.all('styles')) {
    if (style['target'] !== target || !tags.includes(String(style['tag']))) continue;
    Object.assign(merged, style);
  }
  return merged;
}

function article(noun: string): string {
  return /^[aeiou]/.test(noun) ? `an ${noun}` : `a ${noun}`;
}

/**
 * The diagnostics of an export of part of a model, such as the payloads of some messages: those
 * about the related entities, and those about no entity, such as about a namespace.
 */
export function relatedDiagnostics(
  result: ModelResult,
  diagnostics: Diagnostic[],
  related: ReadonlySet<string>,
): Diagnostic[] {
  const owners = new Map([...result.entities.values()].map((entity) => [entity.path, entity.id]));
  return uniqueDiagnostics(
    diagnostics.filter((diagnostic) => {
      if (diagnostic.path === undefined) return true;
      const tokens = parsePointer(diagnostic.path);
      for (let length = tokens.length; length > 0; length--) {
        const owner = owners.get(formatPointer(tokens.slice(0, length)));
        if (owner !== undefined) return related.has(owner);
      }
      return true;
    }),
  );
}

/** Diagnostics without repeats, as when an exporter writes a schema in several files. */
export function uniqueDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((diagnostic) => {
    const key = JSON.stringify([diagnostic.code, diagnostic.message, diagnostic.path]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
