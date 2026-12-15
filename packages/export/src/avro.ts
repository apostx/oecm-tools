// Apache Avro: a schema (.avsc) for each type and each message of the model, and a protocol
// (.avpr) for each interface with Avro requests. Types become records, enums and fixed, or the
// schema of their expression where they are used. spec/formats/avro.md has the coverage matrix.

import { isDeepStrictEqual } from 'node:util';
import {
  formatPointer,
  kindOf,
  parsePointer,
  pascalCase,
  type Diagnostic,
  type DiagnosticCode,
  type ModelResult,
} from '@oecm/core';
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

const BLOCK = 'avro';

/** The members of the Avro block of entities, by entity type. */
const BLOCK_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  type: ['type', 'logicalType', 'size', 'aliases', 'default', 'properties'],
  interface: ['protocol', 'properties'],
  operation: ['oneWay', 'properties'],
};

const PRIMITIVES = [
  'null',
  'boolean',
  'int',
  'long',
  'float',
  'double',
  'bytes',
  'string',
] as const;
type Primitive = (typeof PRIMITIVES)[number];
type Underlying = Primitive | 'fixed';

/** The namespace of the types without one that definitions in a namespace refer to. */
const FALLBACK_NAMESPACE = 'oecm';

/** The Avro types of the scalars of the model. */
const SCALARS: Readonly<Record<string, Primitive>> = {
  boolean: 'boolean',
  string: 'string',
  bytes: 'bytes',
  integer: 'long',
  int8: 'int',
  int16: 'int',
  int32: 'int',
  int64: 'long',
  uint8: 'int',
  uint16: 'int',
  uint32: 'long',
  uint64: 'long',
  number: 'double',
  float32: 'float',
  float64: 'double',
  decimal: 'bytes',
  date: 'int',
  time: 'string',
  'date-time': 'long',
  duration: 'string',
  uuid: 'string',
  null: 'null',
};

interface Logical {
  readonly name: string;
  readonly precision?: number;
  readonly scale?: number;
}

const isLong = (type: Underlying): boolean => type === 'long';

/** The types that the logical types of the specification annotate, and how to say so. */
const LOGICAL_TYPES: Readonly<
  Record<
    string,
    { readonly fits: (type: Underlying, size?: number) => boolean; readonly on: string }
  >
> = {
  decimal: { fits: (type) => type === 'bytes' || type === 'fixed', on: 'bytes and fixed' },
  'big-decimal': { fits: (type) => type === 'bytes', on: 'bytes' },
  uuid: {
    fits: (type, size) => type === 'string' || (type === 'fixed' && size === 16),
    on: 'string and fixed of 16 bytes',
  },
  date: { fits: (type) => type === 'int', on: 'int' },
  'time-millis': { fits: (type) => type === 'int', on: 'int' },
  'time-micros': { fits: isLong, on: 'long' },
  'timestamp-millis': { fits: isLong, on: 'long' },
  'timestamp-micros': { fits: isLong, on: 'long' },
  'timestamp-nanos': { fits: isLong, on: 'long' },
  'local-timestamp-millis': { fits: isLong, on: 'long' },
  'local-timestamp-micros': { fits: isLong, on: 'long' },
  'local-timestamp-nanos': { fits: isLong, on: 'long' },
  duration: { fits: (type, size) => type === 'fixed' && size === 12, on: 'fixed of 12 bytes' },
};

/** The units of the logical types of times, per second. */
const UNITS: Readonly<Record<string, bigint>> = {
  'time-millis': 1000n,
  'time-micros': 1000000n,
  'timestamp-millis': 1000n,
  'timestamp-micros': 1000000n,
  'timestamp-nanos': 1000000000n,
  'local-timestamp-millis': 1000n,
  'local-timestamp-micros': 1000000n,
  'local-timestamp-nanos': 1000000000n,
};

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

/** An attribute that the specification does not define, of a schema, a field or a protocol. */
interface Prop {
  readonly name: string;
  readonly value: unknown;
}

/** Something that gets a name. */
interface Named {
  /** The name the model gives or the exporter makes. */
  readonly wanted: string;
  /** The name it is written with. */
  name: string;
  /** Whether the model gives the name, so that a change of it is reported. */
  readonly given: boolean;
  readonly place: Place;
}

interface EnumSymbol extends Named {
  /** The value of the enum value in the JSON of the model. */
  readonly json: unknown;
}

/** A record, an error, an enum or a fixed: a schema with a name. */
interface Definition extends Named {
  readonly kind: 'record' | 'error' | 'enum' | 'fixed';
  namespace: string | undefined;
  readonly doc: string | undefined;
  aliases: string[];
  readonly aliasesPlace: Place | undefined;
  readonly props: readonly Prop[];
  /** When the definition gets its name: types, then messages, then the definitions made. */
  readonly rank: number;
  readonly sequence: number;
  readonly what: string;
  readonly fields: Field[];
  /** A record made for a variant, whose field `value` holds the variant's value. */
  readonly wrapper: boolean;
  readonly symbols: EnumSymbol[];
  symbolDefault: EnumSymbol | undefined;
  size: number;
  logical: Logical | undefined;
  /** The scalar of the model that a fixed holds, for its values. */
  scalar: string | undefined;
}

type Schema =
  | {
      readonly kind: 'primitive';
      readonly type: Primitive;
      readonly logical: Logical | undefined;
      /** The scalar of the model that the value is, for its values. */
      readonly scalar: string | undefined;
      /** Whether the string holds the JSON text of a value of any kind. */
      readonly json: boolean;
      readonly props: Prop[];
    }
  | { readonly kind: 'array'; readonly items: Schema; readonly props: Prop[] }
  | { readonly kind: 'map'; readonly values: Schema; readonly props: Prop[] }
  | { readonly kind: 'union'; readonly branches: Schema[] }
  | { readonly kind: 'named'; readonly definition: Definition };

type PrimitiveSchema = Extract<Schema, { kind: 'primitive' }>;
type Union = Extract<Schema, { kind: 'union' }>;

/** A field of a record or an error, or a parameter of a request. */
interface Field extends Named {
  readonly type: Schema;
  readonly doc: string | undefined;
  /** The default of the model. */
  readonly modelDefault: { readonly value: unknown; readonly place: Place } | undefined;
  /** Whether the field may be absent: it allows null, which is its default. */
  readonly optional: boolean;
  readonly order: string | undefined;
  aliases: string[];
  /** The place of the field's Avro block, for a field of the model. */
  readonly block: Place | undefined;
  readonly props: readonly Prop[];
  /** The default as Avro writes it, once the names are given. */
  default: { readonly value: AvroJson } | undefined;
  defaulted: boolean;
  readonly what: string;
}

interface Message extends Named {
  readonly doc: string | undefined;
  readonly request: Field[];
  readonly response: Schema;
  readonly errors: Definition[];
  readonly oneWay: boolean;
  readonly props: readonly Prop[];
}

interface Protocol extends Named {
  readonly namespace: string | undefined;
  readonly doc: string | undefined;
  readonly props: readonly Prop[];
  readonly messages: Message[];
}

/** A schema file of a type, or of the payload or the key of a message. */
interface SchemaFile {
  readonly root: Schema;
  /** The definition that the file is of, which names it. */
  readonly definition: Definition | undefined;
  /** Else the namespace and the name of the file. */
  readonly namespace: string | undefined;
  readonly name: string;
  /** The message whose payload the file is of. */
  readonly payloadOf?: string;
}

/** How the model has a type written. */
type Form = 'record' | 'enum' | 'fixed' | 'expression' | 'json';

/** A variant without a name, which the names of the definitions made for it are made from. */
interface Unnamed {
  readonly place: Place;
  readonly index: number;
  readonly hint: string;
}

interface Context {
  /** The namespace of the definitions made where the value is. */
  readonly ns: string | undefined;
  /** Whether the value is that of a field or a parameter, which has its description. */
  readonly inField: boolean;
  readonly unnamed?: Unnamed;
  /** For the payload and the key of a message: how the definition made for it is named. */
  readonly root?: {
    readonly given: boolean;
    readonly rank: number;
    readonly doc: string | undefined;
  };
}

type AvroJson =
  null | boolean | number | bigint | string | AvroJson[] | { [key: string]: AvroJson };

const INVALID = Symbol('invalid');
type Converted = AvroJson | typeof INVALID;

export const avro: Exporter = {
  id: 'avro',
  name: 'Apache Avro',
  target: 'Apache Avro 1.12',
  export(result) {
    const view = new View(result);
    view.checkBlocks(BLOCK, 'Avro', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
    const files = new AvroExport(view).build();
    return { files, diagnostics: uniqueDiagnostics(view.diagnostics) };
  },
};

/**
 * The Avro schemas of the payloads of some messages, as the Avro export writes them, by message,
 * such as for the Multi Format Schema Objects of AsyncAPI, with what the export reports about
 * those messages and the types they refer to, `related`.
 */
export function avroPayloads(
  result: ModelResult,
  messages: ReadonlySet<string>,
  related: ReadonlySet<string>,
): { schemas: Map<string, unknown>; diagnostics: Diagnostic[] } {
  const view = new View(result);
  view.checkBlocks(BLOCK, 'Avro', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
  const schemas = new AvroExport(view, messages).payloads();
  const owners = new Map([...result.entities.values()].map((entity) => [entity.path, entity.id]));
  // A diagnostic about an entity is kept for the related ones; one about a model, such as its
  // namespace, is about the names of what was written.
  const kept = view.diagnostics.filter((diagnostic) => {
    if (diagnostic.path === undefined) return true;
    const tokens = parsePointer(diagnostic.path);
    for (let length = tokens.length; length > 0; length--) {
      const owner = owners.get(formatPointer(tokens.slice(0, length)));
      if (owner !== undefined) return related.has(owner);
    }
    return true;
  });
  return { schemas, diagnostics: uniqueDiagnostics(kept) };
}

/** The Avro block of an entity, a type expression or a field. */
function blockOf(value: Json | undefined): Json {
  return record(record(value?.['formats'])?.[BLOCK]) ?? {};
}

/** The text of a doc: the parts that are given, with an empty line between them. */
function comment(...parts: unknown[]): string | undefined {
  const present = parts
    .map((part) => text(part)?.replace(/\r\n?/g, '\n').replace(/\s+$/, ''))
    .filter((part): part is string => part !== undefined && part !== '');
  return present.length > 0 ? present.join('\n\n') : undefined;
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A name of letters, digits and "_" that does not start with a digit. */
function avroName(name: string): string {
  const replaced = name.replace(/[^A-Za-z0-9_]/g, '_');
  if (replaced === '') return '_';
  return /^[0-9]/.test(replaced) ? `_${replaced}` : replaced;
}

function propsOf(value: unknown): Prop[] {
  return Object.entries(record(value) ?? {}).map(([name, item]) => ({ name, value: item }));
}

function primitive(type: Primitive, scalar?: string, logical?: Logical): PrimitiveSchema {
  return { kind: 'primitive', type, logical, scalar, json: false, props: [] };
}

/** A string that holds the JSON text of a value. */
function jsonText(props: Prop[] = []): PrimitiveSchema {
  return {
    kind: 'primitive',
    type: 'string',
    logical: undefined,
    scalar: undefined,
    json: true,
    props,
  };
}

function named(definition: Definition): Schema {
  return { kind: 'named', definition };
}

function isNull(schema: Schema): boolean {
  return schema.kind === 'primitive' && schema.type === 'null';
}

/** The schema that also allows null: null comes first. */
function withNull(schema: Schema): Schema {
  if (isNull(schema)) return schema;
  if (schema.kind === 'union') {
    return schema.branches.some(isNull)
      ? schema
      : { kind: 'union', branches: [primitive('null'), ...schema.branches] };
  }
  return { kind: 'union', branches: [primitive('null'), schema] };
}

/** Whether two branches of a union have the same Avro type, which a union may have once. */
function sameBranch(a: Schema, b: Schema): boolean {
  if (a.kind === 'named' || b.kind === 'named') {
    return a.kind === 'named' && b.kind === 'named' && a.definition === b.definition;
  }
  if (a.kind === 'primitive' || b.kind === 'primitive') {
    return a.kind === 'primitive' && b.kind === 'primitive' && a.type === b.type;
  }
  return a.kind === b.kind;
}

/** The greatest number of digits that a fixed of a size holds as a decimal. */
function decimalDigits(size: number): number {
  return (2n ** BigInt(8 * size - 1) - 1n).toString().length - 1;
}

// Values of the model as Avro writes them.

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:[Zz]|[+-]\d{2}:\d{2})?$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/;
const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const DURATION =
  /^P(?!$)(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.(\d{1,3}))?S)?)?$/;

const INT_MIN = -(2n ** 31n);
const INT_MAX = 2n ** 31n - 1n;
const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n - 1n;
const UINT32_MAX = 4294967295;
const FLOAT_MAX = 3.4028234663852886e38;

/** Days from 1970-01-01 to a date of the proleptic Gregorian calendar. */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function validDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day <= days;
}

/** The fraction of a second in a unit, or undefined when the unit cannot hold its digits. */
function fraction(digits: string | undefined, unit: bigint): bigint | undefined {
  if (digits === undefined) return 0n;
  const places = unit.toString().length - 1;
  if (/[1-9]/.test(digits.slice(places))) return undefined;
  return BigInt(digits.slice(0, places).padEnd(places, '0'));
}

function seconds(hour: number, minute: number, second: number): number | undefined {
  return hour > 23 || minute > 59 || second > 59 ? undefined : (hour * 60 + minute) * 60 + second;
}

/** A time of day, as written, in a unit. */
function timeOfDay(value: unknown, unit: bigint): bigint | undefined {
  const match = typeof value === 'string' ? TIME.exec(value) : null;
  if (!match) return undefined;
  const total = seconds(Number(match[1]), Number(match[2]), Number(match[3]));
  const part = fraction(match[4], unit);
  return total === undefined || part === undefined ? undefined : BigInt(total) * unit + part;
}

/** An instant from 1970 in a unit; with `local`, the time as written, without its offset. */
function timestamp(value: unknown, unit: bigint, local: boolean): bigint | undefined {
  const match = typeof value === 'string' ? DATE_TIME.exec(value) : null;
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const total = seconds(Number(match[4]), Number(match[5]), Number(match[6]));
  const part = fraction(match[7], unit);
  if (!validDate(year, month, day) || total === undefined || part === undefined) return undefined;
  let offset = 0;
  if (match[8] === undefined && !local) {
    const sign = match[9] === '-' ? -1 : 1;
    offset = sign * (Number(match[10]) * 3600 + Number(match[11]) * 60);
  }
  const epoch = BigInt(daysFromCivil(year, month, day)) * 86400n + BigInt(total - offset);
  return epoch * unit + part;
}

function dateDays(value: unknown): number | undefined {
  const match = typeof value === 'string' ? DATE.exec(value) : null;
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return validDate(year, month, day) ? daysFromCivil(year, month, day) : undefined;
}

/** The digits and the exponent of a decimal number: the value is digits × 10^exponent. */
function decimalParts(value: unknown): { digits: bigint; exponent: number } | undefined {
  const written =
    typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : typeof value === 'string'
        ? value
        : undefined;
  const match = written === undefined ? null : DECIMAL.exec(written);
  if (!match) return undefined;
  const fractionDigits = match[3] ?? '';
  const digits = BigInt(`${match[2]}${fractionDigits}`) * (match[1] === '-' ? -1n : 1n);
  return { digits, exponent: Number(match[4] ?? 0) - fractionDigits.length };
}

/** The unscaled value of a decimal at a scale, if it has no more digits after the point. */
function unscaled(value: unknown, scale: number): bigint | undefined {
  const parts = decimalParts(value);
  if (parts === undefined) return undefined;
  const shift = parts.exponent + scale;
  if (shift >= 0) return parts.digits * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  return parts.digits % divisor === 0n ? parts.digits / divisor : undefined;
}

/** Whether an unscaled decimal has more digits than a precision allows. */
function tooPrecise(number: bigint, precision: number | undefined): boolean {
  return precision !== undefined && (number < 0n ? -number : number).toString().length > precision;
}

/** The two's-complement bytes of an integer, big-endian: the fewest, or as many as `size`. */
function twosComplement(value: bigint, size?: number): number[] | undefined {
  const bytes: number[] = [];
  let rest = value;
  for (;;) {
    bytes.unshift(Number(rest & 0xffn));
    rest >>= 8n;
    const top = (bytes[0] ?? 0) & 0x80;
    if ((rest === 0n && top === 0) || (rest === -1n && top !== 0)) break;
  }
  if (size === undefined) return bytes;
  if (bytes.length > size) return undefined;
  while (bytes.length < size) bytes.unshift(value < 0n ? 0xff : 0);
  return bytes;
}

/** An int in the zig-zag variable-length coding of Avro. */
function varint(value: number): number[] {
  let rest = value >= 0 ? value * 2 : -value * 2 - 1;
  const bytes: number[] = [];
  do {
    const low = rest % 128;
    rest = Math.floor(rest / 128);
    bytes.push(rest > 0 ? low | 0x80 : low);
  } while (rest > 0);
  return bytes;
}

/** Bytes as Avro writes them in JSON: a string of the code points 0 to 255. */
function byteString(bytes: readonly number[]): string {
  return String.fromCharCode(...bytes);
}

/** The bytes of a value: base64 for the bytes scalar, else the UTF-8 of a string. */
function bytesOf(value: unknown, scalar: string | undefined): number[] | undefined {
  if (typeof value !== 'string') return undefined;
  if (scalar !== 'bytes') return [...Buffer.from(value, 'utf8')];
  return BASE64.test(value) ? [...Buffer.from(value, 'base64')] : undefined;
}

function uint32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

/** An ISO 8601 duration as the months, days and milliseconds of the Avro duration. */
function durationBytes(value: unknown): number[] | undefined {
  const match = typeof value === 'string' ? DURATION.exec(value) : null;
  if (!match) return undefined;
  const number = (index: number): number => Number(match[index] ?? 0);
  const months = number(1) * 12 + number(2);
  const days = number(3) * 7 + number(4);
  const millis =
    ((number(5) * 60 + number(6)) * 60 + number(7)) * 1000 +
    Number((match[8] ?? '').padEnd(3, '0'));
  if ([months, days, millis].some((part) => part > UINT32_MAX)) return undefined;
  return [...uint32(months), ...uint32(days), ...uint32(millis)];
}

function uuidBytes(value: unknown): number[] | undefined {
  if (typeof value !== 'string' || !UUID.test(value)) return undefined;
  const hex = value.replaceAll('-', '');
  return Array.from({ length: 16 }, (_, index) =>
    parseInt(hex.slice(index * 2, index * 2 + 2), 16),
  );
}

// JSON text of the files.

const WIDTH = 100;

function isScalar(value: unknown): boolean {
  return value === null || typeof value !== 'object';
}

/**
 * A JSON string. The control characters from U+007F to U+009F are escaped too: bytes are
 * written as the characters of their values, and those of 0x7F to 0x9F would not show.
 */
function quote(text: string): string {
  return JSON.stringify(text).replace(
    /[\u007f-\u009f]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function scalarText(value: unknown): string {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return quote(value);
  return JSON.stringify(value) ?? 'null';
}

/**
 * JSON with two spaces of indentation: an array or an object of scalars is on one line if it
 * fits. `column` is where the value starts.
 */
function print(value: unknown, indent = '', column = indent.length): string {
  if (isScalar(value)) return scalarText(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every(isScalar)) {
      const line = `[${value.map(scalarText).join(', ')}]`;
      if (column + line.length < WIDTH) return line;
    }
    return `[\n${value.map((item) => inner + print(item, inner)).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return '{}';
  if (entries.every(([, item]) => isScalar(item))) {
    const members = entries.map(([key, item]) => `${quote(key)}: ${scalarText(item)}`);
    const line = `{${members.join(', ')}}`;
    if (column + line.length < WIDTH) return line;
  }
  const lines = entries.map(([key, item]) => {
    const head = `${inner}${quote(key)}: `;
    return head + print(item, inner, head.length);
  });
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

class AvroExport {
  readonly #view: View;
  readonly #forms = new Map<string, Form>();
  /** The definitions of types written as records, enums and fixed, by identifier. */
  readonly #types = new Map<string, Definition>();
  /** The definitions made for values, by where they are. */
  readonly #made = new Map<string, Definition>();
  readonly #definitions: Definition[] = [];
  readonly #files: SchemaFile[] = [];
  readonly #protocols: Protocol[] = [];
  readonly #namespaces = new Map<string, string>();
  readonly #unnamedReported = new Set<string>();
  /** The messages to write the payloads of, alone; all files when left out. */
  readonly #only: ReadonlySet<string> | undefined;

  constructor(view: View, only?: ReadonlySet<string>) {
    this.#view = view;
    this.#only = only;
  }

  /** The schemas of the payloads of the messages given to the constructor, by message. */
  payloads(): Map<string, unknown> {
    this.#checkTypes();
    for (const [id, message] of this.#view.all('messages')) {
      if (this.#only?.has(id)) this.#messageFiles(id, message, false);
    }
    this.#fallBack();
    this.#name();
    this.#checkAliases();
    this.#finish();
    const schemas = new Map<string, unknown>();
    for (const file of this.#files) {
      if (file.payloadOf !== undefined) {
        schemas.set(file.payloadOf, this.#schemaJson(file.root, new Set()));
      }
    }
    return schemas;
  }

  build(): ExportFile[] {
    this.#checkTypes();
    for (const [id] of this.#view.all('types')) {
      const root = this.#typeSchema(id);
      this.#files.push({
        root,
        definition: this.#types.get(id),
        namespace: this.#namespaceOf(id),
        name: this.#view.contractName(id),
      });
    }
    for (const [id, message] of this.#view.all('messages')) this.#messageFiles(id, message);
    this.#collectProtocols();
    this.#fallBack();
    this.#name();
    this.#checkAliases();
    this.#finish();
    return this.#render();
  }

  #report(code: DiagnosticCode, message: string, place: Place): void {
    this.#view.reportIn(code, message, place.id, place.tokens);
  }

  #local(id: string): string {
    return splitId(id).localId;
  }

  /** The namespace of an entity: its package, else its namespace as an Avro namespace. */
  #namespaceOf(id: string): string | undefined {
    const own = text(this.#view.get(id)?.['package']);
    if (own !== undefined) return own;
    const { namespace } = splitId(id);
    if (namespace === undefined) return undefined;
    const known = this.#namespaces.get(namespace);
    if (known !== undefined) return known;
    const written = namespace.split('.').map(avroName).join('.');
    this.#namespaces.set(namespace, written);
    if (written !== namespace) {
      // Reported where the model of the entity, or a model it is in, sets the namespace.
      const model = this.#view.path(id).slice(0, -2);
      this.#report(
        'export-changed',
        `Avro needs namespaces of names of letters, digits and "_" that do not start with a digit; the namespace "${namespace}" is written as "${written}"`,
        { id: undefined, tokens: [...model, 'namespace'] },
      );
    }
    return written;
  }

  // Types.

  /** How each type is written, and the members of type blocks that do not apply to it. */
  #checkTypes(): void {
    for (const [id, type] of this.#view.all('types')) {
      const override = text(this.#view.block(id, BLOCK)['type']);
      const kind = kindOf(type);
      let form: Form = 'expression';
      if (override === 'fixed') form = 'fixed';
      else if (override === undefined && kind === 'fields') form = 'record';
      else if (override === undefined && kind === 'enum') form = 'enum';
      this.#forms.set(id, form);
    }
    for (const [id] of this.#view.all('types')) {
      if (this.#forms.get(id) === 'expression' && this.#holdsItself(id)) {
        this.#forms.set(id, 'json');
        this.#report(
          'export-left-out',
          `Avro has no type for "${this.#local(id)}", whose value holds values of it without a record between; it is written as JSON text`,
          { id, tokens: [] },
        );
      }
    }
    for (const [id] of this.#view.all('types')) {
      const block = this.#view.block(id, BLOCK);
      const form = this.#forms.get(id);
      const local = this.#local(id);
      const leaveOut = (member: string, why: string): void => {
        if (block[member] === undefined) return;
        this.#report('export-ignored-member', `${why}; "${member}" of its block is left out`, {
          id,
          tokens: ['formats', BLOCK, member],
        });
      };
      if (form !== 'record' && form !== 'enum' && form !== 'fixed') {
        leaveOut(
          'aliases',
          `Avro gives aliases only to records, enums and fixed, and "${local}" is not written as one`,
        );
      }
      if (form !== 'enum') {
        leaveOut(
          'default',
          `Avro gives a default symbol only to enums, and "${local}" is not written as one`,
        );
      }
      if (form === 'record' || form === 'enum') {
        leaveOut(
          'logicalType',
          `Avro annotates only primitive types and fixed with logical types, and "${local}" is written as ${form === 'record' ? 'a record' : 'an enum'}`,
        );
      }
    }
  }

  /** Whether a type written as its expression holds values of it without a definition between. */
  #holdsItself(start: string): boolean {
    const visited = new Set<string>();
    const visit = (expression: Json): boolean => {
      if (text(blockOf(expression)['type']) !== undefined) return false;
      switch (kindOf(expression)) {
        case 'type': {
          const target = String(expression['type']);
          if (target === start) return true;
          if (this.#forms.get(target) !== 'expression' || visited.has(target)) return false;
          visited.add(target);
          return visit(this.#view.get(target) ?? {});
        }
        case 'list':
          return visit(record(expression['list']) ?? {});
        case 'map':
          return visit(record(expression['map']) ?? {});
        case 'union':
          return items(expression['union']).some((variant) => visit(record(variant) ?? {}));
        default:
          return false;
      }
    };
    return visit(this.#view.get(start) ?? {});
  }

  /** The schema of a value of a type. */
  #typeSchema(id: string): Schema {
    const form = this.#forms.get(id);
    const type = this.#view.get(id) ?? {};
    const place: Place = { id, tokens: [] };
    if (form === undefined) return jsonText();
    if (form === 'json') {
      const block = this.#view.block(id, BLOCK);
      const schema = jsonText(propsOf(block['properties']));
      const given = text(block['logicalType']);
      return given === undefined ? schema : this.#logicalOverride(schema, given, type, place);
    }
    if (form === 'expression') {
      return this.#value(type, place, this.#view.contractName(id), {
        ns: this.#namespaceOf(id),
        inField: false,
      });
    }
    const schema = named(this.#typeDefinition(id, form));
    return type['nullable'] === true ? withNull(schema) : schema;
  }

  #typeDefinition(id: string, form: 'record' | 'enum' | 'fixed'): Definition {
    const existing = this.#types.get(id);
    if (existing !== undefined) return existing;
    const type = this.#view.get(id) ?? {};
    const block = this.#view.block(id, BLOCK);
    const place: Place = { id, tokens: [] };
    const ns = this.#namespaceOf(id);
    const definition = this.#define(form, {
      wanted: this.#view.contractName(id),
      given: true,
      place,
      namespace: ns,
      doc: comment(type['title'], type['summary'], type['description']),
      rank: 1,
      props: propsOf(block['properties']),
      aliases: texts(block['aliases']),
      aliasesPlace: at(place, 'formats', BLOCK, 'aliases'),
    });
    this.#types.set(id, definition);
    this.#fill(definition, type, place, ns, block);
    return definition;
  }

  #define(
    kind: Definition['kind'],
    options: {
      readonly wanted: string;
      readonly given: boolean;
      readonly place: Place;
      readonly namespace: string | undefined;
      readonly doc: string | undefined;
      readonly rank: number;
      readonly props?: readonly Prop[];
      readonly aliases?: string[];
      readonly aliasesPlace?: Place;
      readonly wrapper?: boolean;
    },
  ): Definition {
    const definition: Definition = {
      kind,
      wanted: options.wanted,
      name: options.wanted,
      given: options.given,
      place: options.place,
      namespace: options.namespace,
      doc: options.doc,
      aliases: options.aliases ?? [],
      aliasesPlace: options.aliasesPlace,
      props: options.props ?? [],
      rank: options.rank,
      sequence: this.#definitions.length,
      what: options.rank === 1 ? 'type' : options.rank === 2 ? 'message' : kind,
      fields: [],
      wrapper: options.wrapper ?? false,
      symbols: [],
      symbolDefault: undefined,
      size: 0,
      logical: undefined,
      scalar: undefined,
    };
    this.#definitions.push(definition);
    return definition;
  }

  /** The fields, the symbols or the size of a definition, from its expression and block. */
  #fill(
    definition: Definition,
    expression: Json,
    place: Place,
    ns: string | undefined,
    block: Json,
  ): void {
    if (definition.kind === 'record' || definition.kind === 'error') {
      definition.fields.push(...this.#objectFields(expression, place, definition.wanted, ns));
    } else if (definition.kind === 'enum') {
      items(expression['enum']).forEach((item, index) => {
        const value = record(item) ?? {};
        const name = String(value['name']);
        definition.symbols.push({
          wanted: name,
          name,
          given: true,
          place: at(place, 'enum', index, 'name'),
          json: value['value'] !== undefined ? value['value'] : name,
        });
      });
      const symbol = text(block['default']);
      if (symbol !== undefined) {
        definition.symbolDefault = definition.symbols.find((item) => item.wanted === symbol);
        if (definition.symbolDefault === undefined) {
          this.#report(
            'export-ignored-member',
            `"${symbol}" is not a value of the enum "${definition.wanted}"; "default" of its block is left out`,
            at(place, 'formats', BLOCK, 'default'),
          );
        }
      }
    } else {
      const scalarExpression = this.#scalarExpression(expression);
      definition.size = Number(block['size']);
      definition.scalar = text(scalarExpression?.['scalar']);
      const given = text(block['logicalType']);
      definition.logical =
        given !== undefined
          ? this.#checkedLogical(given, 'fixed', definition.size, scalarExpression, place)
          : this.#modelLogical(scalarExpression, 'fixed', definition.size, place);
    }
  }

  /** The fields of an object: those of the types it extends, then its own. */
  #objectFields(
    expression: Json,
    place: Place,
    owner: string,
    ns: string | undefined,
    keep: (field: Json) => boolean = () => true,
  ): Field[] {
    const fields: Field[] = [];
    for (const base of texts(expression['extends'])) {
      const target = this.#view.get(base);
      if (target === undefined) continue;
      fields.push(
        ...this.#objectFields(
          target,
          { id: base, tokens: [] },
          this.#view.contractName(base),
          this.#namespaceOf(base),
          keep,
        ),
      );
    }
    items(expression['fields']).forEach((item, index) => {
      const field = record(item);
      if (field === undefined || !keep(field)) return;
      fields.push(this.#field(field, at(place, 'fields', index), owner, ns, 'field'));
    });
    return fields;
  }

  #field(field: Json, place: Place, owner: string, ns: string | undefined, what: string): Field {
    const name = String(field['name']);
    const block = blockOf(field);
    const hint = `${owner}${pascalCase(name)}`;
    const value = this.#value(field, place, hint, { ns, inField: true }, 'typeProperties');
    const modelDefault =
      field['default'] !== undefined
        ? { value: field['default'], place: at(place, 'default') }
        : undefined;
    const optional = field['required'] !== true && modelDefault === undefined;
    return {
      wanted: name,
      name,
      given: true,
      place: at(place, 'name'),
      type: optional ? withNull(value) : value,
      doc: comment(field['title'], field['description']),
      modelDefault,
      optional,
      order: text(block['order']),
      aliases: texts(block['aliases']),
      block: at(place, 'formats', BLOCK),
      props: propsOf(block['properties']),
      default: undefined,
      defaulted: false,
      what,
    };
  }

  /** A field or a parameter that the exporter makes, such as `value` of a wrapper. */
  #madeField(name: string, place: Place, type: Schema, what: string, doc?: string): Field {
    return {
      wanted: name,
      name,
      given: false,
      place,
      type,
      doc,
      modelDefault: undefined,
      optional: false,
      order: undefined,
      aliases: [],
      block: undefined,
      props: [],
      default: undefined,
      defaulted: false,
      what,
    };
  }

  // Values.

  /**
   * The schema of the value that an expression describes. `attributes` is the member of the
   * block with the attributes of the schema: `properties` of a field's block are the field's.
   */
  #value(
    expression: Json,
    place: Place,
    hint: string,
    context: Context,
    attributes: 'properties' | 'typeProperties' = 'properties',
  ): Schema {
    const block = blockOf(expression);
    const props = propsOf(block[attributes]);
    const override = text(block['type']);
    let schema: Schema;
    if (override === 'fixed') {
      schema = named(this.#madeDefinition('fixed', expression, place, hint, context, props));
    } else if (override !== undefined) {
      schema = this.#primitive(override as Primitive, expression, place);
    } else {
      schema = this.#kind(expression, place, hint, context, props);
      const given = text(block['logicalType']);
      if (given !== undefined) schema = this.#logicalOverride(schema, given, expression, place);
    }
    if (props.length > 0) {
      if (schema.kind === 'primitive' || schema.kind === 'array' || schema.kind === 'map') {
        schema.props.push(...props);
      } else if (schema.kind === 'union' || placeKey(schema.definition.place) !== placeKey(place)) {
        // A definition made here has them already.
        this.#report(
          'export-ignored-member',
          schema.kind === 'union'
            ? `Avro has no attributes of unions; "${attributes}" of the block is left out`
            : `Avro has no attributes of a reference to "${schema.definition.wanted}"; "${attributes}" of the block is left out`,
          at(place, 'formats', BLOCK, attributes),
        );
      }
    }
    return expression['nullable'] === true ? withNull(schema) : schema;
  }

  #kind(expression: Json, place: Place, hint: string, context: Context, props: Prop[]): Schema {
    const inner: Context = { ns: context.ns, inField: false, unnamed: context.unnamed };
    switch (kindOf(expression)) {
      case 'type':
        return this.#typeSchema(String(expression['type']));
      case 'scalar': {
        const scalar = String(expression['scalar']);
        const type = SCALARS[scalar] ?? 'string';
        return primitive(type, scalar, this.#modelLogical(expression, type, undefined, place));
      }
      case 'list':
        return {
          kind: 'array',
          items: this.#value(record(expression['list']) ?? {}, at(place, 'list'), hint, inner),
          props: [],
        };
      case 'map': {
        const keys = record(expression['keys']);
        if (keys !== undefined && !this.#stringKeys(keys)) {
          this.#report(
            'export-left-out',
            'Avro has only strings as keys of maps; the keys are written as strings',
            at(place, 'keys'),
          );
        }
        return {
          kind: 'map',
          values: this.#value(record(expression['map']) ?? {}, at(place, 'map'), hint, inner),
          props: [],
        };
      }
      case 'fields':
        return named(this.#madeDefinition('record', expression, place, hint, context, props));
      case 'enum':
        return named(this.#madeDefinition('enum', expression, place, hint, context, props));
      case 'union':
        return this.#union(expression, place, hint, inner);
      case 'const':
        return this.#constant(expression['const']);
      default:
        return jsonText();
    }
  }

  /** Whether the keys of a map are strings: of no kind, or of the string scalar. */
  #stringKeys(keys: Json): boolean {
    let current = keys;
    const seen = new Set<string>();
    while (kindOf(current) === 'type') {
      const target = String(current['type']);
      if (seen.has(target) || this.#forms.get(target) !== 'expression') return false;
      seen.add(target);
      current = this.#view.get(target) ?? {};
    }
    const kind = kindOf(current);
    return kind === undefined || (kind === 'scalar' && current['scalar'] === 'string');
  }

  /** A record, an enum or a fixed made for a value, named after where it is. */
  #madeDefinition(
    kind: 'record' | 'enum' | 'fixed',
    expression: Json,
    place: Place,
    hint: string,
    context: Context,
    props: Prop[],
  ): Definition {
    const key = placeKey(place);
    const existing = this.#made.get(key);
    if (existing !== undefined) return existing;
    const root = context.root;
    const definition = this.#define(kind, {
      wanted: hint,
      given: root?.given ?? false,
      place,
      namespace: context.ns,
      doc:
        root !== undefined
          ? root.doc
          : context.inField
            ? undefined
            : comment(expression['title'], expression['description']),
      rank: root?.rank ?? 3,
      props,
    });
    this.#made.set(key, definition);
    if (context.unnamed !== undefined) this.#unnamed(context.unnamed, definition);
    const block = kind === 'fixed' ? blockOf(expression) : {};
    this.#fill(definition, expression, place, context.ns, block);
    return definition;
  }

  /** Reports a variant without a name that the name of a definition is made from. */
  #unnamed(variant: Unnamed, definition: Definition): void {
    const key = placeKey(variant.place);
    if (this.#unnamedReported.has(key)) return;
    this.#unnamedReported.add(key);
    this.#report(
      'export-changed',
      `Avro needs a name for each variant of a union that it defines a type for; variant ${variant.index + 1} of "${variant.hint}" is written as "${definition.wanted}"`,
      variant.place,
    );
  }

  /** A primitive type that the block gives for a value. */
  #primitive(type: Primitive, expression: Json, place: Place): Schema {
    const scalarExpression = this.#scalarExpression(expression);
    const given = text(blockOf(expression)['logicalType']);
    const logical =
      given !== undefined
        ? this.#checkedLogical(given, type, undefined, scalarExpression, place)
        : this.#modelLogical(scalarExpression, type, undefined, place);
    return primitive(type, text(scalarExpression?.['scalar']), logical);
  }

  /** The logical type that a block gives a value written as the model has it. */
  #logicalOverride(schema: Schema, given: string, expression: Json, place: Place): Schema {
    if (schema.kind === 'primitive') {
      const logical = this.#checkedLogical(
        given,
        schema.type,
        undefined,
        this.#scalarExpression(expression),
        place,
      );
      return logical === undefined ? schema : { ...schema, logical };
    }
    this.#report(
      'export-ignored-member',
      schema.kind === 'named' && schema.definition.kind === 'fixed'
        ? `Avro annotates a fixed with a logical type where it defines it, not where it refers to "${schema.definition.wanted}"; "logicalType" of the block is left out`
        : 'Avro annotates only primitive types and fixed with logical types; "logicalType" of the block is left out',
      at(place, 'formats', BLOCK, 'logicalType'),
    );
    return schema;
  }

  /** The scalar expression that a value is, through types written as their expressions. */
  #scalarExpression(expression: Json): Json | undefined {
    let current = expression;
    const seen = new Set<string>();
    while (kindOf(current) === 'type') {
      const target = String(current['type']);
      if (seen.has(target) || this.#forms.get(target) !== 'expression') return undefined;
      seen.add(target);
      current = this.#view.get(target) ?? {};
    }
    return kindOf(current) === 'scalar' ? current : undefined;
  }

  /** A logical type that a block gives, if it annotates the type; else the model's. */
  #checkedLogical(
    given: string,
    type: Underlying,
    size: number | undefined,
    scalarExpression: Json | undefined,
    place: Place,
  ): Logical | undefined {
    const known = LOGICAL_TYPES[given];
    if (known === undefined) return { name: given };
    const blockPlace = at(place, 'formats', BLOCK, 'logicalType');
    if (!known.fits(type, size)) {
      this.#report(
        'export-ignored-member',
        `Avro annotates only ${known.on} with the logical type "${given}"; "logicalType" of the block is left out`,
        blockPlace,
      );
      return this.#modelLogical(scalarExpression, type, size, place);
    }
    if (given !== 'decimal') return { name: given };
    if (scalarExpression?.['scalar'] !== 'decimal' || scalarExpression['precision'] === undefined) {
      this.#report(
        'export-ignored-member',
        'Avro needs the precision of a decimal, and the value is not a decimal with one; "logicalType" of the block is left out',
        blockPlace,
      );
      return this.#modelLogical(scalarExpression, type, size, place);
    }
    return this.#decimal(scalarExpression, type, size, place);
  }

  /** The logical type of a scalar of the model written as a type, if it has one. */
  #modelLogical(
    scalarExpression: Json | undefined,
    type: Underlying,
    size: number | undefined,
    place: Place,
  ): Logical | undefined {
    switch (scalarExpression?.['scalar']) {
      case 'decimal':
        return this.#decimal(scalarExpression, type, size, place);
      case 'uuid':
        return type === 'string' || (type === 'fixed' && size === 16)
          ? { name: 'uuid' }
          : undefined;
      case 'date':
        return type === 'int' ? { name: 'date' } : undefined;
      case 'time':
        return type === 'int'
          ? { name: 'time-millis' }
          : type === 'long'
            ? { name: 'time-micros' }
            : undefined;
      case 'date-time':
        return type === 'long' ? { name: 'timestamp-micros' } : undefined;
      case 'duration':
        return type === 'fixed' && size === 12 ? { name: 'duration' } : undefined;
      default:
        return undefined;
    }
  }

  /** The logical type of a decimal: decimal with its precision, else big-decimal. */
  #decimal(
    expression: Json,
    type: Underlying,
    size: number | undefined,
    place: Place,
  ): Logical | undefined {
    if (type !== 'bytes' && type !== 'fixed') return undefined;
    const precision =
      typeof expression['precision'] === 'number' ? expression['precision'] : undefined;
    const scale = typeof expression['scale'] === 'number' ? expression['scale'] : 0;
    const decimal = (digits: number): Logical => ({
      name: 'decimal',
      precision: digits,
      ...(scale === 0 ? {} : { scale }),
    });
    if (precision !== undefined && scale > precision) {
      this.#report(
        'export-left-out',
        `Avro needs the scale of a decimal to be at most its precision, and the scale is ${scale} with a precision of ${precision}; ${type === 'bytes' ? 'the decimal is written as big-decimal' : 'the fixed has no logical type'}`,
        place,
      );
      return type === 'bytes' ? { name: 'big-decimal' } : undefined;
    }
    if (type === 'bytes') {
      return precision === undefined ? { name: 'big-decimal' } : decimal(precision);
    }
    const digits = decimalDigits(size ?? 0);
    if (precision === undefined || precision > digits) {
      this.#report(
        'export-left-out',
        precision === undefined
          ? 'Avro writes a decimal in a fixed only with its precision, which the value does not have; the fixed has no logical type'
          : `A fixed of ${size} bytes holds decimals of at most ${digits} digits, and the precision is ${precision}; the fixed has no logical type`,
        place,
      );
      return undefined;
    }
    return decimal(precision);
  }

  /** The schema of a constant: the type of its JSON value. */
  #constant(value: unknown): Schema {
    if (value === null) return primitive('null');
    if (typeof value === 'string') return primitive('string');
    if (typeof value === 'boolean') return primitive('boolean');
    if (typeof value === 'number') {
      return Number.isInteger(value) && Math.abs(value) < 2 ** 63
        ? primitive('long')
        : primitive('double');
    }
    return jsonText();
  }

  /**
   * A union of the variants' schemas: a variant that is a union adds its branches, and a variant
   * with a branch of an Avro type that the union has already is a record whose field `value`
   * holds it.
   */
  #union(expression: Json, place: Place, hint: string, context: Context): Schema {
    const branches: Schema[] = [];
    items(expression['union']).forEach((item, index) => {
      const variant = record(item) ?? {};
      const variantPlace = at(place, 'union', index);
      const label =
        text(variant['name']) ??
        (kindOf(variant) === 'type' ? this.#view.contractName(String(variant['type'])) : undefined);
      const wanted = `${hint}${pascalCase(label ?? `variant${index + 1}`)}`;
      const variantContext: Context = {
        ns: context.ns,
        inField: false,
        unnamed: label === undefined ? { place: variantPlace, index, hint } : context.unnamed,
      };
      const schema = this.#value(variant, variantPlace, wanted, variantContext);
      const added = (schema.kind === 'union' ? schema.branches : [schema]).filter(
        (branch) => !isNull(branch) || !branches.some(isNull),
      );
      if (added.some((branch) => branches.some((other) => sameBranch(other, branch)))) {
        branches.push(named(this.#wrapper(schema, variant, variantPlace, wanted, variantContext)));
      } else {
        branches.push(...added);
      }
    });
    return branches.length === 1 && branches[0] !== undefined
      ? branches[0]
      : { kind: 'union', branches };
  }

  /** A record that holds the value of a variant, which the union has a branch of its type for. */
  #wrapper(
    schema: Schema,
    variant: Json,
    place: Place,
    wanted: string,
    context: Context,
  ): Definition {
    const key = `${placeKey(place)}/value`;
    const existing = this.#made.get(key);
    if (existing !== undefined) return existing;
    const definition = this.#define('record', {
      wanted,
      given: false,
      place,
      namespace: context.ns,
      doc: comment(variant['title'], variant['description']),
      rank: 3,
      wrapper: true,
    });
    this.#made.set(key, definition);
    if (context.unnamed !== undefined) this.#unnamed(context.unnamed, definition);
    definition.fields.push(this.#madeField('value', place, schema, 'field'));
    return definition;
  }

  // Messages of the model.

  #messageFiles(id: string, message: Json, withKey = true): void {
    const ns = this.#namespaceOf(id);
    const name = this.#view.contractName(id);
    const payload = record(message['payload']);
    if (payload !== undefined) {
      const place: Place = { id, tokens: ['payload'] };
      const root = this.#value(payload, place, name, {
        ns,
        inField: false,
        root: {
          given: true,
          rank: 2,
          doc: comment(
            message['title'],
            message['summary'],
            message['description'],
            payload['title'],
            payload['description'],
          ),
        },
      });
      this.#files.push({
        root,
        definition: this.#made.get(placeKey(place)),
        namespace: ns,
        name,
        payloadOf: id,
      });
    }
    const key = record(message['key']);
    if (key !== undefined && withKey) {
      const place: Place = { id, tokens: ['key'] };
      const root = this.#value(key, place, `${name}Key`, {
        ns,
        inField: false,
        root: { given: false, rank: 3, doc: comment(key['title'], key['description']) },
      });
      this.#files.push({
        root,
        definition: this.#made.get(placeKey(place)),
        namespace: ns,
        name: `${name}Key`,
      });
    }
  }

  // Protocols.

  #collectProtocols(): void {
    const requests = new Map<string, Array<[string, Json]>>();
    for (const [id, operation] of this.#view.all('operations')) {
      const binding = record(record(operation['bindings'])?.[BLOCK]);
      const local = this.#local(id);
      if (binding === undefined) {
        const block = this.#view.block(id, BLOCK);
        for (const member of BLOCK_MEMBERS['operation'] ?? []) {
          if (block[member] === undefined) continue;
          this.#report(
            'export-ignored-member',
            `Avro has no message for "${local}", which has no Avro binding; "${member}" of its block is left out`,
            { id, tokens: ['formats', BLOCK, member] },
          );
        }
        continue;
      }
      if (operation['action'] === 'send') {
        this.#report(
          'export-left-out',
          `Avro protocols have no requests that the provider sends; "${local}" is left out`,
          { id, tokens: ['action'] },
        );
        continue;
      }
      const owner = String(operation['interface']);
      requests.set(owner, [...(requests.get(owner) ?? []), [id, operation]]);
    }
    for (const [id, value] of this.#view.all('interfaces')) {
      const operations = requests.get(id);
      const block = this.#view.block(id, BLOCK);
      if (operations === undefined) {
        for (const member of BLOCK_MEMBERS['interface'] ?? []) {
          if (block[member] === undefined) continue;
          this.#report(
            'export-ignored-member',
            `Avro has no protocol for "${this.#local(id)}", which has no Avro requests; "${member}" of its block is left out`,
            { id, tokens: ['formats', BLOCK, member] },
          );
        }
        continue;
      }
      const ns = this.#namespaceOf(id);
      const given = text(block['protocol']);
      const wanted = given ?? pascalCase(this.#local(id));
      this.#protocols.push({
        wanted,
        name: wanted,
        given: true,
        place: { id, tokens: given === undefined ? [] : ['formats', BLOCK, 'protocol'] },
        namespace: ns,
        doc: comment(value['name'], value['summary'], value['description']),
        props: propsOf(block['properties']),
        messages: operations.map(([operationId, operation]) =>
          this.#message(operationId, operation, ns),
        ),
      });
    }
  }

  #message(id: string, operation: Json, ns: string | undefined): Message {
    const place: Place = { id, tokens: [] };
    const local = this.#local(id);
    const name = this.#view.contractName(id);
    const hint = pascalCase(name);
    if (operation['streaming'] !== undefined) {
      this.#report(
        'export-left-out',
        `Avro protocols have no streams; "streaming" of "${local}" is left out`,
        at(place, 'streaming'),
      );
    }
    const request = this.#request(operation, place, hint, ns, local);
    const output = record(operation['output']);
    const response =
      output === undefined
        ? primitive('null')
        : this.#value(output, at(place, 'output'), `${hint}Response`, { ns, inField: false });
    const errors = items(operation['errors']).map((item, index) =>
      this.#error(record(item) ?? {}, at(place, 'errors', index), hint, ns, local),
    );
    const block = this.#view.block(id, BLOCK);
    let oneWay = block['oneWay'] === true;
    if (oneWay && (output !== undefined || errors.length > 0)) {
      this.#report(
        'export-ignored-member',
        `Avro has one-way messages only without a response and errors, and "${local}" has ${output === undefined ? 'errors' : 'an output'}; "oneWay" of its block is left out`,
        at(place, 'formats', BLOCK, 'oneWay'),
      );
      oneWay = false;
    }
    return {
      wanted: name,
      name,
      given: true,
      place,
      doc: comment(operation['title'], operation['summary'], operation['description']),
      request,
      response,
      errors,
      oneWay,
      props: propsOf(block['properties']),
    };
  }

  /**
   * The object whose fields a value has: the value's own, or those of a type written as a
   * record; none when the value is written otherwise.
   */
  #objectOf(
    expression: Json,
    place: Place,
    owner: string,
    ns: string | undefined,
  ): { expression: Json; place: Place; owner: string; ns: string | undefined } | undefined {
    if (blockOf(expression)['type'] !== undefined) return undefined;
    const kind = kindOf(expression);
    if (kind === 'fields') return { expression, place, owner, ns };
    if (kind !== 'type') return undefined;
    const target = String(expression['type']);
    if (this.#forms.get(target) !== 'record') return undefined;
    return {
      expression: this.#view.get(target) ?? {},
      place: { id: target, tokens: [] },
      owner: this.#view.contractName(target),
      ns: this.#namespaceOf(target),
    };
  }

  /** The parameters of a request: the fields of its input but the read-only ones, or `input`. */
  #request(
    operation: Json,
    place: Place,
    hint: string,
    ns: string | undefined,
    local: string,
  ): Field[] {
    const input = record(operation['input']);
    if (input === undefined) return [];
    const inputPlace = at(place, 'input');
    const object = this.#objectOf(input, inputPlace, `${hint}Input`, ns);
    if (object === undefined) {
      const parameter = this.#madeField(
        'input',
        inputPlace,
        this.#value(input, inputPlace, `${hint}Input`, { ns, inField: true }),
        'parameter',
        comment(input['title'], input['description']),
      );
      const value = input['default'];
      return [
        value === undefined
          ? parameter
          : { ...parameter, modelDefault: { value, place: at(inputPlace, 'default') } },
      ];
    }
    const block = blockOf(input);
    for (const member of ['logicalType', 'properties']) {
      if (block[member] === undefined) continue;
      this.#report(
        'export-ignored-member',
        `Avro writes the fields of the input of "${local}" as the parameters of its request; "${member}" of the block is left out`,
        at(inputPlace, 'formats', BLOCK, member),
      );
    }
    return this.#objectFields(
      object.expression,
      object.place,
      object.owner,
      object.ns,
      (field) => field['readOnly'] !== true,
    ).map((field) => {
      if (field.order === undefined) return field;
      this.#report(
        'export-ignored-member',
        `Avro orders the fields of records, not the parameters of requests; "order" of the block of "${field.wanted}" is left out of "${local}"`,
        at(field.block ?? field.place, 'order'),
      );
      return { ...field, order: undefined };
    });
  }

  /** The error type of an error of a request: the fields of its content, or `value`. */
  #error(
    error: Json,
    place: Place,
    hint: string,
    ns: string | undefined,
    local: string,
  ): Definition {
    const errorName = String(error['name']);
    const wanted = `${hint}${pascalCase(errorName)}`;
    const block = blockOf(error);
    const object = this.#objectOf(error, place, wanted, ns);
    const definition = this.#define('error', {
      wanted,
      given: false,
      place,
      namespace: ns,
      doc: comment(error['title'], error['description']),
      rank: 3,
      props: object === undefined ? [] : propsOf(block['properties']),
    });
    if (object === undefined) {
      const value = this.#value(error, place, `${wanted}Value`, { ns, inField: true });
      definition.fields.push(this.#madeField('value', place, value, 'field'));
      return definition;
    }
    if (block['logicalType'] !== undefined) {
      this.#report(
        'export-ignored-member',
        `Avro writes the fields of the error "${errorName}" of "${local}" as an error type; "logicalType" of the block is left out`,
        at(place, 'formats', BLOCK, 'logicalType'),
      );
    }
    definition.fields.push(
      ...this.#objectFields(object.expression, object.place, object.owner, object.ns),
    );
    return definition;
  }

  // Namespaces and names.

  /** The definitions that a schema refers to, not those inside them. */
  #references(schema: Schema, found: Definition[] = []): Definition[] {
    switch (schema.kind) {
      case 'named':
        found.push(schema.definition);
        break;
      case 'array':
        this.#references(schema.items, found);
        break;
      case 'map':
        this.#references(schema.values, found);
        break;
      case 'union':
        for (const branch of schema.branches) this.#references(branch, found);
        break;
      default:
        break;
    }
    return found;
  }

  /**
   * Avro names a type of no namespace, where a namespace applies, only by a name that the
   * namespace qualifies: the types without one that definitions and protocols in a namespace
   * refer to are written in one.
   */
  #fallBack(): void {
    const contexts: Array<{
      readonly ns: () => string | undefined;
      readonly name: string;
      readonly refs: Definition[];
    }> = [];
    for (const definition of this.#definitions) {
      contexts.push({
        ns: () => definition.namespace,
        name: definition.wanted,
        refs: definition.fields.flatMap((field) => this.#references(field.type)),
      });
    }
    for (const protocol of this.#protocols) {
      contexts.push({
        ns: () => protocol.namespace,
        name: protocol.wanted,
        refs: protocol.messages.flatMap((message) => [
          ...message.request.flatMap((field) => this.#references(field.type)),
          ...this.#references(message.response),
          ...message.errors,
        ]),
      });
    }
    for (let changed = true; changed;) {
      changed = false;
      for (const context of contexts) {
        const ns = context.ns();
        if (ns === undefined) continue;
        for (const definition of context.refs) {
          if (definition.namespace !== undefined) continue;
          definition.namespace = FALLBACK_NAMESPACE;
          changed = true;
          if (definition.given) {
            this.#report(
              'export-changed',
              `Avro refers from a namespace to types of no namespace only by names that the namespace qualifies, and "${context.name}" in "${ns}" refers to "${definition.wanted}"; "${definition.wanted}" is written in the namespace "${FALLBACK_NAMESPACE}"`,
              definition.place,
            );
          }
        }
      }
    }
  }

  #name(): void {
    const scopes = new Map<string, Map<string, string>>();
    const scopeOf = (ns: string | undefined): Map<string, string> => {
      const key = ns ?? '';
      let scope = scopes.get(key);
      if (scope === undefined) {
        scope = new Map(PRIMITIVES.map((name) => [name, `"${name}" is a primitive type of Avro`]));
        scopes.set(key, scope);
      }
      return scope;
    };
    const ordered = [...this.#definitions].sort(
      (a, b) =>
        a.rank - b.rank ||
        (a.rank === 3 ? a.sequence - b.sequence : compare(a.place.id ?? '', b.place.id ?? '')),
    );
    for (const definition of ordered) {
      const where =
        definition.namespace === undefined
          ? 'without a namespace'
          : `in the namespace "${definition.namespace}"`;
      this.#give(
        definition,
        scopeOf(definition.namespace),
        definition.what,
        (name) => `"${name}" is defined already ${where}`,
      );
    }
    for (const definition of ordered) {
      const fields = new Map<string, string>();
      for (const field of definition.fields) {
        this.#give(
          field,
          fields,
          'field',
          (name) => `"${definition.name}" has a field "${name}" already`,
        );
      }
      const symbols = new Map<string, string>();
      for (const symbol of definition.symbols) {
        this.#give(
          symbol,
          symbols,
          'enum value',
          (name) => `"${definition.name}" has a symbol "${name}" already`,
        );
      }
    }
    const protocols = new Map<string, Map<string, string>>();
    for (const protocol of this.#protocols) {
      const key = protocol.namespace ?? '';
      const scope = protocols.get(key) ?? new Map<string, string>();
      protocols.set(key, scope);
      const where =
        protocol.namespace === undefined
          ? 'without a namespace'
          : `in the namespace "${protocol.namespace}"`;
      this.#give(protocol, scope, 'protocol', (name) => `"${name}" is a protocol already ${where}`);
      const messages = new Map<string, string>();
      for (const message of protocol.messages) {
        this.#give(
          message,
          messages,
          'operation',
          (name) => `"${protocol.name}" has a message "${name}" already`,
        );
        const parameters = new Map<string, string>();
        for (const field of message.request) {
          this.#give(
            field,
            parameters,
            field.what,
            (name) => `"${message.name}" has a parameter "${name}" already`,
          );
        }
      }
    }
  }

  /**
   * Gives a name: the wanted one as an Avro name, numbered while the scope has it. Changes of
   * the names that the model gives are reported.
   */
  #give(
    item: Named,
    scope: Map<string, string>,
    what: string,
    reason: (name: string) => string,
  ): void {
    // The name of a type or an operation is its `name`, where the model gives one.
    const place = what === 'type' || what === 'operation' ? at(item.place, 'name') : item.place;
    const valid = avroName(item.wanted);
    if (valid !== item.wanted && item.given) {
      this.#report(
        'export-changed',
        `Avro needs names of letters, digits and "_" that do not start with a digit; the ${what} "${item.wanted}" is written as "${valid}"`,
        place,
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
        place,
      );
    }
    item.name = name;
    scope.set(name, reason(name));
  }

  /** Aliases are names too: one that a name or another alias has is left out. */
  #checkAliases(): void {
    const full = (ns: string | undefined, name: string): string =>
      name.includes('.') || ns === undefined ? name : `${ns}.${name}`;
    const taken = new Set(this.#definitions.map((item) => full(item.namespace, item.name)));
    for (const definition of this.#definitions) {
      definition.aliases = definition.aliases.filter((alias, index) => {
        const name = full(definition.namespace, alias);
        if (!taken.has(name)) {
          taken.add(name);
          return true;
        }
        this.#report(
          'export-ignored-member',
          `Avro needs aliases to differ from the names of types and other aliases, and "${name}", the alias "${alias}" of "${definition.wanted}", is taken; it is left out`,
          at(definition.aliasesPlace ?? definition.place, index),
        );
        return false;
      });
      this.#checkFieldAliases(definition.fields);
    }
    for (const protocol of this.#protocols) {
      for (const message of protocol.messages) this.#checkFieldAliases(message.request);
    }
  }

  #checkFieldAliases(fields: readonly Field[]): void {
    const names = new Set(fields.map((field) => field.name));
    for (const field of fields) {
      field.aliases = field.aliases.filter((alias, index) => {
        if (!names.has(alias)) {
          names.add(alias);
          return true;
        }
        this.#report(
          'export-ignored-member',
          `Avro needs aliases to differ from the names of fields and other aliases, and the alias "${alias}" of the ${field.what} "${field.wanted}" is taken; it is left out`,
          at(field.block ?? field.place, 'aliases', index),
        );
        return false;
      });
    }
  }

  // Defaults.

  #finish(): void {
    for (const definition of this.#definitions) {
      for (const field of definition.fields) this.#defaultOf(field);
    }
    for (const protocol of this.#protocols) {
      for (const message of protocol.messages) {
        for (const field of message.request) this.#defaultOf(field);
      }
    }
  }

  /** The default of a field as Avro writes it: the model's, else null for an optional field. */
  #defaultOf(field: Field): { readonly value: AvroJson } | undefined {
    if (field.defaulted) return field.default;
    field.defaulted = true;
    if (field.modelDefault !== undefined) {
      const value = this.#topValue(field.modelDefault.value, field.type);
      if (value === INVALID) {
        this.#report(
          'export-left-out',
          `The default of the ${field.what} "${field.wanted}" is not a value of its Avro type; it is left out`,
          field.modelDefault.place,
        );
      } else {
        field.default = { value };
      }
    } else if (field.optional) {
      const value = this.#topValue(null, field.type);
      if (value !== INVALID) field.default = { value };
    }
    return field.default;
  }

  /**
   * A value of the schema of a field. Avro takes the value of a union in a default for one of
   * the first branch: the unions of the field's own schema put the branch of the value first;
   * those of definitions, which other values share, must have it first.
   */
  #topValue(value: unknown, schema: Schema): Converted {
    const choices = new Map<Union, Schema>();
    const converted = this.#avroValue(value, schema, choices);
    if (converted === INVALID) return INVALID;
    for (const [union, branch] of choices) {
      union.branches.splice(union.branches.indexOf(branch), 1);
      union.branches.unshift(branch);
    }
    return converted;
  }

  #avroValue(value: unknown, schema: Schema, choices: Map<Union, Schema> | undefined): Converted {
    switch (schema.kind) {
      case 'union': {
        if (choices === undefined) {
          const first = schema.branches[0];
          return first === undefined ? INVALID : this.#avroValue(value, first, undefined);
        }
        const chosen = choices.get(schema);
        if (chosen !== undefined) return this.#avroValue(value, chosen, choices);
        for (const branch of schema.branches) {
          const converted = this.#avroValue(value, branch, choices);
          if (converted !== INVALID) {
            choices.set(schema, branch);
            return converted;
          }
        }
        return INVALID;
      }
      case 'array': {
        if (!Array.isArray(value)) return INVALID;
        const result: AvroJson[] = [];
        for (const item of value) {
          const converted = this.#avroValue(item, schema.items, choices);
          if (converted === INVALID) return INVALID;
          result.push(converted);
        }
        return result;
      }
      case 'map': {
        const object = record(value);
        if (object === undefined) return INVALID;
        const result: Record<string, AvroJson> = {};
        for (const [key, item] of Object.entries(object)) {
          const converted = this.#avroValue(item, schema.values, choices);
          if (converted === INVALID) return INVALID;
          result[key] = converted;
        }
        return result;
      }
      case 'named':
        return this.#definitionValue(value, schema.definition);
      default:
        return this.#primitiveValue(value, schema);
    }
  }

  #definitionValue(value: unknown, definition: Definition): Converted {
    switch (definition.kind) {
      case 'enum': {
        const symbol = definition.symbols.find((item) => isDeepStrictEqual(item.json, value));
        return symbol === undefined ? INVALID : symbol.name;
      }
      case 'fixed':
        return this.#fixedValue(value, definition);
      default: {
        const first = definition.fields[0];
        if (definition.wrapper && first !== undefined) {
          const converted = this.#avroValue(value, first.type, undefined);
          return converted === INVALID ? INVALID : { [first.name]: converted };
        }
        const object = record(value);
        if (object === undefined) return INVALID;
        const result: Record<string, AvroJson> = {};
        for (const field of definition.fields) {
          // The field's own default puts the branches of its unions in their order first.
          const written = this.#defaultOf(field);
          const member = object[field.wanted];
          if (member === undefined) {
            if (written === undefined) return INVALID;
            result[field.name] = written.value;
            continue;
          }
          const converted = this.#avroValue(member, field.type, undefined);
          if (converted === INVALID) return INVALID;
          result[field.name] = converted;
        }
        return result;
      }
    }
  }

  #fixedValue(value: unknown, definition: Definition): Converted {
    const logical = definition.logical;
    let bytes: number[] | undefined;
    if (logical?.name === 'decimal') {
      const number = unscaled(value, logical.scale ?? 0);
      bytes =
        number === undefined || tooPrecise(number, logical.precision)
          ? undefined
          : twosComplement(number, definition.size);
    } else if (logical?.name === 'uuid') {
      bytes = uuidBytes(value);
    } else if (logical?.name === 'duration') {
      bytes = durationBytes(value);
    } else {
      bytes = bytesOf(value, definition.scalar);
    }
    return bytes === undefined || bytes.length !== definition.size ? INVALID : byteString(bytes);
  }

  #primitiveValue(value: unknown, schema: PrimitiveSchema): Converted {
    if (schema.json) return JSON.stringify(value) ?? INVALID;
    const logical = schema.logical?.name;
    switch (schema.type) {
      case 'null':
        return value === null ? null : INVALID;
      case 'boolean':
        return typeof value === 'boolean' ? value : INVALID;
      case 'int':
      case 'long': {
        let number: bigint | undefined;
        if (typeof value === 'number' && Number.isInteger(value)) {
          number = BigInt(value);
        } else if (logical === 'date') {
          const days = dateDays(value);
          number = days === undefined ? undefined : BigInt(days);
        } else if (logical === 'time-millis' || logical === 'time-micros') {
          number = timeOfDay(value, UNITS[logical] ?? 1n);
        } else if (logical !== undefined && UNITS[logical] !== undefined) {
          number = timestamp(value, UNITS[logical] ?? 1n, logical.startsWith('local-'));
        }
        const [min, max] = schema.type === 'int' ? [INT_MIN, INT_MAX] : [LONG_MIN, LONG_MAX];
        if (number === undefined || number < min || number > max) return INVALID;
        return Number.isSafeInteger(Number(number)) ? Number(number) : number;
      }
      case 'float':
      case 'double': {
        const number =
          typeof value === 'number'
            ? value
            : schema.scalar === 'decimal' && decimalParts(value) !== undefined
              ? Number(value)
              : undefined;
        if (number === undefined || !Number.isFinite(number)) return INVALID;
        return schema.type === 'float' && Math.abs(number) > FLOAT_MAX ? INVALID : number;
      }
      case 'bytes': {
        if (logical === 'decimal') {
          const number = unscaled(value, schema.logical?.scale ?? 0);
          if (number === undefined || tooPrecise(number, schema.logical?.precision)) {
            return INVALID;
          }
          return byteString(twosComplement(number) ?? []);
        }
        if (logical === 'big-decimal') {
          const parts = decimalParts(value);
          if (parts === undefined) return INVALID;
          const scale = Math.max(0, -parts.exponent);
          const number = parts.digits * 10n ** BigInt(Math.max(0, parts.exponent));
          const digits = twosComplement(number) ?? [];
          return byteString([...varint(digits.length), ...digits, ...varint(scale)]);
        }
        const bytes = bytesOf(value, schema.scalar);
        return bytes === undefined ? INVALID : byteString(bytes);
      }
      default:
        if (typeof value === 'string') return value;
        return typeof value === 'number' && Number.isFinite(value) ? String(value) : INVALID;
    }
  }

  // Files.

  #render(): ExportFile[] {
    const files: ExportFile[] = [];
    const paths = new Set<string>();
    const claim = (ns: string | undefined, name: string, extension: string): string => {
      const directory = ns === undefined ? '' : `${ns.replaceAll('.', '/')}/`;
      let path = `${directory}${name}${extension}`;
      for (let number = 2; paths.has(path); number++) {
        path = `${directory}${name}_${number}${extension}`;
      }
      paths.add(path);
      return path;
    };
    for (const file of this.#files) {
      const path =
        file.definition === undefined
          ? claim(file.namespace, avroName(file.name), '.avsc')
          : claim(file.definition.namespace, file.definition.name, '.avsc');
      const json = this.#schemaJson(file.root, new Set());
      files.push({ path, content: `${print(json)}\n` });
    }
    for (const protocol of this.#protocols) {
      const path = claim(protocol.namespace, protocol.name, '.avpr');
      files.push({ path, content: `${print(this.#protocolJson(protocol))}\n` });
    }
    return files.sort((a, b) => compare(a.path, b.path));
  }

  /**
   * The name that a definition is referred to by: its full name, as each definition writes its
   * namespace, so that no reference depends on the namespace around it.
   */
  #reference(definition: Definition): string {
    return definition.namespace === undefined
      ? definition.name
      : `${definition.namespace}.${definition.name}`;
  }

  /**
   * A schema as JSON: a definition is written where it is first used, and by name after; at the
   * level of a protocol's messages, `hoist` writes it in the protocol's types instead.
   */
  #schemaJson(
    schema: Schema,
    defined: Set<Definition>,
    hoist?: (definition: Definition) => void,
  ): AvroJson {
    switch (schema.kind) {
      case 'primitive': {
        const attributes = { ...logicalJson(schema.logical), ...propsJson(schema.props) };
        return Object.keys(attributes).length === 0
          ? schema.type
          : { type: schema.type, ...attributes };
      }
      case 'array':
        return {
          type: 'array',
          items: this.#schemaJson(schema.items, defined, hoist),
          ...propsJson(schema.props),
        };
      case 'map':
        return {
          type: 'map',
          values: this.#schemaJson(schema.values, defined, hoist),
          ...propsJson(schema.props),
        };
      case 'union':
        return schema.branches.map((branch) => this.#schemaJson(branch, defined, hoist));
      case 'named': {
        const definition = schema.definition;
        if (!defined.has(definition)) {
          if (hoist === undefined) return this.#definitionJson(definition, defined);
          hoist(definition);
        }
        return this.#reference(definition);
      }
    }
  }

  #definitionJson(definition: Definition, defined: Set<Definition>): AvroJson {
    defined.add(definition);
    const json: Record<string, AvroJson> = { type: definition.kind, name: definition.name };
    if (definition.namespace !== undefined) json['namespace'] = definition.namespace;
    if (definition.doc !== undefined) json['doc'] = definition.doc;
    if (definition.aliases.length > 0) json['aliases'] = definition.aliases;
    if (definition.kind === 'record' || definition.kind === 'error') {
      json['fields'] = definition.fields.map((field) => this.#fieldJson(field, defined));
    } else if (definition.kind === 'enum') {
      json['symbols'] = definition.symbols.map((symbol) => symbol.name);
      if (definition.symbolDefault !== undefined) json['default'] = definition.symbolDefault.name;
    } else {
      json['size'] = definition.size;
      Object.assign(json, logicalJson(definition.logical));
    }
    return { ...json, ...propsJson(definition.props) };
  }

  #fieldJson(
    field: Field,
    defined: Set<Definition>,
    hoist?: (definition: Definition) => void,
  ): AvroJson {
    const json: Record<string, AvroJson> = {
      name: field.name,
      type: this.#schemaJson(field.type, defined, hoist),
    };
    if (field.doc !== undefined) json['doc'] = field.doc;
    if (field.default !== undefined) json['default'] = field.default.value;
    if (field.order !== undefined) json['order'] = field.order;
    if (field.aliases.length > 0) json['aliases'] = field.aliases;
    return { ...json, ...propsJson(field.props) };
  }

  #protocolJson(protocol: Protocol): AvroJson {
    const defined = new Set<Definition>();
    const types: AvroJson[] = [];
    const hoist = (definition: Definition): void => {
      types.push(this.#definitionJson(definition, defined));
    };
    const messages: Record<string, AvroJson> = {};
    for (const message of protocol.messages) {
      const json: Record<string, AvroJson> = {};
      if (message.doc !== undefined) json['doc'] = message.doc;
      json['request'] = message.request.map((field) => this.#fieldJson(field, defined, hoist));
      json['response'] = this.#schemaJson(message.response, defined, hoist);
      if (message.errors.length > 0) {
        json['errors'] = message.errors.map((error) =>
          this.#schemaJson(named(error), defined, hoist),
        );
      }
      if (message.oneWay) json['one-way'] = true;
      messages[message.name] = { ...json, ...propsJson(message.props) };
    }
    const json: Record<string, AvroJson> = { protocol: protocol.name };
    if (protocol.namespace !== undefined) json['namespace'] = protocol.namespace;
    if (protocol.doc !== undefined) json['doc'] = protocol.doc;
    return { ...json, types, messages, ...propsJson(protocol.props) };
  }
}

function logicalJson(logical: Logical | undefined): Record<string, AvroJson> {
  if (logical === undefined) return {};
  return {
    logicalType: logical.name,
    ...(logical.precision === undefined ? {} : { precision: logical.precision }),
    ...(logical.scale === undefined ? {} : { scale: logical.scale }),
  };
}

function propsJson(props: readonly Prop[]): Record<string, AvroJson> {
  return Object.fromEntries(props.map((prop) => [prop.name, prop.value as AvroJson]));
}
