// Protocol Buffers: proto3 files, one for each package. Types become messages and enums; an
// interface with gRPC requests becomes a service; a message whose payload is not a message type
// becomes a message too. spec/formats/protobuf.md has the coverage matrix.

import {
  kindOf,
  pascalCase,
  type Diagnostic,
  type DiagnosticCode,
  type ModelResult,
} from '@oecm/core';
import type { ExportFile, Exporter } from './index.ts';
import {
  compare,
  list,
  record,
  relatedDiagnostics,
  splitId,
  text,
  texts,
  uniqueDiagnostics,
  View,
  type Json,
} from './view.ts';

const BLOCK = 'protobuf';
const INDENT = '  ';

/** The members of the protobuf block, by entity type; those of the model under "". */
const BLOCK_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  '': ['files'],
  type: ['type', 'import', 'parent', 'reserved', 'reservedNames', 'options', 'extend'],
  message: ['reserved', 'reservedNames', 'options'],
  interface: ['service', 'options'],
  operation: ['options'],
};

/** The members of the block of a type that its message or enum has. */
const DEFINITION_MEMBERS = ['parent', 'reserved', 'reservedNames', 'options', 'extend'];

/** How the scalars of the model are written. */
const SCALARS: Readonly<Record<string, string>> = {
  boolean: 'bool',
  string: 'string',
  bytes: 'bytes',
  integer: 'int64',
  int8: 'int32',
  int16: 'int32',
  int32: 'int32',
  int64: 'int64',
  uint8: 'uint32',
  uint16: 'uint32',
  uint32: 'uint32',
  uint64: 'uint64',
  number: 'double',
  float32: 'float',
  float64: 'double',
  decimal: 'string',
  date: 'string',
  time: 'string',
  'date-time': 'google.protobuf.Timestamp',
  duration: 'google.protobuf.Duration',
  uuid: 'string',
  null: 'google.protobuf.NullValue',
};

/** The scalar types of protobuf. */
const PROTOBUF_SCALARS: ReadonlySet<string> = new Set([
  'double',
  'float',
  'int32',
  'int64',
  'uint32',
  'uint64',
  'sint32',
  'sint64',
  'fixed32',
  'fixed64',
  'sfixed32',
  'sfixed64',
  'bool',
  'string',
  'bytes',
]);

/** The types that map keys can have. */
const MAP_KEYS: ReadonlySet<string> = new Set(
  [...PROTOBUF_SCALARS].filter((name) => !['double', 'float', 'bytes'].includes(name)),
);

/**
 * Words of the protobuf language. A type name that starts with one is written with its full name
 * and a leading ".", as the word could start another statement.
 */
const KEYWORDS: ReadonlySet<string> = new Set([
  ...PROTOBUF_SCALARS,
  'syntax',
  'edition',
  'import',
  'weak',
  'public',
  'package',
  'option',
  'optional',
  'repeated',
  'required',
  'group',
  'oneof',
  'map',
  'extensions',
  'extend',
  'to',
  'max',
  'reserved',
  'enum',
  'message',
  'service',
  'rpc',
  'stream',
  'returns',
  'inf',
  'nan',
  'true',
  'false',
]);

/** Words that start other statements of an enum, so enum values cannot have them as names. */
const ENUM_KEYWORDS: ReadonlySet<string> = new Set(['option', 'reserved']);

const MAX_FIELD_NUMBER = 536870911;
/** The first number of the extensions of the options messages of descriptor.proto. */
const MIN_OPTION_EXTENSION = 1000;
const IMPLEMENTATION_NUMBERS = [19000, 19999] as const;
const MIN_ENUM_NUMBER = -2147483648;
const MAX_ENUM_NUMBER = 2147483647;

/** The files of the well-known types, by the name of the type in google.protobuf. */
const WELL_KNOWN: Readonly<Record<string, string>> = {
  Any: 'any',
  Api: 'api',
  Method: 'api',
  Mixin: 'api',
  Duration: 'duration',
  Empty: 'empty',
  FieldMask: 'field_mask',
  SourceContext: 'source_context',
  Struct: 'struct',
  Value: 'struct',
  ListValue: 'struct',
  NullValue: 'struct',
  Timestamp: 'timestamp',
  Type: 'type',
  Field: 'type',
  Enum: 'type',
  EnumValue: 'type',
  Option: 'type',
  Syntax: 'type',
  DoubleValue: 'wrappers',
  FloatValue: 'wrappers',
  Int64Value: 'wrappers',
  UInt64Value: 'wrappers',
  Int32Value: 'wrappers',
  UInt32Value: 'wrappers',
  BoolValue: 'wrappers',
  StringValue: 'wrappers',
  BytesValue: 'wrappers',
  FileDescriptorSet: 'descriptor',
  FileDescriptorProto: 'descriptor',
  DescriptorProto: 'descriptor',
  ExtensionRangeOptions: 'descriptor',
  FieldDescriptorProto: 'descriptor',
  OneofDescriptorProto: 'descriptor',
  EnumDescriptorProto: 'descriptor',
  EnumValueDescriptorProto: 'descriptor',
  ServiceDescriptorProto: 'descriptor',
  MethodDescriptorProto: 'descriptor',
  FileOptions: 'descriptor',
  MessageOptions: 'descriptor',
  FieldOptions: 'descriptor',
  OneofOptions: 'descriptor',
  EnumOptions: 'descriptor',
  EnumValueOptions: 'descriptor',
  ServiceOptions: 'descriptor',
  MethodOptions: 'descriptor',
  UninterpretedOption: 'descriptor',
  FeatureSet: 'descriptor',
  FeatureSetDefaults: 'descriptor',
  SourceCodeInfo: 'descriptor',
  GeneratedCodeInfo: 'descriptor',
  Edition: 'descriptor',
};

/** The file of a well-known type, such as google/protobuf/timestamp.proto for its Timestamp. */
function wellKnownFile(name: string): string | undefined {
  const match = /^\.?google\.protobuf\.([A-Za-z0-9_]+)/.exec(name);
  const file = match && Object.hasOwn(WELL_KNOWN, match[1]!) ? WELL_KNOWN[match[1]!] : undefined;
  return file === undefined ? undefined : `google/protobuf/${file}.proto`;
}

const WELL_KNOWN_FILES: ReadonlySet<string> = new Set(
  Object.values(WELL_KNOWN).map((file) => `google/protobuf/${file}.proto`),
);

/** The scalar types that repeated fields can be packed of: all but strings and bytes. */
const PACKABLE: ReadonlySet<string> = new Set(
  [...PROTOBUF_SCALARS].filter((name) => name !== 'string' && name !== 'bytes'),
);

/** The scalar types that jstype applies to. */
const JS_TYPED: ReadonlySet<string> = new Set(['int64', 'uint64', 'sint64', 'fixed64', 'sfixed64']);

type Position =
  'file' | 'message' | 'enum' | 'enum value' | 'service' | 'method' | 'field' | 'oneof';

/** The standard options that blocks set: where they apply and how their values are written. */
const STANDARD_OPTIONS: Readonly<
  Record<string, { at: readonly Position[]; kind: 'string' | 'bool' | 'enum' }>
> = {
  java_package: { at: ['file'], kind: 'string' },
  java_outer_classname: { at: ['file'], kind: 'string' },
  java_multiple_files: { at: ['file'], kind: 'bool' },
  java_generate_equals_and_hash: { at: ['file'], kind: 'bool' },
  java_string_check_utf8: { at: ['file'], kind: 'bool' },
  optimize_for: { at: ['file'], kind: 'enum' },
  go_package: { at: ['file'], kind: 'string' },
  cc_generic_services: { at: ['file'], kind: 'bool' },
  java_generic_services: { at: ['file'], kind: 'bool' },
  py_generic_services: { at: ['file'], kind: 'bool' },
  deprecated: { at: ['file'], kind: 'bool' },
  cc_enable_arenas: { at: ['file'], kind: 'bool' },
  objc_class_prefix: { at: ['file'], kind: 'string' },
  csharp_namespace: { at: ['file'], kind: 'string' },
  swift_prefix: { at: ['file'], kind: 'string' },
  php_class_prefix: { at: ['file'], kind: 'string' },
  php_namespace: { at: ['file'], kind: 'string' },
  php_metadata_namespace: { at: ['file'], kind: 'string' },
  ruby_package: { at: ['file'], kind: 'string' },
  no_standard_descriptor_accessor: { at: ['message'], kind: 'bool' },
  deprecated_legacy_json_field_conflicts: { at: ['message', 'enum'], kind: 'bool' },
  idempotency_level: { at: ['method'], kind: 'enum' },
  ctype: { at: ['field'], kind: 'enum' },
  packed: { at: ['field'], kind: 'bool' },
  jstype: { at: ['field'], kind: 'enum' },
  lazy: { at: ['field'], kind: 'bool' },
  unverified_lazy: { at: ['field'], kind: 'bool' },
  weak: { at: ['field'], kind: 'bool' },
  debug_redact: { at: ['field', 'enum value'], kind: 'bool' },
  retention: { at: ['field'], kind: 'enum' },
  targets: { at: ['field'], kind: 'enum' },
};

/** Lifecycles in which an entity is written as deprecated. */
const RETIRING = new Set(['deprecated', 'retired']);

/** Where a value is in the model: its entity, or the root model for undefined, and the steps. */
interface Place {
  readonly id: string | undefined;
  readonly tokens: ReadonlyArray<string | number>;
}

function at(place: Place, ...tokens: Array<string | number>): Place {
  return { id: place.id, tokens: [...place.tokens, ...tokens] };
}

/** An option as written: its name and the text of its value. */
interface Option {
  readonly name: string;
  readonly value: string;
  readonly place: Place;
  dropped: boolean;
}

type TypeRef =
  | { readonly kind: 'scalar'; readonly name: string }
  | { readonly kind: 'definition'; readonly definition: Definition }
  | {
      readonly kind: 'external';
      readonly name: string;
      /** The file that defines the type, if known. */
      readonly file: string | undefined;
      /** Whether the exporter chose the type, so that it can qualify the name. */
      readonly wellKnown: boolean;
    };

function wellKnown(name: string): TypeRef {
  return { kind: 'external', name, file: wellKnownFile(name), wellKnown: true };
}

const VALUE = wellKnown('google.protobuf.Value');
const LIST_VALUE = wellKnown('google.protobuf.ListValue');
const STRUCT = wellKnown('google.protobuf.Struct');
const NULL_VALUE = wellKnown('google.protobuf.NullValue');
const EMPTY = wellKnown('google.protobuf.Empty');
const ANY = wellKnown('google.protobuf.Any');

/** Something that gets a name: a definition, a field, an enum value, a service or a method. */
interface Named {
  /** The name the model gives or the exporter makes; the name it is written with. */
  readonly wanted: string;
  name: string;
  /** Whether the model gives the name, so that a change of it is reported. */
  readonly given: boolean;
  readonly place: Place;
}

interface Field extends Named {
  readonly kind: 'field';
  label: 'optional' | 'repeated' | undefined;
  /** The type of the keys of a map field. */
  key: string | undefined;
  type: TypeRef;
  number: number;
  explicit: number | undefined;
  readonly numberPlace: Place;
  jsonName: string | undefined;
  readonly jsonPlace: Place;
  readonly options: Option[];
  readonly comment: string | undefined;
}

interface Oneof extends Named {
  readonly kind: 'oneof';
  readonly fields: Field[];
  readonly options: Option[];
  readonly comment: string | undefined;
}

type Member = Field | Oneof;

interface Reserved {
  readonly ranges: Array<{ from: number; to: number; text: string }>;
  readonly names: string[];
}

interface DefinitionBase extends Named {
  fullName: string;
  /** Where the definition is: the message it is nested in, or its file. */
  scope: Scope;
  comment: string | undefined;
  readonly options: Option[];
  readonly reserved: Reserved;
}

interface Message extends DefinitionBase {
  readonly kind: 'message';
  readonly members: Member[];
  readonly nested: Definition[];
  readonly extends: Extend[];
  /** Whether fields may have the same JSON names: deprecated_legacy_json_field_conflicts. */
  readonly legacyJson: boolean;
}

interface EnumValue extends Named {
  number: number;
  explicit: number | undefined;
  readonly numberPlace: Place;
  readonly options: Option[];
  readonly comment: string | undefined;
}

interface Enum extends DefinitionBase {
  readonly kind: 'enum';
  readonly values: EnumValue[];
}

type Definition = Message | Enum;

interface Extend {
  readonly extendee: string;
  readonly fields: Field[];
}

interface Method extends Named {
  input: TypeRef;
  output: TypeRef;
  readonly clientStreaming: boolean;
  readonly serverStreaming: boolean;
  readonly options: Option[];
  readonly comment: string | undefined;
}

interface Service extends Named {
  fullName: string;
  readonly comment: string | undefined;
  readonly options: Option[];
  readonly methods: Method[];
}

interface Import {
  readonly path: string;
  readonly modifier: string | undefined;
  readonly place: Place;
  dropped: boolean;
}

interface File {
  readonly kind: 'file';
  readonly package: string | undefined;
  readonly place: Place;
  path: string;
  /** The path that the model gives the file. */
  wantedPath: string | undefined;
  readonly nested: Definition[];
  readonly services: Service[];
  readonly extends: Extend[];
  readonly options: Option[];
  readonly declared: Import[];
  /** The files it imports, with their modifiers, once dependencies are known. */
  imports: Map<string, string | undefined>;
}

type Scope = Message | File;

function newFile(protobufPackage: string | undefined): File {
  return {
    kind: 'file',
    package: protobufPackage,
    place: { id: undefined, tokens: ['formats', BLOCK, 'files', protobufPackage ?? ''] },
    path: '',
    wantedPath: undefined,
    nested: [],
    services: [],
    extends: [],
    options: [],
    declared: [],
    imports: new Map(),
  };
}

function fileOf(scope: Scope | Definition): File {
  let current: Scope | Definition = scope;
  while (current.kind !== 'file') current = current.scope;
  return current;
}

/** The full name of a scope: of a message, or the package of a file. */
function scopeName(scope: Scope): string {
  return scope.kind === 'file' ? (scope.package ?? '') : scope.fullName;
}

function join(scope: string, name: string): string {
  return scope === '' ? name : `${scope}.${name}`;
}

type SymbolKind =
  'package' | 'message' | 'enum' | 'service' | 'field' | 'oneof' | 'value' | 'method' | 'extension';

/** The symbols that protoc resolves names of types into, and that names inside them start. */
const AGGREGATES: ReadonlySet<SymbolKind> = new Set(['package', 'message', 'enum', 'service']);
const TYPES: ReadonlySet<SymbolKind> = new Set(['message', 'enum']);

export const protobuf: Exporter = {
  id: 'protobuf',
  name: 'Protocol Buffers',
  target: 'Protocol Buffers (proto3)',
  export(result) {
    const view = new View(result);
    view.checkBlocks(BLOCK, 'Protocol Buffers', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
    const files = new Builder(view).build();
    return { files, diagnostics: uniqueDiagnostics(view.diagnostics) };
  },
};

/** The files of a model, and the path of the file that holds the service of each interface. */
export function protobufServices(result: ModelResult): {
  files: ExportFile[];
  services: Map<string, string>;
} {
  const builder = new Builder(new View(result));
  const files = builder.build();
  return { files, services: builder.services };
}

/** A payload as one self-contained Protocol Buffers file, or why it cannot be one. */
export type PayloadSource = { source: string } | { reason: string };

/**
 * The payloads of some messages as Protocol Buffers sources that AsyncAPI documents can hold: each
 * a file of the payload's message and the definitions it uses, which must be of its package or
 * well-known, its message marked as the root. The diagnostics are those about related entities.
 */
export function protobufPayloads(
  result: ModelResult,
  messages: ReadonlySet<string>,
  related: ReadonlySet<string>,
): { sources: Map<string, PayloadSource>; diagnostics: Diagnostic[] } {
  const view = new View(result);
  view.checkBlocks(BLOCK, 'Protocol Buffers', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
  const builder = new Builder(view);
  builder.build();
  const sources = new Map<string, PayloadSource>();
  for (const id of messages) sources.set(id, builder.payloadSource(id));
  return { sources, diagnostics: relatedDiagnostics(result, view.diagnostics, related) };
}

/** The protobuf block of an entity, a type expression, a field or an enum value. */
function blockOf(value: Json | undefined): Json {
  return record(record(value?.['formats'])?.[BLOCK]) ?? {};
}

function deprecated(value: Json): boolean {
  const flag = value['deprecated'];
  if (flag !== undefined) return flag !== false;
  return RETIRING.has(String(value['lifecycle']));
}

/** The text of a comment: the parts that are given, with an empty line between them. */
function comment(...parts: unknown[]): string | undefined {
  const present = parts
    .map((part) => text(part)?.replace(/\r\n?/g, '\n').replace(/\s+$/, ''))
    .filter((part): part is string => part !== undefined && part !== '');
  return present.length > 0 ? present.join('\n\n') : undefined;
}

/** A name of letters, digits and "_" that does not start with a digit. */
function identifier(name: string): string {
  const replaced = name.replace(/[^A-Za-z0-9_]/gu, '_');
  if (replaced === '') return '_';
  return /^[0-9]/.test(replaced) ? `_${replaced}` : replaced;
}

/** The default JSON name of a field, as protoc derives it. */
function jsonName(name: string): string {
  let result = '';
  let upper = false;
  for (const character of name) {
    if (character === '_') upper = true;
    else {
      result += upper ? character.toUpperCase() : character;
      upper = false;
    }
  }
  return result;
}

/** The name of the message that protoc makes for the entries of a map field. */
function mapEntryName(name: string): string {
  let result = '';
  let upper = true;
  for (const character of name) {
    if (character === '_') upper = true;
    else {
      result += upper ? character.toUpperCase() : character;
      upper = false;
    }
  }
  return `${result}Entry`;
}

/**
 * The name of an enum value without the enum's name as a prefix, in PascalCase: protoc needs these
 * to differ among the values of an enum that have different numbers.
 */
function enumValueKey(enumName: string, value: string): string {
  const prefix = enumName.replace(/_/g, '').toLowerCase();
  let stripped = value;
  let i = 0;
  let j = 0;
  let matches = true;
  for (; i < value.length && j < prefix.length; i++) {
    if (value[i] === '_') continue;
    if (value[i]!.toLowerCase() !== prefix[j++]) {
      matches = false;
      break;
    }
  }
  if (matches && j === prefix.length) {
    while (i < value.length && value[i] === '_') i++;
    if (i < value.length) stripped = value.slice(i);
  }
  let result = '';
  let upper = true;
  for (const character of stripped) {
    if (character === '_') upper = true;
    else {
      result += upper ? character.toUpperCase() : character.toLowerCase();
      upper = false;
    }
  }
  return result;
}

/** UPPER_SNAKE_CASE of a name: OrderStatus becomes ORDER_STATUS. */
function upperSnake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toUpperCase();
}

/** A protobuf string literal. */
function quote(value: string): string {
  let result = '"';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (character === '"') result += '\\"';
    else if (character === '\\') result += '\\\\';
    else if (character === '\n') result += '\\n';
    else if (character === '\r') result += '\\r';
    else if (character === '\t') result += '\\t';
    else if (code < 0x20 || code === 0x7f) result += `\\${code.toString(8).padStart(3, '0')}`;
    else result += character;
  }
  return `${result}"`;
}

/** The tokens of a constant, as the protobuf tokenizer reads them; undefined if it cannot. */
const TOKEN =
  /\s+|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?[A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*|[{}[\]<>:,;.-]/y;

function tokens(value: string): string[] | undefined {
  const result: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < value.length) {
    const start = TOKEN.lastIndex;
    const match = TOKEN.exec(value);
    if (!match || TOKEN.lastIndex === start) return undefined;
    if (!/^\s/.test(match[0])) result.push(match[0]);
  }
  return result;
}

const CLOSING: ReadonlyMap<string, string> = new Map([
  ['{', '}'],
  ['<', '>'],
  ['[', ']'],
]);

/**
 * Whether a text is one value of an option as protoc reads it: an identifier, a number, "-" and
 * a number, inf or nan, strings, or a message in braces whose brackets are balanced. Comments are
 * not, so that nothing after the value is hidden.
 */
function isConstant(value: string): boolean {
  const found = tokens(value);
  if (found === undefined || found.length === 0) return false;
  const first = found[0]!;
  if (first === '{') {
    const open: string[] = [];
    for (const [index, token] of found.entries()) {
      const closing = CLOSING.get(token);
      if (closing !== undefined) open.push(closing);
      else if (token === '}' || token === '>' || token === ']') {
        if (open.pop() !== token) return false;
        if (open.length === 0) return index === found.length - 1;
      }
    }
    return false;
  }
  if (found.every((token) => token.startsWith('"') || token.startsWith("'"))) return true;
  const number = (token: string): boolean => /^\.?[0-9]/.test(token);
  if (first === '-') {
    const rest = found[1] ?? '';
    return found.length === 2 && (number(rest) || rest === 'inf' || rest === 'nan');
  }
  return found.length === 1 && (number(first) || /^[A-Za-z_]/.test(first));
}

function article(noun: string): string {
  return /^[aeiou]/.test(noun) && !noun.startsWith('one') ? `an ${noun}` : `a ${noun}`;
}

/** The JSON names of the fields of a message named so far, with the names of the fields. */
interface JsonNames {
  /** The default JSON names. */
  readonly defaults: Map<string, string>;
  /** The custom JSON names, and the default ones of the fields without a custom one. */
  readonly effective: Map<string, string>;
}

/** A dependency of a file on another: what makes it, and how to undo it to break a cycle. */
interface Dependency {
  readonly target: File;
  readonly undo: () => void;
}

class Builder {
  readonly #view: View;
  /** After build: the path of the file that holds the service of each interface. */
  readonly services = new Map<string, string>();
  /** The files, by package; "" for the definitions without one. */
  readonly #files = new Map<string, File>();
  /** What references to each type are written as; undefined for a type written as its expression. */
  readonly #types = new Map<string, TypeRef | undefined>();
  readonly #symbols = new Map<string, SymbolKind>();
  /** What the symbols are that protoc defines and the files do not write, such as map entries. */
  readonly #implicit = new Map<string, string>();
  /** The extensions that the model declares, by full name, and their files. */
  readonly #extensions = new Map<string, File>();
  /** The extendees and numbers of the extensions written, to keep them from repeating. */
  readonly #extensionNumbers = new Set<string>();
  /** The extensions that are left out, by scope and name. */
  readonly #leftOutExtensions: Array<{ scope: Scope; name: string }> = [];
  /** The full names of the extensions left out, so that the options that use them are too. */
  readonly #leftOut = new Set<string>();
  readonly #namespaces = new Set<string>();
  /** Where definitions are until they are put in their files. */
  readonly #unplaced = newFile(undefined);
  /** The message that the payload of each message of the model is, when it is one. */
  readonly #payloads = new Map<string, Definition>();

  constructor(view: View) {
    this.#view = view;
  }

  build(): ExportFile[] {
    this.#declareTypes();
    this.#placeTypes();
    this.#fileEntries();
    this.#fillTypes();
    this.#messages();
    this.#services();
    this.#paths();
    this.#name();
    this.#dependencies();
    for (const file of this.#files.values()) {
      for (const service of file.services) {
        if (service.place.id !== undefined) this.services.set(service.place.id, file.path);
      }
    }
    return [...this.#files.values()]
      .sort((a, b) => compare(a.path, b.path))
      .map((file) => ({ path: file.path, content: this.#render(file) }));
  }

  #report(code: DiagnosticCode, message: string, place: Place): void {
    this.#view.reportIn(code, message, place.id, place.tokens);
  }

  #file(protobufPackage: string | undefined): File {
    const key = protobufPackage ?? '';
    let file = this.#files.get(key);
    if (file === undefined) {
      file = newFile(protobufPackage);
      this.#files.set(key, file);
    }
    return file;
  }

  /**
   * The protobuf type that a block writes a value as, from its `type` and `import`; `place` is
   * where the block is.
   */
  #override(block: Json, place: Place): TypeRef | undefined {
    const type = text(block['type']);
    if (type !== undefined) return this.#external(type, text(block['import']));
    if (block['import'] !== undefined) {
      this.#report(
        'export-ignored-member',
        '"import" names the file of the protobuf type in "type", which the block does not give; it is left out',
        at(place, 'import'),
      );
    }
    return undefined;
  }

  /** The package of an entity: its package, else its namespace as a protobuf package. */
  #package(id: string): string | undefined {
    const own = text(this.#view.get(id)?.['package']);
    if (own !== undefined) return own;
    const { namespace } = splitId(id);
    if (namespace === undefined) return undefined;
    const written = namespace.split('.').map(identifier).join('.');
    if (written !== namespace && !this.#namespaces.has(namespace)) {
      this.#namespaces.add(namespace);
      // Reported where the model of the entity, or a model it is in, sets the namespace.
      const model = this.#view.path(id).slice(0, -2);
      this.#report(
        'export-changed',
        `protobuf needs packages of names of letters, digits and "_" that do not start with a digit; the namespace "${namespace}" is the package "${written}"`,
        { id: undefined, tokens: [...model, 'namespace'] },
      );
    }
    return written;
  }

  #local(id: string): string {
    return splitId(id).localId;
  }

  // Definitions of types.

  #declareTypes(): void {
    for (const [id, type] of this.#view.all('types')) {
      const block = this.#view.block(id, BLOCK);
      const blockPlace: Place = { id, tokens: ['formats', BLOCK] };
      const override = this.#override(block, blockPlace);
      if (override !== undefined) {
        this.#types.set(id, override);
        for (const member of DEFINITION_MEMBERS) {
          if (block[member] === undefined) continue;
          this.#report(
            'export-ignored-member',
            `Protocol Buffers writes the type "${this.#local(id)}" as ${String(block['type'])}, so "${member}" of its block is left out`,
            at(blockPlace, member),
          );
        }
        continue;
      }
      const kind = kindOf(type);
      if (kind !== 'fields' && kind !== 'union' && kind !== 'enum') {
        this.#types.set(id, undefined);
        for (const member of DEFINITION_MEMBERS) {
          if (block[member] === undefined) continue;
          this.#report(
            'export-ignored-member',
            `Protocol Buffers has no definition for the type "${this.#local(id)}", which is written as its expression where it is used; "${member}" of its block is left out`,
            at(blockPlace, member),
          );
        }
        continue;
      }
      const position: Position = kind === 'enum' ? 'enum' : 'message';
      const options = [
        ...(deprecated(type) ? [this.#option('deprecated', 'true', blockPlace)] : []),
        ...this.#options(block['options'], position, blockPlace),
      ];
      const base = {
        wanted: this.#view.contractName(id),
        name: '',
        given: true,
        place: { id, tokens: ['name'] },
        fullName: '',
        scope: this.#unplaced,
        comment: comment(type['title'], type['summary'], type['description']),
        options,
        reserved: this.#reserved(block, blockPlace, kind === 'enum'),
      };
      const definition: Definition =
        kind === 'enum'
          ? { ...base, kind: 'enum', values: [] }
          : {
              ...base,
              kind: 'message',
              members: [],
              nested: [],
              extends: [],
              legacyJson:
                record(block['options'])?.['deprecated_legacy_json_field_conflicts'] === true,
            };
      if (kind === 'enum' && block['extend'] !== undefined) {
        this.#report(
          'export-ignored-member',
          `Protocol Buffers has no extensions in enums; "extend" of the block of "${this.#local(id)}" is left out`,
          at(blockPlace, 'extend'),
        );
      }
      this.#types.set(id, { kind: 'definition', definition });
    }
  }

  /** Puts each type's definition in its file, or in the message of its parent. */
  #placeTypes(): void {
    const parents = new Map<Definition, Message>();
    const definitions: Array<[string, Definition]> = [];
    for (const [id] of this.#view.all('types')) {
      const ref = this.#types.get(id);
      if (ref?.kind !== 'definition') continue;
      definitions.push([id, ref.definition]);
      const parentId = text(this.#view.block(id, BLOCK)['parent']);
      if (parentId === undefined) continue;
      const place: Place = { id, tokens: ['formats', BLOCK, 'parent'] };
      const parent = this.#types.get(parentId);
      if (parent?.kind !== 'definition' || parent.definition.kind !== 'message') {
        this.#report(
          'export-left-out',
          `protobuf nests definitions only in messages, and "${this.#local(parentId)}" is not written as one; "${this.#local(id)}" is not nested in it`,
          place,
        );
        continue;
      }
      let up: Definition | undefined = parent.definition;
      while (up !== undefined && up !== ref.definition) up = parents.get(up);
      if (up === ref.definition) {
        this.#report(
          'export-left-out',
          `"${this.#local(parentId)}" is nested in "${this.#local(id)}", so "${this.#local(id)}" is not nested in it`,
          place,
        );
        continue;
      }
      parents.set(ref.definition, parent.definition);
    }
    for (const [id, definition] of definitions) {
      const parent = parents.get(definition);
      if (parent === undefined) {
        definition.scope = this.#file(this.#package(id));
        definition.scope.nested.push(definition);
        continue;
      }
      definition.scope = parent;
      parent.nested.push(definition);
    }
    // A nested definition is in the package of the outermost message.
    for (const [id, definition] of definitions) {
      if (!parents.has(definition)) continue;
      const own = this.#package(id);
      const written = fileOf(definition).package;
      if (own === written) continue;
      this.#report(
        'export-left-out',
        `"${this.#local(id)}" is nested in a message of the package "${written ?? ''}", so it is not in the package "${own ?? ''}"`,
        { id, tokens: ['formats', BLOCK, 'parent'] },
      );
    }
  }

  #fillTypes(): void {
    for (const [id, type] of this.#view.all('types')) {
      const ref = this.#types.get(id);
      if (ref?.kind !== 'definition') continue;
      const definition = ref.definition;
      const place: Place = { id, tokens: [] };
      if (definition.kind === 'enum') {
        this.#enumValues(definition, type, place);
        continue;
      }
      if (kindOf(type) === 'union') this.#oneofValue(definition, type, place, []);
      else this.#members(definition, type, place, []);
      const block = this.#view.block(id, BLOCK);
      if (block['extend'] !== undefined) {
        this.#extends(definition, block['extend'], { id, tokens: ['formats', BLOCK, 'extend'] });
      }
      this.#numberFields(definition);
    }
  }

  /** The model's files: their paths, options, imports and extensions. */
  #fileEntries(): void {
    const entries = record(this.#view.block(undefined, BLOCK)['files']) ?? {};
    for (const [key, value] of Object.entries(entries)) {
      const entry = record(value) ?? {};
      const file = this.#file(key === '' ? undefined : key);
      file.wantedPath = text(entry['path']);
      file.options.push(...this.#options(entry['options'], 'file', file.place));
      list(entry['imports']).forEach((item, index) => {
        file.declared.push({
          path: String(item['path']),
          modifier: text(item['modifier']),
          place: at(file.place, 'imports', index),
          dropped: false,
        });
      });
      if (entry['extend'] !== undefined) {
        this.#extends(file, entry['extend'], at(file.place, 'extend'));
      }
    }
  }

  // Fields.

  /** The members of a message from the fields of an object, with those of the types it extends. */
  #members(message: Message, expression: Json, place: Place, stack: readonly string[]): void {
    for (const { field, place: fieldPlace } of this.#objectFields(expression, place, new Set())) {
      message.members.push(this.#member(message, field, fieldPlace, stack));
    }
  }

  #objectFields(
    expression: Json,
    place: Place,
    seen: Set<string>,
  ): Array<{ field: Json; place: Place }> {
    const result: Array<{ field: Json; place: Place }> = [];
    for (const base of texts(expression['extends'])) {
      if (seen.has(base)) continue;
      seen.add(base);
      const value = this.#view.get(base);
      if (value) result.push(...this.#objectFields(value, { id: base, tokens: [] }, seen));
    }
    const fields = Array.isArray(expression['fields']) ? (expression['fields'] as unknown[]) : [];
    fields.forEach((field, index) => {
      const value = record(field);
      if (value) result.push({ field: value, place: at(place, 'fields', index) });
    });
    return result;
  }

  /** A member of a message: a field, or a oneof for a field whose value is a union. */
  #member(message: Message, field: Json, place: Place, stack: readonly string[]): Member {
    const block = blockOf(field);
    const name = text(field['name']) ?? '';
    if (kindOf(field) !== 'union' || block['type'] !== undefined) {
      return this.#field(message, field, name, true, place, stack, 'field');
    }
    for (const member of ['number', 'jsonName', 'import']) {
      if (block[member] === undefined) continue;
      this.#report(
        'export-ignored-member',
        `Protocol Buffers writes the union field "${name}" as a oneof, which has no "${member}"; it is left out`,
        at(place, 'formats', BLOCK, member),
      );
    }
    const oneof: Oneof = {
      kind: 'oneof',
      wanted: name,
      name,
      given: true,
      place: at(place, 'name'),
      fields: [],
      options: this.#options(block['options'], 'oneof', at(place, 'formats', BLOCK)),
      comment: comment(field['title'], field['description']),
    };
    this.#variants(message, oneof, field, place, stack);
    return oneof;
  }

  #variants(
    message: Message,
    oneof: Oneof,
    union: Json,
    place: Place,
    stack: readonly string[],
  ): void {
    const variants = Array.isArray(union['union']) ? (union['union'] as unknown[]) : [];
    variants.forEach((item, index) => {
      const variant = record(item) ?? {};
      const variantPlace = at(place, 'union', index);
      let name = text(variant['name']);
      let given = true;
      if (name === undefined && kindOf(variant) === 'type') {
        name = this.#view.contractName(String(variant['type']));
      }
      if (name === undefined) {
        name = `${oneof.wanted}_${index + 1}`;
        given = false;
        this.#report(
          'export-changed',
          `protobuf needs a name for each variant of a oneof; variant ${index + 1} of "${oneof.given ? oneof.wanted : message.wanted}" is written as "${name}"`,
          variantPlace,
        );
      }
      oneof.fields.push(this.#field(message, variant, name, given, variantPlace, stack, 'variant'));
    });
  }

  /** A message with one oneof, "value", for a union. */
  #oneofValue(message: Message, union: Json, place: Place, stack: readonly string[]): void {
    const oneof: Oneof = {
      kind: 'oneof',
      wanted: 'value',
      name: 'value',
      given: false,
      place,
      fields: [],
      options: [],
      comment: undefined,
    };
    this.#variants(message, oneof, union, place, stack);
    message.members.push(oneof);
  }

  /**
   * A field of a message, the variant of a oneof, an extension, or the one field of a message that
   * wraps a value.
   */
  #field(
    scope: Scope,
    expression: Json,
    name: string,
    given: boolean,
    place: Place,
    stack: readonly string[],
    role: 'field' | 'variant' | 'extension' | 'wrapper',
  ): Field {
    const block = blockOf(expression);
    const blockPlace = at(place, 'formats', BLOCK);
    const field: Field = {
      kind: 'field',
      wanted: name,
      name,
      given,
      place: at(place, 'name'),
      label: undefined,
      key: undefined,
      type: VALUE,
      number: 0,
      explicit: typeof block['number'] === 'number' ? block['number'] : undefined,
      numberPlace: at(blockPlace, 'number'),
      jsonName: text(block['jsonName']),
      jsonPlace: at(blockPlace, 'jsonName'),
      options: [],
      comment: comment(expression['title'], expression['description']),
    };
    if (role === 'extension' && field.jsonName !== undefined) {
      this.#report(
        'export-ignored-member',
        `protobuf has no json_name for extensions; "jsonName" of "${name}" is left out`,
        field.jsonPlace,
      );
      field.jsonName = undefined;
    }
    const required = expression['required'] === true;
    const singular = (nullable: boolean): Field['label'] => {
      if (role === 'variant') return undefined;
      if (role === 'wrapper') return nullable ? 'optional' : undefined;
      return !required || nullable ? 'optional' : undefined;
    };
    const wanted = pascalCase(name);
    const override = this.#override(block, blockPlace);
    if (override !== undefined) {
      field.type = override;
      field.label = singular(expression['nullable'] === true);
    } else {
      const resolved = this.#resolve(expression, place, stack);
      const value = resolved.expression;
      const kind = resolved.ref === undefined ? kindOf(value) : undefined;
      if (resolved.ref !== undefined) {
        field.type = resolved.ref;
        field.label = singular(resolved.nullable);
      } else if (kind === 'list' && role !== 'variant') {
        field.label = 'repeated';
        field.type = this.#value(
          scope,
          record(value['list']),
          at(resolved.place, 'list'),
          wanted,
          resolved.stack,
        );
      } else if (kind === 'map' && (role === 'field' || role === 'wrapper')) {
        field.key = this.#key(
          record(value['keys']),
          at(resolved.place, 'keys'),
          resolved.stack,
          name,
        );
        field.type = this.#value(
          scope,
          record(value['map']),
          at(resolved.place, 'map'),
          wanted,
          resolved.stack,
        );
      } else {
        field.type = this.#value(scope, value, resolved.place, wanted, resolved.stack);
        field.label = singular(resolved.nullable);
      }
    }
    if (role !== 'wrapper' && deprecated(expression)) {
      field.options.push(this.#option('deprecated', 'true', blockPlace));
    }
    field.options.push(...this.#options(block['options'], 'field', blockPlace));
    this.#checkFieldOptions(field);
    return field;
  }

  /** Leaves out the standard options that protoc does not allow for the type of a field. */
  #checkFieldOptions(field: Field): void {
    const type = field.type;
    const isMessage =
      field.key !== undefined ||
      (type.kind === 'definition' && type.definition.kind === 'message') ||
      (type.kind === 'external' && type.name.replace(/^\./, '') !== 'google.protobuf.NullValue');
    const packable =
      field.label === 'repeated' &&
      ((type.kind === 'scalar' && PACKABLE.has(type.name)) ||
        (type.kind === 'definition' && type.definition.kind === 'enum') ||
        type.kind === 'external');
    for (const option of field.options) {
      let only: string | undefined;
      if (option.name === 'packed' && option.value === 'true' && !packable) {
        only = 'repeated fields of numbers, booleans and enums';
      } else if (
        (option.name === 'lazy' || option.name === 'unverified_lazy') &&
        option.value === 'true' &&
        !isMessage
      ) {
        only = 'fields of message types';
      } else if (
        option.name === 'jstype' &&
        option.value !== 'JS_NORMAL' &&
        !(field.key === undefined && type.kind === 'scalar' && JS_TYPED.has(type.name))
      ) {
        only = 'fields of 64-bit integers';
      }
      if (only === undefined) continue;
      option.dropped = true;
      this.#report(
        'export-ignored-member',
        `protoc allows the option "${option.name}" for ${only} only; it is left out of "${field.wanted}"`,
        option.place,
      );
    }
  }

  /**
   * Follows references to types that are written as their expressions, such as a list type, to
   * the expression or the definition they come to.
   */
  #resolve(
    expression: Json,
    place: Place,
    stack: readonly string[],
  ): { ref?: TypeRef; expression: Json; place: Place; nullable: boolean; stack: string[] } {
    let current = expression;
    let where = place;
    let nullable = expression['nullable'] === true;
    const chain = [...stack];
    while (kindOf(current) === 'type') {
      const target = String(current['type']);
      const ref = this.#types.get(target);
      if (ref !== undefined)
        return { ref, expression: current, place: where, nullable, stack: chain };
      if (!this.#types.has(target))
        return { ref: VALUE, expression: current, place: where, nullable, stack: chain };
      if (chain.includes(target)) {
        this.#report(
          'export-left-out',
          `protobuf has no type for "${this.#local(target)}", which holds itself through lists or maps; it is written as google.protobuf.Value`,
          where,
        );
        return { ref: VALUE, expression: current, place: where, nullable, stack: chain };
      }
      chain.push(target);
      current = this.#view.get(target) ?? {};
      where = { id: target, tokens: [] };
      nullable ||= current['nullable'] === true;
    }
    return { expression: current, place: where, nullable, stack: chain };
  }

  /**
   * The type of a value that is not a field of its own, such as the items of a list: a definition
   * nested in the scope, named `wanted`, holds an object, an enum, a union, a list or a map.
   */
  #value(
    scope: Scope,
    expression: Json | undefined,
    place: Place,
    wanted: string,
    stack: readonly string[],
  ): TypeRef {
    if (expression === undefined) return VALUE;
    const override = this.#override(blockOf(expression), at(place, 'formats', BLOCK));
    if (override !== undefined) return override;
    const resolved = this.#resolve(expression, place, stack);
    if (resolved.ref !== undefined) return resolved.ref;
    const value = resolved.expression;
    switch (kindOf(value)) {
      case 'scalar': {
        const scalar = SCALARS[String(value['scalar'])] ?? 'string';
        return PROTOBUF_SCALARS.has(scalar) ? { kind: 'scalar', name: scalar } : wellKnown(scalar);
      }
      case 'fields': {
        const message = this.#nestedMessage(scope, wanted, resolved.place);
        this.#members(message, value, resolved.place, resolved.stack);
        this.#numberFields(message);
        return { kind: 'definition', definition: message };
      }
      case 'union': {
        const message = this.#nestedMessage(scope, wanted, resolved.place);
        this.#oneofValue(message, value, resolved.place, resolved.stack);
        this.#numberFields(message);
        return { kind: 'definition', definition: message };
      }
      case 'enum': {
        const definition: Enum = {
          kind: 'enum',
          wanted,
          name: wanted,
          given: false,
          place: resolved.place,
          fullName: '',
          scope,
          comment: undefined,
          options: [],
          reserved: { ranges: [], names: [] },
          values: [],
        };
        scope.nested.push(definition);
        this.#enumValues(definition, value, resolved.place);
        return { kind: 'definition', definition };
      }
      case 'list':
      case 'map': {
        const message = this.#nestedMessage(scope, wanted, resolved.place);
        // The field that holds the value has the comment of the value already.
        const inner = { ...value, title: undefined, description: undefined };
        message.members.push(
          this.#field(message, inner, 'value', false, resolved.place, resolved.stack, 'wrapper'),
        );
        this.#numberFields(message);
        return { kind: 'definition', definition: message };
      }
      case 'const':
        return this.#constant(value['const']);
      case 'tuple':
        return LIST_VALUE;
      default:
        return VALUE;
    }
  }

  /** The type of a constant: that of its JSON value. */
  #constant(value: unknown): TypeRef {
    if (typeof value === 'string') return { kind: 'scalar', name: 'string' };
    if (typeof value === 'boolean') return { kind: 'scalar', name: 'bool' };
    if (typeof value === 'number') {
      return { kind: 'scalar', name: Number.isInteger(value) ? 'int64' : 'double' };
    }
    if (value === null) return NULL_VALUE;
    return Array.isArray(value) ? LIST_VALUE : STRUCT;
  }

  #nestedMessage(scope: Scope, wanted: string, place: Place): Message {
    const message: Message = {
      kind: 'message',
      wanted,
      name: wanted,
      given: false,
      place,
      fullName: '',
      scope,
      comment: undefined,
      options: [],
      reserved: { ranges: [], names: [] },
      members: [],
      nested: [],
      extends: [],
      legacyJson: false,
    };
    scope.nested.push(message);
    return message;
  }

  /** The type of the keys of a map: integers, booleans and strings can be keys. */
  #key(keys: Json | undefined, place: Place, stack: readonly string[], field: string): string {
    if (keys === undefined) return 'string';
    let ref = this.#override(blockOf(keys), at(place, 'formats', BLOCK));
    let written: string | undefined;
    if (ref === undefined) {
      const resolved = this.#resolve(keys, place, stack);
      const value = resolved.expression;
      if (resolved.ref !== undefined) ref = resolved.ref;
      else if (kindOf(value) === 'scalar') written = SCALARS[String(value['scalar'])];
      else if (kindOf(value) === 'const') ref = this.#constant(value['const']);
    }
    if (ref?.kind === 'scalar') written = ref.name;
    if (written !== undefined && MAP_KEYS.has(written)) return written;
    this.#report(
      'export-left-out',
      `protobuf has map keys of integer, boolean and string types only; the keys of "${field}" are written as strings`,
      place,
    );
    return 'string';
  }

  #external(name: string, file: string | undefined): TypeRef {
    if (PROTOBUF_SCALARS.has(name)) return { kind: 'scalar', name };
    return { kind: 'external', name, file: file ?? wellKnownFile(name), wellKnown: false };
  }

  /** The numbers of a message's fields: those that the blocks give, the next free ones else. */
  #numberFields(message: Message): void {
    const fields = message.members.flatMap((member) =>
      member.kind === 'field' ? [member] : member.fields,
    );
    const reserved = (number: number): boolean =>
      (number >= IMPLEMENTATION_NUMBERS[0] && number <= IMPLEMENTATION_NUMBERS[1]) ||
      message.reserved.ranges.some((range) => number >= range.from && number <= range.to);
    const owners = new Map<number, Field>();
    const invalid = new Map<Field, string>();
    for (const field of fields) {
      if (field.explicit === undefined) continue;
      const owner = owners.get(field.explicit);
      if (reserved(field.explicit)) invalid.set(field, `the number ${field.explicit} is reserved`);
      else if (owner) invalid.set(field, `${field.explicit} is the number of "${owner.wanted}"`);
      else owners.set(field.explicit, field);
    }
    const used = new Set(owners.keys());
    let previous = 0;
    for (const field of fields) {
      if (field.explicit !== undefined && !invalid.has(field)) {
        field.number = field.explicit;
      } else {
        let number = previous + 1;
        while (used.has(number) || reserved(number)) number++;
        field.number = number;
        used.add(number);
        const reason = invalid.get(field);
        if (reason !== undefined) {
          this.#report(
            'export-changed',
            `protobuf needs the field numbers of a message to differ and not be reserved: ${reason}, so "${field.wanted}" is written with ${number}`,
            field.numberPlace,
          );
        }
      }
      previous = field.number;
    }
  }

  // Enums.

  #enumValues(definition: Enum, expression: Json, place: Place): void {
    const values = Array.isArray(expression['enum']) ? (expression['enum'] as unknown[]) : [];
    values.forEach((item, index) => {
      const value = record(item) ?? {};
      const valuePlace = at(place, 'enum', index);
      const block = blockOf(value);
      definition.values.push({
        wanted: text(value['name']) ?? '',
        name: '',
        given: true,
        place: at(valuePlace, 'name'),
        number: 0,
        explicit: typeof block['number'] === 'number' ? block['number'] : undefined,
        numberPlace: at(valuePlace, 'formats', BLOCK, 'number'),
        options: [
          ...(deprecated(value) ? [this.#option('deprecated', 'true', valuePlace)] : []),
          ...this.#options(block['options'], 'enum value', at(valuePlace, 'formats', BLOCK)),
        ],
        comment: comment(value['description']),
      });
    });
    this.#numberValues(definition);
  }

  /**
   * The numbers of an enum's values: those that the blocks give, the next free ones else, from 0.
   * proto3 needs the first value to be 0.
   */
  #numberValues(definition: Enum): void {
    const reserved = (number: number): boolean =>
      definition.reserved.ranges.some((range) => number >= range.from && number <= range.to);
    const used = new Set<number>();
    const invalid = new Set<EnumValue>();
    for (const value of definition.values) {
      if (value.explicit === undefined) continue;
      if (reserved(value.explicit)) invalid.add(value);
      else used.add(value.explicit);
    }
    let previous = -1;
    for (const value of definition.values) {
      if (value.explicit !== undefined && !invalid.has(value)) value.number = value.explicit;
      else {
        let number = previous + 1;
        while (used.has(number) || reserved(number)) number++;
        value.number = number;
        used.add(number);
        if (invalid.has(value)) {
          this.#report(
            'export-changed',
            `protobuf needs the numbers of enum values not to be reserved: the number ${value.explicit} is reserved, so "${value.wanted}" is written with ${number}`,
            value.numberPlace,
          );
          value.explicit = undefined;
        }
      }
      previous = value.number;
    }
    const zero = definition.values.findIndex((value) => value.number === 0);
    if (zero > 0) definition.values.unshift(...definition.values.splice(zero, 1));
    if (zero < 0) {
      const name = `${upperSnake(identifier(definition.wanted))}_UNSPECIFIED`;
      this.#report(
        'export-changed',
        `proto3 needs an enum to have the value 0, first; "${definition.wanted}" has "${name}" for it`,
        definition.place,
      );
      definition.values.unshift({
        wanted: name,
        name,
        given: false,
        place: definition.place,
        number: 0,
        explicit: 0,
        numberPlace: definition.place,
        options: [],
        comment: undefined,
      });
    }
    const numbers = definition.values.map((value) => value.number);
    if (new Set(numbers).size < numbers.length) {
      definition.options.unshift(this.#option('allow_alias', 'true', definition.place));
    }
  }

  #reserved(block: Json, place: Place, isEnum: boolean): Reserved {
    const min = isEnum ? MIN_ENUM_NUMBER : 1;
    const max = isEnum ? MAX_ENUM_NUMBER : MAX_FIELD_NUMBER;
    const ranges: Reserved['ranges'] = [];
    const items = Array.isArray(block['reserved']) ? (block['reserved'] as unknown[]) : [];
    items.forEach((item, index) => {
      const range = record(item);
      const from = range ? Number(range['from']) : Number(item);
      const to = range ? (range['to'] === 'max' ? max : Number(range['to'])) : from;
      const written =
        range === undefined ? String(from) : `${from} to ${range['to'] === 'max' ? 'max' : to}`;
      const problem =
        from < min || to > max
          ? `numbers from ${min} to ${max} can be reserved`
          : from > to
            ? 'a range cannot start after it ends'
            : ranges.some((other) => from <= other.to && to >= other.from)
              ? 'it overlaps another reserved range'
              : undefined;
      if (problem !== undefined) {
        this.#report(
          'export-left-out',
          `protobuf cannot reserve ${written}: ${problem}; it is left out`,
          at(place, 'reserved', index),
        );
        return;
      }
      ranges.push({ from, to, text: written });
    });
    return { ranges, names: texts(block['reservedNames']) };
  }

  // Extensions.

  #extends(scope: Scope, value: unknown, place: Place): void {
    const entries = Array.isArray(value) ? value : [];
    entries.forEach((item, index) => {
      const entry = record(item) ?? {};
      const entryPlace = at(place, index);
      const extendee = String(entry['extendee']);
      const extend: Extend = { extendee, fields: [] };
      const fields = Array.isArray(entry['fields']) ? (entry['fields'] as unknown[]) : [];
      fields.forEach((fieldItem, fieldIndex) => {
        const value = record(fieldItem) ?? {};
        const fieldPlace = at(entryPlace, 'fields', fieldIndex);
        const name = text(value['name']) ?? '';
        const field = this.#field(scope, value, name, true, fieldPlace, [], 'extension');
        if (field.explicit === undefined) {
          this.#report(
            'export-left-out',
            `protobuf needs a number for each extension; "${name}" is left out`,
            fieldPlace,
          );
          this.#leftOutExtensions.push({ scope, name });
          return;
        }
        if (field.explicit < MIN_OPTION_EXTENSION) {
          this.#report(
            'export-left-out',
            `protobuf needs the extensions of ${extendee} to have numbers from ${MIN_OPTION_EXTENSION}; "${name}" has the number ${field.explicit} and is left out`,
            field.numberPlace,
          );
          this.#leftOutExtensions.push({ scope, name });
          return;
        }
        const key = `${extendee.replace(/^\./, '')}#${field.explicit}`;
        if (this.#extensionNumbers.has(key)) {
          this.#report(
            'export-left-out',
            `protobuf needs the extensions of ${extendee} to have different numbers; "${name}" has the number ${field.explicit} of another and is left out`,
            field.numberPlace,
          );
          this.#leftOutExtensions.push({ scope, name });
          return;
        }
        this.#extensionNumbers.add(key);
        field.number = field.explicit;
        extend.fields.push(field);
      });
      if (extend.fields.length > 0) scope.extends.push(extend);
    });
  }

  // Messages of the model.

  #messages(): void {
    for (const [id, message] of this.#view.all('messages')) {
      const block = this.#view.block(id, BLOCK);
      const blockPlace: Place = { id, tokens: ['formats', BLOCK] };
      const payload = record(message['payload']);
      const place: Place = { id, tokens: ['payload'] };
      const ref = payload === undefined ? undefined : this.#payloadMessage(payload, place);
      if (ref?.kind === 'definition') this.#payloads.set(id, ref.definition);
      if (payload === undefined || ref !== undefined) {
        const why =
          payload === undefined
            ? 'has no payload'
            : `has the payload ${ref?.kind === 'definition' ? `"${ref.definition.wanted}"` : 'of a message type'}`;
        for (const member of ['reserved', 'reservedNames', 'options']) {
          if (block[member] === undefined) continue;
          this.#report(
            'export-ignored-member',
            `Protocol Buffers writes no message for "${this.#local(id)}", which ${why}; "${member}" of its block is left out`,
            at(blockPlace, member),
          );
        }
        continue;
      }
      const file = this.#file(this.#package(id));
      const written: Message = {
        kind: 'message',
        wanted: this.#view.contractName(id),
        name: '',
        given: true,
        place: { id, tokens: ['name'] },
        fullName: '',
        scope: file,
        comment: comment(message['title'], message['summary'], message['description']),
        options: [
          ...(deprecated(message) ? [this.#option('deprecated', 'true', blockPlace)] : []),
          ...this.#options(block['options'], 'message', blockPlace),
        ],
        reserved: this.#reserved(block, blockPlace, false),
        members: [],
        nested: [],
        extends: [],
        legacyJson: record(block['options'])?.['deprecated_legacy_json_field_conflicts'] === true,
      };
      file.nested.push(written);
      this.#payloads.set(id, written);
      this.#fillWith(written, payload, place);
    }
  }

  /** After build: the payload of a message of the model as a self-contained file. */
  payloadSource(id: string): PayloadSource {
    const root = this.#payloads.get(id);
    if (root === undefined) return { reason: 'its payload is not a message' };
    if (root.scope.kind !== 'file') return { reason: `its message ${root.fullName} is nested` };
    const file = root.scope;
    const definitions = new Set<Definition>();
    const imports = new Map<string, string | undefined>();
    const custom = (options: readonly Option[]) =>
      options.some((option) => !option.dropped && option.name.startsWith('('));
    let reason: string | undefined;
    const topLevel = (definition: Definition): Definition => {
      let current: Definition = definition;
      while (current.scope.kind !== 'file') current = current.scope;
      return current;
    };
    const visit = (definition: Definition): void => {
      if (reason !== undefined || definitions.has(definition)) return;
      if (definition.scope !== file) {
        reason = `its message ${root.fullName} uses ${definition.fullName}, of another package`;
        return;
      }
      definitions.add(definition);
      walk(definition);
    };
    const walk = (definition: Definition): void => {
      if (custom(definition.options)) reason = `${definition.fullName} has custom options`;
      if (definition.kind === 'enum') {
        if (definition.values.some((value) => custom(value.options))) {
          reason = `${definition.fullName} has custom options`;
        }
        return;
      }
      if (definition.extends.length > 0) reason = `${definition.fullName} extends messages`;
      const fields = definition.members.flatMap((member) =>
        member.kind === 'oneof' ? (custom(member.options) ? [] : member.fields) : [member],
      );
      if (definition.members.some((member) => member.kind === 'oneof' && custom(member.options))) {
        reason = `${definition.fullName} has custom options`;
      }
      for (const field of fields) {
        if (custom(field.options)) reason = `${definition.fullName} has custom options`;
        const type = field.type;
        if (type.kind === 'definition') visit(topLevel(type.definition));
        else if (type.kind === 'external') {
          const path = type.file ?? wellKnownFile(type.name);
          if (path === undefined || !/^google\/(protobuf|type)\//.test(path)) {
            reason = `its message ${root.fullName} uses ${type.name.replace(/^\./, '')}, which is not well known`;
          } else imports.set(path, undefined);
        }
      }
      for (const nested of definition.nested) walk(nested);
    };
    visit(root);
    if (reason !== undefined) return { reason };
    const payloadFile: File = {
      ...file,
      nested: [...definitions],
      services: [],
      extends: [],
      options: file.options.filter((option) => !option.name.startsWith('(')),
      imports,
    };
    const text = this.#render(payloadFile);
    const at = text.indexOf(`\nmessage ${root.name} {\n`);
    // The AsyncAPI parser of Protocol Buffers takes the message marked as the root.
    return { source: `${text.slice(0, at + 1)}// @RootNode\n${text.slice(at + 1)}` };
  }

  /** The message type of a payload or of the input or output of a request, if it has one. */
  #payloadMessage(expression: Json, place: Place): TypeRef | undefined {
    const ref =
      this.#override(blockOf(expression), at(place, 'formats', BLOCK)) ??
      this.#resolve(expression, place, []).ref;
    if (ref === undefined || ref.kind === 'scalar') return undefined;
    if (ref.kind === 'definition') return ref.definition.kind === 'message' ? ref : undefined;
    return ref.name.replace(/^\./, '') === 'google.protobuf.NullValue' ? undefined : ref;
  }

  /** Fills a message that the exporter makes for a value; whether it wraps the value in a field. */
  #fillWith(message: Message, expression: Json, place: Place): boolean {
    const resolved = this.#resolve(expression, place, []);
    const kind = resolved.ref === undefined ? kindOf(resolved.expression) : undefined;
    const wraps = kind !== 'fields' && kind !== 'union';
    if (kind === 'fields') {
      this.#members(message, resolved.expression, resolved.place, resolved.stack);
    } else if (kind === 'union') {
      this.#oneofValue(message, resolved.expression, resolved.place, resolved.stack);
    } else {
      message.members.push(this.#field(message, expression, 'value', false, place, [], 'wrapper'));
    }
    this.#numberFields(message);
    return wraps;
  }

  // Services.

  #services(): void {
    const requests = new Map<string, Array<[string, Json]>>();
    for (const [id, operation] of this.#view.all('operations')) {
      const grpc = record(record(operation['bindings'])?.['grpc']);
      const block = this.#view.block(id, BLOCK);
      if (grpc === undefined) {
        if (block['options'] !== undefined) {
          this.#report(
            'export-ignored-member',
            `Protocol Buffers has no method for "${this.#local(id)}", which has no gRPC binding; "options" of its block is left out`,
            { id, tokens: ['formats', BLOCK, 'options'] },
          );
        }
        continue;
      }
      if (operation['action'] === 'send') {
        this.#report(
          'export-left-out',
          `gRPC has no requests that the provider sends; "${this.#local(id)}" is left out`,
          { id, tokens: ['action'] },
        );
        continue;
      }
      const owner = String(operation['interface']);
      requests.set(owner, [...(requests.get(owner) ?? []), [id, operation]]);
    }
    for (const [id, value] of this.#view.all('interfaces')) {
      const block = this.#view.block(id, BLOCK);
      const blockPlace: Place = { id, tokens: ['formats', BLOCK] };
      const operations = requests.get(id);
      if (operations === undefined) {
        for (const member of ['service', 'options']) {
          if (block[member] === undefined) continue;
          this.#report(
            'export-ignored-member',
            `Protocol Buffers has no service for "${this.#local(id)}", which has no gRPC requests; "${member}" of its block is left out`,
            at(blockPlace, member),
          );
        }
        continue;
      }
      const file = this.#file(this.#package(id));
      const service: Service = {
        wanted: text(block['service']) ?? pascalCase(this.#local(id)),
        name: '',
        given: true,
        place: block['service'] === undefined ? { id, tokens: [] } : at(blockPlace, 'service'),
        fullName: '',
        comment: comment(value['name'], value['summary'], value['description']),
        options: [
          ...(deprecated(value) ? [this.#option('deprecated', 'true', blockPlace)] : []),
          ...this.#options(block['options'], 'service', blockPlace),
        ],
        methods: [],
      };
      file.services.push(service);
      for (const [operationId, operation] of operations) {
        const operationBlock = this.#view.block(operationId, BLOCK);
        const operationBlockPlace: Place = { id: operationId, tokens: ['formats', BLOCK] };
        const wanted = text(operation['name']) ?? pascalCase(this.#local(operationId));
        const streaming = text(operation['streaming']);
        service.methods.push({
          wanted,
          name: '',
          given: true,
          place: { id: operationId, tokens: ['name'] },
          input: this.#request(file, record(operation['input']), `${wanted}Request`, {
            id: operationId,
            tokens: ['input'],
          }),
          output: this.#request(file, record(operation['output']), `${wanted}Response`, {
            id: operationId,
            tokens: ['output'],
          }),
          clientStreaming: streaming === 'input' || streaming === 'both',
          serverStreaming: streaming === 'output' || streaming === 'both',
          options: [
            ...(deprecated(operation)
              ? [this.#option('deprecated', 'true', operationBlockPlace)]
              : []),
            ...this.#options(operationBlock['options'], 'method', operationBlockPlace),
          ],
          comment: comment(operation['title'], operation['summary'], operation['description']),
        });
      }
    }
  }

  /** The message type of the input or output of a method: its type, or a message made for it. */
  #request(file: File, expression: Json | undefined, wanted: string, place: Place): TypeRef {
    if (expression === undefined) return EMPTY;
    const ref = this.#payloadMessage(expression, place);
    if (ref !== undefined) return ref;
    const message = this.#nestedMessage(file, wanted, place);
    // The field of a wrapped value has the comment of the value; else the message has it.
    if (!this.#fillWith(message, expression, place)) {
      message.comment = comment(expression['title'], expression['description']);
    }
    return { kind: 'definition', definition: message };
  }

  // Options.

  #option(name: string, value: string, place: Place): Option {
    return { name, value, place, dropped: false };
  }

  /** The options that a block gives, as written at a position. */
  #options(value: unknown, position: Position, place: Place): Option[] {
    const result: Option[] = [];
    const entries = Object.entries(record(value) ?? {}).sort(([a], [b]) => compare(a, b));
    for (const [name, given] of entries) {
      const optionPlace = at(place, 'options', name);
      const items = Array.isArray(given) ? given : [given];
      if (name.startsWith('(')) {
        items.forEach((item: unknown, index) => {
          const itemPlace = Array.isArray(given) ? at(optionPlace, index) : optionPlace;
          if (typeof item !== 'string') {
            result.push(this.#option(name, String(item), itemPlace));
          } else if (isConstant(item)) {
            result.push(this.#option(name, item, itemPlace));
          } else {
            this.#report(
              'export-left-out',
              `protobuf needs the value of an option to be one value of its text format, such as a quoted string, an identifier, a number or a message in braces; the value of "${name}" is left out`,
              itemPlace,
            );
          }
        });
        continue;
      }
      const standard = Object.hasOwn(STANDARD_OPTIONS, name) ? STANDARD_OPTIONS[name] : undefined;
      if (standard === undefined || !standard.at.includes(position)) {
        this.#report(
          'export-ignored-member',
          `Protocol Buffers has no option "${name}" for ${article(position)}; it is left out`,
          optionPlace,
        );
        continue;
      }
      for (const item of items) {
        result.push(
          this.#option(
            name,
            standard.kind === 'string' ? quote(String(item)) : String(item),
            optionPlace,
          ),
        );
      }
    }
    return result;
  }

  // Files.

  #paths(): void {
    const used = new Set<string>();
    const files = [...this.#files.values()].sort((a, b) =>
      compare(a.package ?? '', b.package ?? ''),
    );
    for (const file of files) {
      const segments = file.package?.split('.') ?? [];
      const wanted =
        file.wantedPath ??
        (segments.length === 0 ? 'oecm.proto' : `${segments.join('/')}/${segments.at(-1)}.proto`);
      let path = wanted;
      for (let number = 2; used.has(path) || WELL_KNOWN_FILES.has(path); number++) {
        path = wanted.replace(/\.proto$/, `_${number}.proto`);
      }
      if (path !== wanted) {
        const why = WELL_KNOWN_FILES.has(wanted)
          ? 'is a file of the well-known types'
          : 'is the path of another file';
        this.#report(
          'export-changed',
          `"${wanted}", the file of the package "${file.package ?? ''}", ${why}; it is written as "${path}"`,
          at(file.place, 'path'),
        );
      }
      used.add(path);
      file.path = path;
    }
  }

  // Names.

  #name(): void {
    for (const name of Object.keys(WELL_KNOWN)) {
      this.#symbols.set(`google.protobuf.${name}`, name === 'NullValue' ? 'enum' : 'message');
    }
    this.#symbols.set('google', 'package');
    this.#symbols.set('google.protobuf', 'package');
    this.#symbols.set('google.protobuf.NULL_VALUE', 'value');
    const files = [...this.#files.values()].sort((a, b) =>
      compare(a.package ?? '', b.package ?? ''),
    );
    for (const file of files) {
      const parts = file.package?.split('.') ?? [];
      parts.forEach((_, index) => {
        const name = parts.slice(0, index + 1).join('.');
        if (!this.#symbols.has(name)) this.#symbols.set(name, 'package');
      });
    }
    for (const file of files) this.#nameScope(file);
    for (const { scope, name } of this.#leftOutExtensions) {
      const full = join(scopeName(scope), identifier(name));
      if (this.#symbols.has(full)) continue;
      this.#symbols.set(full, 'extension');
      this.#leftOut.add(full);
    }
  }

  /** Names the definitions of a scope and what is in them; model names first. */
  #nameScope(scope: Scope): void {
    const prefix = scopeName(scope);
    if (scope.kind === 'message') {
      const items = scope.members.flatMap((member) =>
        member.kind === 'field' ? [member] : [member, ...member.fields],
      );
      const json: JsonNames = { defaults: new Map(), effective: new Map() };
      for (const given of [true, false]) {
        for (const item of items) {
          if (item.given !== given) continue;
          if (item.kind === 'field') this.#nameField(scope, item, json);
          else this.#give(prefix, item, 'oneof', 'oneof');
        }
      }
      this.#syntheticOneofs(scope);
    }
    if (scope.kind === 'file') {
      for (const definition of scope.nested)
        if (definition.given) this.#nameDefinition(prefix, definition);
      for (const service of scope.services) {
        this.#give(prefix, service, 'service', 'service');
        service.fullName = join(prefix, service.name);
      }
    }
    for (const extend of scope.extends) {
      for (const field of extend.fields) {
        this.#give(prefix, field, 'extension', 'extension');
        this.#extensions.set(join(prefix, field.name), fileOf(scope));
      }
    }
    if (scope.kind === 'message') {
      for (const definition of scope.nested)
        if (definition.given) this.#nameDefinition(prefix, definition);
    }
    for (const definition of scope.nested) {
      if (definition.given && definition.kind === 'enum') this.#nameValues(prefix, definition);
    }
    for (const definition of scope.nested)
      if (!definition.given) this.#nameDefinition(prefix, definition);
    for (const definition of scope.nested) {
      if (!definition.given && definition.kind === 'enum') this.#nameValues(prefix, definition);
    }
    for (const definition of scope.nested) {
      if (definition.kind === 'message') this.#nameScope(definition);
    }
    if (scope.kind === 'file') {
      for (const service of scope.services) {
        for (const method of service.methods)
          this.#give(service.fullName, method, 'method', 'method');
      }
    }
  }

  #nameDefinition(scope: string, definition: Definition): void {
    this.#give(scope, definition, definition.kind, definition.kind === 'enum' ? 'enum' : 'message');
    definition.fullName = join(scope, definition.name);
  }

  /**
   * Names a field. protoc needs the default JSON names of the fields of a message to differ, and
   * their JSON names too, a custom one where a field has it; unless the message sets
   * deprecated_legacy_json_field_conflicts.
   */
  #nameField(message: Message, field: Field, json: JsonNames): void {
    const scope = message.fullName;
    const checkJson = !message.legacyJson;
    if (checkJson && field.jsonName !== undefined) {
      const custom = field.jsonName;
      const other = json.effective.get(custom);
      const problem = /^\[.*\]$/s.test(custom)
        ? 'protobuf has no JSON names that start with "[" and end with "]"'
        : other !== undefined
          ? `"${other}" of "${scope}" has the JSON name "${custom}"`
          : undefined;
      if (problem !== undefined) {
        this.#report(
          'export-left-out',
          `${problem}, so the json_name of "${field.wanted}" is left out`,
          field.jsonPlace,
        );
        field.jsonName = undefined;
      }
    }
    // A field whose name protobuf cannot have keeps the name of the model in JSON.
    const wanted = field.wanted;
    if (field.given && field.jsonName === undefined && identifier(wanted) !== wanted) {
      if (!/^\[.*\]$/s.test(wanted) && !(checkJson && json.effective.has(wanted))) {
        field.jsonName = wanted;
      }
    }
    this.#give(
      scope,
      field,
      'field',
      'field',
      (name) => {
        if (message.reserved.names.includes(name)) {
          return `the name "${name}" is reserved in "${scope}"`;
        }
        const own = jsonName(name);
        const other =
          json.defaults.get(own) ??
          (field.jsonName === undefined ? json.effective.get(own) : undefined);
        if (checkJson && other !== undefined)
          return `"${other}" of "${scope}" has the JSON name "${own}"`;
        const entry = join(scope, mapEntryName(name));
        if (field.key !== undefined && this.#symbols.has(entry)) {
          return `the message of the entries of the map would be "${entry}", which is ${this.#implicit.get(entry) ?? 'already defined'}`;
        }
        return undefined;
      },
      undefined,
      field.jsonName === wanted ? `, and keeps "${wanted}" as its JSON name` : '',
    );
    if (field.key !== undefined) {
      const entry = join(scope, mapEntryName(field.name));
      this.#symbols.set(entry, 'message');
      this.#implicit.set(entry, `the message of the entries of the map "${field.name}"`);
    }
    const own = jsonName(field.name);
    json.defaults.set(own, field.name);
    json.effective.set(field.jsonName ?? own, field.name);
  }

  /**
   * Keeps the names of the oneofs that protoc makes for the optional fields of a message from
   * being given to anything else: "_" and the name of the field, with an "X" before it while a
   * field or a oneof has it.
   */
  #syntheticOneofs(message: Message): void {
    const names = new Set<string>();
    for (const member of message.members) {
      names.add(member.name);
      if (member.kind === 'oneof') for (const field of member.fields) names.add(field.name);
    }
    for (const member of message.members) {
      if (member.kind !== 'field' || member.label !== 'optional') continue;
      let name = member.name.startsWith('_') ? member.name : `_${member.name}`;
      while (names.has(name)) name = `X${name}`;
      names.add(name);
      const full = join(message.fullName, name);
      this.#symbols.set(full, 'oneof');
      this.#implicit.set(
        full,
        `the oneof that protoc makes for the optional field "${member.name}"`,
      );
    }
  }

  #nameValues(scope: string, definition: Enum): void {
    const keys = new Map<string, EnumValue>();
    for (const value of definition.values) {
      this.#give(
        scope,
        value,
        'value',
        'enum value',
        (name) => {
          if (definition.reserved.names.includes(name)) {
            return `the name "${name}" is reserved in "${definition.fullName}"`;
          }
          const other = keys.get(enumValueKey(definition.name, name));
          if (other !== undefined && other.number !== value.number) {
            return `"${other.name}" of "${definition.fullName}" differs from it only in case, in "_" or in the prefix "${definition.name}"`;
          }
          return undefined;
        },
        (name) => (ENUM_KEYWORDS.has(name) ? `${name}_` : name),
      );
      this.#implicit.set(
        join(scope, value.name),
        `a value of "${definition.fullName}": protobuf defines the values of an enum beside the enum`,
      );
      const key = enumValueKey(definition.name, value.name);
      if (!keys.has(key)) keys.set(key, value);
    }
  }

  /**
   * Gives a name: the wanted one as a protobuf identifier, numbered while it is defined in the
   * scope already or `conflict` gives a reason against it. Changes of names that the model gives
   * are reported.
   */
  #give(
    scope: string,
    item: Named,
    kind: SymbolKind,
    what: string,
    conflict: (name: string) => string | undefined = () => undefined,
    adjust: (name: string) => string = (name) => name,
    note = '',
  ): void {
    const sanitized = identifier(item.wanted);
    const valid = adjust(sanitized);
    if (valid !== item.wanted && item.given) {
      const why =
        sanitized === item.wanted
          ? `protobuf reads "${sanitized}" as the start of a statement`
          : 'protobuf needs names of letters, digits and "_" that do not start with a digit';
      this.#report(
        'export-changed',
        `${why}; the ${what} "${item.wanted}" is written as "${valid}"${note}`,
        item.place,
      );
    }
    let name = valid;
    let reason: string | undefined;
    for (let number = 2; ; number++) {
      const full = join(scope, name);
      const problem = this.#symbols.has(full)
        ? `"${full}" is ${this.#implicit.get(full) ?? 'already defined'}`
        : conflict(name);
      if (problem === undefined) break;
      reason ??= problem;
      name = `${valid}_${number}`;
    }
    if (reason !== undefined && item.given) {
      this.#report(
        'export-changed',
        `${reason}, so the ${what} "${item.wanted}" is written as "${name}"`,
        item.place,
      );
    }
    item.name = name;
    this.#symbols.set(join(scope, name), kind);
  }

  // Dependencies.

  /** The imports of each file, without cycles: a reference that would close one is undone. */
  #dependencies(): void {
    const files = [...this.#files.values()].sort((a, b) => compare(a.path, b.path));
    const byPath = new Map(files.map((file) => [file.path, file]));
    for (const file of files) this.#declaredImports(file);
    const dependencies = new Map<File, Dependency[]>();
    for (const file of files) {
      dependencies.set(file, this.#walk(file, byPath).dependencies);
    }
    const state = new Map<File, 'active' | 'done'>();
    const visit = (file: File): void => {
      state.set(file, 'active');
      const list = [...(dependencies.get(file) ?? [])].sort((a, b) =>
        compare(a.target.path, b.target.path),
      );
      for (const dependency of list) {
        const target = state.get(dependency.target);
        if (target === 'active') dependency.undo();
        else if (target === undefined) visit(dependency.target);
      }
      state.set(file, 'done');
    };
    for (const file of files) if (!state.has(file)) visit(file);
    for (const file of files) file.imports = this.#walk(file, byPath).imports;
  }

  /** Leaves out the imports that a file declares of itself, and those it declares again. */
  #declaredImports(file: File): void {
    const seen = new Set<string>();
    for (const declared of file.declared) {
      let why: string | undefined;
      if (declared.path === file.path) why = 'a file cannot import itself';
      else if (seen.has(declared.path)) why = 'a file cannot import another twice';
      seen.add(declared.path);
      if (why === undefined) continue;
      declared.dropped = true;
      this.#report(
        'export-ignored-member',
        `${why}, so the import of "${declared.path}" in "${file.path}" is left out`,
        declared.place,
      );
    }
  }

  /**
   * What a file depends on: the files of the types its fields and methods refer to, of the
   * custom options it uses that the model declares, and the files it imports.
   */
  #walk(
    file: File,
    byPath: ReadonlyMap<string, File>,
  ): { dependencies: Dependency[]; imports: Map<string, string | undefined> } {
    const dependencies: Dependency[] = [];
    const imports = new Map<string, string | undefined>();
    const add = (target: File, undo: () => void): void => {
      if (target === file) return;
      dependencies.push({ target, undo });
      imports.set(target.path, imports.get(target.path));
    };
    const typeRef = (
      ref: TypeRef,
      set: (ref: TypeRef) => void,
      place: Place,
      what: string,
    ): void => {
      if (ref.kind === 'scalar') return;
      const undo = (): void => {
        set(ANY);
        this.#report(
          'export-left-out',
          `protobuf files cannot import each other, so the ${what} refers to google.protobuf.Any instead`,
          place,
        );
      };
      if (ref.kind === 'definition') {
        add(fileOf(ref.definition), undo);
        return;
      }
      if (ref.file === undefined) return;
      const target = byPath.get(ref.file);
      if (target !== undefined) add(target, undo);
      else if (ref.file !== file.path) imports.set(ref.file, imports.get(ref.file));
    };
    const options = (list: Option[], scope: string): void => {
      for (const option of list) {
        if (option.dropped || !option.name.startsWith('(')) continue;
        const extension = /^\(([^)]*)\)/.exec(option.name)?.[1] ?? '';
        const resolved = this.#lookup(extension, scope, false);
        if (resolved !== undefined && this.#leftOut.has(resolved)) {
          option.dropped = true;
          this.#report(
            'export-left-out',
            `the extension of the option "${option.name}" is left out, so the option is too`,
            option.place,
          );
          continue;
        }
        const target = resolved === undefined ? undefined : this.#extensions.get(resolved);
        if (target === undefined) continue;
        add(target, () => {
          option.dropped = true;
          this.#report(
            'export-left-out',
            `protobuf files cannot import each other, so the option "${option.name}" is left out`,
            option.place,
          );
        });
      }
    };
    const field = (owner: string, item: Field): void => {
      const full = join(owner, item.name);
      typeRef(item.type, (ref) => (item.type = ref), item.place, `field "${item.wanted}"`);
      options(item.options, full);
    };
    const extend = (scope: string, item: Extend): void => {
      const descriptor = wellKnownFile(item.extendee);
      if (descriptor !== undefined) imports.set(descriptor, imports.get(descriptor));
      for (const extension of item.fields) field(scope, extension);
    };
    const definition = (item: Definition): void => {
      options(item.options, item.fullName);
      if (item.kind === 'enum') {
        const scope = item.scope.kind === 'file' ? (item.scope.package ?? '') : item.scope.fullName;
        for (const value of item.values) options(value.options, join(scope, value.name));
        return;
      }
      for (const member of item.members) {
        if (member.kind === 'field') field(item.fullName, member);
        else {
          options(member.options, join(item.fullName, member.name));
          for (const variant of member.fields) field(item.fullName, variant);
        }
      }
      for (const nested of item.nested) definition(nested);
      for (const entry of item.extends) extend(item.fullName, entry);
    };
    const prefix = file.package ?? '';
    // protoc looks up the names of file options from inside the package.
    options(file.options, join(prefix, 'dummy'));
    for (const item of file.nested) definition(item);
    for (const entry of file.extends) extend(prefix, entry);
    for (const service of file.services) {
      options(service.options, service.fullName);
      for (const method of service.methods) {
        const full = join(service.fullName, method.name);
        typeRef(
          method.input,
          (ref) => (method.input = ref),
          method.place,
          `input of "${method.wanted}"`,
        );
        typeRef(
          method.output,
          (ref) => (method.output = ref),
          method.place,
          `output of "${method.wanted}"`,
        );
        options(method.options, full);
      }
    }
    for (const declared of file.declared) {
      if (declared.dropped) continue;
      const target = byPath.get(declared.path);
      if (target !== undefined && target !== file) {
        add(target, () => {
          declared.dropped = true;
          this.#report(
            'export-left-out',
            `protobuf files cannot import each other, so the import of "${declared.path}" is left out`,
            declared.place,
          );
        });
      }
      if (!declared.dropped) imports.set(declared.path, declared.modifier);
    }
    return { dependencies, imports };
  }

  /**
   * The full name that protoc resolves a name to, from the scope of `relativeTo`: the first part
   * of the name is looked up from the innermost scope outward, and the rest inside what it finds.
   */
  #lookup(name: string, relativeTo: string, typesOnly: boolean): string | undefined {
    if (name.startsWith('.')) return this.#symbols.has(name.slice(1)) ? name.slice(1) : undefined;
    const dot = name.indexOf('.');
    const first = dot < 0 ? name : name.slice(0, dot);
    let scope = relativeTo;
    for (;;) {
      const cut = scope.lastIndexOf('.');
      if (cut < 0) return this.#symbols.has(name) ? name : undefined;
      scope = scope.slice(0, cut);
      const candidate = `${scope}.${first}`;
      const kind = this.#symbols.get(candidate);
      if (kind === undefined) continue;
      if (dot >= 0) {
        if (!AGGREGATES.has(kind)) continue;
        const full = `${scope}.${name}`;
        return this.#symbols.has(full) ? full : undefined;
      }
      if (!typesOnly || TYPES.has(kind)) return candidate;
    }
  }

  // Rendering.

  /**
   * How a type is named from inside `from`, the full name of a field or a method: the shortest
   * name that protoc resolves to it. protoc skips symbols that are not types only for fields.
   */
  #typeName(ref: TypeRef, from: string, fromPackage: string, typesOnly: boolean): string {
    if (ref.kind === 'scalar') return ref.name;
    if (ref.kind === 'external') {
      if (!ref.wellKnown) return ref.name;
      const resolves = this.#lookup(ref.name, from, typesOnly) === ref.name;
      return resolves && !KEYWORDS.has(ref.name.split('.')[0]!) ? ref.name : `.${ref.name}`;
    }
    const target = ref.definition.fullName;
    const targetPackage = fileOf(ref.definition).package ?? '';
    const inner = targetPackage === '' ? target : target.slice(targetPackage.length + 1);
    const candidates: string[] = [];
    if (fromPackage === targetPackage) {
      const parts = inner.split('.');
      for (let index = parts.length - 1; index >= 1; index--) {
        const scope = join(targetPackage, parts.slice(0, index).join('.'));
        if (from.startsWith(`${scope}.`)) candidates.push(parts.slice(index).join('.'));
      }
      candidates.push(inner);
    }
    candidates.push(target);
    for (const candidate of candidates) {
      if (KEYWORDS.has(candidate.split('.')[0]!)) continue;
      if (this.#lookup(candidate, from, typesOnly) === target) return candidate;
    }
    return `.${target}`;
  }

  #render(file: File): string {
    const lines: string[] = ['syntax = "proto3";'];
    const prefix = file.package ?? '';
    if (file.package !== undefined) lines.push('', `package ${file.package};`);
    const imports = [...file.imports].sort(([a], [b]) => compare(a, b));
    if (imports.length > 0) {
      lines.push('');
      for (const [path, modifier] of imports) {
        lines.push(`import ${modifier === undefined ? '' : `${modifier} `}${quote(path)};`);
      }
    }
    const options = file.options.filter((option) => !option.dropped);
    if (options.length > 0) {
      lines.push('');
      for (const option of options) lines.push(`option ${option.name} = ${option.value};`);
    }
    const blocks: string[][] = [];
    for (const service of [...file.services].sort((a, b) => compare(a.name, b.name))) {
      blocks.push(this.#service(service, prefix));
    }
    for (const definition of [...file.nested].sort((a, b) => compare(a.name, b.name))) {
      blocks.push(this.#definition(definition, prefix));
    }
    for (const extend of file.extends) blocks.push(this.#extend(extend, prefix, prefix));
    for (const block of blocks) lines.push('', ...block);
    return `${lines.join('\n')}\n`;
  }

  #comment(text: string | undefined): string[] {
    if (text === undefined) return [];
    return text.split('\n').map((line) => (line.trimEnd() === '' ? '//' : `// ${line.trimEnd()}`));
  }

  /** A body in braces: its groups of lines, with an empty line between groups. */
  #body(head: string, groups: string[][]): string[] {
    const present = groups.filter((group) => group.length > 0);
    if (present.length === 0) return [`${head} {}`];
    const lines = [`${head} {`];
    present.forEach((group, index) => {
      if (index > 0) lines.push('');
      lines.push(...group.map((line) => (line === '' ? '' : `${INDENT}${line}`)));
    });
    lines.push('}');
    return lines;
  }

  #optionLines(options: Option[]): string[] {
    return options
      .filter((option) => !option.dropped)
      .map((option) => `option ${option.name} = ${option.value};`);
  }

  #reservedLines(reserved: Reserved): string[] {
    const lines: string[] = [];
    if (reserved.ranges.length > 0) {
      lines.push(`reserved ${reserved.ranges.map((range) => range.text).join(', ')};`);
    }
    if (reserved.names.length > 0) {
      lines.push(`reserved ${reserved.names.map(quote).join(', ')};`);
    }
    return lines;
  }

  #definition(definition: Definition, fromPackage: string): string[] {
    const head = [...this.#comment(definition.comment)];
    if (definition.kind === 'enum') {
      const values = definition.values.flatMap((value) => [
        ...this.#comment(value.comment),
        `${value.name} = ${value.number}${this.#bracketed([], value.options)};`,
      ]);
      return [
        ...head,
        ...this.#body(`enum ${definition.name}`, [
          this.#optionLines(definition.options),
          this.#reservedLines(definition.reserved),
          values,
        ]),
      ];
    }
    const members = definition.members.flatMap((member) => {
      if (member.kind === 'field')
        return this.#fieldLines(member, definition.fullName, fromPackage);
      return [
        ...this.#comment(member.comment),
        ...this.#body(`oneof ${member.name}`, [
          this.#optionLines(member.options),
          member.fields.flatMap((field) =>
            this.#fieldLines(field, definition.fullName, fromPackage),
          ),
        ]),
      ];
    });
    const nested = definition.nested.map((item) => this.#definition(item, fromPackage));
    const extend = definition.extends.map((item) =>
      this.#extend(item, definition.fullName, fromPackage),
    );
    const groups = [
      this.#optionLines(definition.options),
      this.#reservedLines(definition.reserved),
      members,
      ...nested,
      ...extend,
    ];
    return [...head, ...this.#body(`message ${definition.name}`, groups)];
  }

  #fieldLines(field: Field, scope: string, fromPackage: string): string[] {
    const from = join(scope, field.name);
    const type = this.#typeName(field.type, from, fromPackage, true);
    const written = field.key === undefined ? type : `map<${field.key}, ${type}>`;
    const label = field.label === undefined ? '' : `${field.label} `;
    const extra = field.jsonName === undefined ? [] : [`json_name = ${quote(field.jsonName)}`];
    return [
      ...this.#comment(field.comment),
      `${label}${written} ${field.name} = ${field.number}${this.#bracketed(extra, field.options)};`,
    ];
  }

  #bracketed(extra: string[], options: Option[]): string {
    const all = [
      ...extra,
      ...options
        .filter((option) => !option.dropped)
        .map((option) => `${option.name} = ${option.value}`),
    ];
    return all.length === 0 ? '' : ` [${all.join(', ')}]`;
  }

  #extend(extend: Extend, scope: string, fromPackage: string): string[] {
    return this.#body(`extend ${extend.extendee}`, [
      extend.fields.flatMap((field) => this.#fieldLines(field, scope, fromPackage)),
    ]);
  }

  #service(service: Service, fromPackage: string): string[] {
    const methods = service.methods.flatMap((method) => {
      const from = join(service.fullName, method.name);
      const input = this.#typeName(method.input, from, fromPackage, false);
      const output = this.#typeName(method.output, from, fromPackage, false);
      const head = `rpc ${method.name}(${method.clientStreaming ? 'stream ' : ''}${input}) returns (${method.serverStreaming ? 'stream ' : ''}${output})`;
      const options = this.#optionLines(method.options);
      return [
        ...this.#comment(method.comment),
        ...(options.length === 0 ? [`${head};`] : this.#body(head, [options])),
      ];
    });
    return [
      ...this.#comment(service.comment),
      ...this.#body(`service ${service.name}`, [this.#optionLines(service.options), methods]),
    ];
  }
}
