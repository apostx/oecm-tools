import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  create,
  createFileRegistry,
  fromBinary,
  fromJson,
  getOption,
  ScalarType,
  toBinary,
  toJson,
  type DescEnum,
  type DescEnumValue,
  type DescExtension,
  type DescField,
  type DescFile,
  type DescMessage,
  type DescMethod,
  type DescOneof,
  type DescService,
  type FileRegistry,
  type JsonValue,
} from '@bufbuild/protobuf';
import {
  EnumOptionsSchema,
  EnumValueOptionsSchema,
  FieldOptionsSchema,
  FileDescriptorProtoSchema,
  FileDescriptorSetSchema,
  file_google_protobuf_any,
  file_google_protobuf_api,
  file_google_protobuf_descriptor,
  file_google_protobuf_duration,
  file_google_protobuf_empty,
  file_google_protobuf_field_mask,
  file_google_protobuf_source_context,
  file_google_protobuf_struct,
  file_google_protobuf_timestamp,
  file_google_protobuf_type,
  file_google_protobuf_wrappers,
  MessageOptionsSchema,
  MethodOptionsSchema,
  ServiceOptionsSchema,
} from '@bufbuild/protobuf/wkt';
import { kindOf, loadModel, pascalCase, type ModelResult } from '@oecm/core';
import { afterAll, describe, expect, it } from 'vitest';
import { protobuf, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, unknown>;

const BUF = join(repository, 'node_modules/.bin/buf');
/** The protoc to check the files with too, as `OECM_PROTOC=/path/to/protoc`. */
const PROTOC = process.env['OECM_PROTOC'];

const directories: string[] = [];
afterAll(async () => {
  await Promise.all(directories.map((path) => rm(path, { recursive: true, force: true })));
});

async function temporary(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'oecm-protobuf-'));
  directories.push(path);
  return path;
}

/** A model with every construct of the export, and the cases it reports. */
async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/protobuf/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

async function writeFiles(result: ExportResult): Promise<string> {
  const directory = await temporary();
  for (const file of result.files) {
    const path = join(directory, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.content);
  }
  return directory;
}

/** Runs a command; it must succeed without writing anything to stderr, such as a warning. */
function run(command: string, args: string[], cwd: string): void {
  const { status, stderr, error } = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (error) throw error;
  expect(stderr, `${command} ${args.join(' ')}`).toBe('');
  expect(status).toBe(0);
}

/**
 * Builds the files with buf, which compiles them as protoc does: it parses them, resolves every
 * name and checks the rules of proto3. The result has the well-known types and source info.
 */
async function build(result: ExportResult): Promise<FileRegistry> {
  const directory = await writeFiles(result);
  const image = join(await temporary(), 'image.binpb');
  run(BUF, ['build', '.', '--output', image], directory);
  return createFileRegistry(fromBinary(FileDescriptorSetSchema, await readFile(image)));
}

/** The well-known types, as a descriptor set for protoc, which does not have them built in. */
async function wellKnownTypes(): Promise<string> {
  const files = [
    file_google_protobuf_any,
    file_google_protobuf_api,
    file_google_protobuf_descriptor,
    file_google_protobuf_duration,
    file_google_protobuf_empty,
    file_google_protobuf_field_mask,
    file_google_protobuf_source_context,
    file_google_protobuf_struct,
    file_google_protobuf_timestamp,
    file_google_protobuf_type,
    file_google_protobuf_wrappers,
  ];
  const path = join(await temporary(), 'wkt.binpb');
  const set = create(FileDescriptorSetSchema, { file: files.map((file) => file.proto) });
  await writeFile(path, toBinary(FileDescriptorSetSchema, set));
  return path;
}

/** Compiles the files with protoc. */
async function compile(result: ExportResult): Promise<FileRegistry> {
  const directory = await writeFiles(result);
  const output = join(await temporary(), 'set.binpb');
  run(
    PROTOC!,
    [
      '-I',
      '.',
      `--descriptor_set_in=${await wellKnownTypes()}`,
      '--include_imports',
      '--include_source_info',
      `--descriptor_set_out=${output}`,
      ...result.files.map((file) => file.path),
    ],
    directory,
  );
  return createFileRegistry(fromBinary(FileDescriptorSetSchema, await readFile(output)));
}

// The model, read independently of the exporter.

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

const PRIMITIVES = new Set(Object.values(SCALARS).filter((name) => !name.includes('.')));
PRIMITIVES.add('sint32').add('sint64').add('fixed32').add('fixed64').add('sfixed32');
PRIMITIVES.add('sfixed64');

function record(value: unknown): Json | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

function items(value: unknown): Json[] {
  return Array.isArray(value) ? value.map((item) => record(item) ?? {}) : [];
}

function block(value: Json | undefined): Json {
  return record(record(value?.['formats'])?.['protobuf']) ?? {};
}

function identifier(name: string): string {
  const replaced = name.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[0-9]/.test(replaced) ? `_${replaced}` : replaced;
}

function join2(scope: string, name: string): string {
  return scope === '' ? name : `${scope}.${name}`;
}

function localId(id: string): string {
  return id.slice(id.indexOf('/') + 1);
}

/** The default JSON name of a field, from protobuf's rules. */
function defaultJsonName(name: string): string {
  return name.replace(/_+([^_]?)/g, (_, next: string) => next.toUpperCase());
}

/** The leading comment of a descriptor, from the source info of its file. */
function commentOf(
  desc:
    DescMessage | DescEnum | DescField | DescService | DescMethod | DescEnumValue | DescExtension,
): string {
  const file: DescFile =
    desc.kind === 'rpc' || desc.kind === 'field' || desc.kind === 'enum_value'
      ? desc.parent.file
      : desc.file;
  const path = pathOf(desc).join(',');
  const location = file.proto.sourceCodeInfo?.location.find((item) => item.path.join(',') === path);
  return (location?.leadingComments ?? '')
    .split('\n')
    .map((line) => line.replace(/^ /, ''))
    .join('\n')
    .trimEnd();
}

/** The path of a descriptor in the FileDescriptorProto of its file, as SourceCodeInfo has it. */
function pathOf(
  desc:
    DescMessage | DescEnum | DescField | DescService | DescMethod | DescEnumValue | DescExtension,
): number[] {
  switch (desc.kind) {
    case 'message':
      return desc.parent
        ? [...pathOf(desc.parent), 3, desc.parent.proto.nestedType.indexOf(desc.proto)]
        : [4, desc.file.proto.messageType.indexOf(desc.proto)];
    case 'enum':
      return desc.parent
        ? [...pathOf(desc.parent), 4, desc.parent.proto.enumType.indexOf(desc.proto)]
        : [5, desc.file.proto.enumType.indexOf(desc.proto)];
    case 'field':
      return [...pathOf(desc.parent), 2, desc.parent.proto.field.indexOf(desc.proto)];
    case 'enum_value':
      return [...pathOf(desc.parent), 2, desc.parent.proto.value.indexOf(desc.proto)];
    case 'service':
      return [6, desc.file.proto.service.indexOf(desc.proto)];
    case 'rpc':
      return [...pathOf(desc.parent), 2, desc.parent.proto.method.indexOf(desc.proto)];
    case 'extension':
      return desc.parent
        ? [...pathOf(desc.parent), 6, desc.parent.proto.extension.indexOf(desc.proto)]
        : [7, desc.file.proto.extension.indexOf(desc.proto)];
  }
}

function scalarName(type: ScalarType): string {
  return ScalarType[type].toLowerCase();
}

/** A field as it is written: its label, and its type or those of a map. */
function writtenAs(field: DescField | DescExtension): string {
  const optional = field.proto.proto3Optional ? 'optional ' : '';
  switch (field.fieldKind) {
    case 'scalar':
      return `${optional}${scalarName(field.scalar)}`;
    case 'enum':
      return `${optional}${field.enum.typeName}`;
    case 'message':
      return `${optional}${field.message.typeName}`;
    case 'list': {
      const kind = field.listKind;
      const type =
        kind === 'scalar'
          ? scalarName(field.scalar)
          : kind === 'enum'
            ? field.enum.typeName
            : field.message.typeName;
      return `repeated ${type}`;
    }
    case 'map': {
      const kind = field.mapKind;
      const type =
        kind === 'scalar'
          ? scalarName(field.scalar)
          : kind === 'enum'
            ? field.enum.typeName
            : field.message.typeName;
      return `map<${scalarName(field.mapKey)}, ${type}>`;
    }
  }
}

/**
 * Reads the compiled files back against the model: every type, message and gRPC interface of the
 * model is there, with the names, numbers, labels, types, JSON names, deprecations, options and
 * comments that the model gives.
 */
class ReadBack {
  readonly types: Json;
  readonly counts = {
    definitions: 0,
    fields: 0,
    values: 0,
    messages: 0,
    services: 0,
    methods: 0,
    extensions: 0,
  };
  readonly #model: Json;
  /** The extendees and numbers of the extensions checked, as the export keeps them apart. */
  readonly #extensionNumbers = new Set<string>();
  readonly #registry: FileRegistry;

  constructor(model: ModelResult, registry: FileRegistry) {
    this.#model = model.normalized!;
    this.types = record(this.#model['types']) ?? {};
    this.#registry = registry;
  }

  #entity(collection: string, id: string): Json {
    return record(record(this.#model[collection])?.[id]) ?? {};
  }

  #package(id: string, entity: Json): string {
    if (typeof entity['package'] === 'string') return entity['package'];
    const slash = id.indexOf('/');
    return slash < 0 ? '' : id.slice(0, slash).split('.').map(identifier).join('.');
  }

  #name(id: string, entity: Json): string {
    return identifier(
      typeof entity['name'] === 'string' ? entity['name'] : pascalCase(localId(id)),
    );
  }

  /** Whether a type is written as a definition. */
  #defined(id: string): boolean {
    const type = this.#entity('types', id);
    const kind = kindOf(type);
    return (
      block(type)['type'] === undefined &&
      (kind === 'fields' || kind === 'union' || kind === 'enum')
    );
  }

  /** The full name of the definition of a type, in the message of its parent if it has one. */
  fullName(id: string, seen = new Set<string>()): string {
    const type = this.#entity('types', id);
    const parent = block(type)['parent'];
    if (typeof parent === 'string' && !seen.has(parent) && this.#defined(parent)) {
      if (kindOf(this.#entity('types', parent)) !== 'enum') {
        return `${this.fullName(parent, new Set([...seen, id]))}.${this.#name(id, type)}`;
      }
    }
    return join2(this.#package(id, type), this.#name(id, type));
  }

  /** What references to a type are written as, or undefined for an alias written as its value. */
  #reference(id: string): string | undefined {
    const override = block(this.#entity('types', id))['type'];
    if (typeof override === 'string') return override.replace(/^\./, '');
    return this.#defined(id) ? this.fullName(id) : undefined;
  }

  /** Follows aliases: the expression they come to, or the name of the type they refer to. */
  #resolve(
    expression: Json,
    stack: readonly string[],
  ): { type?: string; value: Json; nullable: boolean; stack: string[] } {
    let value = expression;
    let nullable = expression['nullable'] === true;
    const chain = [...stack];
    while (typeof value['type'] === 'string') {
      const target = value['type'];
      const type = this.#reference(target);
      if (type !== undefined) return { type, value, nullable, stack: chain };
      if (chain.includes(target)) {
        return { type: 'google.protobuf.Value', value, nullable, stack: chain };
      }
      chain.push(target);
      value = this.#entity('types', target);
      nullable ||= value['nullable'] === true;
    }
    return { value, nullable, stack: chain };
  }

  /** The type of a value that is not a field of its own; `nested` names a definition for it. */
  #element(expression: Json | undefined, nested: string, stack: readonly string[]): string {
    if (expression === undefined) return 'google.protobuf.Value';
    const override = block(expression)['type'];
    if (typeof override === 'string') return override.replace(/^\./, '');
    const resolved = this.#resolve(expression, stack);
    if (resolved.type !== undefined) return resolved.type;
    const value = resolved.value;
    switch (kindOf(value)) {
      case 'scalar':
        return SCALARS[String(value['scalar'])]!;
      case 'const': {
        const constant = value['const'];
        if (typeof constant === 'string') return 'string';
        if (typeof constant === 'boolean') return 'bool';
        if (typeof constant === 'number') return Number.isInteger(constant) ? 'int64' : 'double';
        if (constant === null) return 'google.protobuf.NullValue';
        return Array.isArray(constant) ? 'google.protobuf.ListValue' : 'google.protobuf.Struct';
      }
      case 'tuple':
        return 'google.protobuf.ListValue';
      case undefined:
        return 'google.protobuf.Value';
      default:
        return nested;
    }
  }

  /** How a field of a model object is written, from the model. */
  #expected(field: Json, owner: string, role: 'field' | 'variant', name: string): string {
    const nested = `${owner}.${pascalCase(name)}`;
    const optional = (nullable: boolean): string =>
      role === 'field' && (field['required'] !== true || nullable) ? 'optional ' : '';
    const override = block(field)['type'];
    if (typeof override === 'string') {
      const type = override.replace(/^\./, '');
      return `${optional(field['nullable'] === true)}${type}`;
    }
    const resolved = this.#resolve(field, []);
    if (resolved.type !== undefined) return `${optional(resolved.nullable)}${resolved.type}`;
    const value = resolved.value;
    const kind = kindOf(value);
    if (role === 'field' && kind === 'list') {
      return `repeated ${this.#element(record(value['list']), nested, resolved.stack)}`;
    }
    if (role === 'field' && kind === 'map') {
      const keys = record(value['keys']);
      const key = keys === undefined ? 'string' : this.#element(keys, nested, resolved.stack);
      return `map<${key}, ${this.#element(record(value['map']), nested, resolved.stack)}>`;
    }
    return `${optional(resolved.nullable)}${this.#element(field, nested, [])}`;
  }

  /** The fields of an object: those of the types it extends first. */
  #fields(expression: Json, seen = new Set<string>()): Json[] {
    const bases = Array.isArray(expression['extends']) ? (expression['extends'] as string[]) : [];
    const inherited = bases.flatMap((base) => {
      if (seen.has(base)) return [];
      seen.add(base);
      return this.#fields(this.#entity('types', base), seen);
    });
    return [...inherited, ...items(expression['fields'])];
  }

  #message(fullName: string): DescMessage {
    const message = this.#registry.getMessage(fullName);
    expect(message, fullName).toBeDefined();
    return message!;
  }

  /** Checks the fields of a message written for the fields of a model object. */
  #object(message: DescMessage, expression: Json): void {
    for (const field of this.#fields(expression)) {
      const modelName = String(field['name']);
      const name = identifier(modelName);
      const fieldBlock = block(field);
      if (kindOf(field) === 'union' && fieldBlock['type'] === undefined) {
        const oneof = message.oneofs.find((item) => item.name === name);
        expect(oneof, `${message.typeName}.${name}`).toBeDefined();
        this.#variants(message, oneof!, field);
        continue;
      }
      const written = message.fields.find((item) => item.name === name);
      expect(written, `${message.typeName}.${name}`).toBeDefined();
      this.#field(written!, field, message.typeName, 'field', modelName);
    }
  }

  #variants(message: DescMessage, oneof: DescOneof, union: Json): void {
    items(union['union']).forEach((variant, index) => {
      const type = variant['type'];
      const name =
        typeof variant['name'] === 'string'
          ? variant['name']
          : typeof type === 'string'
            ? this.#name(type, this.#entity('types', type))
            : `${oneof.name}_${index + 1}`;
      const written = oneof.fields.find((item) => item.name === identifier(name));
      expect(written, `${message.typeName}.${oneof.name}.${name}`).toBeDefined();
      this.#field(written!, variant, message.typeName, 'variant', name);
    });
  }

  #field(
    written: DescField,
    field: Json,
    owner: string,
    role: 'field' | 'variant',
    modelName: string,
  ): void {
    const where = `${owner}.${written.name}`;
    const fieldBlock = block(field);
    expect(writtenAs(written), where).toBe(this.#expected(field, owner, role, modelName));
    // The values of an enum that the field defines.
    const resolved = this.#resolve(field, []);
    if (resolved.type === undefined && kindOf(resolved.value) === 'enum') {
      expect(written.fieldKind, where).toBe('enum');
      if (written.fieldKind === 'enum') this.#enum(written.enum, resolved.value);
    }
    if (typeof fieldBlock['number'] === 'number') {
      expect(written.number, where).toBe(fieldBlock['number']);
    }
    const jsonName =
      fieldBlock['jsonName'] ?? (identifier(modelName) === modelName ? undefined : modelName);
    expect(written.jsonName, where).toBe(jsonName ?? defaultJsonName(written.name));
    expect(written.deprecated, where).toBe(
      field['deprecated'] !== undefined && field['deprecated'] !== false,
    );
    expect(commentOf(written), where).toBe(comment(field['title'], field['description']));
    expectOptions(written.proto.options, FieldOptionsSchema, record(fieldBlock['options']), where);
    this.counts.fields++;
  }

  /** Checks the definitions of the types of the model. */
  definitions(): void {
    for (const [id, value] of Object.entries(this.types)) {
      const type = record(value) ?? {};
      if (!this.#defined(id)) continue;
      const fullName = this.fullName(id);
      const typeBlock = block(type);
      const deprecated = type['lifecycle'] === 'deprecated' || type['lifecycle'] === 'retired';
      const expected = comment(type['title'], type['summary'], type['description']);
      if (kindOf(type) === 'enum') {
        const written = this.#registry.getEnum(fullName);
        expect(written, fullName).toBeDefined();
        this.#enum(written!, type);
        expect(written!.deprecated, fullName).toBe(deprecated);
        expect(commentOf(written!), fullName).toBe(expected);
        expectOptions(written!.proto.options, EnumOptionsSchema, record(typeBlock['options']), id);
        expectReserved(written!, typeBlock);
        this.counts.definitions++;
        continue;
      }
      const written = this.#message(fullName);
      expect(written.deprecated, fullName).toBe(deprecated);
      expect(commentOf(written), fullName).toBe(expected);
      expectOptions(written.proto.options, MessageOptionsSchema, record(typeBlock['options']), id);
      expectReserved(written, typeBlock);
      if (kindOf(type) === 'union') {
        const oneof = written.oneofs.find((item) => item.name === 'value');
        expect(oneof, fullName).toBeDefined();
        this.#variants(written, oneof!, type);
      } else this.#object(written, type);
      this.counts.definitions++;
    }
  }

  #enum(written: DescEnum, expression: Json): void {
    expect(written.values[0]?.number, written.typeName).toBe(0);
    for (const value of items(expression['enum'])) {
      const name = identifier(String(value['name'])).replace(/^(option|reserved)$/, '$1_');
      const item = written.values.find((candidate) => candidate.name === name);
      const where = `${written.typeName} ${name}`;
      expect(item, where).toBeDefined();
      const valueBlock = block(value);
      if (typeof valueBlock['number'] === 'number')
        expect(item!.number, where).toBe(valueBlock['number']);
      expect(item!.deprecated, where).toBe(
        value['deprecated'] !== undefined && value['deprecated'] !== false,
      );
      expect(commentOf(item!), where).toBe(comment(value['description']));
      expectOptions(
        item!.proto.options,
        EnumValueOptionsSchema,
        record(valueBlock['options']),
        where,
      );
      this.counts.values++;
    }
  }

  /** Checks the messages written for the messages of the model whose payload is not a message. */
  messages(): void {
    for (const [id, value] of Object.entries(record(this.#model['messages']) ?? {})) {
      const message = record(value) ?? {};
      const payload = record(message['payload']);
      if (payload === undefined || this.#isMessage(payload)) continue;
      const fullName = join2(this.#package(id, {}), this.#name(id, message));
      const written = this.#message(fullName);
      expect(commentOf(written), fullName).toBe(
        comment(message['title'], message['summary'], message['description']),
      );
      expect(written.deprecated, fullName).toBe(message['deprecated'] === true);
      const messageBlock = block(message);
      expectOptions(
        written.proto.options,
        MessageOptionsSchema,
        record(messageBlock['options']),
        id,
      );
      expectReserved(written, messageBlock);
      this.#payload(written, payload);
      this.counts.messages++;
    }
  }

  /** Whether a payload, input or output is a reference to a message, used as it is. */
  #isMessage(expression: Json): boolean {
    const override = block(expression)['type'];
    if (typeof override === 'string') return !PRIMITIVES.has(override);
    const resolved = this.#resolve(expression, []);
    if (resolved.type === undefined) return false;
    return this.#registry.getMessage(resolved.type) !== undefined;
  }

  /** Checks a message made for a value: its fields, a oneof "value", or a field "value". */
  #payload(written: DescMessage, expression: Json): void {
    const resolved = this.#resolve(expression, []);
    const kind = resolved.type === undefined ? kindOf(resolved.value) : undefined;
    if (kind === 'fields') this.#object(written, resolved.value);
    else if (kind === 'union') {
      this.#variants(
        written,
        written.oneofs.find((item) => item.name === 'value')!,
        resolved.value,
      );
    } else {
      const field = written.fields.find((item) => item.name === 'value');
      expect(field, written.typeName).toBeDefined();
      expect(written.fields).toHaveLength(1);
      expect(writtenAs(field!), written.typeName).toBe(
        this.#expected({ ...expression, required: true }, written.typeName, 'field', 'value'),
      );
      expect(commentOf(field!)).toBe(comment(expression['title'], expression['description']));
    }
  }

  /** Checks the services written for the interfaces of the model with gRPC requests. */
  services(): void {
    const operations = Object.entries(record(this.#model['operations']) ?? {}).filter(
      ([, value]) => {
        const operation = record(value) ?? {};
        return (
          record(operation['bindings'])?.['grpc'] !== undefined && operation['action'] !== 'send'
        );
      },
    );
    for (const [id, value] of Object.entries(record(this.#model['interfaces']) ?? {})) {
      const owned = operations.filter(([, operation]) => record(operation)?.['interface'] === id);
      if (owned.length === 0) continue;
      const entity = record(value) ?? {};
      const serviceBlock = block(entity);
      const pkg = this.#package(id, entity);
      const name = String(serviceBlock['service'] ?? pascalCase(localId(id)));
      const service = this.#registry.getService(join2(pkg, name));
      expect(service, name).toBeDefined();
      expect(service!.deprecated).toBe(
        entity['lifecycle'] === 'deprecated' || entity['lifecycle'] === 'retired',
      );
      expect(commentOf(service!)).toBe(
        comment(entity['name'], entity['summary'], entity['description']),
      );
      expectOptions(
        service!.proto.options,
        ServiceOptionsSchema,
        record(serviceBlock['options']),
        id,
      );
      expect(service!.methods).toHaveLength(owned.length);
      for (const [operationId, item] of owned) {
        const operation = record(item) ?? {};
        const methodName = String(operation['name'] ?? pascalCase(localId(operationId)));
        const method = service!.methods.find((candidate) => candidate.name === methodName);
        expect(method, methodName).toBeDefined();
        const kinds: Record<string, string> = {
          input: 'client_streaming',
          output: 'server_streaming',
          both: 'bidi_streaming',
        };
        expect(method!.methodKind).toBe(kinds[String(operation['streaming'])] ?? 'unary');
        expect(method!.deprecated).toBe(operation['deprecated'] === true);
        expect(commentOf(method!)).toBe(
          comment(operation['title'], operation['summary'], operation['description']),
        );
        const methodBlock = block(operation);
        expectOptions(
          method!.proto.options,
          MethodOptionsSchema,
          record(methodBlock['options']),
          operationId,
        );
        this.#request(
          method!.input,
          record(operation['input']),
          join2(pkg, `${methodName}Request`),
        );
        this.#request(
          method!.output,
          record(operation['output']),
          join2(pkg, `${methodName}Response`),
        );
        this.counts.methods++;
      }
      this.counts.services++;
    }
  }

  /** Checks the extensions that the model declares: in the files, and in the messages of types. */
  extensions(): void {
    const files = record(block(this.#model)['files']) ?? {};
    for (const [pkg, entry] of Object.entries(files)) this.#extends(record(entry)?.['extend'], pkg);
    for (const [id, value] of Object.entries(this.types)) {
      if (this.#defined(id)) this.#extends(block(record(value))['extend'], this.fullName(id));
    }
  }

  #extends(value: unknown, scope: string): void {
    for (const entry of items(value)) {
      const extendee = String(entry['extendee']).replace(/^\./, '');
      for (const field of items(entry['fields'])) {
        const fieldBlock = block(field);
        const number = fieldBlock['number'];
        // An extension without a number, or with that of another, is left out.
        if (typeof number !== 'number' || this.#extensionNumbers.has(`${extendee}#${number}`)) {
          continue;
        }
        this.#extensionNumbers.add(`${extendee}#${number}`);
        const modelName = String(field['name']);
        const name = join2(scope, identifier(modelName));
        const written = this.#registry.getExtension(name);
        expect(written, name).toBeDefined();
        expect(written!.extendee.typeName, name).toBe(extendee);
        expect(written!.number, name).toBe(number);
        expect(writtenAs(written!), name).toBe(this.#expected(field, scope, 'field', modelName));
        expect(commentOf(written!), name).toBe(comment(field['title'], field['description']));
        expectOptions(
          written!.proto.options,
          FieldOptionsSchema,
          record(fieldBlock['options']),
          name,
        );
        this.counts.extensions++;
      }
    }
  }

  #request(written: DescMessage, expression: Json | undefined, made: string): void {
    if (expression === undefined) {
      expect(written.typeName).toBe('google.protobuf.Empty');
      return;
    }
    if (this.#isMessage(expression)) {
      const override = block(expression)['type'];
      const type = typeof override === 'string' ? override : this.#resolve(expression, []).type;
      expect(written.typeName).toBe(String(type).replace(/^\./, ''));
      return;
    }
    expect(written.typeName).toBe(made);
    this.#payload(written, expression);
  }
}

function comment(...parts: unknown[]): string {
  return parts
    .filter((part): part is string => typeof part === 'string' && part !== '')
    .map((part) => part.trimEnd())
    .join('\n\n');
}

/**
 * Checks the standard options that a block gives: each has the value of the block, an enum value
 * by its name. Custom options are checked by the tests that use them.
 */
function expectOptions(
  options: object | undefined,
  schema: DescMessage,
  given: Json | undefined,
  where: string,
): void {
  for (const [name, value] of Object.entries(given ?? {})) {
    if (name.startsWith('(')) continue;
    const field = schema.fields.find((item) => item.name === name);
    if (field === undefined) continue;
    const actual = (options as Json | undefined)?.[field.localName];
    const number = (item: unknown): unknown =>
      field.enum?.values.find((candidate) => candidate.name === item)?.number ?? item;
    const expected = Array.isArray(value) ? value.map(number) : number(value);
    expect(actual, `${where} ${name}`).toEqual(expected);
  }
}

/** Checks the reserved numbers and names that a block gives, but for those protobuf cannot have. */
function expectReserved(written: DescMessage | DescEnum, given: Json): void {
  const isEnum = written.kind === 'enum';
  const [min, max] = isEnum ? [-2147483648, 2147483647] : [1, 536870911];
  const ranges: Array<[number, number]> = [];
  for (const item of Array.isArray(given['reserved']) ? (given['reserved'] as unknown[]) : []) {
    const range = record(item);
    const from = range ? Number(range['from']) : Number(item);
    const to = range ? (range['to'] === 'max' ? max : Number(range['to'])) : from;
    const overlaps = ranges.some(([start, end]) => from <= end && to >= start);
    if (from >= min && to <= max && from <= to && !overlaps) ranges.push([from, to]);
  }
  // The ranges of messages end after their last number; those of enums with it.
  const written_ = written.proto.reservedRange.map((range): [number, number] => [
    range.start,
    isEnum ? range.end : range.end - 1,
  ]);
  expect(written_, written.typeName).toEqual(ranges);
  const names = Array.isArray(given['reservedNames']) ? given['reservedNames'] : [];
  expect(written.proto.reservedName, written.typeName).toEqual(names);
}

function readBack(model: ModelResult, registry: FileRegistry): ReadBack['counts'] {
  const check = new ReadBack(model, registry);
  check.definitions();
  check.messages();
  check.services();
  check.extensions();
  return check.counts;
}

/** The extension of a custom option, by its full name. */
function extension(registry: FileRegistry, name: string): DescExtension {
  const found = registry.getExtension(name);
  expect(found, name).toBeDefined();
  return found!;
}

function message(registry: FileRegistry, name: string): DescMessage {
  const found = registry.getMessage(name);
  expect(found, name).toBeDefined();
  return found!;
}

/** The custom options of the constructs, as protoc and buf resolve them. */
function expectCustomOptions(registry: FileRegistry): void {
  const option = (name: string): DescExtension => extension(registry, `acme.options.v1.${name}`);
  const value = (desc: object, ext: DescExtension): unknown =>
    getOption(desc as never, ext as never) as unknown;
  const shop = registry.getFile('acme/shop/v1/v1.proto')!;
  expect(value(shop, option('owner'))).toBe('shop-team');
  const item = message(registry, 'acme.shop.v1.Item');
  expect(value(item, option('table'))).toBe('items');
  const field = (name: string): DescField =>
    item.fields.find((candidate) => candidate.name === name)!;
  expect(value(field('sku'), option('sensitive'))).toBe(true);
  expect(value(field('tags'), option('labels'))).toEqual(['catalogue', 'search']);
  expect(value(field('name'), extension(registry, 'acme.shop.v1.Item.searchable'))).toBe(true);
  const availability = item.oneofs.find((candidate) => candidate.name === 'availability')!;
  expect(value(availability, option('choice'))).toBe('stock');
  const kind = registry.getEnum('acme.shop.v1.ItemKind')!;
  expect(value(kind, option('closed'))).toBe(true);
  const digital = kind.values.find((candidate) => candidate.name === 'KIND_DIGITAL')!;
  expect(value(digital, option('label'))).toBe('Digital');
  const admin = registry.getService('shop_admin.CatalogueAdmin')!;
  expect(value(admin, option('audience'))).toBe('staff');
  const remove = admin.methods.find((candidate) => candidate.name === 'RemoveItem')!;
  const rule = message(registry, 'acme.options.v1.HttpRule');
  expect(toJson(rule, value(remove, option('http')) as never)).toEqual({
    post: '/v1/items:remove',
    body: '*',
  });
  const ping = admin.methods.find((candidate) => candidate.name === 'Ping')!;
  expect(ping.proto.options).toBeUndefined();
  const removed = message(registry, 'shop_admin.ItemRemoved');
  expect(value(removed, option('table'))).toBe('removals');
}

/** Models of the cases that the export reports, by what they are about. */
const CASES = {
  names: `components: { c: {} }
types:
  order-type:
    package: p
    name: Order
    fields:
      - { name: order_id, scalar: string, required: true }
      - { name: orderId, scalar: string, required: true }
      - { name: tags, map: { scalar: string } }
      - { name: label, scalar: string, formats: { protobuf: { jsonName: orderId } } }
      - { name: kind, type: stream-type }
      - { name: 1st, scalar: string }
      - { name: foo, scalar: string }
      - { name: reserved_name, scalar: string }
      - { name: Tags, map: { scalar: string } }
    formats: { protobuf: { reservedNames: [reserved_name] } }
  tags-entry:
    package: p
    name: TagsEntry
    formats: { protobuf: { parent: order-type } }
    fields: [{ name: x, scalar: string }]
  under:
    package: p
    name: _foo
    formats: { protobuf: { parent: order-type } }
    fields: [{ name: x, scalar: string }]
  other-type: { package: p, name: Other, fields: [{ name: x, scalar: string }] }
  stream-type: { package: p, name: stream, fields: [{ name: x, scalar: string }] }
  color:
    package: p
    enum: [{ name: RED }, { name: COLOR_RED }, { name: option }, { name: blue-ish }]
  shade:
    package: p
    enum: [{ name: SHADE_NONE }, { name: RED }]
  note: { fields: [{ name: text, scalar: string }] }
messages:
  note-message: { name: Note, payload: { fields: [{ name: x, scalar: string }] } }
interfaces:
  i: { provider: c }
operations:
  order:
    interface: i
    name: Order
    input: { type: order-type }
    output: { type: other-type }
    bindings: { grpc: {} }
  create-order:
    interface: i
    input: { fields: [{ name: x, scalar: string }] }
    bindings: { grpc: {} }
  create-order-request: { interface: i, bindings: { grpc: {} } }
`,
  numbers: `types:
  n:
    package: q
    formats:
      protobuf:
        reserved: [3, { from: 5, to: 6 }, { from: 6, to: 8 }, { from: 9, to: 7 }, { from: 536870911, to: max }]
    fields:
      - { name: a, scalar: string, formats: { protobuf: { number: 3 } } }
      - { name: b, scalar: string, formats: { protobuf: { number: 1 } } }
      - { name: c, scalar: string, formats: { protobuf: { number: 1 } } }
      - { name: d, scalar: string }
      - { name: e, scalar: string, formats: { protobuf: { number: 18999 } } }
      - { name: f, scalar: string }
  e:
    package: q
    formats: { protobuf: { reserved: [{ from: -3, to: -1 }, 2147483647] } }
    enum:
      - { name: E_ONE, formats: { protobuf: { number: 1 } } }
      - { name: E_MINUS, formats: { protobuf: { number: -2 } } }
      - { name: E_ZERO, formats: { protobuf: { number: 0 } } }
      - { name: E_NEXT }
`,
  cycles: `types:
  x: { package: a, fields: [{ name: y, type: y }, { name: z, type: z }] }
  y: { package: b, fields: [{ name: x, type: x }] }
  z:
    package: b
    formats: { protobuf: { options: { (a.tag): '"z"' } } }
    fields: [{ name: n, scalar: string }, { name: wait, scalar: duration }]
  w: { package: d, fields: [{ name: n, scalar: string }] }
  v: { package: e, fields: [{ name: n, scalar: string }] }
  p1: { package: a, formats: { protobuf: { parent: p2 } }, fields: [{ name: n, scalar: string }] }
  p2: { package: a, formats: { protobuf: { parent: p1 } }, fields: [{ name: n, scalar: string }] }
  en: { package: a, enum: [{ name: EN_A }] }
  child: { package: a, formats: { protobuf: { parent: en } }, fields: [{ name: n, scalar: string }] }
  other: { package: c, formats: { protobuf: { parent: x } }, fields: [{ name: n, scalar: string }] }
  m:
    package: a
    fields:
      - { name: byEnum, map: { scalar: string }, keys: { type: en } }
      - { name: byFloat, map: { scalar: string }, keys: { scalar: float64 } }
      - { name: byBool, map: { scalar: string }, keys: { scalar: boolean } }
      - { name: byUnsigned, map: { scalar: string }, keys: { scalar: uint64 } }
      - { name: byConst, map: { scalar: string }, keys: { const: k } }
      - name: byOverride
        map: { scalar: string }
        keys: { scalar: int64, formats: { protobuf: { type: sfixed64 } } }
      - { name: byUuid, map: { scalar: string }, keys: { scalar: uuid } }
      - { name: byTime, map: { scalar: string }, keys: { scalar: date-time } }
      - { name: byOne, map: { scalar: string }, keys: { const: 1 } }
formats:
  protobuf:
    files:
      a:
        extend:
          - extendee: google.protobuf.MessageOptions
            fields: [{ name: tag, scalar: string, formats: { protobuf: { number: 50000 } } }]
      d: { path: a/a.proto }
      e: { path: google/protobuf/any.proto }
      b:
        imports:
          - { path: a/a.proto, modifier: public }
          - { path: b/b.proto }
          - { path: google/protobuf/duration.proto, modifier: weak }
          - { path: google/protobuf/duration.proto }
`,
  options: `formats:
  protobuf:
    files:
      x.opt:
        extend:
          - extendee: google.protobuf.MessageOptions
            fields:
              - { name: text, scalar: string, formats: { protobuf: { number: 50000 } } }
              - { name: amount, scalar: float64, formats: { protobuf: { number: 50001 } } }
              - { name: count, scalar: int32, formats: { protobuf: { number: 50002 } } }
              - { name: shape, type: shape, formats: { protobuf: { number: 50003 } } }
              - { name: kind, type: kind, formats: { protobuf: { number: 50004 } } }
              - name: named
                scalar: string
                formats: { protobuf: { number: 50005, jsonName: namedOption } }
              - { name: low, scalar: string, formats: { protobuf: { number: 999 } } }
types:
  shape: { package: x.opt, fields: [{ name: a, list: { scalar: int32 } }] }
  kind:
    package: x.opt
    enum: [{ name: KIND_UNSPECIFIED }, { name: KIND_ROUND }]
    formats:
      protobuf:
        extend:
          - extendee: google.protobuf.FieldOptions
            fields: [{ name: never, scalar: string, formats: { protobuf: { number: 50100 } } }]
  good:
    package: x.opt
    formats:
      protobuf:
        options:
          (x.opt.text): ['"a" "b"']
          (x.opt.amount): ['1.5e-3']
          (x.opt.count): ['- 5']
          (x.opt.shape): ['{ a: [1, 2] }']
          (x.opt.kind): [KIND_ROUND]
          (x.opt.low): '"x"'
    fields: [{ name: n, scalar: int32 }]
  minus:
    package: x.opt
    formats: { protobuf: { options: { (x.opt.count): '-5', (x.opt.amount): '-inf' } } }
    fields: [{ name: n, scalar: int32 }]
  bad:
    package: x.opt
    formats:
      protobuf:
        options:
          (x.opt.text): ['"open', '{ a: 1', FOO.BAR, '-FOO', '1 // x', '{ a: 1 } }', '+5', '<a: 1>']
    fields: [{ name: n, scalar: int32 }]
  fields:
    package: x.opt
    fields:
      - name: single
        scalar: int32
        formats: { protobuf: { options: { packed: true, lazy: true, jstype: JS_STRING } } }
      - name: texts
        list: { scalar: string }
        formats: { protobuf: { options: { packed: true } } }
      - name: numbers
        list: { scalar: int32 }
        formats: { protobuf: { options: { packed: true } } }
      - name: big
        scalar: int64
        formats: { protobuf: { options: { jstype: JS_STRING } } }
      - name: child
        type: shape
        formats: { protobuf: { options: { lazy: true } } }
      - name: counts
        map: { scalar: int64 }
        formats: { protobuf: { options: { jstype: JS_STRING, lazy: true } } }
      - name: choice
        union: [{ name: a, scalar: string }, { name: b, scalar: boolean }]
        formats: { protobuf: { number: 9, jsonName: pick, options: { packed: true } } }
      - name: bracket
        scalar: string
        formats: { protobuf: { jsonName: '[e]' } }
      - name: untyped
        scalar: string
        formats: { protobuf: { import: google/protobuf/wrappers.proto } }
      - name: pick
        union:
          - name: first
            scalar: int32
            formats:
              protobuf:
                { number: 20, jsonName: firstPick, type: sint32, options: { debug_redact: true } }
          - name: second
            scalar: string
            formats:
              protobuf:
                { type: google.protobuf.StringValue, import: google/protobuf/wrappers.proto }
      - { name: cord, scalar: string, formats: { protobuf: { options: { ctype: CORD } } } }
      - name: lazily
        type: shape
        formats: { protobuf: { options: { unverified_lazy: true, weak: true } } }
`,
} as const;

function paths(result: ExportResult): Array<string | undefined> {
  return result.diagnostics.map((diagnostic) => diagnostic.path);
}

/** The names, numbers and JSON names of the fields of a message. */
function fieldsOf(written: DescMessage): Array<[string, number, string]> {
  return written.fields.map((field) => [field.name, field.number, field.jsonName]);
}

/** The options that a field sets, as JSON. */
function fieldOptions(written: DescMessage, name: string): JsonValue | undefined {
  const options = written.fields.find((field) => field.name === name)?.proto.options;
  return options === undefined ? undefined : toJson(FieldOptionsSchema, options);
}

describe('Protocol Buffers export', () => {
  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = protobuf.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['orders/orders.proto']);
    await expectGolden('platform/protobuf', result);
    expect(readBack(model, await build(result))).toEqual({
      definitions: 5,
      fields: 16,
      values: 4,
      messages: 1,
      services: 0,
      methods: 0,
      extensions: 0,
    });
  });

  it('exports every construct, and reports what Protocol Buffers cannot hold', async () => {
    const model = await loadConstructs();
    const result = protobuf.export(model);
    await expectGolden('protobuf', result);
    expect(result.files.map((file) => file.path)).toEqual([
      'acme/common/v1/v1.proto',
      'acme/options/options.proto',
      'acme/shop/v1/v1.proto',
      'oecm.proto',
      'shop_admin/shop_admin.proto',
    ]);
    expect(messages(result)).toEqual([
      'export-ignored-member: Protocol Buffers has no option "idempotency_level" for a message; it is left out',
      'export-invalid-name: protobuf cannot reserve 0 to 1: numbers from 1 to 536870911 can be reserved; it is left out',
      'export-ignored-member: Protocol Buffers has no definition for the type "size", which is written as its expression where it is used; "reserved" of its block is left out',
      'export-ignored-member: Protocol Buffers writes the type "timestamp-ms" as google.protobuf.Timestamp, so "parent" of its block is left out',
      'export-invalid-name: protobuf needs packages of names of letters, digits and "_" that do not start with a digit; the namespace "shop-admin" is the package "shop_admin"',
      'export-missing-member: protobuf needs a number for each extension; "no-number" is left out',
      'export-invalid-name: protobuf needs the extensions of google.protobuf.EnumOptions to have different numbers; "again" has the number 50008 of another and is left out',
      'export-left-out: protobuf has no type for "tree", which holds itself through lists or maps; it is written as google.protobuf.Value',
      'export-missing-member: protobuf needs a name for each variant of a oneof; variant 4 of "Payment" is written as "value_4"',
      'export-missing-member: proto3 needs an enum to have the value 0, first; "Priority" has "PRIORITY_UNSPECIFIED" for it',
      'export-ignored-member: Protocol Buffers writes no message for "item-added", which has the payload "Item"; "options" of its block is left out',
      'export-left-out: gRPC has no requests that the provider sends; "announce" is left out',
      'export-ignored-member: Protocol Buffers has no method for "daily-report", which has no gRPC binding; "options" of its block is left out',
      'export-invalid-name: protobuf needs the value of an option to be one value of its text format, such as a quoted string, an identifier, a number or a message in braces; the value of "(acme.options.v1.http)" is left out',
      'export-ignored-member: Protocol Buffers has no service for "reports", which has no gRPC requests; "service" of its block is left out',
      'export-invalid-name: protobuf needs names of letters, digits and "_" that do not start with a digit; the field "id-code" is written as "id_code", and keeps "id-code" as its JSON name',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/types/item/formats/protobuf/options/idempotency_level',
      '/types/item/formats/protobuf/reserved/3',
      '/types/size/formats/protobuf/reserved',
      '/types/timestamp-ms/formats/protobuf/parent',
      '/models/0/namespace',
      '/formats/protobuf/files/acme.options.v1/extend/2/fields/2',
      '/formats/protobuf/files/acme.options.v1/extend/7/fields/1/formats/protobuf/number',
      '/types/tree/map',
      '/types/payment/union/3',
      '/types/priority',
      '/messages/item-added/formats/protobuf/options',
      '/models/0/operations/announce/action',
      '/models/0/operations/daily-report/formats/protobuf/options',
      '/models/0/operations/ping/formats/protobuf/options/(acme.options.v1.http)',
      '/models/0/interfaces/reports/formats/protobuf/service',
      '/types/item/fields/15/name',
    ]);
    const registry = await build(result);
    expect(readBack(model, registry)).toEqual({
      definitions: 13,
      fields: 87,
      values: 12,
      messages: 3,
      services: 1,
      methods: 4,
      extensions: 10,
    });
    expectCustomOptions(registry);
  });

  it('writes messages that read the JSON of the model', async () => {
    const registry = await build(protobuf.export(await loadConstructs()));
    const order = message(registry, 'acme.shop.v1.Order');
    const instance: JsonValue = {
      id: '0b8e1a8c-4a1e-4b7b-9d6f-2f0b6d7c9a10',
      lines: [
        {
          item: {
            id: '5f1c2d3e-0000-4000-8000-000000000001',
            name: 'Lamp',
            sku: 'L-1',
            price: { amount: '12.50', currency: 'EUR' },
            stock: { '1': 5 },
            kind: 'KIND_PHYSICAL',
            dimensions: { width: 10.5, height: 20 },
            color: 'COLOR_RED',
            in_stock: 3,
            'id-code': 'lamp',
            extraData: { any: ['thing', 1, true, null] },
            taxonomy: { lights: { lamps: {} } },
          },
          quantity: 2,
        },
      ],
      status: 'STATUS_PAID',
      payment: { voucher: 'WELCOME' },
      placedAt: '2026-01-01T10:00:00Z',
      coupon: 'SPRING',
      notes: { gift: { text: 'Wrap it.' } },
      priority: 'PRIORITY_HIGH',
    };
    const read = fromJson(order, instance, { registry });
    // The JSON of protobuf: 64-bit integers as strings, and the JSON names of the fields.
    expect(toJson(order, read, { registry })).toEqual({
      ...instance,
      lines: [
        {
          item: {
            ...((instance['lines'] as JsonValue[])[0] as { item: object }).item,
            stock: { '1': '5' },
            in_stock: undefined,
            inStock: 3,
          },
          quantity: 2,
        },
      ],
    });
  });

  it('writes the same bytes for the same model', async () => {
    const contents = (result: ExportResult): string[] => result.files.map((file) => file.content);
    expect(contents(protobuf.export(await loadExample()))).toEqual(
      contents(protobuf.export(await loadExample())),
    );
    expect(contents(protobuf.export(await loadConstructs()))).toEqual(
      contents(protobuf.export(await loadConstructs())),
    );
  });

  it('writes the files that nested models give', async () => {
    const result = protobuf.export(
      await modelOf(`types:
  item: { fields: [{ name: id, scalar: string }] }
models:
  - namespace: stock
    formats: { protobuf: { files: { stock: { path: custom/stock.proto } }, options: {} } }
    types:
      level: { fields: [{ name: count, scalar: int32 }] }
`),
    );
    expect(result.files.map((file) => file.path)).toEqual(['custom/stock.proto', 'oecm.proto']);
    expect(messages(result)).toEqual([
      'export-ignored-member: Protocol Buffers has no place for "options" of the model; it is left out',
    ]);
    expect(paths(result)).toEqual(['/models/0/formats/protobuf/options']);
  });

  it('renames what protoc would read as another name or reject', async () => {
    const result = protobuf.export(await modelOf(CASES.names));
    expect(messages(result)).toEqual([
      'export-invalid-name: "Note" is already defined, so the message "Note" is written as "Note_2"',
      'export-invalid-name: "RED" of "p.Color" differs from it only in case, in "_" or in the prefix "Color", so the enum value "COLOR_RED" is written as "COLOR_RED_2"',
      'export-invalid-name: protobuf reads "option" as the start of a statement; the enum value "option" is written as "option_"',
      'export-invalid-name: protobuf needs names of letters, digits and "_" that do not start with a digit; the enum value "blue-ish" is written as "blue_ish"',
      'export-invalid-name: "p.RED" is a value of "p.Color": protobuf defines the values of an enum beside the enum, so the enum value "RED" is written as "RED_2"',
      'export-invalid-name: "order_id" of "p.Order" has the JSON name "orderId", so the field "orderId" is written as "orderId_2"',
      'export-invalid-name: "order_id" of "p.Order" has the JSON name "orderId", so the json_name of "label" is left out',
      'export-invalid-name: protobuf needs names of letters, digits and "_" that do not start with a digit; the field "1st" is written as "_1st", and keeps "1st" as its JSON name',
      'export-invalid-name: the name "reserved_name" is reserved in "p.Order", so the field "reserved_name" is written as "reserved_name_2"',
      'export-invalid-name: the message of the entries of the map would be "p.Order.TagsEntry", which is the message of the entries of the map "tags", so the field "Tags" is written as "Tags_2"',
      'export-invalid-name: "p.Order.TagsEntry" is the message of the entries of the map "tags", so the message "TagsEntry" is written as "TagsEntry_2"',
      'export-invalid-name: "p.Order._foo" is the oneof that protoc makes for the optional field "foo", so the message "_foo" is written as "_foo_2"',
    ]);
    expect(paths(result)).toEqual([
      '/messages/note-message/name',
      '/types/color/enum/1/name',
      '/types/color/enum/2/name',
      '/types/color/enum/3/name',
      '/types/shade/enum/1/name',
      '/types/order-type/fields/1/name',
      '/types/order-type/fields/3/formats/protobuf/jsonName',
      '/types/order-type/fields/5/name',
      '/types/order-type/fields/7/name',
      '/types/order-type/fields/8/name',
      '/types/tags-entry/name',
      '/types/under/name',
    ]);
    const registry = await build(result);
    const order = message(registry, 'p.Order');
    expect(fieldsOf(order)).toEqual([
      ['order_id', 1, 'orderId'],
      ['orderId_2', 2, 'orderId2'],
      ['tags', 3, 'tags'],
      ['label', 4, 'label'],
      ['kind', 5, 'kind'],
      ['_1st', 6, '1st'],
      ['foo', 7, 'foo'],
      ['reserved_name_2', 8, 'reservedName2'],
      ['Tags_2', 9, 'Tags2'],
    ]);
    expect(order.proto.field[4]?.typeName).toBe('.p.stream');
    expect(order.proto.nestedType.map((nested) => nested.name)).toEqual([
      'TagsEntry',
      'Tags2Entry',
      'TagsEntry_2',
      '_foo_2',
    ]);
    // The oneofs that the compiler makes for the optional fields.
    expect(order.proto.oneofDecl.map((oneof) => oneof.name)).toEqual([
      '_label',
      '_kind',
      'X_1st',
      '_foo',
      '_reserved_name_2',
    ]);
    const values = (name: string): string[] =>
      registry.getEnum(name)!.values.map((value) => value.name);
    expect(values('p.Color')).toEqual(['RED', 'COLOR_RED_2', 'option_', 'blue_ish']);
    expect(values('p.Shade')).toEqual(['SHADE_NONE', 'RED_2']);
    expect(fieldsOf(message(registry, 'Note_2'))).toEqual([['x', 1, 'x']]);
    expect(
      registry
        .getService('I')!
        .methods.map((method) => [method.name, method.input.typeName, method.output.typeName]),
    ).toEqual([
      ['CreateOrder', 'CreateOrderRequest', 'google.protobuf.Empty'],
      ['CreateOrderRequest', 'google.protobuf.Empty', 'google.protobuf.Empty'],
      ['Order', 'p.Order', 'p.Other'],
    ]);
  });

  it('numbers what the model leaves open, gives twice or reserves', async () => {
    const result = protobuf.export(await modelOf(CASES.numbers));
    expect(messages(result)).toEqual([
      'export-invalid-name: protobuf cannot reserve 6 to 8: it overlaps another reserved range; it is left out',
      'export-invalid-name: protobuf cannot reserve 9 to 7: a range cannot start after it ends; it is left out',
      'export-invalid-name: protobuf needs the numbers of enum values not to be reserved: the number -2 is reserved, so "E_MINUS" is written with 2',
      'export-invalid-name: protobuf needs the field numbers of a message to differ and not be reserved: the number 3 is reserved, so "a" is written with 2',
      'export-invalid-name: protobuf needs the field numbers of a message to differ and not be reserved: 1 is the number of "b", so "c" is written with 4',
    ]);
    expect(paths(result)).toEqual([
      '/types/n/formats/protobuf/reserved/2',
      '/types/n/formats/protobuf/reserved/3',
      '/types/e/enum/1/formats/protobuf/number',
      '/types/n/fields/0/formats/protobuf/number',
      '/types/n/fields/2/formats/protobuf/number',
    ]);
    const registry = await build(result);
    const n = message(registry, 'q.N');
    // Numbers follow the number before them, past those in use, reserved or for implementations.
    expect(n.fields.map((field) => [field.name, field.number])).toEqual([
      ['a', 2],
      ['b', 1],
      ['c', 4],
      ['d', 7],
      ['e', 18999],
      ['f', 20000],
    ]);
    expect(n.proto.reservedRange.map((range) => [range.start, range.end])).toEqual([
      [3, 4],
      [5, 7],
      [536870911, 536870912],
    ]);
    const e = registry.getEnum('q.E')!;
    expect(e.values.map((value) => [value.name, value.number])).toEqual([
      ['E_ZERO', 0],
      ['E_ONE', 1],
      ['E_MINUS', 2],
      ['E_NEXT', 3],
    ]);
    expect(e.proto.reservedRange.map((range) => [range.start, range.end])).toEqual([
      [-3, -1],
      [2147483647, 2147483647],
    ]);
  });

  it('breaks cycles of parents and imports, moves taken paths, and writes the keys protobuf has', async () => {
    const result = protobuf.export(await modelOf(CASES.cycles));
    const keys = (name: string): string =>
      `export-left-out: protobuf has map keys of integer, boolean and string types only; the keys of "${name}" are written as strings`;
    expect(messages(result)).toEqual([
      'export-left-out: protobuf nests definitions only in messages, and "en" is not written as one; "child" is not nested in it',
      'export-left-out: "p1" is nested in "p2", so "p2" is not nested in it',
      'export-left-out: "other" is nested in a message of the package "a", so it is not in the package "c"',
      keys('byEnum'),
      keys('byFloat'),
      keys('byTime'),
      'export-invalid-name: "a/a.proto", the file of the package "d", is the path of another file; it is written as "a/a_2.proto"',
      'export-invalid-name: "google/protobuf/any.proto", the file of the package "e", is a file of the well-known types; it is written as "google/protobuf/any_2.proto"',
      'export-ignored-member: a file cannot import itself, so the import of "b/b.proto" in "b/b.proto" is left out',
      'export-ignored-member: a file cannot import another twice, so the import of "google/protobuf/duration.proto" in "b/b.proto" is left out',
      'export-left-out: protobuf files cannot import each other, so the field "x" refers to google.protobuf.Any instead',
      'export-left-out: protobuf files cannot import each other, so the option "(a.tag)" is left out',
      'export-left-out: protobuf files cannot import each other, so the import of "a/a.proto" is left out',
    ]);
    expect(paths(result)).toEqual([
      '/types/child/formats/protobuf/parent',
      '/types/p2/formats/protobuf/parent',
      '/types/other/formats/protobuf/parent',
      '/types/m/fields/0/keys',
      '/types/m/fields/1/keys',
      '/types/m/fields/7/keys',
      '/formats/protobuf/files/d/path',
      '/formats/protobuf/files/e/path',
      '/formats/protobuf/files/b/imports/1',
      '/formats/protobuf/files/b/imports/3',
      '/types/y/fields/0/name',
      '/types/z/formats/protobuf/options/(a.tag)',
      '/formats/protobuf/files/b/imports/0',
    ]);
    const registry = await build(result);
    const file = (path: string): DescFile => registry.getFile(path)!;
    expect(file('a/a.proto').proto.dependency).toEqual([
      'b/b.proto',
      'google/protobuf/descriptor.proto',
    ]);
    expect(file('b/b.proto').proto.dependency).toEqual([
      'google/protobuf/any.proto',
      'google/protobuf/duration.proto',
    ]);
    expect(file('b/b.proto').proto.weakDependency).toEqual([1]);
    expect(message(registry, 'b.Y').proto.field[0]?.typeName).toBe('.google.protobuf.Any');
    expect(message(registry, 'b.Z').proto.options).toBeUndefined();
    expect(file('a/a_2.proto').proto.package).toBe('d');
    expect(file('google/protobuf/any_2.proto').proto.package).toBe('e');
    for (const name of ['a.Child', 'a.P2.P1', 'a.X.Other']) message(registry, name);
    expect(
      message(registry, 'a.M').fields.map((field) =>
        field.fieldKind === 'map' ? ScalarType[field.mapKey] : field.fieldKind,
      ),
    ).toEqual([
      'STRING',
      'STRING',
      'BOOL',
      'UINT64',
      'STRING',
      'SFIXED64',
      'STRING',
      'STRING',
      'INT64',
    ]);
  });

  it('leaves out the options that protoc does not allow, and values it cannot read', async () => {
    const result = protobuf.export(await modelOf(CASES.options));
    const ignored = (option: string, only: string, field: string): string =>
      `export-ignored-member: protoc allows the option "${option}" for ${only} only; it is left out of "${field}"`;
    const integers = 'fields of 64-bit integers';
    const packable = 'repeated fields of numbers, booleans and enums';
    expect(messages(result)).toEqual([
      ...Array<string>(8).fill(
        'export-invalid-name: protobuf needs the value of an option to be one value of its text format, such as a quoted string, an identifier, a number or a message in braces; the value of "(x.opt.text)" is left out',
      ),
      'export-ignored-member: Protocol Buffers has no extensions in enums; "extend" of the block of "kind" is left out',
      'export-ignored-member: protobuf has no json_name for extensions; "jsonName" of "named" is left out',
      'export-invalid-name: protobuf needs the extensions of google.protobuf.MessageOptions to have numbers from 1000; "low" has the number 999 and is left out',
      ignored('jstype', integers, 'single'),
      ignored('lazy', 'fields of message types', 'single'),
      ignored('packed', packable, 'single'),
      ignored('packed', packable, 'texts'),
      ignored('jstype', integers, 'counts'),
      'export-ignored-member: Protocol Buffers writes the union field "choice" as a oneof, which has no "number"; it is left out',
      'export-ignored-member: Protocol Buffers writes the union field "choice" as a oneof, which has no "jsonName"; it is left out',
      'export-ignored-member: Protocol Buffers has no option "packed" for a oneof; it is left out',
      'export-ignored-member: "import" names the file of the protobuf type in "type", which the block does not give; it is left out',
      'export-invalid-name: protobuf has no JSON names that start with "[" and end with "]", so the json_name of "bracket" is left out',
      'export-left-out: the extension of the option "(x.opt.low)" is left out, so the option is too',
    ]);
    const field = '/types/fields/fields';
    expect(paths(result)).toEqual([
      ...[0, 1, 2, 3, 4, 5, 6, 7].map(
        (index) => `/types/bad/formats/protobuf/options/(x.opt.text)/${index}`,
      ),
      '/types/kind/formats/protobuf/extend',
      '/formats/protobuf/files/x.opt/extend/0/fields/5/formats/protobuf/jsonName',
      '/formats/protobuf/files/x.opt/extend/0/fields/6/formats/protobuf/number',
      `${field}/0/formats/protobuf/options/jstype`,
      `${field}/0/formats/protobuf/options/lazy`,
      `${field}/0/formats/protobuf/options/packed`,
      `${field}/1/formats/protobuf/options/packed`,
      `${field}/5/formats/protobuf/options/jstype`,
      `${field}/6/formats/protobuf/number`,
      `${field}/6/formats/protobuf/jsonName`,
      `${field}/6/formats/protobuf/options/packed`,
      `${field}/8/formats/protobuf/import`,
      `${field}/7/formats/protobuf/jsonName`,
      '/types/good/formats/protobuf/options/(x.opt.low)',
    ]);
    const registry = await build(result);
    const value = (name: string, option: string): unknown =>
      getOption(
        message(registry, `x.opt.${name}`) as never,
        extension(registry, `x.opt.${option}`) as never,
      ) as unknown;
    expect(value('Good', 'text')).toBe('ab');
    expect(value('Good', 'amount')).toBe(0.0015);
    expect(value('Good', 'count')).toBe(-5);
    expect(toJson(message(registry, 'x.opt.Shape'), value('Good', 'shape') as never)).toEqual({
      a: [1, 2],
    });
    expect(value('Good', 'kind')).toBe(1);
    expect(registry.getExtension('x.opt.low')).toBeUndefined();
    expect(registry.getExtension('x.opt.Kind.never')).toBeUndefined();
    expect(value('Minus', 'count')).toBe(-5);
    expect(value('Minus', 'amount')).toBe(-Infinity);
    expect(message(registry, 'x.opt.Bad').proto.options).toBeUndefined();
    const fields = message(registry, 'x.opt.Fields');
    expect(fields.fields.map((item) => [item.name, fieldOptions(fields, item.name)])).toEqual([
      ['single', undefined],
      ['texts', undefined],
      ['numbers', { packed: true }],
      ['big', { jstype: 'JS_STRING' }],
      ['child', { lazy: true }],
      ['counts', { lazy: true }],
      ['a', undefined],
      ['b', undefined],
      ['bracket', undefined],
      ['untyped', undefined],
      ['first', { debugRedact: true }],
      ['second', undefined],
      ['cord', { ctype: 'CORD' }],
      ['lazily', { unverifiedLazy: true, weak: true }],
    ]);
    expect(fieldsOf(fields).slice(6)).toEqual([
      ['a', 7, 'a'],
      ['b', 8, 'b'],
      ['bracket', 9, 'bracket'],
      ['untyped', 10, 'untyped'],
      ['first', 20, 'firstPick'],
      ['second', 21, 'second'],
      ['cord', 22, 'cord'],
      ['lazily', 23, 'lazily'],
    ]);
    const typeOf = (name: string): string | undefined => {
      const proto = fields.fields.find((item) => item.name === name)?.proto;
      return proto?.typeName === '' ? String(proto.type) : proto?.typeName;
    };
    expect(typeOf('first')).toBe(String(ScalarType.SINT32));
    expect(typeOf('second')).toBe('.google.protobuf.StringValue');
    expect(
      fields.proto.oneofDecl.find((oneof) => oneof.name === 'choice')?.options,
    ).toBeUndefined();
  });

  describe.skipIf(PROTOC === undefined)('with protoc', () => {
    /** Compiles the files with protoc and with buf, and checks that both give the same files. */
    async function compileBoth(result: ExportResult): Promise<[FileRegistry, FileRegistry]> {
      const compiled = await compile(result);
      const built = await build(result);
      for (const file of result.files) {
        const proto = (registry: FileRegistry): JsonValue => {
          const copy = { ...registry.getFile(file.path)!.proto, sourceCodeInfo: undefined };
          return toJson(FileDescriptorProtoSchema, create(FileDescriptorProtoSchema, copy));
        };
        expect(proto(compiled), file.path).toEqual(proto(built));
      }
      return [compiled, built];
    }

    it('compiles the files as buf does', async () => {
      for (const model of [await loadExample(), await loadConstructs()]) {
        const [compiled, built] = await compileBoth(protobuf.export(model));
        expect(readBack(model, compiled)).toEqual(readBack(model, built));
      }
      expectCustomOptions(await compile(protobuf.export(await loadConstructs())));
    });

    it('compiles the files of the cases that the export reports', async () => {
      for (const yaml of Object.values(CASES)) {
        await compileBoth(protobuf.export(await modelOf(yaml)));
      }
    });
  });
});
