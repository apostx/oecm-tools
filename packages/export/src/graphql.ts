// GraphQL: a schema in SDL for each interface with GraphQL requests. Types become object,
// interface, input object, union, enum and scalar types; requests become fields of the root
// types or of object types. spec/formats/graphql.md has the coverage matrix.

import { isDeepStrictEqual } from 'node:util';
import { kindOf, pascalCase, type DiagnosticCode } from '@oecm/core';
import type { ExportFile, Exporter } from './index.ts';
import {
  compare,
  record,
  splitId,
  text,
  texts,
  uniqueDiagnostics,
  View,
  type Json,
} from './view.ts';

const BLOCK = 'graphql';
const INDENT = '  ';

/** The members of the GraphQL block, by entity type; those of the model under "". */
const BLOCK_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  '': ['directiveDefinitions', 'scalars'],
  type: ['kind', 'type', 'inputName', 'specifiedBy', 'directives'],
  interface: ['query', 'mutation', 'subscription', 'directives', 'types'],
  operation: ['directives'],
};

/** The scalars of GraphQL itself. */
const BUILT_IN = ['Boolean', 'Float', 'ID', 'Int', 'String'] as const;

interface ScalarInfo {
  readonly name: string;
  readonly description?: string;
  /** Of a custom scalar: which JSON values of the model it takes; any without it. */
  readonly accepts?: (value: unknown) => boolean;
}

const isString = (value: unknown): boolean => typeof value === 'string';
const isNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value);

function integers(min?: number, max?: number): (value: unknown) => boolean {
  return (value) =>
    Number.isInteger(value) &&
    (min === undefined || (value as number) >= min) &&
    (max === undefined || (value as number) <= max);
}

/**
 * The GraphQL scalars of the scalars of the model; custom ones have a description. Which JSON
 * values each takes applies to custom scalars, such as a type written as one.
 */
const SCALARS: Readonly<Record<string, ScalarInfo>> = {
  boolean: { name: 'Boolean', accepts: (value) => typeof value === 'boolean' },
  string: { name: 'String', accepts: isString },
  bytes: { name: 'Bytes', description: 'Binary data, as a base64 string.', accepts: isString },
  integer: { name: 'BigInt', description: 'An integer of any size.', accepts: integers() },
  int8: { name: 'Int', accepts: integers(-128, 127) },
  int16: { name: 'Int', accepts: integers(-32768, 32767) },
  int32: { name: 'Int', accepts: integers(-2147483648, 2147483647) },
  int64: { name: 'Int64', description: 'A signed integer of 64 bits.', accepts: integers() },
  uint8: { name: 'Int', accepts: integers(0, 255) },
  uint16: { name: 'Int', accepts: integers(0, 65535) },
  uint32: {
    name: 'UInt32',
    description: 'An unsigned integer of 32 bits.',
    accepts: integers(0, 4294967295),
  },
  uint64: { name: 'UInt64', description: 'An unsigned integer of 64 bits.', accepts: integers(0) },
  number: { name: 'Float', accepts: isNumber },
  float32: { name: 'Float', accepts: isNumber },
  float64: { name: 'Float', accepts: isNumber },
  decimal: {
    name: 'Decimal',
    description: 'An exact decimal number, as a string.',
    accepts: isString,
  },
  date: { name: 'Date', description: 'A calendar date, as RFC 3339 full-date.', accepts: isString },
  time: { name: 'Time', description: 'A time of day, as RFC 3339 full-time.', accepts: isString },
  'date-time': {
    name: 'DateTime',
    description: 'An instant, as RFC 3339 date-time.',
    accepts: isString,
  },
  duration: {
    name: 'Duration',
    description: 'A length of time, as an ISO 8601 duration.',
    accepts: isString,
  },
  uuid: { name: 'UUID', description: 'A UUID (RFC 9562), as a string.', accepts: isString },
  null: { name: 'Void', description: 'Only null.', accepts: () => false },
};

const JSON_SCALAR: ScalarInfo = { name: 'JSON', description: 'Any JSON value.' };

/** The field of types that would have none, which GraphQL does not allow. */
const PLACEHOLDER = '_';

const ROOTS = ['query', 'mutation', 'subscription'] as const;
type Root = (typeof ROOTS)[number];

const ROOT_NAMES: Readonly<Record<Root, string>> = {
  query: 'Query',
  mutation: 'Mutation',
  subscription: 'Subscription',
};

/** Lifecycles in which an operation is written as deprecated. */
const RETIRING = new Set(['deprecated', 'retired']);

/** The words that GraphQL reads as values, which enum values cannot be. */
const VALUE_WORDS: ReadonlySet<string> = new Set(['true', 'false', 'null']);

/** Where a value is in the model: its entity, or the root model for undefined, and the steps. */
interface Place {
  readonly id: string | undefined;
  readonly tokens: ReadonlyArray<string | number>;
}

function at(place: Place, ...tokens: Array<string | number>): Place {
  return { id: place.id, tokens: [...place.tokens, ...tokens] };
}

function placeKey(place: Place): string {
  return JSON.stringify([place.id ?? null, place.tokens]);
}

type Form = 'output' | 'input';

/** Something that gets a name: a definition, a field, an argument or an enum value. */
interface Named {
  /** The name the model gives or the exporter makes; the name it is written with. */
  readonly wanted: string;
  name: string;
  /** Whether the model gives the name, so that a change of it is reported. */
  given: boolean;
  place: Place;
}

interface Deprecation {
  readonly reason: string | undefined;
  readonly place: Place;
}

/** A use of a directive, with the values of its arguments. */
interface Use {
  readonly directive: Directive;
  readonly values: Array<{ argument: InputValue; value: unknown; place: Place; literal?: string }>;
  readonly place: Place;
  dropped: boolean;
}

/** An argument, or a field of an input object type. */
interface InputValue extends Named {
  type: Ref;
  readonly description: string | undefined;
  readonly default: { readonly value: unknown; readonly place: Place } | undefined;
  deprecation: Deprecation | undefined;
  readonly uses: Use[];
  /** The default as GraphQL writes it, once the names are given. */
  literal: string | undefined;
  readonly what: string;
}

interface OutputField extends Named {
  type: Ref;
  readonly arguments: InputValue[];
  readonly description: string | undefined;
  readonly deprecation: Deprecation | undefined;
  readonly uses: Use[];
}

interface EnumValue extends Named {
  /** The value of the enum value in the JSON of the model. */
  readonly json: unknown;
  readonly description: string | undefined;
  readonly deprecation: Deprecation | undefined;
  readonly uses: Use[];
}

interface DefinitionBase extends Named {
  description: string | undefined;
  readonly uses: Use[];
  /** When the definition gets its name: the root types first, then names that the model gives. */
  readonly rank: number;
  /** The type whose definition it is; names of the same rank are given in its order. */
  readonly key: string;
  readonly what: string;
}

interface Scalar extends DefinitionBase {
  readonly kind: 'scalar';
  readonly builtIn: boolean;
  readonly specifiedBy: string | undefined;
  /** Of a custom scalar: which JSON values it takes, from the scalar of the model it is for. */
  accepts: ((value: unknown) => boolean) | undefined;
}

interface ObjectType extends DefinitionBase {
  readonly kind: 'object' | 'interface';
  readonly fields: OutputField[];
  interfaces: ObjectType[];
}

interface Union extends DefinitionBase {
  readonly kind: 'union';
  readonly members: ObjectType[];
}

interface Enum extends DefinitionBase {
  readonly kind: 'enum';
  readonly values: EnumValue[];
}

interface InputObject extends DefinitionBase {
  readonly kind: 'input';
  readonly fields: InputValue[];
  readonly oneOf: boolean;
}

type Definition = Scalar | ObjectType | Union | Enum | InputObject;

type Ref =
  | { readonly kind: 'named'; readonly definition: Definition; nonNull: boolean }
  | { readonly kind: 'list'; readonly item: Ref; nonNull: boolean; readonly map: boolean };

function named(definition: Definition): Ref {
  return { kind: 'named', definition, nonNull: false };
}

interface Directive extends Named {
  readonly description: string | undefined;
  readonly arguments: InputValue[];
  readonly repeatable: boolean;
  readonly locations: readonly string[];
}

/** How the model has a type written. */
type TypeKind =
  | { readonly kind: 'override'; readonly name: string; readonly place: Place }
  | { readonly kind: 'scalar' }
  | { readonly kind: 'object'; readonly interface: boolean }
  | { readonly kind: 'union' }
  | { readonly kind: 'enum' }
  | { readonly kind: 'expression' };

export const graphql: Exporter = {
  id: 'graphql',
  name: 'GraphQL',
  target: 'GraphQL (September 2025)',
  export(result) {
    const view = new View(result);
    view.checkBlocks(BLOCK, 'GraphQL', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
    const files = new GraphqlExport(view).build();
    return { files, diagnostics: uniqueDiagnostics(view.diagnostics) };
  },
};

/** The GraphQL block of an entity, a type expression, a field or an enum value. */
function blockOf(value: Json | undefined): Json {
  return record(record(value?.['formats'])?.[BLOCK]) ?? {};
}

/** The text of a description: the parts that are given, with an empty line between them. */
function comment(...parts: unknown[]): string | undefined {
  const present = parts
    .map((part) =>
      text(part)
        ?.replace(/\r\n?/g, '\n')
        .replace(/^(?:[ \t]*\n)+/, '')
        .replace(/\s+$/, ''),
    )
    .filter((part): part is string => part !== undefined && part !== '');
  return present.length > 0 ? present.join('\n\n') : undefined;
}

/** The deprecation of a value; of an entity, also from its lifecycle. */
function deprecationOf(value: Json, place: Place, entity: boolean): Deprecation | undefined {
  const flag = value['deprecated'];
  if (flag === undefined) {
    return entity && RETIRING.has(String(value['lifecycle']))
      ? { reason: undefined, place: at(place, 'lifecycle') }
      : undefined;
  }
  if (flag === false) return undefined;
  return { reason: typeof flag === 'string' ? flag : undefined, place: at(place, 'deprecated') };
}

/** Whether an expression allows only null. */
function onlyNull(expression: Json): boolean {
  const kind = kindOf(expression);
  return (
    (kind === 'scalar' && expression['scalar'] === 'null') ||
    (kind === 'const' && expression['const'] === null)
  );
}

/** Whether every variant of a union allows only null. */
function nullOnly(union: Json): boolean {
  return items(union['union']).every((variant) => onlyNull(record(variant) ?? {}));
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The name of the input object type of a type: its name followed by Input. */
function inputName(name: string): string {
  return name.endsWith('Input') ? name : `${name}Input`;
}

const NAME = /^[_A-Za-z][_0-9A-Za-z]*$/;

/** A GraphQL name for a name, and why it differs. */
function graphqlName(name: string, enumValue: boolean): { valid: string; why?: string } {
  const replaced = name.replace(/[^A-Za-z0-9_]/g, '_');
  let valid = replaced === '' ? '_' : /^[0-9]/.test(replaced) ? `_${replaced}` : replaced;
  if (valid !== name) {
    return {
      valid: valid.replace(/^__+/, '_'),
      why: 'GraphQL needs names of letters, digits and "_" that do not start with a digit',
    };
  }
  if (valid.startsWith('__')) {
    valid = valid.replace(/^__+/, '_');
    return { valid, why: 'GraphQL keeps the names that start with "__" for introspection' };
  }
  if (enumValue && VALUE_WORDS.has(valid)) {
    return { valid: `${valid}_`, why: `GraphQL reads "${valid}" as a value of its own` };
  }
  return { valid };
}

// Strings, as graphql-js prints them, so that they read back as they are.

function isWhiteSpace(code: number | undefined): boolean {
  return code === 0x09 || code === 0x20;
}

function printString(value: string): string {
  const escaped = value.replace(/[\x00-\x1f"\\\x7f-\x9f]/g, (character) => {
    switch (character) {
      case '"':
        return '\\"';
      case '\\':
        return '\\\\';
      case '\b':
        return '\\b';
      case '\t':
        return '\\t';
      case '\n':
        return '\\n';
      case '\f':
        return '\\f';
      case '\r':
        return '\\r';
      default:
        return `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
    }
  });
  return `"${escaped}"`;
}

/** Whether a block string reads back as the value, as in graphql-js. */
function printableAsBlockString(value: string): boolean {
  if (value === '') return true;
  let isEmptyLine = true;
  let hasIndent = false;
  let hasCommonIndent = true;
  let seenNonEmptyLine = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.codePointAt(i);
    if (code === undefined) break;
    if (code < 0x20 && code !== 0x09 && code !== 0x0a) return false;
    if (code === 0x0a) {
      if (isEmptyLine && !seenNonEmptyLine) return false;
      seenNonEmptyLine = true;
      isEmptyLine = true;
      hasIndent = false;
    } else if (code === 0x09 || code === 0x20) {
      hasIndent ||= isEmptyLine;
    } else {
      hasCommonIndent &&= hasIndent;
      isEmptyLine = false;
    }
  }
  if (isEmptyLine) return false;
  if (hasCommonIndent && seenNonEmptyLine) return false;
  return true;
}

function printBlockString(value: string): string {
  const escaped = value.replaceAll('"""', '\\"""');
  const lines = escaped.split(/\r\n|[\n\r]/g);
  const isSingleLine = lines.length === 1;
  const forceLeadingNewLine =
    lines.length > 1 &&
    lines.slice(1).every((line) => line.length === 0 || isWhiteSpace(line.charCodeAt(0)));
  const hasTrailingTripleQuotes = escaped.endsWith('\\"""');
  const hasTrailingQuote = value.endsWith('"') && !hasTrailingTripleQuotes;
  const hasTrailingSlash = value.endsWith('\\');
  const forceTrailingNewline = hasTrailingQuote || hasTrailingSlash;
  const printAsMultipleLines =
    !isSingleLine ||
    value.length > 70 ||
    forceTrailingNewline ||
    forceLeadingNewLine ||
    hasTrailingTripleQuotes;
  let result = '';
  const skipLeadingNewLine = isSingleLine && isWhiteSpace(value.charCodeAt(0));
  if ((printAsMultipleLines && !skipLeadingNewLine) || forceLeadingNewLine) result += '\n';
  result += escaped;
  if (printAsMultipleLines || forceTrailingNewline) result += '\n';
  return `"""${result}"""`;
}

/** A description before a definition, a field or an argument, at an indentation. */
function describe(description: string | undefined, indent: string): string {
  if (description === undefined) return '';
  const printed = printableAsBlockString(description)
    ? printBlockString(description)
    : printString(description);
  const indented = printed
    .split('\n')
    .map((line) => (line === '' ? line : indent + line))
    .join('\n');
  return `${indented}\n`;
}

/** A JSON value as a GraphQL value of a custom scalar, which takes any value. */
function untyped(value: unknown): string | undefined {
  if (value === null) return 'null';
  if (typeof value === 'string') return printString(value);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined;
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    const written = value.map(untyped);
    return written.every((item) => item !== undefined) ? `[${written.join(', ')}]` : undefined;
  }
  const object = record(value);
  if (object === undefined) return undefined;
  const fields: string[] = [];
  for (const [key, item] of Object.entries(object)) {
    const written = untyped(item);
    if (!NAME.test(key) || written === undefined) return undefined;
    fields.push(`${key}: ${written}`);
  }
  return fields.length === 0 ? '{}' : `{ ${fields.join(', ')} }`;
}

const INT_MIN = -2147483648;
const INT_MAX = 2147483647;

function isInt(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= INT_MIN && (value as number) <= INT_MAX;
}

class GraphqlExport {
  readonly #view: View;
  readonly #kinds = new Map<string, TypeKind>();
  /** The GraphQL requests of each interface. */
  readonly #requests = new Map<string, Array<[string, Json]>>();

  constructor(view: View) {
    this.#view = view;
  }

  build(): ExportFile[] {
    this.#checkTypes();
    this.#collectRequests();
    const files: ExportFile[] = [];
    for (const [id, value] of this.#view.all('interfaces')) {
      const operations = this.#requests.get(id);
      if (operations === undefined) {
        const block = this.#view.block(id, BLOCK);
        for (const member of BLOCK_MEMBERS['interface'] ?? []) {
          if (block[member] === undefined) continue;
          this.#view.reportIn(
            'export-ignored-member',
            `GraphQL has no schema for "${splitId(id).localId}", which has no GraphQL requests; "${member}" of its block is left out`,
            id,
            ['formats', BLOCK, member],
          );
        }
        continue;
      }
      const schema = new Schema(this.#view, this.#kinds, id, value, operations);
      const { namespace, localId } = splitId(id);
      files.push({
        path: `${namespace === undefined ? '' : `${namespace}/`}${localId}.graphql`,
        content: schema.build(),
      });
    }
    return files.sort((a, b) => compare(a.path, b.path));
  }

  /** How each type is written, and the members of type blocks that do not apply. */
  #checkTypes(): void {
    for (const [id, type] of this.#view.all('types')) {
      const block = this.#view.block(id, BLOCK);
      const local = splitId(id).localId;
      const leaveOut = (members: readonly string[], why: string): void => {
        for (const member of members) {
          if (block[member] === undefined) continue;
          this.#view.reportIn(
            'export-ignored-member',
            `${why}; "${member}" of its block is left out`,
            id,
            ['formats', BLOCK, member],
          );
        }
      };
      const override = text(block['type']);
      if (override !== undefined) {
        leaveOut(
          ['kind', 'inputName', 'specifiedBy', 'directives'],
          `GraphQL writes the type "${local}" as ${override}`,
        );
        this.#kinds.set(id, {
          kind: 'override',
          name: override,
          place: { id, tokens: ['formats', BLOCK, 'type'] },
        });
        continue;
      }
      if (block['kind'] === 'scalar') {
        leaveOut(
          ['inputName'],
          `GraphQL writes the type "${local}" as a custom scalar, which has no input object type`,
        );
        this.#kinds.set(id, { kind: 'scalar' });
        continue;
      }
      leaveOut(
        ['specifiedBy'],
        `GraphQL gives a URL only to custom scalars, and the type "${local}" is not written as one`,
      );
      const kind = kindOf(type);
      if (kind === 'fields') {
        this.#kinds.set(id, { kind: 'object', interface: block['kind'] === 'interface' });
        continue;
      }
      leaveOut(
        ['kind'],
        `GraphQL writes only object types as interfaces, and "${local}" is not an object type`,
      );
      if (kind === 'union' && !nullOnly(type)) {
        this.#kinds.set(id, { kind: 'union' });
      } else if (kind === 'enum') {
        leaveOut(
          ['inputName'],
          `GraphQL writes the enum "${local}" as one type, for input and for output`,
        );
        this.#kinds.set(id, { kind: 'enum' });
      } else {
        leaveOut(
          ['inputName', 'directives'],
          `GraphQL has no definition for the type "${local}", which is written as its expression where it is used`,
        );
        this.#kinds.set(id, { kind: 'expression' });
      }
    }
  }

  #collectRequests(): void {
    for (const [id, operation] of this.#view.all('operations')) {
      const binding = record(record(operation['bindings'])?.['graphql']);
      const local = splitId(id).localId;
      if (binding === undefined) {
        if (this.#view.block(id, BLOCK)['directives'] !== undefined) {
          this.#view.reportIn(
            'export-ignored-member',
            `GraphQL has no field for "${local}", which has no GraphQL binding; "directives" of its block is left out`,
            id,
            ['formats', BLOCK, 'directives'],
          );
        }
        continue;
      }
      if (operation['action'] === 'send') {
        this.#view.reportIn(
          'export-left-out',
          `GraphQL has no requests that the provider sends; "${local}" is left out`,
          id,
          ['action'],
        );
        continue;
      }
      const owner = String(operation['interface']);
      this.#requests.set(owner, [...(this.#requests.get(owner) ?? []), [id, operation]]);
    }
  }
}

/** The schema of one interface. */
class Schema {
  readonly #view: View;
  readonly #kinds: ReadonlyMap<string, TypeKind>;
  readonly #id: string;
  readonly #interface: Json;
  readonly #operations: Array<[string, Json]>;
  /** The requests that are fields of object types, by the type. */
  readonly #parentRequests = new Map<string, Array<[string, Json]>>();
  /** The requests written as fields of object types. */
  readonly #placedRequests = new Set<string>();
  /** The types that the scalars of the model are written as. */
  readonly #mapping = new Map<string, string>();
  /** The definitions written, in the order they are made. */
  readonly #definitions: Definition[] = [];
  /** The definitions of the types of the model, by form and type; undefined for expressions. */
  readonly #forms = new Map<string, Definition | undefined>();
  /** The definitions made for expressions, by form. */
  readonly #inline: Record<Form, Map<object, Definition>> = { output: new Map(), input: new Map() };
  readonly #enums = new Map<object, Enum>();
  /** The scalars by name: those of GraphQL and the custom ones that the exporter declares. */
  readonly #scalars = new Map<string, Scalar>();
  readonly #roots = new Map<Root, ObjectType>();
  readonly #directives: Directive[] = [];
  readonly #directivesByName = new Map<string, Directive>();
  #schemaUses: Use[] = [];
  readonly #uses: Use[] = [];
  /** Where directives are used, the locations tried, and whether one of them allows it. */
  readonly #tried = new Map<string, { place: Place; name: string; locations: Set<string> }>();
  readonly #placed = new Set<string>();
  /** The names of definitions, once they are given, with why each is taken. */
  #claimed: Map<string, string> | undefined;

  constructor(
    view: View,
    kinds: ReadonlyMap<string, TypeKind>,
    id: string,
    value: Json,
    operations: Array<[string, Json]>,
  ) {
    this.#view = view;
    this.#kinds = kinds;
    this.#id = id;
    this.#interface = value;
    this.#operations = operations;
    for (const name of BUILT_IN) {
      this.#scalars.set(name, {
        kind: 'scalar',
        builtIn: true,
        wanted: name,
        name,
        given: false,
        place: { id: undefined, tokens: [] },
        description: undefined,
        specifiedBy: undefined,
        accepts: undefined,
        uses: [],
        rank: 0,
        key: '',
        what: 'scalar',
      });
    }
    const scalars = record(view.block(undefined, BLOCK)['scalars']) ?? {};
    for (const [scalar, target] of Object.entries(scalars)) {
      if (typeof target === 'string') this.#mapping.set(scalar, target);
    }
    for (const [operationId, operation] of operations) {
      const parent = text(record(record(operation['bindings'])?.['graphql'])?.['parent']);
      if (parent === undefined) continue;
      this.#parentRequests.set(parent, [
        ...(this.#parentRequests.get(parent) ?? []),
        [operationId, operation],
      ]);
    }
  }

  build(): string {
    const block = this.#view.block(this.#id, BLOCK);
    const blockPlace: Place = { id: this.#id, tokens: ['formats', BLOCK] };
    ROOTS.forEach((root, index) => {
      const given = text(block[root]);
      this.#roots.set(root, {
        kind: 'object',
        wanted: given ?? ROOT_NAMES[root],
        name: '',
        given: given !== undefined,
        place: given === undefined ? { id: this.#id, tokens: [] } : at(blockPlace, root),
        description: undefined,
        uses: [],
        rank: 1,
        key: String(index),
        what: 'root type',
        fields: [],
        interfaces: [],
      });
    });
    this.#defineDirectives();
    this.#schemaUses = this.#usesOf(block['directives'], blockPlace, 'SCHEMA');
    for (const [id, operation] of this.#operations) {
      const binding = record(record(operation['bindings'])?.['graphql']) ?? {};
      const root: Root =
        binding['root'] === 'mutation' || binding['root'] === 'subscription'
          ? binding['root']
          : 'query';
      const parent = text(binding['parent']);
      this.#streaming(id, operation, parent === undefined ? root : undefined);
      if (parent !== undefined) {
        if (this.#kinds.get(parent)?.kind !== 'object') {
          this.#report(
            'export-left-out',
            `GraphQL has fields with arguments only in object types, and the parent "${splitId(parent).localId}" of "${splitId(id).localId}" is not written as one; "${splitId(id).localId}" is left out`,
            { id, tokens: ['bindings', 'graphql', 'parent'] },
          );
        }
        continue;
      }
      this.#roots.get(root)?.fields.push(this.#operationField(id, operation));
    }
    for (const type of texts(block['types'])) {
      if (this.#view.get(type) !== undefined) this.#typeForm(type, 'output');
    }
    this.#implementations();
    this.#unplacedRequests();
    this.#placeholders();
    this.#leftOutUses();
    this.#name();
    this.#inhabit();
    this.#finish();
    return this.#render();
  }

  #report(code: DiagnosticCode, message: string, place: Place): void {
    this.#view.reportIn(code, message, place.id, place.tokens);
  }

  #local(id: string): string {
    return splitId(id).localId;
  }

  #add<T extends Definition>(definition: T): T {
    this.#definitions.push(definition);
    return definition;
  }

  // Requests.

  #streaming(id: string, operation: Json, root: Root | undefined): void {
    const streaming = operation['streaming'];
    if (streaming === undefined || (streaming === 'output' && root === 'subscription')) return;
    this.#report(
      'export-left-out',
      `GraphQL streams only the results of subscriptions; "streaming" of "${this.#local(id)}" is left out`,
      { id, tokens: ['streaming'] },
    );
  }

  /** The field of a request: in a root type, or in the object type of its parent. */
  #operationField(id: string, operation: Json): OutputField {
    const wanted = this.#view.contractName(id);
    const hint = pascalCase(wanted);
    const output = record(operation['output']);
    let type: Ref;
    if (output === undefined) {
      type = this.#scalarRef('null', { id, tokens: [] }, 'output', []);
    } else {
      type = this.#ref(output, { id, tokens: ['output'] }, `${hint}Output`, 'output', []);
      type.nonNull = !this.#allowsNull(output);
    }
    return {
      wanted,
      name: '',
      given: true,
      place: { id, tokens: ['name'] },
      type,
      arguments: this.#arguments(id, operation, hint),
      description: comment(operation['title'], operation['summary'], operation['description']),
      deprecation: deprecationOf(operation, { id, tokens: [] }, true),
      uses: this.#usesOf(
        this.#view.block(id, BLOCK)['directives'],
        {
          id,
          tokens: ['formats', BLOCK],
        },
        'FIELD_DEFINITION',
      ),
    };
  }

  /** The arguments of a request: the fields of its input, or one argument "input". */
  #arguments(id: string, operation: Json, hint: string): InputValue[] {
    const input = record(operation['input']);
    if (input === undefined) return [];
    const place: Place = { id, tokens: ['input'] };
    let source: Array<{ field: Json; place: Place; hint: string }> | undefined;
    if (blockOf(input)['type'] === undefined) {
      const kind = kindOf(input);
      if (kind === 'fields') {
        source = this.#objectFields(input, place, hint, new Set());
      } else if (kind === 'type') {
        const target = String(input['type']);
        const value = this.#view.get(target);
        if (this.#kinds.get(target)?.kind === 'object' && value !== undefined) {
          source = this.#objectFields(
            value,
            { id: target, tokens: [] },
            this.#view.contractName(target),
            new Set([target]),
          );
        }
      }
    }
    if (source === undefined) {
      const type = this.#ref(input, place, `${hint}Input`, 'input', []);
      type.nonNull = !this.#allowsNull(input);
      return [
        {
          wanted: 'input',
          name: '',
          given: false,
          place,
          type,
          description: comment(input['title'], input['description']),
          default: Object.hasOwn(input, 'default')
            ? { value: input['default'], place: at(place, 'default') }
            : undefined,
          deprecation: deprecationOf(input, place, false),
          uses: [],
          literal: undefined,
          what: 'argument',
        },
      ];
    }
    return source
      .filter(({ field }) => field['readOnly'] !== true)
      .map(({ field, place: fieldPlace, hint: owner }) =>
        this.#inputValue(field, fieldPlace, owner, 'ARGUMENT_DEFINITION', 'argument'),
      );
  }

  // Directives.

  #defineDirectives(): void {
    const definitions = record(this.#view.block(undefined, BLOCK)['directiveDefinitions']) ?? {};
    const names = Object.keys(definitions).sort(compare);
    for (const name of names) {
      const definition = record(definitions[name]) ?? {};
      const directive: Directive = {
        wanted: name,
        name,
        given: true,
        place: { id: undefined, tokens: ['formats', BLOCK, 'directiveDefinitions', name] },
        description: comment(definition['description']),
        arguments: [],
        repeatable: definition['repeatable'] === true,
        locations: texts(definition['locations']),
      };
      this.#directives.push(directive);
      this.#directivesByName.set(name, directive);
    }
    for (const directive of this.#directives) {
      const definition = record(definitions[directive.wanted]) ?? {};
      items(definition['arguments']).forEach((item, index) => {
        const argument = record(item) ?? {};
        directive.arguments.push(
          this.#inputValue(
            argument,
            at(directive.place, 'arguments', index),
            pascalCase(directive.wanted),
            'ARGUMENT_DEFINITION',
            'argument',
          ),
        );
      });
    }
  }

  /**
   * The uses of directives in a block that a location allows; with no location, the block is where
   * GraphQL has no directives, such as a member of a union.
   */
  #usesOf(value: unknown, place: Place, location: string | undefined): Use[] {
    const result: Use[] = [];
    const seen = new Set<Directive>();
    items(value).forEach((item, index) => {
      const use = record(item) ?? {};
      const usePlace = at(place, 'directives', index);
      const name = text(use['name']) ?? '';
      const directive = this.#directivesByName.get(name);
      if (directive === undefined) {
        this.#report(
          'export-left-out',
          `GraphQL needs directives to be defined, and "@${name}" is not in "directiveDefinitions" of the block of the model; it is left out`,
          at(usePlace, 'name'),
        );
        return;
      }
      const key = placeKey(usePlace);
      const tried = this.#tried.get(key) ?? { place: usePlace, name, locations: new Set() };
      if (location !== undefined) tried.locations.add(location);
      this.#tried.set(key, tried);
      if (location === undefined || !directive.locations.includes(location)) return;
      this.#placed.add(key);
      if (seen.has(directive) && !directive.repeatable) {
        this.#report(
          'export-ignored-member',
          `"@${name}" is not repeatable, so its use ${index + 1} is left out`,
          usePlace,
        );
        return;
      }
      seen.add(directive);
      const values: Use['values'] = [];
      for (const [argumentName, argumentValue] of Object.entries(record(use['arguments']) ?? {})) {
        const argument = directive.arguments.find((candidate) => candidate.wanted === argumentName);
        const argumentPlace = at(usePlace, 'arguments', argumentName);
        if (argument === undefined) {
          this.#report(
            'export-ignored-member',
            `"@${name}" has no argument "${argumentName}"; it is left out`,
            argumentPlace,
          );
          continue;
        }
        values.push({ argument, value: argumentValue, place: argumentPlace });
      }
      const written: Use = { directive, values, place: usePlace, dropped: false };
      this.#uses.push(written);
      result.push(written);
    });
    return result;
  }

  /** Reports the uses of directives that none of the locations they are in allows. */
  #leftOutUses(): void {
    for (const [key, tried] of this.#tried) {
      if (this.#placed.has(key)) continue;
      this.#report(
        'export-ignored-member',
        tried.locations.size === 0
          ? `GraphQL has no directives on the members of unions, and "@${tried.name}" is used on one; it is left out`
          : `the locations of "@${tried.name}" do not include ${[...tried.locations].join(' or ')}, where it is used; it is left out`,
        tried.place,
      );
    }
  }

  // Types.

  /** The definition of a type of the model in a form; undefined when it is written as its expression. */
  #typeForm(id: string, form: Form): Definition | undefined {
    const key = `${form}\0${id}`;
    if (this.#forms.has(key)) return this.#forms.get(key);
    const kind = this.#kinds.get(id) ?? { kind: 'expression' };
    const type = this.#view.get(id) ?? {};
    const block = this.#view.block(id, BLOCK);
    const blockPlace: Place = { id, tokens: ['formats', BLOCK] };
    const place: Place = { id, tokens: [] };
    const wanted = this.#view.contractName(id);
    const description = comment(type['title'], type['summary'], type['description']);
    const base = {
      wanted,
      name: '',
      given: true,
      place: { id, tokens: ['name'] },
      description,
      rank: 2,
      key: id,
      what: 'type',
    };
    const both = (definition: Definition): Definition => {
      this.#forms.set(`output\0${id}`, definition);
      this.#forms.set(`input\0${id}`, definition);
      return definition;
    };
    switch (kind.kind) {
      case 'override':
        return both(this.#scalar({ name: kind.name }, kind.place));
      case 'scalar':
        return both(
          this.#add<Scalar>({
            ...base,
            kind: 'scalar',
            builtIn: false,
            specifiedBy: text(block['specifiedBy']),
            accepts:
              kindOf(type) === 'scalar' ? SCALARS[String(type['scalar'])]?.accepts : undefined,
            uses: this.#usesOf(block['directives'], blockPlace, 'SCALAR'),
          }),
        );
      case 'enum': {
        const definition = this.#enum(type, place, wanted, { ...base });
        definition.uses.push(...this.#usesOf(block['directives'], blockPlace, 'ENUM'));
        return both(definition);
      }
      case 'object': {
        if (form === 'output') {
          const definition = this.#add<ObjectType>({
            ...base,
            kind: kind.interface ? 'interface' : 'object',
            uses: [],
            fields: [],
            interfaces: [],
          });
          this.#forms.set(key, definition);
          definition.uses.push(
            ...this.#usesOf(
              block['directives'],
              blockPlace,
              kind.interface ? 'INTERFACE' : 'OBJECT',
            ),
          );
          this.#outputFields(definition, type, place, wanted, new Set([id]));
          for (const [operationId, operation] of this.#requestsOf(id)) {
            this.#placedRequests.add(operationId);
            definition.fields.push(this.#operationField(operationId, operation));
          }
          definition.interfaces = this.#implemented(type, new Set([id]));
          return definition;
        }
        const given = text(block['inputName']);
        const definition = this.#add<InputObject>({
          ...base,
          wanted: given ?? inputName(wanted),
          place: given === undefined ? base.place : at(blockPlace, 'inputName'),
          given: given !== undefined,
          rank: given === undefined ? 3 : 2,
          what: 'input type',
          kind: 'input',
          uses: [],
          fields: [],
          oneOf: false,
        });
        this.#forms.set(key, definition);
        definition.uses.push(...this.#usesOf(block['directives'], blockPlace, 'INPUT_OBJECT'));
        this.#inputFields(definition, type, place, wanted, new Set([id]));
        return definition;
      }
      case 'union': {
        if (form === 'output') {
          const definition = this.#add<Union>({ ...base, kind: 'union', uses: [], members: [] });
          this.#forms.set(key, definition);
          definition.uses.push(...this.#usesOf(block['directives'], blockPlace, 'UNION'));
          this.#fillUnion(definition, type, place, wanted);
          return definition;
        }
        const given = text(block['inputName']);
        const definition = this.#add<InputObject>({
          ...base,
          wanted: given ?? inputName(wanted),
          place: given === undefined ? base.place : at(blockPlace, 'inputName'),
          given: given !== undefined,
          rank: given === undefined ? 3 : 2,
          what: 'input type',
          kind: 'input',
          uses: [],
          fields: [],
          oneOf: true,
        });
        this.#forms.set(key, definition);
        definition.uses.push(...this.#usesOf(block['directives'], blockPlace, 'INPUT_OBJECT'));
        this.#fillOneOf(definition, type, place, wanted);
        return definition;
      }
      default:
        this.#forms.set(key, undefined);
        return undefined;
    }
  }

  /** The requests of the schema that are fields of a type or of a type it extends. */
  #requestsOf(id: string): Array<[string, Json]> {
    const order: string[] = [];
    const visit = (typeId: string): void => {
      if (order.includes(typeId)) return;
      const value = this.#view.get(typeId);
      for (const base of texts(value?.['extends'])) visit(base);
      order.push(typeId);
    };
    visit(id);
    const result: Array<[string, Json]> = [];
    const seen = new Set<string>();
    for (const typeId of order) {
      const form = typeId === id ? 'object' : this.#kinds.get(typeId)?.kind;
      if (form !== 'object') continue;
      for (const request of this.#parentRequests.get(typeId) ?? []) {
        if (seen.has(request[0])) continue;
        seen.add(request[0]);
        result.push(request);
      }
    }
    return result.sort(([a], [b]) => compare(a, b));
  }

  /** The interfaces that an object implements: the types written as interfaces that it extends. */
  #implemented(expression: Json, seen: Set<string>): ObjectType[] {
    const result: ObjectType[] = [];
    const visit = (value: Json): void => {
      for (const base of texts(value['extends'])) {
        if (seen.has(base)) continue;
        seen.add(base);
        const kind = this.#kinds.get(base);
        const baseValue = this.#view.get(base);
        if (baseValue === undefined) continue;
        visit(baseValue);
        if (kind?.kind === 'object' && kind.interface) {
          const definition = this.#typeForm(base, 'output');
          if (definition?.kind === 'interface') result.push(definition);
        }
      }
    };
    visit(expression);
    return result;
  }

  /** Adds the types of the model that implement the interfaces of the schema. */
  #implementations(): void {
    for (let changed = true; changed;) {
      changed = false;
      const interfaces = new Set<string>();
      for (const [key, definition] of this.#forms) {
        if (definition?.kind === 'interface' && key.startsWith('output\0')) {
          interfaces.add(key.slice('output\0'.length));
        }
      }
      if (interfaces.size === 0) return;
      for (const [id] of this.#view.all('types')) {
        const kind = this.#kinds.get(id);
        if (kind?.kind !== 'object' || kind.interface || this.#forms.has(`output\0${id}`)) continue;
        if (!this.#ancestors(id).some((ancestor) => interfaces.has(ancestor))) continue;
        this.#typeForm(id, 'output');
        changed = true;
      }
    }
  }

  /** Reports the requests of object types that no request reaches, which have no place. */
  #unplacedRequests(): void {
    for (const [parent, requests] of this.#parentRequests) {
      if (this.#kinds.get(parent)?.kind !== 'object') continue;
      for (const [id] of requests) {
        if (this.#placedRequests.has(id)) continue;
        this.#report(
          'export-left-out',
          `GraphQL writes "${this.#local(id)}" as a field of "${this.#local(parent)}", which no other request of "${this.#local(this.#id)}" reaches; it is left out`,
          { id, tokens: ['bindings', 'graphql', 'parent'] },
        );
      }
    }
  }

  #ancestors(id: string): string[] {
    const result: string[] = [];
    const visit = (typeId: string): void => {
      for (const base of texts(this.#view.get(typeId)?.['extends'])) {
        if (result.includes(base)) continue;
        result.push(base);
        visit(base);
      }
    };
    visit(id);
    return result;
  }

  /** The fields of an object: those of the types it extends first; each with the name of its type. */
  #objectFields(
    expression: Json,
    place: Place,
    hint: string,
    seen: Set<string>,
  ): Array<{ field: Json; place: Place; hint: string }> {
    const result: Array<{ field: Json; place: Place; hint: string }> = [];
    for (const base of texts(expression['extends'])) {
      if (seen.has(base)) continue;
      seen.add(base);
      const value = this.#view.get(base);
      if (value === undefined) continue;
      result.push(
        ...this.#objectFields(value, { id: base, tokens: [] }, this.#view.contractName(base), seen),
      );
    }
    items(expression['fields']).forEach((item, index) => {
      const field = record(item);
      if (field) result.push({ field, place: at(place, 'fields', index), hint });
    });
    return result;
  }

  #outputFields(
    definition: ObjectType,
    expression: Json,
    place: Place,
    hint: string,
    seen: Set<string>,
  ): void {
    for (const { field, place: fieldPlace, hint: owner } of this.#objectFields(
      expression,
      place,
      hint,
      seen,
    )) {
      if (field['writeOnly'] === true) continue;
      const name = text(field['name']) ?? '';
      const type = this.#ref(field, fieldPlace, owner + pascalCase(name), 'output', []);
      type.nonNull = field['required'] === true && !this.#allowsNull(field);
      definition.fields.push({
        wanted: name,
        name: '',
        given: true,
        place: at(fieldPlace, 'name'),
        type,
        arguments: [],
        description: comment(field['title'], field['description']),
        deprecation: deprecationOf(field, fieldPlace, false),
        uses: this.#usesOf(
          blockOf(field)['directives'],
          at(fieldPlace, 'formats', BLOCK),
          'FIELD_DEFINITION',
        ),
      });
    }
  }

  #inputFields(
    definition: InputObject,
    expression: Json,
    place: Place,
    hint: string,
    seen: Set<string>,
  ): void {
    for (const { field, place: fieldPlace, hint: owner } of this.#objectFields(
      expression,
      place,
      hint,
      seen,
    )) {
      if (field['readOnly'] === true) continue;
      definition.fields.push(
        this.#inputValue(field, fieldPlace, owner, 'INPUT_FIELD_DEFINITION', 'field'),
      );
    }
  }

  /** An argument or a field of an input object type, from a field of the model. */
  #inputValue(field: Json, place: Place, hint: string, location: string, what: string): InputValue {
    const name = text(field['name']) ?? '';
    const type = this.#ref(field, place, hint + pascalCase(name), 'input', []);
    type.nonNull = field['required'] === true && !this.#allowsNull(field);
    return {
      wanted: name,
      name: '',
      given: true,
      place: at(place, 'name'),
      type,
      description: comment(field['title'], field['description']),
      default: Object.hasOwn(field, 'default')
        ? { value: field['default'], place: at(place, 'default') }
        : undefined,
      deprecation: deprecationOf(field, place, false),
      uses: this.#usesOf(blockOf(field)['directives'], at(place, 'formats', BLOCK), location),
      literal: undefined,
      what,
    };
  }

  /** The named variants of a union, without those that allow only null. */
  #variants(
    union: Json,
    place: Place,
    hint: string,
  ): Array<{ variant: Json; place: Place; name: string; given: boolean }> {
    const result: Array<{ variant: Json; place: Place; name: string; given: boolean }> = [];
    items(union['union']).forEach((item, index) => {
      const variant = record(item) ?? {};
      if (onlyNull(variant)) return;
      const variantPlace = at(place, 'union', index);
      let name = text(variant['name']);
      let given = true;
      if (name === undefined && kindOf(variant) === 'type') {
        name = this.#view.contractName(String(variant['type']));
      }
      if (name === undefined) {
        name = `variant${index + 1}`;
        given = false;
        this.#report(
          'export-changed',
          `GraphQL needs a name for each variant of a union; variant ${index + 1} of "${hint}" is written as "${name}"`,
          variantPlace,
        );
      }
      result.push({ variant, place: variantPlace, name, given });
    });
    return result;
  }

  /** The members of a union: object types, and objects that hold the other variants. */
  #fillUnion(definition: Union, union: Json, place: Place, hint: string): void {
    const variants = this.#variants(union, place, hint);
    const direct = (variant: Json): ObjectType | undefined => {
      if (blockOf(variant)['type'] !== undefined || kindOf(variant) !== 'type') return undefined;
      const form = this.#typeForm(String(variant['type']), 'output');
      return form?.kind === 'object' ? form : undefined;
    };
    const counts = new Map<ObjectType, number>();
    for (const { variant, place: variantPlace } of variants) {
      const member = direct(variant);
      if (member) counts.set(member, (counts.get(member) ?? 0) + 1);
      this.#usesOf(blockOf(variant)['directives'], at(variantPlace, 'formats', BLOCK), undefined);
    }
    for (const { variant, place: variantPlace, name } of variants) {
      const member = direct(variant);
      if (member !== undefined && counts.get(member) === 1) {
        definition.members.push(member);
        continue;
      }
      const wanted = hint + pascalCase(name);
      const description = comment(variant['title'], variant['description']);
      if (kindOf(variant) === 'fields' && blockOf(variant)['type'] === undefined) {
        const object = this.#inlineObject(variant, variantPlace, wanted, 'output');
        if (object.kind === 'object') {
          object.description ??= description;
          definition.members.push(object);
        }
        continue;
      }
      definition.members.push(this.#wrapper(variant, variantPlace, wanted, description));
    }
  }

  /**
   * An object type with one field, "value", for a variant that is not an object type. What is made
   * for the value is named after the type, followed by Value, in both forms.
   */
  #wrapper(
    variant: Json,
    place: Place,
    wanted: string,
    description: string | undefined,
  ): ObjectType {
    const found = this.#inline.output.get(variant);
    if (found?.kind === 'object') return found;
    const definition = this.#add<ObjectType>({
      kind: 'object',
      wanted,
      name: '',
      given: false,
      place,
      description,
      uses: [],
      rank: 4,
      key: '',
      what: 'type',
      fields: [],
      interfaces: [],
    });
    this.#inline.output.set(variant, definition);
    const type = this.#ref(variant, place, `${wanted}Value`, 'output', []);
    type.nonNull = !this.#allowsNull(variant);
    definition.fields.push({
      wanted: 'value',
      name: '',
      given: false,
      place,
      type,
      arguments: [],
      description: undefined,
      deprecation: undefined,
      uses: [],
    });
    return definition;
  }

  /** The fields of the input object of a union, marked @oneOf: one for each variant. */
  #fillOneOf(definition: InputObject, union: Json, place: Place, hint: string): void {
    for (const { variant, place: variantPlace, name, given } of this.#variants(
      union,
      place,
      hint,
    )) {
      const objects = kindOf(variant) === 'fields' && blockOf(variant)['type'] === undefined;
      const variantHint = hint + pascalCase(name) + (objects ? '' : 'Value');
      const type = this.#ref(variant, variantPlace, variantHint, 'input', []);
      definition.fields.push({
        wanted: name,
        name: '',
        given,
        place: variant['name'] === undefined ? variantPlace : at(variantPlace, 'name'),
        type,
        description: comment(variant['title'], variant['description']),
        default: undefined,
        deprecation: deprecationOf(variant, variantPlace, false),
        uses: this.#usesOf(
          blockOf(variant)['directives'],
          at(variantPlace, 'formats', BLOCK),
          'INPUT_FIELD_DEFINITION',
        ),
        literal: undefined,
        what: 'variant',
      });
    }
  }

  #inlineObject(expression: Json, place: Place, hint: string, form: Form): Definition {
    const found = this.#inline[form].get(expression);
    if (found !== undefined) return found;
    if (form === 'output') {
      const definition = this.#add<ObjectType>({
        kind: 'object',
        wanted: hint,
        name: '',
        given: false,
        place,
        description: undefined,
        uses: [],
        rank: 4,
        key: '',
        what: 'type',
        fields: [],
        interfaces: [],
      });
      this.#inline.output.set(expression, definition);
      this.#outputFields(definition, expression, place, hint, new Set());
      definition.interfaces = this.#implemented(expression, new Set());
      return definition;
    }
    const definition = this.#add<InputObject>({
      kind: 'input',
      wanted: inputName(hint),
      name: '',
      given: false,
      place,
      description: undefined,
      uses: [],
      rank: 4,
      key: '',
      what: 'input type',
      fields: [],
      oneOf: false,
    });
    this.#inline.input.set(expression, definition);
    this.#inputFields(definition, expression, place, hint, new Set());
    return definition;
  }

  #inlineUnion(expression: Json, place: Place, hint: string, form: Form): Definition {
    const found = this.#inline[form].get(expression);
    if (found !== undefined) return found;
    if (form === 'output') {
      const definition = this.#add<Union>({
        kind: 'union',
        wanted: hint,
        name: '',
        given: false,
        place,
        description: undefined,
        uses: [],
        rank: 4,
        key: '',
        what: 'type',
        members: [],
      });
      this.#inline.output.set(expression, definition);
      this.#fillUnion(definition, expression, place, hint);
      return definition;
    }
    const definition = this.#add<InputObject>({
      kind: 'input',
      wanted: inputName(hint),
      name: '',
      given: false,
      place,
      description: undefined,
      uses: [],
      rank: 4,
      key: '',
      what: 'input type',
      fields: [],
      oneOf: true,
    });
    this.#inline.input.set(expression, definition);
    this.#fillOneOf(definition, expression, place, hint);
    return definition;
  }

  /** The enum of an expression, the same for input and output. */
  #enum(
    expression: Json,
    place: Place,
    hint: string,
    base?: Pick<Enum, 'wanted' | 'given' | 'place' | 'description' | 'rank' | 'key' | 'what'>,
  ): Enum {
    const found = this.#enums.get(expression);
    if (found !== undefined) return found;
    const definition = this.#add<Enum>({
      kind: 'enum',
      wanted: hint,
      name: '',
      given: false,
      place,
      description: undefined,
      rank: 4,
      key: '',
      what: 'type',
      ...base,
      uses: [],
      values: [],
    });
    this.#enums.set(expression, definition);
    items(expression['enum']).forEach((item, index) => {
      const value = record(item) ?? {};
      const valuePlace = at(place, 'enum', index);
      const name = text(value['name']) ?? '';
      definition.values.push({
        wanted: name,
        name: '',
        given: true,
        place: at(valuePlace, 'name'),
        json: Object.hasOwn(value, 'value') ? value['value'] : name,
        description: comment(value['description']),
        deprecation: deprecationOf(value, valuePlace, false),
        uses: this.#usesOf(
          blockOf(value)['directives'],
          at(valuePlace, 'formats', BLOCK),
          'ENUM_VALUE',
        ),
      });
    });
    return definition;
  }

  /**
   * A scalar by name: one of GraphQL, or a custom one that the schema declares. `given` is where
   * the model names it.
   */
  #scalar(info: ScalarInfo, given?: Place): Scalar {
    const found = this.#scalars.get(info.name);
    if (found !== undefined) {
      if (!found.builtIn) {
        found.description ??= info.description;
        found.accepts ??= info.accepts;
        if (given !== undefined && !found.given) {
          found.given = true;
          found.place = given;
        }
      }
      return found;
    }
    const scalar: Scalar = {
      kind: 'scalar',
      builtIn: false,
      wanted: info.name,
      name: '',
      given: given !== undefined,
      place: given ?? { id: undefined, tokens: [] },
      description: info.description,
      specifiedBy: undefined,
      accepts: info.accepts,
      uses: [],
      rank: 4,
      key: '',
      what: 'scalar',
    };
    this.#scalars.set(info.name, scalar);
    if (this.#claimed !== undefined) {
      // Made after the names are given, as JSON can be: it gets one now.
      this.#give(scalar, this.#claimed, 'scalar', (name) => `"${name}" is already defined`);
    }
    return this.#add(scalar);
  }

  // Values.

  /**
   * The GraphQL type of an expression in a form, nullable: callers set whether it is non-null.
   * `stack` holds the types written as their expressions that the value is in.
   */
  #ref(expression: Json, place: Place, hint: string, form: Form, stack: readonly string[]): Ref {
    const override = text(blockOf(expression)['type']);
    if (override !== undefined) {
      return named(this.#scalar({ name: override }, at(place, 'formats', BLOCK, 'type')));
    }
    switch (kindOf(expression)) {
      case 'type':
        return this.#reference(String(expression['type']), place, form, stack);
      case 'scalar':
        return this.#scalarRef(String(expression['scalar']), place, form, stack);
      case 'list': {
        const listItems = record(expression['list']) ?? {};
        const item = this.#ref(listItems, at(place, 'list'), hint, form, stack);
        item.nonNull = !this.#allowsNull(listItems);
        return { kind: 'list', item, nonNull: false, map: false };
      }
      case 'map':
        return this.#entries(expression, place, hint, form);
      case 'fields':
        return named(this.#inlineObject(expression, place, hint, form));
      case 'union':
        return nullOnly(expression)
          ? this.#scalarRef('null', place, form, stack)
          : named(this.#inlineUnion(expression, place, hint, form));
      case 'enum':
        return named(this.#enum(expression, place, hint));
      case 'const':
        return this.#constant(expression['const'], place, form, stack);
      case 'tuple':
        return { kind: 'list', item: named(this.#scalar(JSON_SCALAR)), nonNull: false, map: false };
      default:
        return named(this.#scalar(JSON_SCALAR));
    }
  }

  #reference(id: string, place: Place, form: Form, stack: readonly string[]): Ref {
    const definition = this.#typeForm(id, form);
    if (definition !== undefined) return named(definition);
    if (stack.includes(id)) {
      this.#report(
        'export-left-out',
        `GraphQL has no type for "${this.#local(id)}", whose expression holds itself; it is written as JSON`,
        place,
      );
      return named(this.#scalar(JSON_SCALAR));
    }
    return this.#ref(
      this.#view.get(id) ?? {},
      { id, tokens: [] },
      this.#view.contractName(id),
      form,
      [...stack, id],
    );
  }

  #scalarRef(scalar: string, place: Place, form: Form, stack: readonly string[]): Ref {
    const mapped = this.#mapping.get(scalar);
    if (mapped !== undefined && !stack.includes(mapped)) {
      return this.#reference(mapped, place, form, stack);
    }
    return named(this.#scalar(SCALARS[scalar] ?? JSON_SCALAR));
  }

  /** A list of entries, an object type with "key" and "value", for a map. */
  #entries(expression: Json, place: Place, hint: string, form: Form): Ref {
    let entry = this.#inline[form].get(expression);
    if (entry === undefined) {
      const keys = record(expression['keys']) ?? { scalar: 'string' };
      const values = record(expression['map']) ?? {};
      const base = {
        name: '',
        given: false,
        place,
        description: undefined,
        uses: [],
        rank: 4,
        key: '',
      };
      if (form === 'output') {
        const definition = this.#add<ObjectType>({
          ...base,
          kind: 'object',
          wanted: `${hint}Entry`,
          what: 'type',
          fields: [],
          interfaces: [],
        });
        this.#inline.output.set(expression, definition);
        const key = this.#ref(keys, at(place, 'keys'), `${hint}Key`, form, []);
        key.nonNull = true;
        const value = this.#ref(values, at(place, 'map'), hint, form, []);
        value.nonNull = !this.#allowsNull(values);
        for (const [name, type] of [
          ['key', key],
          ['value', value],
        ] as const) {
          definition.fields.push({
            wanted: name,
            name: '',
            given: false,
            place,
            type,
            arguments: [],
            description: undefined,
            deprecation: undefined,
            uses: [],
          });
        }
        entry = definition;
      } else {
        const definition = this.#add<InputObject>({
          ...base,
          kind: 'input',
          wanted: `${hint}EntryInput`,
          what: 'input type',
          fields: [],
          oneOf: false,
        });
        this.#inline.input.set(expression, definition);
        const key = this.#ref(keys, at(place, 'keys'), `${hint}Key`, form, []);
        key.nonNull = true;
        const value = this.#ref(values, at(place, 'map'), hint, form, []);
        value.nonNull = !this.#allowsNull(values);
        for (const [name, type] of [
          ['key', key],
          ['value', value],
        ] as const) {
          definition.fields.push({
            wanted: name,
            name: '',
            given: false,
            place,
            type,
            description: undefined,
            default: undefined,
            deprecation: undefined,
            uses: [],
            literal: undefined,
            what: 'field',
          });
        }
        entry = definition;
      }
    }
    return {
      kind: 'list',
      item: { kind: 'named', definition: entry, nonNull: true },
      nonNull: false,
      map: true,
    };
  }

  /** The type of the JSON value of a constant. */
  #constant(value: unknown, place: Place, form: Form, stack: readonly string[]): Ref {
    if (value === null) return this.#scalarRef('null', place, form, stack);
    if (typeof value === 'string') return this.#scalarRef('string', place, form, stack);
    if (typeof value === 'boolean') return this.#scalarRef('boolean', place, form, stack);
    if (typeof value === 'number') {
      if (isInt(value)) return this.#scalarRef('int32', place, form, stack);
      return this.#scalarRef(Number.isInteger(value) ? 'integer' : 'number', place, form, stack);
    }
    if (Array.isArray(value)) {
      return { kind: 'list', item: named(this.#scalar(JSON_SCALAR)), nonNull: false, map: false };
    }
    return named(this.#scalar(JSON_SCALAR));
  }

  /** Whether an expression allows null: it is nullable, only null, or a union with null. */
  #allowsNull(expression: Json, seen: ReadonlySet<string> = new Set()): boolean {
    if (expression['nullable'] === true || onlyNull(expression)) return true;
    const kind = kindOf(expression);
    if (kind === 'union') {
      return items(expression['union']).some((variant) => onlyNull(record(variant) ?? {}));
    }
    if (kind === 'type') {
      const id = String(expression['type']);
      if (seen.has(id)) return false;
      return this.#allowsNull(this.#view.get(id) ?? {}, new Set([...seen, id]));
    }
    return false;
  }

  // Completion.

  /** Gives the field "_" to the root type of queries and the types that would have no fields. */
  #placeholders(): void {
    const query = this.#roots.get('query');
    if (query !== undefined && query.fields.length === 0) {
      this.#report(
        'export-changed',
        `GraphQL needs a query, and "${this.#local(this.#id)}" has no GraphQL request for one; the query type has the field "${PLACEHOLDER}"`,
        { id: this.#id, tokens: [] },
      );
      query.fields.push(this.#placeholderField(query.place));
    }
    for (const definition of this.#definitions) {
      if (definition.kind === 'object' || definition.kind === 'interface') {
        if (definition.fields.length > 0) continue;
        this.#report(
          'export-changed',
          `GraphQL needs object types to have fields, and "${definition.wanted}" has none it can write; it has the field "${PLACEHOLDER}"`,
          definition.place,
        );
        definition.fields.push(this.#placeholderField(definition.place));
      } else if (definition.kind === 'input' && definition.fields.length === 0) {
        this.#report(
          'export-changed',
          `GraphQL needs input object types to have fields, and "${definition.wanted}" has none that is not read-only; it has the field "${PLACEHOLDER}"`,
          definition.place,
        );
        definition.fields.push({
          wanted: PLACEHOLDER,
          name: '',
          given: false,
          place: definition.place,
          type: named(this.#builtIn('Boolean')),
          description: undefined,
          default: undefined,
          deprecation: undefined,
          uses: [],
          literal: undefined,
          what: 'field',
        });
      }
    }
  }

  #placeholderField(place: Place): OutputField {
    return {
      wanted: PLACEHOLDER,
      name: '',
      given: false,
      place,
      type: named(this.#builtIn('Boolean')),
      arguments: [],
      description: undefined,
      deprecation: undefined,
      uses: [],
    };
  }

  #builtIn(name: (typeof BUILT_IN)[number]): Scalar {
    const scalar = this.#scalars.get(name);
    if (scalar === undefined) throw new Error(`no scalar ${name}`);
    return scalar;
  }

  /** The root types that are written: the query type, and the others that have fields. */
  #writtenRoots(): Array<[Root, ObjectType]> {
    return ROOTS.flatMap((root): Array<[Root, ObjectType]> => {
      const type = this.#roots.get(root);
      return type !== undefined && (root === 'query' || type.fields.length > 0)
        ? [[root, type]]
        : [];
    });
  }

  // Names.

  #name(): void {
    const claimed = new Map<string, string>();
    for (const name of BUILT_IN) claimed.set(name, `"${name}" is a scalar of GraphQL`);
    const roots = this.#writtenRoots().map(([root, type]) => ({ root, type }));
    const definitions = [
      ...roots.map(({ type }) => type),
      ...[...this.#definitions].sort((a, b) => a.rank - b.rank || compare(a.key, b.key)),
    ];
    for (const definition of definitions) {
      const root = roots.find(({ type }) => type === definition)?.root;
      this.#give(definition, claimed, definition.what, (name) =>
        root === undefined
          ? `"${name}" is already defined`
          : `"${name}" is the root type of ${root === 'query' ? 'queries' : `${root}s`}`,
      );
    }
    for (const definition of definitions) {
      if (definition.kind === 'object' || definition.kind === 'interface') {
        const fields = new Map<string, string>();
        for (const field of definition.fields) {
          this.#give(
            field,
            fields,
            'field',
            (name) => `"${definition.name}" has a field "${name}" already`,
          );
          const names = new Map<string, string>();
          for (const argument of field.arguments) {
            this.#give(
              argument,
              names,
              'argument',
              (name) => `"${field.name}" has an argument "${name}" already`,
            );
          }
        }
      } else if (definition.kind === 'input') {
        const fields = new Map<string, string>();
        for (const field of definition.fields) {
          this.#give(
            field,
            fields,
            field.what,
            (name) => `"${definition.name}" has a field "${name}" already`,
          );
        }
      } else if (definition.kind === 'enum') {
        const values = new Map<string, string>();
        for (const value of definition.values) {
          this.#give(
            value,
            values,
            'enum value',
            (name) => `"${definition.name}" has a value "${name}" already`,
            true,
          );
        }
      }
    }
    for (const directive of this.#directives) {
      const names = new Map<string, string>();
      for (const argument of directive.arguments) {
        this.#give(
          argument,
          names,
          'argument',
          (name) => `"@${directive.name}" has an argument "${name}" already`,
        );
      }
    }
    this.#claimed = claimed;
  }

  /**
   * Gives a name: the wanted one as a GraphQL name, numbered while the scope has it. Changes of
   * names that the model gives are reported.
   */
  #give(
    item: Named,
    scope: Map<string, string>,
    what: string,
    reason: (name: string) => string,
    enumValue = false,
  ): void {
    const { valid, why } = graphqlName(item.wanted, enumValue);
    if (why !== undefined && item.given) {
      this.#report(
        'export-changed',
        `${why}; the ${what} "${item.wanted}" is written as "${valid}"`,
        item.place,
      );
    }
    let name = valid;
    let conflict: string | undefined;
    for (let number = 2; scope.has(name); number++) {
      conflict ??= scope.get(name);
      name = `${valid}_${number}`;
    }
    if (conflict !== undefined && item.given) {
      this.#report(
        'export-changed',
        `${conflict}, so the ${what} "${item.wanted}" is written as "${name}"`,
        item.place,
      );
    }
    item.name = name;
    scope.set(name, reason(name));
  }

  /**
   * Makes input values finite: GraphQL needs a value of each input object type to be possible
   * without holding itself, so required fields that close a cycle are written as nullable.
   */
  #inhabit(): void {
    const inputs = this.#definitions
      .filter((definition): definition is InputObject => definition.kind === 'input')
      .sort((a, b) => compare(a.name, b.name));
    for (;;) {
      const inhabited = new Set<InputObject>();
      const finite = (ref: Ref): boolean =>
        ref.kind === 'list' || ref.definition.kind !== 'input' || inhabited.has(ref.definition);
      for (let changed = true; changed;) {
        changed = false;
        for (const input of inputs) {
          if (inhabited.has(input)) continue;
          const possible = input.oneOf
            ? input.fields.some((field) => finite(field.type))
            : input.fields.every((field) => !field.type.nonNull || finite(field.type));
          if (!possible) continue;
          inhabited.add(input);
          changed = true;
        }
      }
      const regular = inputs.find((input) => !inhabited.has(input) && !input.oneOf);
      if (regular !== undefined) {
        for (const field of regular.fields) {
          if (!field.type.nonNull || finite(field.type)) continue;
          field.type.nonNull = false;
          this.#report(
            'export-left-out',
            `GraphQL needs values of input types that do not hold themselves, and "${regular.name}" holds itself through required fields; "${field.wanted}" is written as nullable`,
            field.place,
          );
        }
        continue;
      }
      const oneOf = inputs.find((input) => !inhabited.has(input));
      if (oneOf === undefined) return;
      const field = oneOf.fields[0];
      if (field === undefined) return;
      field.type = named(this.#scalar(JSON_SCALAR));
      this.#report(
        'export-left-out',
        `GraphQL needs values of input types that do not hold themselves, and every variant of "${oneOf.name}" holds it; "${field.wanted}" is written as JSON`,
        field.place,
      );
    }
  }

  /** The values of defaults and of the arguments of directives, once names are given. */
  #finish(): void {
    for (const value of this.#inputValues()) {
      if (value.default === undefined) continue;
      value.literal = this.#literal(value.default.value, value.type);
      if (value.literal === undefined) {
        this.#report(
          'export-left-out',
          `GraphQL needs a default to be a value of its type, ${this.#typeText(value.type)}; the default of "${value.wanted}" is left out`,
          value.default.place,
        );
      }
    }
    for (const value of this.#inputValues()) {
      if (value.deprecation === undefined || !value.type.nonNull || value.literal !== undefined) {
        continue;
      }
      this.#report(
        'export-left-out',
        `GraphQL cannot deprecate a required ${value.what}, and "${value.wanted}" is one; its deprecation is left out`,
        value.deprecation.place,
      );
      value.deprecation = undefined;
    }
    for (const use of this.#uses) {
      for (const entry of use.values) {
        entry.literal = this.#literal(entry.value, entry.argument.type);
        if (entry.literal !== undefined) continue;
        this.#report(
          'export-left-out',
          `GraphQL needs the value of an argument to be a value of its type, ${this.#typeText(entry.argument.type)}; the value of "${entry.argument.wanted}" of "@${use.directive.name}" is left out`,
          entry.place,
        );
      }
      for (const argument of use.directive.arguments) {
        if (!argument.type.nonNull || argument.literal !== undefined) continue;
        if (
          use.values.some((entry) => entry.argument === argument && entry.literal !== undefined)
        ) {
          continue;
        }
        this.#report(
          'export-left-out',
          `"@${use.directive.name}" needs the argument "${argument.wanted}"; this use of it is left out`,
          use.place,
        );
        use.dropped = true;
        break;
      }
    }
  }

  /** Every argument and field of an input object type of the schema. */
  #inputValues(): InputValue[] {
    const result: InputValue[] = [];
    for (const definition of [
      ...this.#writtenRoots().map(([, type]) => type),
      ...this.#definitions,
    ]) {
      if (definition.kind === 'object' || definition.kind === 'interface') {
        for (const field of definition.fields) result.push(...field.arguments);
      } else if (definition.kind === 'input') {
        result.push(...definition.fields);
      }
    }
    for (const directive of this.#directives) result.push(...directive.arguments);
    return result;
  }

  /** A JSON value as a GraphQL value of a type, or undefined when it is not one. */
  #literal(value: unknown, ref: Ref): string | undefined {
    if (value === null) return ref.nonNull ? undefined : 'null';
    if (ref.kind === 'list') {
      if (ref.map) return this.#entriesLiteral(value, ref.item);
      if (!Array.isArray(value)) return undefined;
      const written = value.map((item) => this.#literal(item, ref.item));
      return written.every((item) => item !== undefined) ? `[${written.join(', ')}]` : undefined;
    }
    const definition = ref.definition;
    switch (definition.kind) {
      case 'scalar':
        return this.#scalarLiteral(value, definition);
      case 'enum':
        return definition.values.find((candidate) => isDeepStrictEqual(candidate.json, value))
          ?.name;
      case 'input':
        return definition.oneOf
          ? this.#oneOfLiteral(value, definition)
          : this.#objectLiteral(value, definition);
      default:
        return undefined;
    }
  }

  #scalarLiteral(value: unknown, scalar: Scalar): string | undefined {
    if (!scalar.builtIn) {
      return scalar.accepts === undefined || scalar.accepts(value) ? untyped(value) : undefined;
    }
    switch (scalar.name) {
      case 'Int':
        return isInt(value) ? String(value) : undefined;
      case 'Float':
        return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
      case 'String':
        return typeof value === 'string' ? printString(value) : undefined;
      case 'Boolean':
        return typeof value === 'boolean' ? String(value) : undefined;
      default:
        return typeof value === 'string'
          ? printString(value)
          : Number.isInteger(value)
            ? String(value)
            : undefined;
    }
  }

  #objectLiteral(value: unknown, input: InputObject): string | undefined {
    const object = record(value);
    if (object === undefined) return undefined;
    const fields = input.fields.filter((field) => field.wanted !== PLACEHOLDER || field.given);
    if (Object.keys(object).some((key) => !fields.some((field) => field.wanted === key))) {
      return undefined;
    }
    const written: string[] = [];
    for (const field of fields) {
      if (!Object.hasOwn(object, field.wanted)) {
        if (field.type.nonNull && field.default === undefined) return undefined;
        continue;
      }
      const literal = this.#literal(object[field.wanted], field.type);
      if (literal === undefined) return undefined;
      written.push(`${field.name}: ${literal}`);
    }
    return written.length === 0 ? '{}' : `{ ${written.join(', ')} }`;
  }

  #oneOfLiteral(value: unknown, input: InputObject): string | undefined {
    for (const field of input.fields) {
      const literal = this.#literal(value, { ...field.type, nonNull: true } as Ref);
      if (literal !== undefined) return `{ ${field.name}: ${literal} }`;
    }
    return undefined;
  }

  /** A JSON object as the entries of a map. */
  #entriesLiteral(value: unknown, item: Ref): string | undefined {
    const object = record(value);
    if (object === undefined || item.kind !== 'named' || item.definition.kind !== 'input') {
      return undefined;
    }
    const [keyField, valueField] = item.definition.fields;
    if (keyField === undefined || valueField === undefined) return undefined;
    const written: string[] = [];
    for (const [key, entry] of Object.entries(object)) {
      const keyLiteral = this.#keyLiteral(key, keyField.type);
      const valueLiteral = this.#literal(entry, valueField.type);
      if (keyLiteral === undefined || valueLiteral === undefined) return undefined;
      written.push(`{ ${keyField.name}: ${keyLiteral}, ${valueField.name}: ${valueLiteral} }`);
    }
    return `[${written.join(', ')}]`;
  }

  /** A key of a JSON object, which is a string, as a value of the type of the keys of a map. */
  #keyLiteral(key: string, ref: Ref): string | undefined {
    const candidates: unknown[] = [key];
    if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(key)) {
      candidates.push(Number(key));
    }
    if (key === 'true' || key === 'false') candidates.push(key === 'true');
    for (const candidate of candidates) {
      const literal = this.#literal(candidate, ref);
      if (literal !== undefined) return literal;
    }
    return undefined;
  }

  // Rendering.

  #typeText(ref: Ref): string {
    const inner = ref.kind === 'named' ? ref.definition.name : `[${this.#typeText(ref.item)}]`;
    return ref.nonNull ? `${inner}!` : inner;
  }

  #usesText(uses: readonly Use[]): string {
    return uses
      .filter((use) => !use.dropped)
      .map((use) => {
        const values = use.directive.arguments.flatMap((argument) => {
          const entry = use.values.find(
            (candidate) => candidate.argument === argument && candidate.literal !== undefined,
          );
          return entry === undefined ? [] : [`${argument.name}: ${entry.literal ?? ''}`];
        });
        return ` @${use.directive.name}${values.length > 0 ? `(${values.join(', ')})` : ''}`;
      })
      .join('');
  }

  #deprecationText(deprecation: Deprecation | undefined): string {
    if (deprecation === undefined) return '';
    return deprecation.reason === undefined
      ? ' @deprecated'
      : ` @deprecated(reason: ${printString(deprecation.reason)})`;
  }

  #inputValueText(value: InputValue): string {
    const fallback = value.literal === undefined ? '' : ` = ${value.literal}`;
    return `${value.name}: ${this.#typeText(value.type)}${fallback}${this.#deprecationText(value.deprecation)}${this.#usesText(value.uses)}`;
  }

  #argumentsText(values: readonly InputValue[], indent: string): string {
    if (values.length === 0) return '';
    if (values.every((value) => value.description === undefined)) {
      return `(${values.map((value) => this.#inputValueText(value)).join(', ')})`;
    }
    const inner = indent + INDENT;
    const lines = values.map(
      (value, index) =>
        `${index > 0 && value.description !== undefined ? '\n' : ''}${describe(value.description, inner)}${inner}${this.#inputValueText(value)}`,
    );
    return `(\n${lines.join('\n')}\n${indent})`;
  }

  #fieldsText(lines: Array<{ description: string | undefined; text: string }>): string {
    return lines
      .map(
        ({ description, text: line }, index) =>
          `${index > 0 && description !== undefined ? '\n' : ''}${describe(description, INDENT)}${INDENT}${line}\n`,
      )
      .join('');
  }

  #render(): string {
    const parts: string[] = [];
    const roots = this.#writtenRoots();
    const description = comment(
      this.#interface['name'],
      this.#interface['summary'],
      this.#interface['description'],
    );
    // Without a schema definition, GraphQL takes the types of the default names as the root types.
    const names = new Set(this.#definitions.map((definition) => definition.name));
    const defaults = ROOTS.every((root) => {
      const type = roots.find(([written]) => written === root)?.[1];
      return type === undefined ? !names.has(ROOT_NAMES[root]) : type.name === ROOT_NAMES[root];
    });
    const uses = this.#usesText(this.#schemaUses);
    if (description !== undefined || uses !== '' || !defaults) {
      parts.push(
        `${describe(description, '')}schema${uses} {\n${roots
          .map(([root, type]) => `${INDENT}${root}: ${type.name}\n`)
          .join('')}}`,
      );
    }
    for (const directive of this.#directives) {
      const repeatable = directive.repeatable ? ' repeatable' : '';
      parts.push(
        `${describe(directive.description, '')}directive @${directive.name}${this.#argumentsText(directive.arguments, '')}${repeatable} on ${directive.locations.join(' | ')}`,
      );
    }
    const others = this.#definitions
      .filter((definition) => !(definition.kind === 'scalar' && definition.builtIn))
      .sort((a, b) => compare(a.name, b.name));
    for (const definition of [...roots.map(([, type]) => type), ...others]) {
      parts.push(this.#definitionText(definition));
    }
    return `${parts.join('\n\n')}\n`;
  }

  #definitionText(definition: Definition): string {
    const head = describe(definition.description, '');
    const uses = this.#usesText(definition.uses);
    switch (definition.kind) {
      case 'scalar': {
        const specifiedBy =
          definition.specifiedBy === undefined
            ? ''
            : ` @specifiedBy(url: ${printString(definition.specifiedBy)})`;
        return `${head}scalar ${definition.name}${specifiedBy}${uses}`;
      }
      case 'object':
      case 'interface': {
        const implemented =
          definition.interfaces.length > 0
            ? ` implements ${definition.interfaces.map((type) => type.name).join(' & ')}`
            : '';
        const fields = this.#fieldsText(
          definition.fields.map((field) => ({
            description: field.description,
            text: `${field.name}${this.#argumentsText(field.arguments, INDENT)}: ${this.#typeText(field.type)}${this.#deprecationText(field.deprecation)}${this.#usesText(field.uses)}`,
          })),
        );
        const keyword = definition.kind === 'interface' ? 'interface' : 'type';
        return `${head}${keyword} ${definition.name}${implemented}${uses} {\n${fields}}`;
      }
      case 'union':
        return `${head}union ${definition.name}${uses} = ${definition.members.map((member) => member.name).join(' | ')}`;
      case 'enum': {
        const values = this.#fieldsText(
          definition.values.map((value) => ({
            description: value.description,
            text: `${value.name}${this.#deprecationText(value.deprecation)}${this.#usesText(value.uses)}`,
          })),
        );
        return `${head}enum ${definition.name}${uses} {\n${values}}`;
      }
      case 'input': {
        const fields = this.#fieldsText(
          definition.fields.map((field) => ({
            description: field.description,
            text: this.#inputValueText(field),
          })),
        );
        const oneOf = definition.oneOf ? ' @oneOf' : '';
        return `${head}input ${definition.name}${oneOf}${uses} {\n${fields}}`;
      }
    }
  }
}
