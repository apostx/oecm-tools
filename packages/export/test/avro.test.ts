import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { camelCase, kindOf, loadModel, pascalCase, type ModelResult } from '@oecm/core';
import { afterAll, describe, expect, it } from 'vitest';
import { avro, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, unknown>;
/** A schema as a file has it. */
type AvroSchema = string | AvroSchema[] | Json;

// avro-js, the JavaScript library of the Avro project, reads every file. It carries the namespace
// of a definition over to the definitions after it, so the names it gives are not checked: the
// tests read the names as the specification of Avro does, and the Java library, when it is at
// hand, reads them too (see CONTRIBUTING.md).

interface AvroType {
  fromString(text: string): unknown;
  toString(value?: unknown): string;
  toBuffer(value: unknown): Buffer;
  fromBuffer(buffer: Buffer): unknown;
  isValid(value: unknown): boolean;
}

interface AvroProtocol {
  getName(): string;
  getMessages(): Record<string, { readonly oneWay: boolean }>;
}

const avroJs = createRequire(import.meta.url)('avro-js/lib/files.js') as {
  parse(schema: string): AvroType | AvroProtocol;
};

/** The classes of the Java library of Avro, to check the files with too. */
const CLASSPATH = process.env['OECM_AVRO_CLASSPATH'];

const directories: string[] = [];
afterAll(() => {
  for (const path of directories) rmSync(path, { recursive: true, force: true });
});

/** The model with every construct of the export, and the cases it reports. */
async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(join(repository, 'packages/export/test/fixtures/avro/oecm.yaml'));
  expect(result.diagnostics).toEqual([]);
  return result;
}

/** Reads each file with avro-js, which must take it as a schema or a protocol. */
function parseAll(result: ExportResult): Map<string, AvroType | AvroProtocol> {
  const parsed = new Map<string, AvroType | AvroProtocol>();
  for (const file of result.files) {
    try {
      parsed.set(file.path, avroJs.parse(file.content));
    } catch (error) {
      throw new Error(`avro-js does not read ${file.path}: ${(error as Error).message}`);
    }
  }
  return parsed;
}

function contentOf(result: ExportResult, path: string): string {
  const file = result.files.find((candidate) => candidate.path === path);
  expect(file, path).toBeDefined();
  return file!.content;
}

function paths(result: ExportResult): Array<string | undefined> {
  return result.diagnostics.map((diagnostic) => diagnostic.path);
}

function record(value: unknown): Json | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

function items(value: unknown): Json[] {
  return Array.isArray(value) ? value.map((item) => record(item) ?? {}) : [];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function texts(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function blockOf(value: Json): Json {
  return record(record(value['formats'])?.['avro']) ?? {};
}

function localId(id: string): string {
  return id.slice(id.indexOf('/') + 1);
}

function spaceOfId(id: string): string | undefined {
  const slash = id.indexOf('/');
  return slash < 0 ? undefined : id.slice(0, slash);
}

/** A name of Avro: letters, digits and "_", not starting with a digit. */
function avroName(name: string): string {
  const replaced = name.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[0-9]/.test(replaced) ? `_${replaced}` : replaced;
}

/** A doc: the parts that are given, with an empty line between them. */
function comment(...parts: unknown[]): string | undefined {
  const present = parts
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map((part) => part.replace(/\r\n?/g, '\n').trimEnd());
  return present.length > 0 ? present.join('\n\n') : undefined;
}

/** The directories of the files of a namespace. */
function directoryOf(ns: string | undefined): string {
  return ns === undefined ? '' : `${ns.replaceAll('.', '/')}/`;
}

// The names of a file, as the specification of Avro reads them.

const PRIMITIVES = new Set([
  'null',
  'boolean',
  'int',
  'long',
  'float',
  'double',
  'bytes',
  'string',
]);
const NAMED_TYPES = new Set(['record', 'error', 'enum', 'fixed']);
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FALLBACK = 'oecm';

function qualify(name: string, ns: string | undefined): string {
  return name.includes('.') || ns === undefined || ns === '' ? name : `${ns}.${name}`;
}

/** The namespace of a full name, which the definitions in its definition are in. */
function spaceOf(fullName: string): string | undefined {
  const dot = fullName.lastIndexOf('.');
  return dot < 0 ? undefined : fullName.slice(0, dot);
}

/**
 * The definitions of a file by full name, read in order: a name without a dot is in the
 * namespace of its definition, else of the definition or the protocol around it; a full name is
 * defined once, before it is used.
 */
class Definitions {
  readonly byName = new Map<string, Json>();

  constructor(json: unknown) {
    const protocol = record(json);
    if (protocol !== undefined && typeof protocol['protocol'] === 'string') {
      expect(protocol['protocol']).toMatch(NAME);
      const ns = text(protocol['namespace']);
      for (const type of protocol['types'] as AvroSchema[]) this.#read(type, ns);
      for (const message of Object.values(record(protocol['messages']) ?? {})) {
        const written = record(message) ?? {};
        for (const parameter of items(written['request'])) {
          this.#read(parameter['type'] as AvroSchema, ns);
        }
        this.#read(written['response'] as AvroSchema, ns);
        for (const error of (written['errors'] ?? []) as AvroSchema[]) this.#read(error, ns);
      }
    } else {
      this.#read(json as AvroSchema, undefined);
    }
  }

  fullName(definition: Json, ns: string | undefined): string {
    const name = String(definition['name']);
    return name.includes('.') ? name : qualify(name, text(definition['namespace']) ?? ns);
  }

  #read(schema: AvroSchema, ns: string | undefined): void {
    if (typeof schema === 'string') {
      const known = PRIMITIVES.has(schema) || this.byName.has(qualify(schema, ns));
      expect(known, `"${schema}" is defined before it is used`).toBe(true);
      return;
    }
    if (Array.isArray(schema)) {
      for (const branch of schema) this.#read(branch, ns);
      return;
    }
    const type = String(schema['type']);
    if (NAMED_TYPES.has(type)) {
      const name = this.fullName(schema, ns);
      expect(this.byName.has(name), `"${name}" is defined once`).toBe(false);
      for (const part of name.split('.')) expect(part, name).toMatch(NAME);
      this.byName.set(name, schema);
      for (const field of items(schema['fields'])) {
        expect(field['name'], name).toMatch(NAME);
        this.#read(field['type'] as AvroSchema, spaceOf(name));
      }
    } else if (type === 'array') {
      this.#read(schema['items'] as AvroSchema, ns);
    } else if (type === 'map') {
      this.#read(schema['values'] as AvroSchema, ns);
    } else {
      expect(PRIMITIVES.has(type), type).toBe(true);
    }
  }
}

/** Where a schema is: its file, the namespace around it, and the definitions read so far. */
interface Scope {
  readonly file: Definitions;
  readonly ns: string | undefined;
  readonly reached: Set<string>;
}

/** What names the branch of a union that a schema is: the full name of a definition, or a type. */
function keyIn(schema: AvroSchema, scope: Scope): string {
  if (typeof schema === 'string')
    return PRIMITIVES.has(schema) ? schema : qualify(schema, scope.ns);
  if (Array.isArray(schema)) return 'union';
  const type = String(schema['type']);
  return NAMED_TYPES.has(type) ? scope.file.fullName(schema, scope.ns) : type;
}

// The model, as the export writes it, from the rules of the specification.

const SCALARS: Readonly<Record<string, string>> = {
  boolean: 'boolean',
  string: 'string',
  bytes: 'bytes',
  int8: 'int',
  int16: 'int',
  int32: 'int',
  uint8: 'int',
  uint16: 'int',
  integer: 'long',
  int64: 'long',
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

const LONG = (type: string): boolean => type === 'long';

/** The logical types of Avro, by the types they annotate. */
const LOGICAL: Readonly<Record<string, (type: string, size: number | undefined) => boolean>> = {
  decimal: (type) => type === 'bytes' || type === 'fixed',
  'big-decimal': (type) => type === 'bytes',
  uuid: (type, size) => type === 'string' || (type === 'fixed' && size === 16),
  date: (type) => type === 'int',
  'time-millis': (type) => type === 'int',
  'time-micros': LONG,
  'timestamp-millis': LONG,
  'timestamp-micros': LONG,
  'timestamp-nanos': LONG,
  'local-timestamp-millis': LONG,
  'local-timestamp-micros': LONG,
  'local-timestamp-nanos': LONG,
  duration: (type, size) => type === 'fixed' && size === 12,
};

interface Primitive {
  readonly kind: 'primitive';
  readonly type: string;
  /** The members of the logical type. */
  readonly logical: Json;
  /** The other attributes of the schema. */
  readonly props: Json;
  /** The scalar of the model that the value is, if it is one. */
  readonly scalar: string | undefined;
  /** Whether the value is written as its JSON text. */
  readonly json: boolean;
}

type Shape =
  | Primitive
  | { readonly kind: 'array'; readonly items: Shape; readonly props: Json }
  | { readonly kind: 'map'; readonly values: Shape; readonly props: Json }
  | { readonly kind: 'union'; readonly branches: readonly Shape[] }
  | { readonly kind: 'named'; readonly definition: Definition };

interface Definition {
  readonly kind: 'record' | 'error' | 'enum' | 'fixed';
  readonly fullName: string;
  readonly name: string;
  readonly namespace: string | undefined;
  readonly doc: string | undefined;
  readonly aliases: readonly string[];
  readonly props: Json;
  readonly fields: FieldShape[];
  readonly symbols: Array<{ readonly name: string; readonly value: unknown }>;
  /** A record made for a variant whose type the union has already: its field `value` holds it. */
  readonly wrapper: boolean;
  symbolDefault: string | undefined;
  size: number | undefined;
  logical: Json;
  scalar: string | undefined;
}

interface FieldShape {
  readonly name: string;
  /** The name of the field in the JSON of the model. */
  readonly modelName: string;
  readonly type: Shape;
  readonly doc: string | undefined;
  readonly order: string | undefined;
  readonly aliases: readonly string[];
  readonly props: Json;
  /** The default that the file has: the model's, or null for a field that may be absent. */
  readonly default: { readonly value: unknown } | undefined;
}

interface MessageShape {
  readonly name: string;
  readonly doc: string | undefined;
  readonly request: FieldShape[];
  readonly response: Shape;
  readonly errors: Definition[];
  readonly oneWay: boolean;
  readonly props: Json;
}

interface ProtocolShape {
  readonly name: string;
  readonly namespace: string | undefined;
  readonly doc: string | undefined;
  readonly props: Json;
  readonly messages: MessageShape[];
}

function primitive(type: string, logical: Json = {}, scalar?: string): Primitive {
  return { kind: 'primitive', type, logical, props: {}, scalar, json: false };
}

function jsonText(): Primitive {
  return {
    kind: 'primitive',
    type: 'string',
    logical: {},
    props: {},
    scalar: undefined,
    json: true,
  };
}

function named(definition: Definition): Shape {
  return { kind: 'named', definition };
}

function isNull(shape: Shape): boolean {
  return shape.kind === 'primitive' && shape.type === 'null';
}

/** A value that may be null: a union with null, first unless the union has it. */
function withNull(shape: Shape): Shape {
  if (isNull(shape)) return shape;
  if (shape.kind === 'union') {
    return shape.branches.some(isNull)
      ? shape
      : { kind: 'union', branches: [primitive('null'), ...shape.branches] };
  }
  return { kind: 'union', branches: [primitive('null'), shape] };
}

function keyOf(shape: Shape): string {
  switch (shape.kind) {
    case 'named':
      return shape.definition.fullName;
    case 'primitive':
      return shape.type;
    case 'array':
      return 'array';
    case 'map':
      return 'map';
    case 'union':
      return 'union';
  }
}

/** The logical type of a decimal: decimal with its precision where it fits, else big-decimal. */
function decimalOf(scalar: Json, type: string, size: number | undefined): Json {
  if (type !== 'bytes' && type !== 'fixed') return {};
  const precision = typeof scalar['precision'] === 'number' ? scalar['precision'] : undefined;
  const scale = typeof scalar['scale'] === 'number' ? scalar['scale'] : 0;
  const decimal = (digits: number): Json => ({
    logicalType: 'decimal',
    precision: digits,
    ...(scale === 0 ? {} : { scale }),
  });
  if (precision !== undefined && scale > precision) {
    return type === 'bytes' ? { logicalType: 'big-decimal' } : {};
  }
  if (type === 'bytes')
    return precision === undefined ? { logicalType: 'big-decimal' } : decimal(precision);
  // A fixed of n bytes holds floor(log10(2^(8n - 1) - 1)) digits.
  const digits = String(2n ** BigInt(8 * (size ?? 0) - 1) - 1n).length - 1;
  return precision !== undefined && precision <= digits ? decimal(precision) : {};
}

interface ValueOptions {
  /** Whether the value is a field's or a parameter's, which takes the doc of the expression. */
  readonly inField: boolean;
  readonly attributes?: 'properties' | 'typeProperties';
  /** The doc of the definition made for the value of a file. */
  readonly root?: { readonly doc: string | undefined };
}

/** What the export writes for a model: the files, and the schema or the protocol of each. */
class Expected {
  readonly files = new Map<string, Shape | ProtocolShape>();
  readonly #model: Json;
  /** The names of the definitions of no namespace that are written in the namespace `oecm`. */
  readonly #fallBack: ReadonlySet<string>;
  readonly #definitions = new Map<string, Definition>();

  constructor(model: ModelResult, fallBack: readonly string[] = []) {
    this.#model = model.normalized!;
    this.#fallBack = new Set(fallBack);
    for (const id of Object.keys(this.#collection('types'))) this.#typeFile(id);
    for (const id of Object.keys(this.#collection('messages'))) this.#messageFiles(id);
    for (const id of Object.keys(this.#collection('interfaces'))) this.#protocolFile(id);
  }

  #collection(name: string): Json {
    return record(this.#model[name]) ?? {};
  }

  #entity(collection: string, id: string): Json {
    return record(this.#collection(collection)[id]) ?? {};
  }

  #contractName(collection: string, id: string): string {
    const given = text(this.#entity(collection, id)['name']);
    if (given !== undefined) return given;
    return collection === 'operations' ? camelCase(localId(id)) : pascalCase(localId(id));
  }

  #namespaceOf(collection: string, id: string): string | undefined {
    const own = text(this.#entity(collection, id)['package']);
    return own ?? spaceOfId(id)?.split('.').map(avroName).join('.');
  }

  #add(path: string, shape: Shape | ProtocolShape): void {
    expect(this.files.has(path), path).toBe(false);
    this.files.set(path, shape);
  }

  #typeFile(id: string): void {
    const form = this.#form(id);
    const shape = this.#typeShape(id);
    if (form === 'record' || form === 'enum' || form === 'fixed') {
      const definition = this.#typeDefinition(id, form);
      this.#add(`${directoryOf(definition.namespace)}${definition.name}.avsc`, shape);
    } else {
      const name = avroName(this.#contractName('types', id));
      this.#add(`${directoryOf(this.#namespaceOf('types', id))}${name}.avsc`, shape);
    }
  }

  #messageFiles(id: string): void {
    const message = this.#entity('messages', id);
    const ns = this.#namespaceOf('messages', id);
    const name = this.#contractName('messages', id);
    const payload = record(message['payload']);
    if (payload !== undefined) {
      const doc = comment(
        message['title'],
        message['summary'],
        message['description'],
        payload['title'],
        payload['description'],
      );
      const shape = this.#value(payload, name, ns, { inField: false, root: { doc } });
      this.#add(`${directoryOf(ns)}${avroName(name)}.avsc`, shape);
    }
    const key = record(message['key']);
    if (key !== undefined) {
      const doc = comment(key['title'], key['description']);
      const shape = this.#value(key, `${name}Key`, ns, { inField: false, root: { doc } });
      this.#add(`${directoryOf(ns)}${avroName(name)}Key.avsc`, shape);
    }
  }

  #protocolFile(id: string): void {
    const requests = Object.entries(this.#collection('operations')).filter(([, value]) => {
      const operation = record(value) ?? {};
      return (
        operation['interface'] === id &&
        record(operation['bindings'])?.['avro'] !== undefined &&
        operation['action'] !== 'send'
      );
    });
    if (requests.length === 0) return;
    const entity = this.#entity('interfaces', id);
    const block = blockOf(entity);
    const ns = this.#namespaceOf('interfaces', id);
    const name = avroName(text(block['protocol']) ?? pascalCase(localId(id)));
    this.#add(`${directoryOf(ns)}${name}.avpr`, {
      name,
      namespace: ns,
      doc: comment(entity['name'], entity['summary'], entity['description']),
      props: record(block['properties']) ?? {},
      messages: requests.map(([operationId, operation]) =>
        this.#message(operationId, record(operation) ?? {}, ns),
      ),
    });
  }

  #message(id: string, operation: Json, ns: string | undefined): MessageShape {
    const name = this.#contractName('operations', id);
    const hint = pascalCase(name);
    const output = record(operation['output']);
    const errors = items(operation['errors']).map((error) => this.#error(error, hint, ns));
    const block = blockOf(operation);
    return {
      name: avroName(name),
      doc: comment(operation['title'], operation['summary'], operation['description']),
      request: this.#request(operation, hint, ns),
      response:
        output === undefined
          ? primitive('null')
          : this.#value(output, `${hint}Response`, ns, { inField: false }),
      errors,
      oneWay: block['oneWay'] === true && output === undefined && errors.length === 0,
      props: record(block['properties']) ?? {},
    };
  }

  /** The parameters of a request: the fields of an object input but read-only ones, or `input`. */
  #request(operation: Json, hint: string, ns: string | undefined): FieldShape[] {
    const input = record(operation['input']);
    if (input === undefined) return [];
    const object = this.#objectOf(input, `${hint}Input`, ns);
    if (object === undefined) {
      const value = input['default'];
      return [
        {
          ...this.#madeField('input', this.#value(input, `${hint}Input`, ns, { inField: true })),
          doc: comment(input['title'], input['description']),
          default: value === undefined ? undefined : { value },
        },
      ];
    }
    return this.#objectFields(
      object.expression,
      object.owner,
      object.ns,
      (field) => field['readOnly'] !== true,
    ).map((field) => ({ ...field, order: undefined }));
  }

  #error(error: Json, hint: string, ns: string | undefined): Definition {
    const wanted = `${hint}${pascalCase(String(error['name']))}`;
    const object = this.#objectOf(error, wanted, ns);
    const props = object === undefined ? {} : (record(blockOf(error)['properties']) ?? {});
    const doc = comment(error['title'], error['description']);
    return this.#define('error', wanted, ns, { doc, props }, (definition) => {
      if (object === undefined) {
        const value = this.#value(error, `${wanted}Value`, ns, { inField: true });
        definition.fields.push(this.#madeField('value', value));
      } else {
        definition.fields.push(...this.#objectFields(object.expression, object.owner, object.ns));
      }
    });
  }

  /** The object whose fields a value has: its own, or those of a type written as a record. */
  #objectOf(
    expression: Json,
    owner: string,
    ns: string | undefined,
  ): { expression: Json; owner: string; ns: string | undefined } | undefined {
    if (blockOf(expression)['type'] !== undefined) return undefined;
    const kind = kindOf(expression);
    if (kind === 'fields') return { expression, owner, ns };
    if (kind !== 'type') return undefined;
    const target = String(expression['type']);
    if (this.#form(target) !== 'record') return undefined;
    return {
      expression: this.#entity('types', target),
      owner: this.#contractName('types', target),
      ns: this.#namespaceOf('types', target),
    };
  }

  #baseForm(id: string): 'record' | 'enum' | 'fixed' | 'expression' {
    const type = this.#entity('types', id);
    const override = text(blockOf(type)['type']);
    if (override === 'fixed') return 'fixed';
    if (override !== undefined) return 'expression';
    const kind = kindOf(type);
    return kind === 'fields' ? 'record' : kind === 'enum' ? 'enum' : 'expression';
  }

  /** How a type is written: as a definition, as its expression, or as its JSON text. */
  #form(id: string): 'record' | 'enum' | 'fixed' | 'expression' | 'json' {
    const form = this.#baseForm(id);
    return form === 'expression' && this.#holdsItself(id) ? 'json' : form;
  }

  /** Whether a type written as its expression holds values of it with no definition between. */
  #holdsItself(start: string): boolean {
    const seen = new Set<string>();
    const visit = (expression: Json): boolean => {
      if (blockOf(expression)['type'] !== undefined) return false;
      switch (kindOf(expression)) {
        case 'type': {
          const target = String(expression['type']);
          if (target === start) return true;
          if (seen.has(target) || this.#baseForm(target) !== 'expression') return false;
          seen.add(target);
          return visit(this.#entity('types', target));
        }
        case 'list':
          return visit(record(expression['list']) ?? {});
        case 'map':
          return visit(record(expression['map']) ?? {});
        case 'union':
          return items(expression['union']).some(visit);
        default:
          return false;
      }
    };
    return visit(this.#entity('types', start));
  }

  #typeShape(id: string): Shape {
    const type = this.#entity('types', id);
    const form = this.#form(id);
    if (form === 'json') {
      const block = blockOf(type);
      return {
        ...jsonText(),
        logical: this.#logical('string', undefined, undefined, text(block['logicalType'])),
        props: record(block['properties']) ?? {},
      };
    }
    if (form === 'expression') {
      return this.#value(type, this.#contractName('types', id), this.#namespaceOf('types', id), {
        inField: false,
      });
    }
    const shape = named(this.#typeDefinition(id, form));
    return type['nullable'] === true ? withNull(shape) : shape;
  }

  #typeDefinition(id: string, form: 'record' | 'enum' | 'fixed'): Definition {
    const type = this.#entity('types', id);
    const block = blockOf(type);
    const owner = this.#contractName('types', id);
    const ns = this.#namespaceOf('types', id);
    const options = {
      doc: comment(type['title'], type['summary'], type['description']),
      props: record(block['properties']) ?? {},
      aliases: texts(block['aliases']),
    };
    return this.#define(form, owner, ns, options, (definition) =>
      this.#fill(definition, type, owner, ns, block),
    );
  }

  #define(
    kind: Definition['kind'],
    wanted: string,
    ns: string | undefined,
    options: { doc?: string; props?: Json; aliases?: string[]; wrapper?: boolean },
    fill: (definition: Definition) => void,
  ): Definition {
    const name = avroName(wanted);
    const namespace = ns === undefined && this.#fallBack.has(name) ? FALLBACK : ns;
    const fullName = qualify(name, namespace);
    const existing = this.#definitions.get(fullName);
    if (existing !== undefined) return existing;
    const definition: Definition = {
      kind,
      fullName,
      name,
      namespace,
      doc: options.doc,
      aliases: options.aliases ?? [],
      props: options.props ?? {},
      fields: [],
      symbols: [],
      wrapper: options.wrapper ?? false,
      symbolDefault: undefined,
      size: undefined,
      logical: {},
      scalar: undefined,
    };
    this.#definitions.set(fullName, definition);
    fill(definition);
    return definition;
  }

  #fill(
    definition: Definition,
    expression: Json,
    owner: string,
    ns: string | undefined,
    block: Json,
  ): void {
    if (definition.kind === 'record' || definition.kind === 'error') {
      definition.fields.push(...this.#objectFields(expression, owner, ns));
    } else if (definition.kind === 'enum') {
      const values = items(expression['enum']);
      for (const value of values) {
        definition.symbols.push({
          name: avroName(String(value['name'])),
          value: value['value'] !== undefined ? value['value'] : value['name'],
        });
      }
      const symbol = text(block['default']);
      if (symbol !== undefined && values.some((value) => value['name'] === symbol)) {
        definition.symbolDefault = avroName(symbol);
      }
    } else {
      const scalar = this.#scalarOf(expression);
      definition.size = Number(block['size']);
      definition.scalar = text(scalar?.['scalar']);
      definition.logical = this.#logical(
        'fixed',
        definition.size,
        scalar,
        text(block['logicalType']),
      );
    }
  }

  /** The fields of an object: those of the types it extends, then its own. */
  #objectFields(
    expression: Json,
    owner: string,
    ns: string | undefined,
    keep: (field: Json) => boolean = () => true,
  ): FieldShape[] {
    const fields: FieldShape[] = [];
    for (const base of texts(expression['extends'])) {
      fields.push(
        ...this.#objectFields(
          this.#entity('types', base),
          this.#contractName('types', base),
          this.#namespaceOf('types', base),
          keep,
        ),
      );
    }
    for (const field of items(expression['fields'])) {
      if (keep(field)) fields.push(this.#field(field, owner, ns));
    }
    return fields;
  }

  #field(field: Json, owner: string, ns: string | undefined): FieldShape {
    const name = String(field['name']);
    const block = blockOf(field);
    const value = this.#value(field, `${owner}${pascalCase(name)}`, ns, {
      inField: true,
      attributes: 'typeProperties',
    });
    const given = field['default'];
    const optional = field['required'] !== true && given === undefined;
    return {
      name: avroName(name),
      modelName: name,
      type: optional ? withNull(value) : value,
      doc: comment(field['title'], field['description']),
      order: text(block['order']),
      aliases: texts(block['aliases']),
      props: record(block['properties']) ?? {},
      default: given !== undefined ? { value: given } : optional ? { value: null } : undefined,
    };
  }

  #madeField(name: string, type: Shape): FieldShape {
    return {
      name,
      modelName: name,
      type,
      doc: undefined,
      order: undefined,
      aliases: [],
      props: {},
      default: undefined,
    };
  }

  #value(expression: Json, hint: string, ns: string | undefined, options: ValueOptions): Shape {
    const block = blockOf(expression);
    const props = record(block[options.attributes ?? 'properties']) ?? {};
    const override = text(block['type']);
    const scalar = this.#scalarOf(expression);
    let shape: Shape;
    if (override === 'fixed') {
      shape = named(this.#made('fixed', expression, hint, ns, options, props));
    } else if (override !== undefined) {
      const logical = this.#logical(override, undefined, scalar, text(block['logicalType']));
      shape = primitive(override, logical, text(scalar?.['scalar']));
    } else {
      shape = this.#kind(expression, hint, ns, options, props);
      const given = text(block['logicalType']);
      if (given !== undefined && shape.kind === 'primitive') {
        shape = { ...shape, logical: this.#logical(shape.type, undefined, scalar, given) };
      }
    }
    if (
      Object.keys(props).length > 0 &&
      (shape.kind === 'primitive' || shape.kind === 'array' || shape.kind === 'map')
    ) {
      shape = { ...shape, props: { ...shape.props, ...props } };
    }
    return expression['nullable'] === true ? withNull(shape) : shape;
  }

  #kind(
    expression: Json,
    hint: string,
    ns: string | undefined,
    options: ValueOptions,
    props: Json,
  ): Shape {
    const inner: ValueOptions = { inField: false };
    switch (kindOf(expression)) {
      case 'type':
        return this.#typeShape(String(expression['type']));
      case 'scalar': {
        const scalar = String(expression['scalar']);
        const type = SCALARS[scalar] ?? 'string';
        return primitive(type, this.#logical(type, undefined, expression, undefined), scalar);
      }
      case 'list':
        return {
          kind: 'array',
          items: this.#value(record(expression['list']) ?? {}, hint, ns, inner),
          props: {},
        };
      case 'map':
        return {
          kind: 'map',
          values: this.#value(record(expression['map']) ?? {}, hint, ns, inner),
          props: {},
        };
      case 'fields':
        return named(this.#made('record', expression, hint, ns, options, props));
      case 'enum':
        return named(this.#made('enum', expression, hint, ns, options, props));
      case 'union':
        return this.#union(expression, hint, ns);
      case 'const':
        return this.#constant(expression['const']);
      default:
        return jsonText();
    }
  }

  /** A record, an enum or a fixed made for a value, named after where it is. */
  #made(
    kind: 'record' | 'enum' | 'fixed',
    expression: Json,
    hint: string,
    ns: string | undefined,
    options: ValueOptions,
    props: Json,
  ): Definition {
    const doc =
      options.root !== undefined
        ? options.root.doc
        : options.inField
          ? undefined
          : comment(expression['title'], expression['description']);
    return this.#define(kind, hint, ns, { doc, props }, (definition) =>
      this.#fill(definition, expression, hint, ns, kind === 'fixed' ? blockOf(expression) : {}),
    );
  }

  /** A union of the variants: a variant whose Avro type the union has already is wrapped. */
  #union(expression: Json, hint: string, ns: string | undefined): Shape {
    const branches: Shape[] = [];
    items(expression['union']).forEach((variant, index) => {
      const label =
        text(variant['name']) ??
        (kindOf(variant) === 'type'
          ? this.#contractName('types', String(variant['type']))
          : undefined);
      const wanted = `${hint}${pascalCase(label ?? `variant${index + 1}`)}`;
      const shape = this.#value(variant, wanted, ns, { inField: false });
      const added = (shape.kind === 'union' ? shape.branches : [shape]).filter(
        (branch) => !isNull(branch) || !branches.some(isNull),
      );
      if (added.some((branch) => branches.some((other) => keyOf(other) === keyOf(branch)))) {
        const doc = comment(variant['title'], variant['description']);
        const wrapper = this.#define('record', wanted, ns, { doc, wrapper: true }, (definition) =>
          definition.fields.push(this.#madeField('value', shape)),
        );
        branches.push(named(wrapper));
      } else {
        branches.push(...added);
      }
    });
    return branches.length === 1 ? branches[0]! : { kind: 'union', branches };
  }

  #constant(value: unknown): Shape {
    if (value === null) return primitive('null');
    if (typeof value === 'string') return primitive('string');
    if (typeof value === 'boolean') return primitive('boolean');
    if (typeof value === 'number') {
      return primitive(Number.isInteger(value) && Math.abs(value) < 2 ** 63 ? 'long' : 'double');
    }
    return jsonText();
  }

  /** The scalar expression that a value is, through types written as their expressions. */
  #scalarOf(expression: Json): Json | undefined {
    let current = expression;
    const seen = new Set<string>();
    while (kindOf(current) === 'type') {
      const target = String(current['type']);
      if (seen.has(target) || this.#form(target) !== 'expression') return undefined;
      seen.add(target);
      current = this.#entity('types', target);
    }
    return kindOf(current) === 'scalar' ? current : undefined;
  }

  /** The logical type of a value: the block's, where it annotates the type, else the model's. */
  #logical(
    type: string,
    size: number | undefined,
    scalar: Json | undefined,
    given: string | undefined,
  ): Json {
    if (given !== undefined) {
      const fits = LOGICAL[given];
      if (fits === undefined) return { logicalType: given };
      if (fits(type, size)) {
        if (given !== 'decimal') return { logicalType: given };
        if (scalar?.['scalar'] === 'decimal' && scalar['precision'] !== undefined) {
          return decimalOf(scalar, type, size);
        }
      }
    }
    switch (scalar?.['scalar']) {
      case 'decimal':
        return decimalOf(scalar, type, size);
      case 'uuid':
        return LOGICAL['uuid']!(type, size) ? { logicalType: 'uuid' } : {};
      case 'date':
        return type === 'int' ? { logicalType: 'date' } : {};
      case 'time':
        return type === 'int'
          ? { logicalType: 'time-millis' }
          : type === 'long'
            ? { logicalType: 'time-micros' }
            : {};
      case 'date-time':
        return type === 'long' ? { logicalType: 'timestamp-micros' } : {};
      case 'duration':
        return LOGICAL['duration']!(type, size) ? { logicalType: 'duration' } : {};
      default:
        return {};
    }
  }
}

// Values of the model as Avro's JSON has them.

class Invalid extends Error {}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?([Zz]|[+-]\d{2}:\d{2})$/;
const TIME = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?([Zz]|[+-]\d{2}:\d{2})?$/;
const DURATION =
  /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.(\d+))?S)?)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNITS: Readonly<Record<string, bigint>> = { millis: 1_000_000n, micros: 1_000n, nanos: 1n };

function fail(value: unknown, what: string): never {
  throw new Invalid(`${JSON.stringify(value)} is not ${what}`);
}

function nanosOf(fraction: string | undefined): bigint {
  return BigInt((fraction ?? '').padEnd(9, '0'));
}

/** A count of a unit of time: the nanoseconds must be a whole number of it. */
function inUnit(nanos: bigint, unit: string, value: unknown): number {
  const per = UNITS[unit] ?? fail(value, `in ${unit}`);
  if (nanos % per !== 0n) fail(value, `a whole number of ${unit}`);
  const count = nanos / per;
  if (count > BigInt(Number.MAX_SAFE_INTEGER) || -count > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail(value, 'a long that JSON numbers hold');
  }
  return Number(count);
}

/** A date-time: the nanoseconds since the epoch, at UTC or, for a local timestamp, as read. */
function dateTimeNanos(value: unknown, local: boolean): bigint {
  const match = DATE_TIME.exec(String(value));
  if (typeof value !== 'string' || match === null) fail(value, 'a date-time');
  const [, year, month, day, hour, minute, second, fraction, offset] = match;
  const seconds =
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute)) / 1000 +
    Number(second);
  let nanos = BigInt(seconds) * 1_000_000_000n + nanosOf(fraction);
  if (!local && offset !== undefined && offset.toUpperCase() !== 'Z') {
    const sign = offset.startsWith('-') ? -1n : 1n;
    const minutes = BigInt(Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)));
    nanos -= sign * minutes * 60_000_000_000n;
  }
  return nanos;
}

function integerOf(value: unknown, shape: Primitive): number {
  const logical = text(shape.logical['logicalType']) ?? '';
  if (shape.scalar === 'date-time' && /^(local-)?timestamp-/.test(logical)) {
    const local = logical.startsWith('local-');
    return inUnit(dateTimeNanos(value, local), logical.slice(logical.lastIndexOf('-') + 1), value);
  }
  if (shape.scalar === 'date' && logical === 'date') {
    const match = DATE.exec(String(value));
    if (typeof value !== 'string' || match === null) fail(value, 'a date');
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000;
  }
  if (shape.scalar === 'time' && (logical === 'time-millis' || logical === 'time-micros')) {
    const match = TIME.exec(String(value));
    if (typeof value !== 'string' || match === null) fail(value, 'a time');
    const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    const nanos = BigInt(seconds) * 1_000_000_000n + nanosOf(match[4]);
    return inUnit(nanos, logical.slice(5), value);
  }
  if (!Number.isInteger(value)) fail(value, `an ${shape.type}`);
  const limit = shape.type === 'int' ? 2 ** 31 : 2 ** 63;
  if ((value as number) < -limit || (value as number) >= limit) fail(value, `an ${shape.type}`);
  return value as number;
}

/** Two's complement, big-endian: in the fewest bytes, or in `size` bytes. */
function twosComplement(value: bigint, size: number | undefined): number[] {
  const bytes: number[] = [];
  let rest = value;
  do {
    bytes.unshift(Number(BigInt.asUintN(8, rest)));
    rest >>= 8n;
  } while (!(rest === 0n && bytes[0]! < 0x80) && !(rest === -1n && bytes[0]! >= 0x80));
  if (size === undefined) return bytes;
  if (bytes.length > size) fail(String(value), `held by ${size} bytes`);
  return [...Array<number>(size - bytes.length).fill(value < 0n ? 0xff : 0), ...bytes];
}

/** A long of Avro's binary encoding: zigzag, then seven bits a byte, the lowest first. */
function varint(value: bigint): number[] {
  let rest = value >= 0n ? value * 2n : -value * 2n - 1n;
  const bytes: number[] = [];
  do {
    const low = Number(rest & 0x7fn);
    rest >>= 7n;
    bytes.push(rest === 0n ? low : low | 0x80);
  } while (rest !== 0n);
  return bytes;
}

/** The digits and the scale of a decimal. */
function decimalParts(value: unknown): { unscaled: bigint; scale: number; digits: number } {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (typeof value !== 'string' || match === null) fail(value, 'a decimal');
  const fraction = match[3] ?? '';
  const digits = `${match[2]}${fraction}`.replace(/^0+(?=\d)/, '');
  return {
    unscaled: BigInt(`${match[1]}${digits}`),
    scale: fraction.length,
    digits: digits.replace(/^0+/, '').length,
  };
}

function bytesOf(
  value: unknown,
  scalar: string | undefined,
  logical: Json,
  size: number | undefined,
): number[] {
  if (typeof value !== 'string') fail(value, 'bytes');
  let bytes: number[];
  switch (logical['logicalType']) {
    case 'decimal': {
      const scale = typeof logical['scale'] === 'number' ? logical['scale'] : 0;
      const parts = decimalParts(value);
      if (parts.scale > scale) fail(value, `a decimal of scale ${scale}`);
      const unscaled = parts.unscaled * 10n ** BigInt(scale - parts.scale);
      if (String(unscaled < 0n ? -unscaled : unscaled).length > Number(logical['precision'])) {
        fail(value, `a decimal of precision ${String(logical['precision'])}`);
      }
      bytes = twosComplement(unscaled, size);
      break;
    }
    case 'big-decimal': {
      // As the Java library writes BigDecimal: the bytes of the digits, then the scale.
      const parts = decimalParts(value);
      const digits = twosComplement(parts.unscaled, undefined);
      bytes = [...varint(BigInt(digits.length)), ...digits, ...varint(BigInt(parts.scale))];
      break;
    }
    case 'uuid':
      if (!UUID.test(value)) fail(value, 'a UUID');
      bytes = [...Buffer.from(value.replaceAll('-', ''), 'hex')];
      break;
    case 'duration': {
      const match = DURATION.exec(value);
      if (match === null || value === 'P' || value.endsWith('T')) fail(value, 'a duration');
      const number = (index: number): number => Number(match[index] ?? 0);
      const fraction = (match[8] ?? '').padEnd(3, '0');
      if (/[^0]/.test(fraction.slice(3))) fail(value, 'a whole number of milliseconds');
      const millis =
        (number(5) * 3600 + number(6) * 60 + number(7)) * 1000 + Number(fraction.slice(0, 3));
      const parts = [number(1) * 12 + number(2), number(3) * 7 + number(4), millis];
      if (parts.some((part) => part >= 2 ** 32)) fail(value, 'a duration of Avro');
      bytes = parts.flatMap((part) => [...Buffer.from(new Uint32Array([part]).buffer)]);
      break;
    }
    default:
      bytes = [...Buffer.from(value, scalar === 'bytes' ? 'base64' : 'utf8')];
  }
  if (size !== undefined && bytes.length !== size) fail(value, `${size} bytes`);
  return bytes;
}

/** Bytes as Avro's JSON writes them: a string of the characters of their values. */
function codePoints(bytes: number[]): string {
  return String.fromCharCode(...bytes);
}

function encodePrimitive(value: unknown, shape: Primitive): unknown {
  if (shape.json) return JSON.stringify(value);
  switch (shape.type) {
    case 'null':
      return value === null ? null : fail(value, 'null');
    case 'boolean':
      return typeof value === 'boolean' ? value : fail(value, 'a boolean');
    case 'int':
    case 'long':
      return integerOf(value, shape);
    case 'float':
    case 'double':
      return typeof value === 'number' ? value : fail(value, 'a number');
    case 'string':
      return typeof value === 'string' ? value : fail(value, 'a string');
    default:
      return codePoints(bytesOf(value, shape.scalar, shape.logical, undefined));
  }
}

/**
 * A value of the model in Avro's JSON. As a default, a value of a union is one of its first
 * branch; with `wrap`, as the JSON encoding has it: of the first branch it is a value of, in an
 * object whose key names the branch, but for null.
 */
function encode(
  value: unknown,
  shape: Shape,
  schema: AvroSchema,
  scope: Scope,
  wrap: boolean,
): unknown {
  switch (shape.kind) {
    case 'union': {
      const branches = schema as AvroSchema[];
      for (const branch of wrap ? branches : branches.slice(0, 1)) {
        const key = keyIn(branch, scope);
        const expected = shape.branches.find((item) => keyOf(item) === key)!;
        try {
          const encoded = encode(value, expected, branch, scope, wrap);
          return wrap && key !== 'null' ? { [key]: encoded } : encoded;
        } catch (error) {
          if (!(error instanceof Invalid)) throw error;
        }
      }
      return fail(value, 'a value of the union');
    }
    case 'array': {
      if (!Array.isArray(value)) fail(value, 'an array');
      const inner = record(schema)?.['items'] as AvroSchema;
      return value.map((item) => encode(item, shape.items, inner, scope, wrap));
    }
    case 'map': {
      const object = record(value) ?? fail(value, 'a map');
      const inner = record(schema)?.['values'] as AvroSchema;
      return Object.fromEntries(
        Object.entries(object).map(([key, item]) => [
          key,
          encode(item, shape.values, inner, scope, wrap),
        ]),
      );
    }
    case 'primitive':
      return encodePrimitive(value, shape);
    case 'named': {
      const definition = shape.definition;
      const written = scope.file.byName.get(definition.fullName)!;
      const inner: Scope = { ...scope, ns: definition.namespace };
      switch (definition.kind) {
        case 'enum': {
          const symbol = definition.symbols.find((item) => isDeepStrictEqual(item.value, value));
          return symbol?.name ?? fail(value, `a value of ${definition.fullName}`);
        }
        case 'fixed':
          return codePoints(bytesOf(value, definition.scalar, definition.logical, definition.size));
        default: {
          const fields = items(written['fields']);
          if (definition.wrapper) {
            const field = definition.fields[0]!;
            return {
              value: encode(value, field.type, fields[0]!['type'] as AvroSchema, inner, wrap),
            };
          }
          const object = record(value) ?? fail(value, `a ${definition.fullName}`);
          const names = new Set(definition.fields.map((field) => field.modelName));
          for (const key of Object.keys(object)) {
            if (!names.has(key)) fail(value, `a ${definition.fullName}, without "${key}"`);
          }
          return Object.fromEntries(
            definition.fields.map((field, index) => {
              const given = Object.hasOwn(object, field.modelName)
                ? { value: object[field.modelName] }
                : (field.default ??
                  fail(value, `a ${definition.fullName} with "${field.modelName}"`));
              const type = fields[index]!['type'] as AvroSchema;
              return [field.name, encode(given.value, field.type, type, inner, wrap)];
            }),
          );
        }
      }
    }
  }
}

// The files, read back against the model.

interface Counts {
  files: number;
  definitions: number;
  fields: number;
  symbols: number;
  defaults: number;
  protocols: number;
  messages: number;
  parameters: number;
}

class ReadBack {
  readonly counts: Counts = {
    files: 0,
    definitions: 0,
    fields: 0,
    symbols: 0,
    defaults: 0,
    protocols: 0,
    messages: 0,
    parameters: 0,
  };

  readonly #counted = new Set<string>();

  file(path: string, json: unknown, shape: Shape | ProtocolShape): void {
    this.counts.files++;
    const file = new Definitions(json);
    const scope: Scope = { file, ns: undefined, reached: new Set() };
    if ('messages' in shape) this.#protocol(shape, record(json) ?? {}, scope, path);
    else this.#schema(shape, json as AvroSchema, scope, path);
    // The file has no definitions but those that the model gives it.
    expect([...file.byName.keys()].sort(), path).toEqual([...scope.reached].sort());
  }

  #schema(shape: Shape, schema: AvroSchema, scope: Scope, where: string): void {
    switch (shape.kind) {
      case 'primitive': {
        const attributes = { ...shape.logical, ...shape.props };
        const expected =
          Object.keys(attributes).length === 0 ? shape.type : { type: shape.type, ...attributes };
        expect(schema, where).toEqual(expected);
        return;
      }
      case 'array':
      case 'map': {
        const member = shape.kind === 'array' ? 'items' : 'values';
        const { [member]: inner, ...rest } = record(schema) ?? {};
        expect(rest, where).toEqual({ type: shape.kind, ...shape.props });
        const expected = shape.kind === 'array' ? shape.items : shape.values;
        this.#schema(expected, inner as AvroSchema, scope, `${where}/${member}`);
        return;
      }
      case 'union': {
        expect(Array.isArray(schema), `${where} is a union`).toBe(true);
        const branches = schema as AvroSchema[];
        const keys = branches.map((branch) => keyIn(branch, scope));
        expect([...keys].sort(), where).toEqual(shape.branches.map(keyOf).sort());
        branches.forEach((branch, index) => {
          const expected = shape.branches.find((item) => keyOf(item) === keys[index])!;
          this.#schema(expected, branch, scope, `${where}/${keys[index]}`);
        });
        return;
      }
      case 'named': {
        const definition = shape.definition;
        expect(keyIn(schema, scope), where).toBe(definition.fullName);
        if (scope.reached.has(definition.fullName)) return;
        scope.reached.add(definition.fullName);
        const written = scope.file.byName.get(definition.fullName) ?? {};
        this.#definition(definition, written, scope);
      }
    }
  }

  #definition(shape: Definition, json: Json, scope: Scope): void {
    const first = !this.#counted.has(shape.fullName);
    if (first) {
      this.#counted.add(shape.fullName);
      this.counts.definitions++;
    }
    const where = shape.fullName;
    const head: Json = { type: shape.kind, name: shape.name };
    if (shape.namespace !== undefined) head['namespace'] = shape.namespace;
    if (shape.doc !== undefined) head['doc'] = shape.doc;
    if (shape.aliases.length > 0) head['aliases'] = shape.aliases;
    switch (shape.kind) {
      case 'record':
      case 'error': {
        const { fields, ...rest } = json;
        expect(rest, where).toEqual({ ...head, ...shape.props });
        const written = items(fields);
        expect(
          written.map((field) => field['name']),
          where,
        ).toEqual(shape.fields.map((field) => field.name));
        const inner: Scope = { ...scope, ns: shape.namespace };
        shape.fields.forEach((field, index) => {
          if (first) this.counts.fields++;
          this.#field(field, written[index]!, inner, `${where}.${field.name}`, first);
        });
        return;
      }
      case 'enum':
        if (first) this.counts.symbols += shape.symbols.length;
        expect(json, where).toEqual({
          ...head,
          symbols: shape.symbols.map((symbol) => symbol.name),
          ...(shape.symbolDefault === undefined ? {} : { default: shape.symbolDefault }),
          ...shape.props,
        });
        return;
      case 'fixed':
        expect(json, where).toEqual({
          ...head,
          size: shape.size,
          ...shape.logical,
          ...shape.props,
        });
    }
  }

  #field(shape: FieldShape, json: Json, scope: Scope, where: string, count: boolean): void {
    const { type, default: written, ...rest } = json;
    const head: Json = { name: shape.name };
    if (shape.doc !== undefined) head['doc'] = shape.doc;
    if (shape.order !== undefined) head['order'] = shape.order;
    if (shape.aliases.length > 0) head['aliases'] = shape.aliases;
    expect(rest, where).toEqual({ ...head, ...shape.props });
    this.#schema(shape.type, type as AvroSchema, scope, where);
    if (shape.default === undefined) {
      expect(written, `${where} has no default`).toBeUndefined();
      return;
    }
    if (count) this.counts.defaults++;
    const expected = encode(shape.default.value, shape.type, type as AvroSchema, scope, false);
    expect(written, `the default of ${where}`).toEqual(expected);
  }

  #protocol(shape: ProtocolShape, json: Json, scope: Scope, where: string): void {
    this.counts.protocols++;
    const { types, messages, ...rest } = json;
    expect(Array.isArray(types), where).toBe(true);
    expect(rest, where).toEqual({
      protocol: shape.name,
      ...(shape.namespace === undefined ? {} : { namespace: shape.namespace }),
      ...(shape.doc === undefined ? {} : { doc: shape.doc }),
      ...shape.props,
    });
    const inner: Scope = { ...scope, ns: shape.namespace };
    const written = record(messages) ?? {};
    expect(Object.keys(written).sort(), where).toEqual(
      shape.messages.map((message) => message.name).sort(),
    );
    for (const message of shape.messages) {
      this.counts.messages++;
      const at = `${where} ${message.name}`;
      const { request, response, errors, ...other } = record(written[message.name]) ?? {};
      expect(other, at).toEqual({
        ...(message.doc === undefined ? {} : { doc: message.doc }),
        ...(message.oneWay ? { 'one-way': true } : {}),
        ...message.props,
      });
      const parameters = items(request);
      expect(
        parameters.map((parameter) => parameter['name']),
        at,
      ).toEqual(message.request.map((parameter) => parameter.name));
      message.request.forEach((parameter, index) => {
        this.counts.parameters++;
        this.#field(parameter, parameters[index]!, inner, `${at}(${parameter.name})`, true);
      });
      this.#schema(message.response, response as AvroSchema, inner, `${at} response`);
      if (message.errors.length === 0) {
        expect(errors, at).toBeUndefined();
      } else {
        const list = errors as AvroSchema[];
        expect(list, at).toHaveLength(message.errors.length);
        message.errors.forEach((error, index) =>
          this.#schema(named(error), list[index]!, inner, `${at} errors`),
        );
      }
    }
  }
}

/**
 * Reads the files back against the model: each file the model gives is there, with the schemas,
 * names, namespaces, docs, aliases, attributes and defaults that the model gives, and no other
 * definitions. `fallBack` names the definitions that are written in the namespace `oecm`.
 */
function readBack(model: ModelResult, result: ExportResult, fallBack: string[] = []): Counts {
  const expected = new Expected(model, fallBack);
  expect(result.files.map((file) => file.path).sort()).toEqual([...expected.files.keys()].sort());
  const reader = new ReadBack();
  for (const file of result.files) {
    reader.file(file.path, JSON.parse(file.content), expected.files.get(file.path)!);
  }
  return reader.counts;
}

/** The definitions of the constructs that are written in the namespace `oecm`. */
const FALLBACK_NAMES = ['Money'];

/** Values of the model, by the file of their schema. */
const VALUES: Readonly<Record<string, unknown>> = {
  'shop/Order.avsc': {
    id: '0b8e1a8c-4a1e-4b7b-9d6f-2f0b6d7c9a10',
    created: '2026-03-01T09:30:00.123456Z',
    lines: [
      {
        product: {
          id: '5f1c2d3e-0000-4000-8000-000000000001',
          name: 'Lamp',
          price: { amount: '12.50', currency: 'EUR' },
          status: 'sold-out',
          kind: 'physical',
          tags: ['new', 'sale'],
          attributes: { color: 'red' },
          stock: { '1': 5 },
          dimensions: { width: 10.5, height: 20 },
          payment: { provider: 'example-pay' },
          rating: 4,
          'legacy-code': 'L-1',
        },
        quantity: 2,
      },
      {
        product: {
          id: '5f1c2d3e-0000-4000-8000-000000000002',
          name: 'Bulb',
          price: { amount: '-0.05', currency: 'USD' },
          payment: { number: '4111', expires: '2027-01-31' },
        },
      },
    ],
    note: 'Fragile.',
    shipTo: { street: '1 Example Way', city: 'Example City' },
    serial: '0b8e1a8c-4a1e-4b7b-9d6f-2f0b6d7c9a10',
    history: [{ at: '2026-03-01T10:00:00+01:00', status: 'in-stock' }],
  },
  'shop/Scalars.avsc': {
    flag: false,
    text: 'é',
    raw: 'AAH/',
    integer: -3000000000,
    int8: 127,
    int16: -32768,
    int32: 2147483647,
    int64: -4294967297,
    uint8: 255,
    uint16: 65535,
    uint32: 4294967295,
    uint64: 9007199254740990,
    number: 0.1,
    float32: 1.5,
    float64: -2.5,
    decimal: '9999999.99',
    anyDecimal: '-0.001',
    date: '1969-12-31',
    time: '23:59:59.999+05:30',
    dateTime: '1969-12-31T23:59:59.999999Z',
    duration: 'P1DT2H',
    uuid: '00000000-0000-4000-8000-000000000000',
    nothing: null,
  },
  'shop/Times.avsc': {
    timeMillis: '23:59:59.999',
    timeMicros: '00:00:00.000001',
    timestampMillis: '2026-03-01T09:30:00.5-02:00',
    timestampNanos: '1970-01-01T00:00:00.000000123Z',
    localMillis: '2026-03-01T09:30:00+05:00',
    localMicros: '2026-03-01T09:30:00.000001Z',
    localNanos: '1970-01-01T01:00:00.000000001+01:00',
    days: -1,
    country: 'DE',
    period: 'P2M1DT1.25S',
    guid: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
    cents: '-0.01',
    blob: 'AAAA',
    text: 'ő',
  },
  'shop/Payment.avsc': 'WELCOME',
  'shop/Extras.avsc': {
    version: 'v1',
    answer: 42,
    ratio: 0.5,
    enabled: true,
    empty: null,
    config: { a: 1 },
    pair: ['b', 2],
    anything: [1, 'two', { three: 3 }],
    tree: ['leaf', ['branch', 'leaf']],
  },
  'shop/Node.avsc': { name: 'root', children: [{ name: 'child', children: [] }] },
  'shop/History.avsc': [{ at: '2026-03-01T10:00:00Z', status: 'unknown' }],
  'shop/PriceChanged.avsc': { sku: 'L-1', price: { amount: '1.00', currency: 'EUR' } },
};

/** The values in the JSON encoding of Avro, by the file of their schema. */
function encodedValues(model: ModelResult, result: ExportResult): Map<string, string> {
  const expected = new Expected(model, FALLBACK_NAMES);
  const encoded = new Map<string, string>();
  for (const [path, value] of Object.entries(VALUES)) {
    const schema = JSON.parse(contentOf(result, path)) as AvroSchema;
    const scope: Scope = { file: new Definitions(schema), ns: undefined, reached: new Set() };
    const shape = expected.files.get(path) as Shape;
    encoded.set(path, JSON.stringify(encode(value, shape, schema, scope, true)));
  }
  return encoded;
}

const CASES = {
  names: `components: { c: {} }
interfaces:
  i: { provider: c }
  j: { provider: c, formats: { avro: { protocol: I } } }
types:
  1st-type: { fields: [{ name: x, scalar: string }] }
  string-name: { name: string, fields: [{ name: x, scalar: string }] }
  order: { fields: [{ name: x, scalar: string }] }
  a-b: { name: A-B, fields: [{ name: x, scalar: string }] }
  a_b: { name: A_B, fields: [{ name: x, scalar: string }] }
  thing:
    fields:
      - { name: id-code, scalar: string }
      - { name: id_code, scalar: string }
      - name: mode
        enum: [{ name: on-off }, { name: on_off }, { name: 2x }]
  aliased:
    formats: { avro: { aliases: [Order, Other] } }
    fields:
      - { name: a, scalar: string, formats: { avro: { aliases: [b, c] } } }
      - { name: b, scalar: string, formats: { avro: { aliases: [c] } } }
  aliased-too:
    formats: { avro: { aliases: [Other] } }
    fields: [{ name: x, scalar: string }]
operations:
  get-x:
    name: get-x
    interface: i
    input: { fields: [{ name: a-b, scalar: string }, { name: a_b, scalar: string }] }
    bindings: { avro: {} }
  get-x2:
    name: get_x
    interface: i
    bindings: { avro: {} }
  ping:
    interface: j
    bindings: { avro: {} }
models:
  - namespace: shop-admin
    types:
      user: { fields: [{ name: x, scalar: string }] }
`,
  blocks: `components: { c: {} }
formats: { avro: { properties: { a: 1 } } }
interfaces:
  i: { provider: c, formats: { avro: { oneWay: true } } }
types:
  code:
    scalar: string
    formats: { avro: { aliases: [Code2], default: x, protocol: P } }
  shape:
    fields: [{ name: x, scalar: string }]
    formats: { avro: { logicalType: uuid, default: x } }
  color:
    enum: [{ name: red }, { name: green }]
    formats: { avro: { logicalType: uuid, default: blue } }
  holder:
    fields:
      - name: either
        union: [{ scalar: string }, { scalar: int32 }]
        formats: { avro: { typeProperties: { x: 1 } } }
      - name: ref
        type: shape
        formats: { avro: { typeProperties: { x: 1 } } }
messages:
  m:
    payload: { scalar: string }
    formats: { avro: { properties: { a: 1 } } }
`,
  logical: `types:
  stamp:
    scalar: bytes
    formats: { avro: { type: fixed, size: 8 } }
  numbers:
    fields:
      - { name: a, scalar: int32, formats: { avro: { logicalType: uuid } } }
      - { name: b, list: { scalar: string }, formats: { avro: { logicalType: date } } }
      - { name: c, type: stamp, formats: { avro: { logicalType: duration } } }
      - { name: d, scalar: string, formats: { avro: { type: bytes, logicalType: decimal } } }
      - { name: e, scalar: decimal, precision: 2, scale: 3 }
      - { name: f, scalar: decimal, precision: 2, scale: 3, formats: { avro: { type: fixed, size: 4 } } }
      - { name: g, scalar: decimal, formats: { avro: { type: fixed, size: 4 } } }
      - { name: h, scalar: decimal, precision: 12, formats: { avro: { type: fixed, size: 4 } } }
`,
  protocols: `components: { c: {} }
interfaces:
  i: { provider: c }
types:
  problem: { fields: [{ name: title, scalar: string }] }
operations:
  with-output:
    interface: i
    output: { scalar: string }
    formats: { avro: { oneWay: true } }
    bindings: { avro: {} }
  with-errors:
    interface: i
    errors: [{ name: failed, type: problem, formats: { avro: { logicalType: uuid } } }]
    formats: { avro: { oneWay: true } }
    bindings: { avro: {} }
  with-input:
    interface: i
    input:
      fields: [{ name: x, scalar: string }]
      formats: { avro: { logicalType: uuid, properties: { a: 1 } } }
    bindings: { avro: {} }
`,
  defaults: `types:
  values:
    fields:
      - { name: precise, scalar: date-time, default: '2026-03-01T09:30:00.123456789Z' }
      - { name: early, scalar: time, default: '09:30:00.000000001', formats: { avro: { type: long } } }
      - { name: long, scalar: decimal, precision: 3, scale: 1, default: '123.4' }
`,
};

/** The JSON of a file of an export. */
function jsonOf(result: ExportResult, path: string): Json {
  return JSON.parse(contentOf(result, path)) as Json;
}

/** The fields of a record, by name, as a file has them. */
function fieldsOf(definition: Json): Record<string, Json> {
  return Object.fromEntries(items(definition['fields']).map((field) => [field['name'], field]));
}

describe('Avro export', () => {
  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = avro.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual([
      'orders/Money.avsc',
      'orders/Order.avsc',
      'orders/OrderItem.avsc',
      'orders/OrderPlaced.avsc',
      'orders/OrderPlacedKey.avsc',
      'orders/OrderShipped.avsc',
      'orders/OrderShippedKey.avsc',
      'orders/OrderStatus.avsc',
      'orders/Orders.avpr',
      'orders/Problem.avsc',
    ]);
    await expectGolden('platform/avro', result);
    parseAll(result);
    expect(readBack(model, result)).toEqual({
      files: 10,
      definitions: 8,
      fields: 24,
      symbols: 4,
      defaults: 11,
      protocols: 1,
      messages: 3,
      parameters: 4,
    });
  });

  it('exports every construct, and reports what Avro cannot hold', async () => {
    const model = await loadConstructs();
    const result = avro.export(model);
    await expectGolden('avro', result);
    expect(messages(result)).toEqual([
      'export-left-out: Avro has no type for "tree", whose value holds values of it without a record between; it is written as JSON text',
      'export-left-out: Avro has only strings as keys of maps; the keys are written as strings',
      'export-missing-member: Avro needs a name for each variant of a union that it defines a type for; variant 5 of "Payment" is written as "PaymentVariant5"',
      'export-ignored-member: Avro has no message for "daily-report", which has no Avro binding; "oneWay" of its block is left out',
      'export-left-out: Avro protocols have no requests that the provider sends; "notify" is left out',
      'export-ignored-member: Avro has no protocol for "reports", which has no Avro requests; "protocol" of its block is left out',
      'export-ignored-member: Avro orders the fields of records, not the parameters of requests; "order" of the block of "name" is left out of "add-product"',
      'export-ignored-member: Avro orders the fields of records, not the parameters of requests; "order" of the block of "rating" is left out of "add-product"',
      'export-left-out: Avro protocols have no streams; "streaming" of "count-products" is left out',
      'export-invalid-name: Avro refers from a namespace to types of no namespace only by names that the namespace qualifies, and "Product" in "com.example.catalogue" refers to "Money"; "Money" is written in the namespace "oecm"',
      'export-invalid-name: Avro needs names of letters, digits and "_" that do not start with a digit; the field "legacy-code" is written as "legacy_code"',
    ]);
    expect(paths(result)).toEqual([
      '/types/tree',
      '/models/0/types/product/fields/7/keys',
      '/models/0/types/payment/union/4',
      '/models/0/operations/daily-report/formats/avro/oneWay',
      '/models/0/operations/notify/action',
      '/models/0/interfaces/reports/formats/avro/protocol',
      '/models/0/types/product/fields/1/formats/avro/order',
      '/models/0/types/product/fields/10/formats/avro/order',
      '/models/0/operations/count-products/streaming',
      '/types/money',
      '/models/0/types/product/fields/11/name',
    ]);
    const parsed = parseAll(result);
    const store = parsed.get('shop/Store.avpr') as AvroProtocol;
    expect(store.getName()).toBe('shop.Store');
    const requests = store.getMessages();
    expect(Object.keys(requests).sort()).toEqual([
      'addProduct',
      'countProducts',
      'getProduct',
      'ping',
      'search',
    ]);
    expect(Object.keys(requests).filter((name) => requests[name]!.oneWay)).toEqual(['ping']);
    expect(readBack(model, result, FALLBACK_NAMES)).toEqual({
      files: 26,
      definitions: 30,
      fields: 95,
      symbols: 5,
      defaults: 76,
      protocols: 3,
      messages: 7,
      parameters: 18,
    });
  });

  it('writes schemas that hold the values of the model', async () => {
    const model = await loadConstructs();
    const result = avro.export(model);
    const encoded = encodedValues(model, result);
    for (const [path, text] of encoded) {
      const type = avroJs.parse(contentOf(result, path)) as AvroType;
      const value = type.fromString(text);
      expect(type.isValid(value), path).toBe(true);
      const read = type.fromBuffer(type.toBuffer(value));
      expect(JSON.parse(type.toString(read)), path).toEqual(JSON.parse(text));
    }
    // The JSON encoding: unions as objects that name the branch, bytes as characters.
    expect(JSON.parse(encoded.get('shop/Payment.avsc')!)).toEqual({ string: 'WELCOME' });
    const order = JSON.parse(encoded.get('shop/Order.avsc')!) as Json;
    expect(order['shipTo']).toEqual({
      'shop.Address': { street: '1 Example Way', city: 'Example City' },
    });
    const lines = order['lines'] as Json[];
    const product = record(lines[1]?.['product']) ?? {};
    expect(product['payment']).toEqual({
      'shop.PaymentCard': { number: '4111', expires: 20849 },
    });
    expect(product['status']).toBe('IN_STOCK');
    expect(product['price']).toEqual({ amount: '\u00fb', currency: 'USD' });
    expect(record(lines[0]?.['product'])?.['payment']).toEqual({
      'shop.PaymentVariant5': { provider: 'example-pay' },
    });
  });

  it('writes the same bytes for the same model', async () => {
    const contents = (result: ExportResult): string[] => result.files.map((file) => file.content);
    expect(contents(avro.export(await loadExample()))).toEqual(
      contents(avro.export(await loadExample())),
    );
    expect(contents(avro.export(await loadConstructs()))).toEqual(
      contents(avro.export(await loadConstructs())),
    );
  });

  it('renames what Avro cannot have as a name, or has already', async () => {
    const result = avro.export(await modelOf(CASES.names));
    const naming = 'Avro needs names of letters, digits and "_" that do not start with a digit';
    const taken = 'Avro needs aliases to differ from the names of';
    expect(messages(result)).toEqual([
      `export-invalid-name: Avro needs namespaces of names of letters, digits and "_" that do not start with a digit; the namespace "shop-admin" is written as "shop_admin"`,
      `export-invalid-name: ${naming}; the type "1stType" is written as "_1stType"`,
      `export-invalid-name: ${naming}; the type "A-B" is written as "A_B"`,
      'export-invalid-name: "A_B" is defined already without a namespace, so the type "A_B" is written as "A_B_2"',
      'export-invalid-name: "string" is a primitive type of Avro, so the type "string" is written as "string_2"',
      `export-invalid-name: ${naming}; the field "id-code" is written as "id_code"`,
      'export-invalid-name: "Thing" has a field "id_code" already, so the field "id_code" is written as "id_code_2"',
      `export-invalid-name: ${naming}; the enum value "on-off" is written as "on_off"`,
      'export-invalid-name: "ThingMode" has a symbol "on_off" already, so the enum value "on_off" is written as "on_off_2"',
      `export-invalid-name: ${naming}; the enum value "2x" is written as "_2x"`,
      `export-invalid-name: ${naming}; the operation "get-x" is written as "get_x"`,
      `export-invalid-name: ${naming}; the field "a-b" is written as "a_b"`,
      'export-invalid-name: "get_x" has a parameter "a_b" already, so the field "a_b" is written as "a_b_2"',
      'export-invalid-name: "I" has a message "get_x" already, so the operation "get_x" is written as "get_x_2"',
      'export-invalid-name: "I" is a protocol already without a namespace, so the protocol "I" is written as "I_2"',
      `export-ignored-member: ${taken} types and other aliases, and "Order", the alias "Order" of "Aliased", is taken; it is left out`,
      `export-ignored-member: ${taken} fields and other aliases, and the alias "b" of the field "a" is taken; it is left out`,
      `export-ignored-member: ${taken} fields and other aliases, and the alias "c" of the field "b" is taken; it is left out`,
      `export-ignored-member: ${taken} types and other aliases, and "Other", the alias "Other" of "AliasedToo", is taken; it is left out`,
    ]);
    expect(paths(result)).toEqual([
      '/models/0/namespace',
      '/types/1st-type',
      '/types/a-b/name',
      '/types/a_b/name',
      '/types/string-name/name',
      '/types/thing/fields/0/name',
      '/types/thing/fields/1/name',
      '/types/thing/fields/2/enum/0/name',
      '/types/thing/fields/2/enum/1/name',
      '/types/thing/fields/2/enum/2/name',
      '/operations/get-x/name',
      '/operations/get-x/input/fields/0/name',
      '/operations/get-x/input/fields/1/name',
      '/operations/get-x2/name',
      '/interfaces/j/formats/avro/protocol',
      '/types/aliased/formats/avro/aliases/0',
      '/types/aliased/fields/0/formats/avro/aliases/0',
      '/types/aliased/fields/1/formats/avro/aliases/0',
      '/types/aliased-too/formats/avro/aliases/0',
    ]);
    expect(result.files.map((file) => file.path)).toEqual([
      'A_B.avsc',
      'A_B_2.avsc',
      'Aliased.avsc',
      'AliasedToo.avsc',
      'I.avpr',
      'I_2.avpr',
      'Order.avsc',
      'Thing.avsc',
      '_1stType.avsc',
      'shop_admin/User.avsc',
      'string_2.avsc',
    ]);
    parseAll(result);
    const thing = jsonOf(result, 'Thing.avsc');
    expect(Object.keys(fieldsOf(thing))).toEqual(['id_code', 'id_code_2', 'mode']);
    expect(fieldsOf(thing)['mode']?.['type']).toEqual([
      'null',
      { type: 'enum', name: 'ThingMode', symbols: ['on_off', 'on_off_2', '_2x'] },
    ]);
    const aliased = jsonOf(result, 'Aliased.avsc');
    expect(aliased['aliases']).toEqual(['Other']);
    expect(fieldsOf(aliased)['a']?.['aliases']).toEqual(['c']);
    expect(fieldsOf(aliased)['b']?.['aliases']).toBeUndefined();
    expect(jsonOf(result, 'AliasedToo.avsc')['aliases']).toBeUndefined();
    const i = jsonOf(result, 'I.avpr');
    expect(Object.keys(record(i['messages']) ?? {})).toEqual(['get_x', 'get_x_2']);
    const getX = record(record(i['messages'])?.['get_x']) ?? {};
    expect(items(getX['request']).map((parameter) => parameter['name'])).toEqual(['a_b', 'a_b_2']);
    expect(jsonOf(result, 'I_2.avpr')['protocol']).toBe('I_2');
    expect(jsonOf(result, 'shop_admin/User.avsc')['namespace']).toBe('shop_admin');
    expect(jsonOf(result, 'string_2.avsc')['name']).toBe('string_2');
  });

  it('leaves out the members of blocks that do not apply', async () => {
    const result = avro.export(await modelOf(CASES.blocks));
    const none = (member: string, of: string): string =>
      `export-ignored-member: Avro has no place for "${member}" of ${of}; it is left out`;
    expect(messages(result)).toEqual([
      none('properties', 'the model'),
      none('protocol', 'a type'),
      none('oneWay', 'an interface'),
      none('properties', 'a message'),
      'export-ignored-member: Avro gives aliases only to records, enums and fixed, and "code" is not written as one; "aliases" of its block is left out',
      'export-ignored-member: Avro gives a default symbol only to enums, and "code" is not written as one; "default" of its block is left out',
      'export-ignored-member: Avro annotates only primitive types and fixed with logical types, and "color" is written as an enum; "logicalType" of its block is left out',
      'export-ignored-member: Avro gives a default symbol only to enums, and "shape" is not written as one; "default" of its block is left out',
      'export-ignored-member: Avro annotates only primitive types and fixed with logical types, and "shape" is written as a record; "logicalType" of its block is left out',
      'export-ignored-member: "blue" is not a value of the enum "Color"; "default" of its block is left out',
      'export-ignored-member: Avro has no attributes of unions; "typeProperties" of the block is left out',
      'export-ignored-member: Avro has no attributes of a reference to "Shape"; "typeProperties" of the block is left out',
    ]);
    expect(paths(result)).toEqual([
      '/formats/avro/properties',
      '/types/code/formats/avro/protocol',
      '/interfaces/i/formats/avro/oneWay',
      '/messages/m/formats/avro/properties',
      '/types/code/formats/avro/aliases',
      '/types/code/formats/avro/default',
      '/types/color/formats/avro/logicalType',
      '/types/shape/formats/avro/default',
      '/types/shape/formats/avro/logicalType',
      '/types/color/formats/avro/default',
      '/types/holder/fields/0/formats/avro/typeProperties',
      '/types/holder/fields/1/formats/avro/typeProperties',
    ]);
    parseAll(result);
    expect(jsonOf(result, 'Code.avsc') as unknown).toBe('string');
    expect(jsonOf(result, 'Color.avsc')).toEqual({
      type: 'enum',
      name: 'Color',
      symbols: ['red', 'green'],
    });
    expect(Object.keys(jsonOf(result, 'Shape.avsc'))).toEqual(['type', 'name', 'fields']);
    const holder = fieldsOf(jsonOf(result, 'Holder.avsc'));
    expect(holder['either']?.['type']).toEqual(['null', 'string', 'int']);
    expect(record((holder['ref']?.['type'] as unknown[])[1])?.['x']).toBeUndefined();
    expect(jsonOf(result, 'M.avsc') as unknown).toBe('string');
  });

  it('writes the logical types that annotate the types they are given for', async () => {
    const result = avro.export(await modelOf(CASES.logical));
    const ignored = (why: string): string =>
      `export-ignored-member: ${why}; "logicalType" of the block is left out`;
    const scale =
      'export-left-out: Avro needs the scale of a decimal to be at most its precision, and the scale is 3 with a precision of 2';
    expect(messages(result)).toEqual([
      ignored('Avro annotates only string and fixed of 16 bytes with the logical type "uuid"'),
      ignored('Avro annotates only primitive types and fixed with logical types'),
      ignored(
        'Avro annotates a fixed with a logical type where it defines it, not where it refers to "Stamp"',
      ),
      ignored('Avro needs the precision of a decimal, and the value is not a decimal with one'),
      `${scale}; the decimal is written as big-decimal`,
      `${scale}; the fixed has no logical type`,
      'export-left-out: Avro writes a decimal in a fixed only with its precision, which the value does not have; the fixed has no logical type',
      'export-left-out: A fixed of 4 bytes holds decimals of at most 9 digits, and the precision is 12; the fixed has no logical type',
    ]);
    const field = '/types/numbers/fields';
    expect(paths(result)).toEqual([
      `${field}/0/formats/avro/logicalType`,
      `${field}/1/formats/avro/logicalType`,
      `${field}/2/formats/avro/logicalType`,
      `${field}/3/formats/avro/logicalType`,
      `${field}/4`,
      `${field}/5`,
      `${field}/6`,
      `${field}/7`,
    ]);
    parseAll(result);
    const numbers = fieldsOf(jsonOf(result, 'Numbers.avsc'));
    const types = Object.fromEntries(
      Object.entries(numbers).map(([name, value]) => [name, (value['type'] as unknown[])[1]]),
    );
    expect(types).toEqual({
      a: 'int',
      b: { type: 'array', items: 'string' },
      c: { type: 'fixed', name: 'Stamp', size: 8 },
      d: 'bytes',
      e: { type: 'bytes', logicalType: 'big-decimal' },
      f: { type: 'fixed', name: 'NumbersF', size: 4 },
      g: { type: 'fixed', name: 'NumbersG', size: 4 },
      h: { type: 'fixed', name: 'NumbersH', size: 4 },
    });
  });

  it('writes one-way messages, requests and errors as Avro has them', async () => {
    const result = avro.export(await modelOf(CASES.protocols));
    const oneWay = (name: string, has: string): string =>
      `export-ignored-member: Avro has one-way messages only without a response and errors, and "${name}" has ${has}; "oneWay" of its block is left out`;
    const input = (member: string): string =>
      `export-ignored-member: Avro writes the fields of the input of "with-input" as the parameters of its request; "${member}" of the block is left out`;
    expect(messages(result)).toEqual([
      'export-ignored-member: Avro writes the fields of the error "failed" of "with-errors" as an error type; "logicalType" of the block is left out',
      oneWay('with-errors', 'errors'),
      input('logicalType'),
      input('properties'),
      oneWay('with-output', 'an output'),
    ]);
    expect(paths(result)).toEqual([
      '/operations/with-errors/errors/0/formats/avro/logicalType',
      '/operations/with-errors/formats/avro/oneWay',
      '/operations/with-input/input/formats/avro/logicalType',
      '/operations/with-input/input/formats/avro/properties',
      '/operations/with-output/formats/avro/oneWay',
    ]);
    parseAll(result);
    expect(record(jsonOf(result, 'I.avpr')['messages'])).toEqual({
      withErrors: { request: [], response: 'null', errors: ['WithErrorsFailed'] },
      withInput: {
        request: [{ name: 'x', type: ['null', 'string'], default: null }],
        response: 'null',
      },
      withOutput: { request: [], response: 'string' },
    });
  });

  it('leaves out defaults that are not values of their Avro types', async () => {
    const result = avro.export(await modelOf(CASES.defaults));
    const left = (name: string): string =>
      `export-left-out: The default of the field "${name}" is not a value of its Avro type; it is left out`;
    expect(messages(result)).toEqual([left('precise'), left('early'), left('long')]);
    expect(paths(result)).toEqual([
      '/types/values/fields/0/default',
      '/types/values/fields/1/default',
      '/types/values/fields/2/default',
    ]);
    parseAll(result);
    const fields = Object.values(fieldsOf(jsonOf(result, 'Values.avsc')));
    expect(fields.map((field) => field['default'])).toEqual([undefined, undefined, undefined]);
  });

  describe.skipIf(CLASSPATH === undefined)('with the Java library of Avro', () => {
    it('reads the files and the values as the specification of Avro does', async () => {
      const root = mkdtempSync(join(tmpdir(), 'oecm-avro-'));
      directories.push(root);
      const exports: Array<[string, ExportResult]> = [
        ['example', avro.export(await loadExample())],
        ['constructs', avro.export(await loadConstructs())],
      ];
      for (const [name, yaml] of Object.entries(CASES)) {
        exports.push([name, avro.export(await modelOf(yaml))]);
      }
      for (const [name, result] of exports) {
        for (const file of result.files) {
          const path = join(root, name, file.path);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, file.content);
        }
      }
      const constructs = await loadConstructs();
      const encoded = [...encodedValues(constructs, avro.export(constructs))];
      const values = join(mkdtempSync(join(tmpdir(), 'oecm-avro-values-')), 'values.json');
      directories.push(dirname(values));
      writeFileSync(
        values,
        JSON.stringify(encoded.map(([path, value]) => ({ file: `constructs/${path}`, value }))),
      );
      const checker = join(repository, 'packages/export/test/parsers/avro/CheckAvro.java');
      const output = JSON.parse(
        execFileSync('java', ['-cp', CLASSPATH ?? '', checker, root, values], {
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      ) as {
        files: Record<string, { names: string[]; invalidLogicalTypes: string[] }>;
        values: string[];
      };
      expect(Object.keys(output.files).sort()).toEqual(
        exports
          .flatMap(([name, result]) => result.files.map((file) => `${name}/${file.path}`))
          .sort(),
      );
      for (const [name, result] of exports) {
        for (const file of result.files) {
          const read = output.files[`${name}/${file.path}`];
          const names = [...new Definitions(JSON.parse(file.content)).byName.keys()].sort();
          expect(read?.names, file.path).toEqual(names);
          expect(read?.invalidLogicalTypes, file.path).toEqual([]);
        }
      }
      expect(output.values.map((value) => JSON.parse(value) as unknown)).toEqual(
        encoded.map(([, value]) => JSON.parse(value) as unknown),
      );
    }, 120_000);
  });
});
