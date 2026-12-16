// Parses JSON and YAML documents into plain JSON values and remembers where every value came from.

import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from 'yaml';
import { createDiagnostic, type Diagnostic, type Location } from './diagnostics.ts';

/** A document as read from its source. */
export interface SourceDocument {
  uri: string;
  lineCounter: LineCounter;
}

/** Where a container (object or array) was written. */
export interface ContainerOrigin {
  document: SourceDocument;
  /** JSON Pointer of the container within its document. */
  pointer: string;
  node: Node;
  /** Key nodes of an object's members. */
  keys: Map<string, Node>;
  /** Value nodes of an object's members, or of an array's items by index. */
  values: Map<string, Node | null>;
}

/** Where a value placed into a container by an include came from. */
export type SlotOrigin =
  | { kind: 'node'; document: SourceDocument; node: Node | null }
  | { kind: 'text'; document: SourceDocument };

/**
 * Source positions of parsed values. Objects and arrays are tracked by identity; scalars are
 * located through their container and key.
 */
export class SourceMap {
  readonly #containers = new WeakMap<object, ContainerOrigin>();
  readonly #slots = new WeakMap<object, Map<string, SlotOrigin>>();
  readonly #documents = new Map<string, SourceDocument>();

  addDocument(document: SourceDocument): void {
    this.#documents.set(document.uri, document);
  }

  document(uri: string): SourceDocument | undefined {
    return this.#documents.get(uri);
  }

  setContainer(container: object, origin: ContainerOrigin): void {
    this.#containers.set(container, origin);
  }

  container(container: object): ContainerOrigin | undefined {
    return this.#containers.get(container);
  }

  /** Records that `container[key]` was replaced by included content. */
  setSlot(container: object, key: string, origin: SlotOrigin): void {
    let slots = this.#slots.get(container);
    if (!slots) {
      slots = new Map();
      this.#slots.set(container, slots);
    }
    slots.set(key, origin);
  }

  slot(container: object, key: string): SlotOrigin | undefined {
    return this.#slots.get(container)?.get(key);
  }

  /**
   * Locates the value at `tokens` below `root`. With `prefer: 'key'`, the member name is located
   * when there is one, which suits problems with a member itself; with `'site'`, the place the
   * value was written at, which is the include for an included value; otherwise the value is.
   */
  locate(
    root: unknown,
    tokens: readonly string[],
    prefer: 'key' | 'value' | 'site' = 'value',
    fallbackUri = '',
  ): Location {
    let current: unknown = root;
    let best: Location = this.#containerLocation(root) ?? { uri: fallbackUri };
    for (let index = 0; index < tokens.length; index++) {
      if (!isContainer(current)) return best;
      const token = tokens[index]!;
      const origin = this.#containers.get(current);
      const slot = this.slot(current, token);
      const keyNode = origin?.keys.get(token);
      const valueNode = origin?.values.get(token);
      const next = (current as Record<string, unknown>)[token];
      const keyLocation = keyNode && origin ? nodeLocation(origin.document, keyNode) : undefined;
      const valueLocation = slot
        ? slotLocation(slot)
        : (this.#containerLocation(next) ??
          (valueNode && origin ? nodeLocation(origin.document, valueNode) : undefined));
      if (index === tokens.length - 1) {
        const siteLocation =
          prefer === 'site' && valueNode && origin
            ? nodeLocation(origin.document, valueNode)
            : undefined;
        const located =
          prefer === 'key'
            ? (keyLocation ?? valueLocation)
            : (siteLocation ?? valueLocation ?? keyLocation);
        return located ?? best;
      }
      best = valueLocation ?? keyLocation ?? best;
      current = next;
    }
    return best;
  }

  #containerLocation(value: unknown): Location | undefined {
    if (!isContainer(value)) return undefined;
    const origin = this.#containers.get(value);
    return origin ? nodeLocation(origin.document, origin.node) : undefined;
  }
}

function slotLocation(slot: SlotOrigin): Location {
  if (slot.kind === 'text' || !slot.node) return { uri: slot.document.uri, line: 1, column: 1 };
  return nodeLocation(slot.document, slot.node);
}

export function nodeLocation(document: SourceDocument, node: Node): Location {
  const [start, end] = node.range ?? [0, 0];
  return rangeLocation(document, start, end);
}

export function rangeLocation(document: SourceDocument, start: number, end: number): Location {
  const from = document.lineCounter.linePos(start);
  const to = document.lineCounter.linePos(Math.max(start, end));
  return {
    uri: document.uri,
    line: from.line,
    column: from.col,
    endLine: to.line,
    endColumn: to.col,
  };
}

export function isContainer(value: unknown): value is object {
  return value !== null && typeof value === 'object';
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Sets an own enumerable member, also for names such as "__proto__". */
export function defineMember(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export interface ParseResult {
  /** The parsed value; undefined when the document has errors. */
  value?: unknown;
  document: SourceDocument;
  diagnostics: Diagnostic[];
}

/**
 * Parses one document. JSON is read as YAML 1.2, of which it is a subset, so that positions and
 * duplicate keys are reported the same way; files ending in .json must also be strict JSON.
 */
export function parseSource(uri: string, text: string, sourceMap: SourceMap): ParseResult {
  const lineCounter = new LineCounter();
  const document: SourceDocument = { uri, lineCounter };
  sourceMap.addDocument(document);
  const diagnostics: Diagnostic[] = [];
  const parsed = parseDocument(text, {
    lineCounter,
    prettyErrors: false,
    uniqueKeys: true,
    version: '1.2',
    schema: 'core',
  });
  for (const error of parsed.errors) {
    const code =
      error.code === 'DUPLICATE_KEY'
        ? 'duplicate-key'
        : error.code === 'MULTIPLE_DOCS'
          ? 'unsupported-yaml'
          : 'parse-error';
    const message =
      code === 'unsupported-yaml'
        ? 'a document must contain exactly one YAML document'
        : firstLine(error.message);
    diagnostics.push(
      createDiagnostic(code, message, rangeLocation(document, error.pos[0], error.pos[1])),
    );
  }
  for (const warning of parsed.warnings) {
    diagnostics.push(
      createDiagnostic(
        warning.code === 'TAG_RESOLVE_FAILED' ? 'unsupported-yaml' : 'parse-error',
        warning.code === 'TAG_RESOLVE_FAILED' ? 'tags are not allowed' : firstLine(warning.message),
        rangeLocation(document, warning.pos[0], warning.pos[1]),
      ),
    );
  }
  if (diagnostics.length === 0 && /\.json$/i.test(new URL(uri).pathname)) {
    const strict = strictJsonError(text);
    if (strict) {
      diagnostics.push(
        createDiagnostic(
          'parse-error',
          strict.message,
          rangeLocation(document, strict.at, strict.at),
        ),
      );
    }
  }
  if (diagnostics.length > 0) return { document, diagnostics };
  if (parsed.contents === null) {
    diagnostics.push(
      createDiagnostic('parse-error', 'the document is empty', { uri, line: 1, column: 1 }),
    );
    return { document, diagnostics };
  }
  const value = convert(parsed.contents, '', document, sourceMap, diagnostics);
  return diagnostics.length > 0 ? { document, diagnostics } : { value, document, diagnostics };
}

function convert(
  node: Node | null,
  pointer: string,
  document: SourceDocument,
  sourceMap: SourceMap,
  diagnostics: Diagnostic[],
): unknown {
  if (node === null) return null;
  const unsupported = (message: string): undefined => {
    diagnostics.push(createDiagnostic('unsupported-yaml', message, nodeLocation(document, node)));
    return undefined;
  };
  if (isAlias(node)) return unsupported('aliases are not allowed');
  if (node.anchor) return unsupported('anchors are not allowed');
  if (node.tag) return unsupported('tags are not allowed');
  if (isScalar(node)) {
    const value = node.value;
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return unsupported('.inf and .nan cannot be represented in JSON');
    }
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
    return unsupported('only strings, numbers, booleans and null are allowed');
  }
  if (isMap(node)) {
    const result: Record<string, unknown> = {};
    const keys = new Map<string, Node>();
    const values = new Map<string, Node | null>();
    for (const pair of node.items) {
      const keyNode = pair.key as Node | null;
      if (!keyNode || !isScalar(keyNode)) {
        diagnostics.push(
          createDiagnostic(
            'unsupported-yaml',
            keyNode ? 'mapping keys must be scalars' : 'mapping keys must not be empty',
            nodeLocation(document, keyNode ?? node),
          ),
        );
        continue;
      }
      if (keyNode.anchor || keyNode.tag) {
        diagnostics.push(
          createDiagnostic(
            'unsupported-yaml',
            'keys cannot have anchors or tags',
            nodeLocation(document, keyNode),
          ),
        );
        continue;
      }
      const key =
        typeof keyNode.value === 'string' ? keyNode.value : String(keyNode.source ?? keyNode.value);
      const valueNode = (pair.value as Node | null) ?? null;
      defineMember(
        result,
        key,
        convert(valueNode, `${pointer}/${escape(key)}`, document, sourceMap, diagnostics),
      );
      keys.set(key, keyNode);
      values.set(key, valueNode);
    }
    sourceMap.setContainer(result, { document, pointer, node, keys, values });
    return result;
  }
  if (isSeq(node)) {
    const result: unknown[] = [];
    const values = new Map<string, Node | null>();
    node.items.forEach((item, index) => {
      const itemNode = (item as Node | null) ?? null;
      result.push(convert(itemNode, `${pointer}/${index}`, document, sourceMap, diagnostics));
      values.set(String(index), itemNode);
    });
    sourceMap.setContainer(result, { document, pointer, node, keys: new Map(), values });
    return result;
  }
  return unsupported('unsupported YAML node');
}

function escape(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

function firstLine(message: string): string {
  return message.split('\n')[0]!.trim();
}

function strictJsonError(text: string): { message: string; at: number } | undefined {
  try {
    JSON.parse(text);
    return undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const position = /position (\d+)/.exec(message);
    return { message: `not valid JSON: ${message}`, at: position ? Number(position[1]) : 0 };
  }
}
