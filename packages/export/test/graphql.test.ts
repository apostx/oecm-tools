import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  buildSchema,
  coerceInputLiteral,
  coerceInputValue,
  DEFAULT_DEPRECATION_REASON,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isScalarType,
  isSpecifiedDirective,
  isSpecifiedScalarType,
  isUnionType,
  print,
  printSchema,
  validateInputValue,
  validateSchema,
  type ConstDirectiveNode,
  type GraphQLArgument,
  type GraphQLEnumType,
  type GraphQLField,
  type GraphQLInputField,
  type GraphQLInputObjectType,
  type GraphQLInputType,
  type GraphQLInterfaceType,
  type GraphQLNamedType,
  type GraphQLObjectType,
  type GraphQLScalarType,
  type GraphQLSchema,
  type GraphQLUnionType,
} from 'graphql';
import { camelCase, kindOf, loadModel, pascalCase, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { graphql, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, unknown>;
type Form = 'output' | 'input';

/** A model with every construct of the export, and the cases it reports. */
async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/graphql/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

/** Builds a schema with graphql-js, which must find it valid. */
function build(content: string): GraphQLSchema {
  const schema = buildSchema(content);
  expect(validateSchema(schema).map((error) => error.message)).toEqual([]);
  return schema;
}

function contentOf(result: ExportResult, path: string): string {
  const file = result.files.find((candidate) => candidate.path === path);
  expect(file, path).toBeDefined();
  return file!.content;
}

// The model, read independently of the exporter.

/** The GraphQL scalars of the scalars of the model, with the descriptions of the custom ones. */
const SCALARS: Readonly<Record<string, readonly [string, string?]>> = {
  boolean: ['Boolean'],
  string: ['String'],
  bytes: ['Bytes', 'Binary data, as a base64 string.'],
  integer: ['BigInt', 'An integer of any size.'],
  int8: ['Int'],
  int16: ['Int'],
  int32: ['Int'],
  int64: ['Int64', 'A signed integer of 64 bits.'],
  uint8: ['Int'],
  uint16: ['Int'],
  uint32: ['UInt32', 'An unsigned integer of 32 bits.'],
  uint64: ['UInt64', 'An unsigned integer of 64 bits.'],
  number: ['Float'],
  float32: ['Float'],
  float64: ['Float'],
  decimal: ['Decimal', 'An exact decimal number, as a string.'],
  date: ['Date', 'A calendar date, as RFC 3339 full-date.'],
  time: ['Time', 'A time of day, as RFC 3339 full-time.'],
  'date-time': ['DateTime', 'An instant, as RFC 3339 date-time.'],
  duration: ['Duration', 'A length of time, as an ISO 8601 duration.'],
  uuid: ['UUID', 'A UUID (RFC 9562), as a string.'],
  null: ['Void', 'Only null.'],
};

const JSON_SCALAR = ['JSON', 'Any JSON value.'] as const;
const BUILT_IN = new Set(['Boolean', 'Float', 'ID', 'Int', 'String']);
const ROOTS = { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' } as const;
type Root = keyof typeof ROOTS;
/** The directives of GraphQL that members of the model stand for. */
const OWN_DIRECTIVES = new Set(['deprecated', 'specifiedBy', 'oneOf']);

/** The JSON values of each scalar of the model. */
const RANGES: Readonly<Record<string, readonly [number, number]>> = {
  int8: [-128, 127],
  int16: [-32768, 32767],
  int32: [-2147483648, 2147483647],
  uint8: [0, 255],
  uint16: [0, 65535],
  uint32: [0, 4294967295],
  uint64: [0, Number.MAX_VALUE],
  int64: [-Number.MAX_VALUE, Number.MAX_VALUE],
  integer: [-Number.MAX_VALUE, Number.MAX_VALUE],
};

function fitsScalar(value: unknown, scalar: string): boolean {
  const range = RANGES[scalar];
  if (range !== undefined) {
    return (
      Number.isInteger(value) && (value as number) >= range[0] && (value as number) <= range[1]
    );
  }
  switch (scalar) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'number':
    case 'float32':
    case 'float64':
      return typeof value === 'number';
    default:
      return typeof value === 'string';
  }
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

function block(value: Json | undefined): Json {
  return record(record(value?.['formats'])?.['graphql']) ?? {};
}

function binding(request: Json): Json {
  return record(record(request['bindings'])?.['graphql']) ?? {};
}

/** The description of the parts that are given, with an empty line between them. */
function comment(...parts: unknown[]): string | undefined {
  const present = parts
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map((part) => part.trimEnd());
  return present.length > 0 ? present.join('\n\n') : undefined;
}

function localId(id: string): string {
  return id.slice(id.indexOf('/') + 1);
}

function onlyNull(expression: Json): boolean {
  return (
    (kindOf(expression) === 'scalar' && expression['scalar'] === 'null') ||
    (kindOf(expression) === 'const' && expression['const'] === null)
  );
}

function nullOnly(union: Json): boolean {
  return items(union['union']).every(onlyNull);
}

function inputName(name: string): string {
  return name.endsWith('Input') ? name : `${name}Input`;
}

/** A name as GraphQL writes it: other characters as "_", and no digit or "__" first. */
function graphqlName(name: string): string {
  const replaced = name.replace(/[^A-Za-z0-9_]/g, '_');
  return (/^[0-9]/.test(replaced) ? `_${replaced}` : replaced).replace(/^__+/, '_');
}

function enumValueName(name: string): string {
  return ['true', 'false', 'null'].includes(name) ? `${name}_` : graphqlName(name);
}

/** The reason that GraphQL reads for a deprecation; of an entity, also from its lifecycle. */
function deprecation(value: Json, entity = false): string | undefined {
  const flag = value['deprecated'];
  if (flag === undefined) {
    return entity && ['deprecated', 'retired'].includes(String(value['lifecycle']))
      ? DEFAULT_DEPRECATION_REASON
      : undefined;
  }
  if (flag === false) return undefined;
  return typeof flag === 'string' ? flag : DEFAULT_DEPRECATION_REASON;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whatever a definition, a field, an argument or an enum value can use directives on. */
interface Located {
  readonly astNode?: { readonly directives?: ReadonlyArray<ConstDirectiveNode> } | null;
}

/**
 * Reads the schemas back against the model: each interface with GraphQL requests has a valid
 * schema with the root types, fields, arguments, types, enum values, directives, defaults,
 * descriptions and deprecations that the model gives, and no other definitions.
 */
class ReadBack {
  readonly counts = {
    schemas: 0,
    types: 0,
    fields: 0,
    arguments: 0,
    values: 0,
    members: 0,
    directives: 0,
    uses: 0,
    defaults: 0,
  };
  readonly #model: Json;
  readonly #directives: Json;
  readonly #mapping: Json;
  #schema: GraphQLSchema | undefined;
  /** The GraphQL requests of the interface, by identifier. */
  #requests: Array<[string, Json]> = [];
  /** The definitions that the schema has, by name, with what each is the definition of. */
  #expected = new Map<string, string>();
  #pending: Array<() => void> = [];
  /** The custom scalars that are not types of the model, by name, with their descriptions. */
  #scalars = new Map<string, string | undefined>();
  /** The types of the model written as object types or interfaces. */
  #outputs = new Set<string>();
  readonly #keys = new Map<object, number>();

  constructor(model: ModelResult) {
    this.#model = model.normalized!;
    const modelBlock = block(this.#model);
    this.#directives = record(modelBlock['directiveDefinitions']) ?? {};
    this.#mapping = record(modelBlock['scalars']) ?? {};
  }

  #entity(collection: string, id: string): Json {
    return record(record(this.#model[collection])?.[id]) ?? {};
  }

  #all(collection: string): Array<[string, Json]> {
    return Object.entries(record(this.#model[collection]) ?? {})
      .map(([id, value]): [string, Json] => [id, record(value) ?? {}])
      .sort(([a], [b]) => compareIds(a, b));
  }

  get #written(): GraphQLSchema {
    return this.#schema!;
  }

  /** Checks the schema of an interface. */
  check(id: string, content: string): void {
    const schema = build(content);
    this.#schema = schema;
    this.#expected = new Map();
    this.#scalars = new Map();
    this.#outputs = new Set();
    this.#requests = this.#all('operations').filter(
      ([, request]) =>
        request['interface'] === id &&
        record(request['bindings'])?.['graphql'] !== undefined &&
        request['action'] !== 'send',
    );
    const entity = this.#entity('interfaces', id);
    const interfaceBlock = block(entity);
    expect(schema.description ?? undefined, id).toBe(
      comment(entity['name'], entity['summary'], entity['description']),
    );
    this.#uses(schema, interfaceBlock['directives'], 'SCHEMA', id);
    for (const root of Object.keys(ROOTS) as Root[]) this.#root(root, text(interfaceBlock[root]));
    this.#directiveDefinitions();
    // The definitions that are reached, and the object types that implement the interfaces.
    for (let changed = true; changed;) {
      changed = false;
      while (this.#pending.length > 0) this.#pending.shift()!();
      for (const [typeId] of this.#all('types')) {
        if (!this.#isObject(typeId) || this.#isInterface(typeId) || this.#outputs.has(typeId)) {
          continue;
        }
        const interfaces = this.#ancestors(typeId).filter((base) => this.#outputs.has(base));
        if (interfaces.length === 0) continue;
        this.#reference(typeId, 'output', []);
        changed = true;
      }
    }
    for (const [name, description] of this.#scalars) {
      const type = schema.getType(name);
      expect(isScalarType(type), name).toBe(true);
      expect(type!.description ?? undefined, name).toBe(description);
      expect((type as GraphQLScalarType).specifiedByURL, name).toBeUndefined();
      this.counts.types++;
    }
    // No other definitions.
    const own = (name: string): boolean =>
      !name.startsWith('__') && !isSpecifiedScalarType(schema.getType(name)!);
    expect(Object.keys(schema.getTypeMap()).filter(own).sort(compareIds), id).toEqual(
      [...this.#expected.keys(), ...this.#scalars.keys()]
        .filter((name) => !BUILT_IN.has(name))
        .sort(compareIds),
    );
    this.counts.schemas++;
  }

  #root(root: Root, given: string | undefined): void {
    const schema = this.#written;
    const fields = this.#requests.filter(([, request]) => {
      const written = binding(request);
      return written['parent'] === undefined && (written['root'] ?? 'query') === root;
    });
    const type =
      root === 'query'
        ? schema.getQueryType()
        : root === 'mutation'
          ? schema.getMutationType()
          : schema.getSubscriptionType();
    if (root !== 'query' && fields.length === 0) {
      expect(type ?? undefined, root).toBeUndefined();
      return;
    }
    const name = given ?? ROOTS[root];
    expect(type?.name, root).toBe(name);
    this.#expected.set(name, `root ${root}`);
    const written = Object.values(type!.getFields());
    if (fields.length === 0) {
      // GraphQL needs a query: the query type has the field "_".
      expect(
        written.map((field) => [field.name, String(field.type)]),
        name,
      ).toEqual([['_', 'Boolean']]);
      return;
    }
    expect(
      written.map((field) => field.name),
      name,
    ).toEqual(fields.map(([id, request]) => this.#requestName(id, request)));
    fields.forEach(([id, request], index) => this.#request(written[index]!, id, request));
  }

  #directiveDefinitions(): void {
    const custom = this.#written.getDirectives().filter((item) => !isSpecifiedDirective(item));
    expect(custom.map((item) => item.name)).toEqual(Object.keys(this.#directives).sort(compareIds));
    for (const directive of custom) {
      const definition = record(this.#directives[directive.name]) ?? {};
      const where = `@${directive.name}`;
      expect(directive.description ?? undefined, where).toBe(comment(definition['description']));
      expect(directive.isRepeatable, where).toBe(definition['repeatable'] === true);
      expect(directive.locations, where).toEqual(texts(definition['locations']));
      const args = items(definition['arguments']);
      expect(
        directive.args.map((argument) => argument.name),
        where,
      ).toEqual(args.map((argument) => graphqlName(String(argument['name']))));
      args.forEach((argument, index) =>
        this.#inputValue(
          directive.args[index]!,
          argument,
          pascalCase(directive.name) + pascalCase(String(argument['name'])),
          'ARGUMENT_DEFINITION',
          `${where}(${directive.args[index]!.name})`,
        ),
      );
      this.counts.directives++;
    }
  }

  #requestName(id: string, request: Json): string {
    return graphqlName(text(request['name']) ?? camelCase(localId(id)));
  }

  /** Checks the field of a request, in a root type or in the type of its parent. */
  #request(written: GraphQLField<unknown, unknown>, id: string, request: Json): void {
    const hint = pascalCase(text(request['name']) ?? camelCase(localId(id)));
    const where = `${written.name} of ${id}`;
    const output = record(request['output']);
    expect(String(written.type), where).toBe(
      output === undefined
        ? this.#scalarOf('null', 'output', [])
        : `${this.#type(output, `${hint}Output`, 'output', [])}${this.#allowsNull(output) ? '' : '!'}`,
    );
    expect(written.description ?? undefined, where).toBe(
      comment(request['title'], request['summary'], request['description']),
    );
    expect(written.deprecationReason, where).toBe(deprecation(request, true));
    this.#uses(written, block(request)['directives'], 'FIELD_DEFINITION', where);
    const args = this.#argumentsOf(request, hint);
    expect(
      written.args.map((argument) => argument.name),
      where,
    ).toEqual(args.map(({ name }) => name));
    args.forEach(({ field, hint: argumentHint, required }, index) =>
      this.#inputValue(
        written.args[index]!,
        field,
        argumentHint,
        'ARGUMENT_DEFINITION',
        `${where}(${written.args[index]!.name})`,
        required,
      ),
    );
    this.counts.fields++;
  }

  /** The arguments of a request: the fields of its input object, or the input as "input". */
  #argumentsOf(
    request: Json,
    hint: string,
  ): Array<{ name: string; field: Json; hint: string; required: boolean }> {
    const input = record(request['input']);
    if (input === undefined) return [];
    if (block(input)['type'] === undefined) {
      const target = text(input['type']);
      const fields =
        kindOf(input) === 'fields'
          ? this.#fields(input, hint, undefined)
          : kindOf(input) === 'type' && target !== undefined && this.#isObject(target)
            ? this.#fields(this.#entity('types', target), this.#contractName(target), target)
            : undefined;
      if (fields !== undefined) {
        return fields
          .filter(({ field }) => field['readOnly'] !== true)
          .map(({ field, hint: owner }) => ({
            name: graphqlName(String(field['name'])),
            field,
            hint: owner + pascalCase(String(field['name'])),
            required: field['required'] === true,
          }));
      }
    }
    return [{ name: 'input', field: input, hint: `${hint}Input`, required: true }];
  }

  /** Checks an argument or a field of an input object type, written for a field of the model. */
  #inputValue(
    written: GraphQLArgument | GraphQLInputField,
    field: Json,
    hint: string,
    location: string,
    where: string,
    required = field['required'] === true,
  ): void {
    const nonNull = required && !this.#allowsNull(field);
    expect(String(written.type), where).toBe(
      `${this.#type(field, hint, 'input', [])}${nonNull ? '!' : ''}`,
    );
    expect(written.description ?? undefined, where).toBe(
      comment(field['title'], field['description']),
    );
    // GraphQL cannot deprecate what has to be given: a non-null value without a default.
    expect(written.deprecationReason, where).toBe(
      nonNull && !Object.hasOwn(field, 'default') ? undefined : deprecation(field),
    );
    if (Object.hasOwn(field, 'default')) {
      const literal =
        written.default !== undefined && 'literal' in written.default
          ? written.default.literal
          : undefined;
      expect(literal, `the default of ${where}`).toBeDefined();
      expect(coerceInputLiteral(literal!, written.type), `the default of ${where}`).toEqual(
        this.#coerce(field['default'], field, written.type),
      );
      this.counts.defaults++;
    } else expect(written.default, where).toBeUndefined();
    this.#uses(written, block(field)['directives'], location, where);
    if (location === 'ARGUMENT_DEFINITION') this.counts.arguments++;
    else this.counts.fields++;
  }

  /** Checks the directives used on what a block is the block of, where their locations allow. */
  #uses(element: Located, given: unknown, location: string, where: string): void {
    const written = (element.astNode?.directives ?? []).filter(
      (node) => !OWN_DIRECTIVES.has(node.name.value),
    );
    const expected = items(given).filter((use) =>
      texts(record(this.#directives[String(use['name'])])?.['locations']).includes(location),
    );
    expect(
      written.map((node) => node.name.value),
      where,
    ).toEqual(expected.map((use) => String(use['name'])));
    written.forEach((node, index) => {
      const values = record(expected[index]!['arguments']) ?? {};
      const definition = this.#written.getDirective(node.name.value)!;
      const fields = items(record(this.#directives[node.name.value])?.['arguments']);
      expect(
        (node.arguments ?? []).map((argument) => argument.name.value),
        where,
      ).toEqual(
        fields
          .filter((field) => Object.hasOwn(values, String(field['name'])))
          .map((field) => graphqlName(String(field['name']))),
      );
      for (const argument of node.arguments ?? []) {
        const written_ = definition.args.find((item) => item.name === argument.name.value)!;
        const field = fields.find(
          (item) => graphqlName(String(item['name'])) === argument.name.value,
        )!;
        expect(
          coerceInputLiteral(argument.value, written_.type),
          `${where} @${node.name.value}(${argument.name.value})`,
        ).toEqual(this.#coerce(values[String(field['name'])], field, written_.type));
      }
      this.counts.uses++;
    });
  }

  /** A JSON value of the model, as GraphQL reads it from variables; it must be one of the type. */
  #coerce(value: unknown, expression: Json, type: GraphQLInputType): unknown {
    const input = this.toInput(value, expression);
    const errors: string[] = [];
    validateInputValue(input, type, (error) => errors.push(error.message));
    expect(errors, JSON.stringify(input)).toEqual([]);
    return coerceInputValue(input, type);
  }

  #contractName(id: string): string {
    return text(this.#entity('types', id)['name']) ?? pascalCase(localId(id));
  }

  #isObject(id: string): boolean {
    const type = this.#entity('types', id);
    const typeBlock = block(type);
    return (
      kindOf(type) === 'fields' && typeBlock['type'] === undefined && typeBlock['kind'] !== 'scalar'
    );
  }

  #isInterface(id: string): boolean {
    return this.#isObject(id) && block(this.#entity('types', id))['kind'] === 'interface';
  }

  #ancestors(id: string): string[] {
    const result: string[] = [];
    const visit = (typeId: string): void => {
      for (const base of texts(this.#entity('types', typeId)['extends'])) {
        if (result.includes(base)) continue;
        result.push(base);
        visit(base);
      }
    };
    visit(id);
    return result;
  }

  /** The fields of an object: those of the types it extends first, each with its owner's name. */
  #fields(
    expression: Json,
    hint: string,
    id: string | undefined,
    seen = new Set(id === undefined ? [] : [id]),
  ): Array<{ field: Json; hint: string }> {
    const inherited = texts(expression['extends']).flatMap((base) => {
      if (seen.has(base)) return [];
      seen.add(base);
      return this.#fields(this.#entity('types', base), this.#contractName(base), base, seen);
    });
    return [...inherited, ...items(expression['fields']).map((field) => ({ field, hint }))];
  }

  /** The requests that are fields of a type: those of it and of the object types it extends. */
  #requestsOf(id: string): Array<[string, Json]> {
    const types = new Set([id, ...this.#ancestors(id).filter((base) => this.#isObject(base))]);
    return this.#requests.filter(([, request]) => types.has(String(binding(request)['parent'])));
  }

  /** The interfaces that an object implements: the types it extends that are written as such. */
  #interfacesOf(expression: Json, id: string | undefined): string[] {
    const result: string[] = [];
    const seen = new Set(id === undefined ? [] : [id]);
    const visit = (value: Json): void => {
      for (const base of texts(value['extends'])) {
        if (seen.has(base)) continue;
        seen.add(base);
        visit(this.#entity('types', base));
        if (this.#isInterface(base)) result.push(this.#reference(base, 'output', []));
      }
    };
    visit(expression);
    return result;
  }

  #allowsNull(expression: Json, seen: ReadonlySet<string> = new Set()): boolean {
    if (expression['nullable'] === true || onlyNull(expression)) return true;
    if (kindOf(expression) === 'union') return items(expression['union']).some(onlyNull);
    if (kindOf(expression) === 'type') {
      const id = String(expression['type']);
      return !seen.has(id) && this.#allowsNull(this.#entity('types', id), new Set([...seen, id]));
    }
    return false;
  }

  /** Expects a definition, which a name is the definition of once; checks it later. */
  #define(name: string, key: string, check: (type: GraphQLNamedType) => void): string {
    const known = this.#expected.get(name);
    if (known !== undefined) {
      expect(known, `what ${name} is the definition of`).toBe(key);
      return name;
    }
    this.#expected.set(name, key);
    this.#pending.push(() => {
      const type = this.#written.getType(name);
      expect(type, name).toBeDefined();
      check(type!);
      this.counts.types++;
    });
    return name;
  }

  #key(value: object, form: string): string {
    if (!this.#keys.has(value)) this.#keys.set(value, this.#keys.size);
    return `${form} #${this.#keys.get(value)}`;
  }

  #scalarNamed(name: string, description?: string): string {
    if (BUILT_IN.has(name)) return name;
    if (!this.#scalars.has(name) || this.#scalars.get(name) === undefined) {
      this.#scalars.set(name, description);
    }
    return name;
  }

  #json(): string {
    return this.#scalarNamed(...JSON_SCALAR);
  }

  #scalarOf(scalar: string, form: Form, stack: readonly string[]): string {
    const mapped = text(this.#mapping[scalar]);
    if (mapped !== undefined && !stack.includes(mapped)) {
      return this.#reference(mapped, form, stack);
    }
    const [name, description] = SCALARS[scalar] ?? JSON_SCALAR;
    return this.#scalarNamed(name, description);
  }

  /**
   * The type of a value as the schema writes it, without "!"; `hint` names what is made for it.
   * `stack` holds the types written as their expressions that the value is in.
   */
  #type(expression: Json, hint: string, form: Form, stack: readonly string[]): string {
    const override = text(block(expression)['type']);
    if (override !== undefined) return this.#scalarNamed(override);
    switch (kindOf(expression)) {
      case 'type':
        return this.#reference(String(expression['type']), form, stack);
      case 'scalar':
        return this.#scalarOf(String(expression['scalar']), form, stack);
      case 'list': {
        const item = record(expression['list']) ?? {};
        return `[${this.#type(item, hint, form, stack)}${this.#allowsNull(item) ? '' : '!'}]`;
      }
      case 'map':
        return `[${this.#entries(expression, hint, form)}!]`;
      case 'fields':
        return this.#object(expression, hint, form, undefined, undefined);
      case 'union':
        return nullOnly(expression)
          ? this.#scalarOf('null', form, stack)
          : this.#union(expression, hint, form, undefined);
      case 'enum':
        return this.#enum(expression, hint, undefined);
      case 'const': {
        const value = expression['const'];
        if (Array.isArray(value)) return `[${this.#json()}]`;
        if (value !== null && typeof value === 'object') return this.#json();
        const scalar =
          value === null
            ? 'null'
            : typeof value === 'number'
              ? fitsScalar(value, 'int32')
                ? 'int32'
                : Number.isInteger(value)
                  ? 'integer'
                  : 'number'
              : typeof value;
        return this.#scalarOf(scalar, form, stack);
      }
      case 'tuple':
        return `[${this.#json()}]`;
      default:
        return this.#json();
    }
  }

  /** The type of references to a type of the model. */
  #reference(id: string, form: Form, stack: readonly string[]): string {
    const type = this.#entity('types', id);
    const typeBlock = block(type);
    const contractName = this.#contractName(id);
    const name = graphqlName(contractName);
    const description = comment(type['title'], type['summary'], type['description']);
    const override = text(typeBlock['type']);
    if (override !== undefined) return this.#scalarNamed(override);
    if (typeBlock['kind'] === 'scalar') {
      return this.#define(name, `scalar ${id}`, (written) => {
        expect(isScalarType(written), name).toBe(true);
        expect(written.description ?? undefined, name).toBe(description);
        expect((written as GraphQLScalarType).specifiedByURL, name).toBe(
          text(typeBlock['specifiedBy']),
        );
        this.#uses(written, typeBlock['directives'], 'SCALAR', name);
      });
    }
    const kind = kindOf(type);
    if (kind === 'fields') return this.#object(type, contractName, form, id, description);
    if (kind === 'enum') return this.#enum(type, contractName, id);
    if (kind === 'union' && !nullOnly(type)) return this.#union(type, contractName, form, id);
    // Written as its expression where it is used; as JSON where that holds itself.
    if (stack.includes(id)) return this.#json();
    return this.#type(type, contractName, form, [...stack, id]);
  }

  /** An object: an object type or interface for output, an input object type for input. */
  #object(
    expression: Json,
    hint: string,
    form: Form,
    id: string | undefined,
    description: string | undefined,
  ): string {
    const typeBlock = id === undefined ? {} : block(expression);
    if (form === 'input') {
      const name = graphqlName(text(typeBlock['inputName']) ?? inputName(hint));
      return this.#define(
        name,
        id === undefined ? this.#key(expression, form) : `${form} ${id}`,
        (written) => {
          expect(isInputObjectType(written), name).toBe(true);
          const input = written as GraphQLInputObjectType;
          expect(input.isOneOf, name).toBe(false);
          expect(input.description ?? undefined, name).toBe(description);
          const fields = this.#fields(expression, hint, id).filter(
            ({ field }) => field['readOnly'] !== true,
          );
          const writtenFields = Object.values(input.getFields());
          expect(
            writtenFields.map((field) => field.name),
            name,
          ).toEqual(fields.map(({ field }) => graphqlName(String(field['name']))));
          fields.forEach(({ field, hint: owner }, index) =>
            this.#inputValue(
              writtenFields[index]!,
              field,
              owner + pascalCase(String(field['name'])),
              'INPUT_FIELD_DEFINITION',
              `${name}.${writtenFields[index]!.name}`,
            ),
          );
          this.#uses(input, typeBlock['directives'], 'INPUT_OBJECT', name);
        },
      );
    }
    const name = graphqlName(hint);
    const isInterface = typeBlock['kind'] === 'interface';
    if (id !== undefined) this.#outputs.add(id);
    return this.#define(
      name,
      id === undefined ? this.#key(expression, form) : `${form} ${id}`,
      (written) => {
        expect(isInterface ? isInterfaceType(written) : isObjectType(written), name).toBe(true);
        const object = written as GraphQLObjectType | GraphQLInterfaceType;
        expect(object.description ?? undefined, name).toBe(description);
        const fields = this.#fields(expression, hint, id).filter(
          ({ field }) => field['writeOnly'] !== true,
        );
        const requests = id === undefined ? [] : this.#requestsOf(id);
        const writtenFields = Object.values(object.getFields());
        expect(
          writtenFields.map((field) => field.name),
          name,
        ).toEqual([
          ...fields.map(({ field }) => graphqlName(String(field['name']))),
          ...requests.map(([requestId, request]) => this.#requestName(requestId, request)),
        ]);
        fields.forEach(({ field, hint: owner }, index) => {
          const written_ = writtenFields[index]!;
          const where = `${name}.${written_.name}`;
          const nonNull = field['required'] === true && !this.#allowsNull(field);
          expect(String(written_.type), where).toBe(
            `${this.#type(field, owner + pascalCase(String(field['name'])), 'output', [])}${nonNull ? '!' : ''}`,
          );
          expect(written_.args, where).toEqual([]);
          expect(written_.description ?? undefined, where).toBe(
            comment(field['title'], field['description']),
          );
          expect(written_.deprecationReason, where).toBe(deprecation(field));
          this.#uses(written_, block(field)['directives'], 'FIELD_DEFINITION', where);
          this.counts.fields++;
        });
        requests.forEach(([requestId, request], index) =>
          this.#request(writtenFields[fields.length + index]!, requestId, request),
        );
        expect(
          object.getInterfaces().map((item) => item.name),
          name,
        ).toEqual(this.#interfacesOf(expression, id));
        this.#uses(object, typeBlock['directives'], isInterface ? 'INTERFACE' : 'OBJECT', name);
      },
    );
  }

  /** The named variants of a union, without those that allow only null. */
  #variants(union: Json): Array<{ variant: Json; name: string }> {
    const result: Array<{ variant: Json; name: string }> = [];
    items(union['union']).forEach((variant, index) => {
      if (onlyNull(variant)) return;
      const type = text(variant['type']);
      const name =
        text(variant['name']) ??
        (kindOf(variant) === 'type' && type !== undefined
          ? this.#contractName(type)
          : `variant${index + 1}`);
      result.push({ variant, name });
    });
    return result;
  }

  /** A union: a union type for output, an input object type with @oneOf for input. */
  #union(expression: Json, hint: string, form: Form, id: string | undefined): string {
    const typeBlock = id === undefined ? {} : block(expression);
    const description =
      id === undefined
        ? undefined
        : comment(expression['title'], expression['summary'], expression['description']);
    const variants = this.#variants(expression);
    if (form === 'input') {
      const name = graphqlName(text(typeBlock['inputName']) ?? inputName(hint));
      return this.#define(
        name,
        id === undefined ? this.#key(expression, form) : `${form} ${id}`,
        (written) => {
          expect(isInputObjectType(written), name).toBe(true);
          const input = written as GraphQLInputObjectType;
          expect(input.isOneOf, name).toBe(true);
          expect(input.description ?? undefined, name).toBe(description);
          const fields = Object.values(input.getFields());
          expect(
            fields.map((field) => field.name),
            name,
          ).toEqual(variants.map((variant) => graphqlName(variant.name)));
          variants.forEach(({ variant, name: variantName }, index) => {
            const field = fields[index]!;
            const where = `${name}.${field.name}`;
            const objects = kindOf(variant) === 'fields' && block(variant)['type'] === undefined;
            const variantHint = hint + pascalCase(variantName) + (objects ? '' : 'Value');
            expect(String(field.type), where).toBe(this.#type(variant, variantHint, form, []));
            expect(field.description ?? undefined, where).toBe(
              comment(variant['title'], variant['description']),
            );
            expect(field.deprecationReason, where).toBe(deprecation(variant));
            expect(field.default, where).toBeUndefined();
            this.#uses(field, block(variant)['directives'], 'INPUT_FIELD_DEFINITION', where);
            this.counts.fields++;
          });
          this.#uses(input, typeBlock['directives'], 'INPUT_OBJECT', name);
        },
      );
    }
    const name = graphqlName(hint);
    return this.#define(
      name,
      id === undefined ? this.#key(expression, form) : `${form} ${id}`,
      (written) => {
        expect(isUnionType(written), name).toBe(true);
        const union = written as GraphQLUnionType;
        expect(union.description ?? undefined, name).toBe(description);
        // Object types are members, once; the other variants are in object types of their own.
        const direct = (variant: Json): string | undefined => {
          const type = text(variant['type']);
          return block(variant)['type'] === undefined &&
            type !== undefined &&
            this.#isObject(type) &&
            !this.#isInterface(type)
            ? type
            : undefined;
        };
        const counts = new Map<string, number>();
        for (const { variant } of variants) {
          const type = direct(variant);
          if (type !== undefined) counts.set(type, (counts.get(type) ?? 0) + 1);
        }
        const members = variants.map(({ variant, name: variantName }) => {
          const type = direct(variant);
          if (type !== undefined && counts.get(type) === 1) {
            return this.#reference(type, 'output', []);
          }
          const member = hint + pascalCase(variantName);
          const memberDescription = comment(variant['title'], variant['description']);
          if (kindOf(variant) === 'fields' && block(variant)['type'] === undefined) {
            return this.#object(variant, member, 'output', undefined, memberDescription);
          }
          return this.#wrapper(variant, member, memberDescription);
        });
        expect(
          union.getTypes().map((member) => member.name),
          name,
        ).toEqual(members);
        this.counts.members += members.length;
        this.#uses(union, typeBlock['directives'], 'UNION', name);
      },
    );
  }

  /** The object type of a variant that is not an object, with one field "value". */
  #wrapper(variant: Json, hint: string, description: string | undefined): string {
    const name = graphqlName(hint);
    return this.#define(name, this.#key(variant, 'wrapper'), (written) => {
      expect(isObjectType(written), name).toBe(true);
      const object = written as GraphQLObjectType;
      expect(object.description ?? undefined, name).toBe(description);
      const type = this.#type(variant, `${hint}Value`, 'output', []);
      expect(
        Object.values(object.getFields()).map((field) => [field.name, String(field.type)]),
        name,
      ).toEqual([['value', `${type}${this.#allowsNull(variant) ? '' : '!'}`]]);
      this.counts.fields++;
    });
  }

  /** The type of the entries of a map: "key" and "value". */
  #entries(expression: Json, hint: string, form: Form): string {
    const name = graphqlName(form === 'output' ? `${hint}Entry` : `${hint}EntryInput`);
    return this.#define(name, this.#key(expression, `${form} entries`), (written) => {
      expect(form === 'output' ? isObjectType(written) : isInputObjectType(written), name).toBe(
        true,
      );
      if (isInputObjectType(written)) expect(written.isOneOf, name).toBe(false);
      expect(written.description ?? undefined, name).toBeUndefined();
      const keys = record(expression['keys']) ?? { scalar: 'string' };
      const values = record(expression['map']) ?? {};
      const fields = Object.values(
        (written as GraphQLObjectType | GraphQLInputObjectType).getFields(),
      );
      expect(
        fields.map((field) => [field.name, String(field.type)]),
        name,
      ).toEqual([
        ['key', `${this.#type(keys, `${hint}Key`, form, [])}!`],
        ['value', `${this.#type(values, hint, form, [])}${this.#allowsNull(values) ? '' : '!'}`],
      ]);
      this.counts.fields += 2;
    });
  }

  #enum(expression: Json, hint: string, id: string | undefined): string {
    const name = graphqlName(hint);
    return this.#define(
      name,
      id === undefined ? this.#key(expression, 'enum') : `enum ${id}`,
      (written) => {
        expect(isEnumType(written), name).toBe(true);
        const values = (written as GraphQLEnumType).getValues();
        const given = items(expression['enum']);
        expect(
          values.map((value) => value.name),
          name,
        ).toEqual(given.map((value) => enumValueName(String(value['name']))));
        given.forEach((value, index) => {
          const item = values[index]!;
          const where = `${name}.${item.name}`;
          expect(item.description ?? undefined, where).toBe(comment(value['description']));
          expect(item.deprecationReason, where).toBe(deprecation(value));
          this.#uses(item, block(value)['directives'], 'ENUM_VALUE', where);
          this.counts.values++;
        });
        expect(written.description ?? undefined, name).toBe(
          id === undefined
            ? undefined
            : comment(expression['title'], expression['summary'], expression['description']),
        );
        if (id !== undefined) this.#uses(written, block(expression)['directives'], 'ENUM', name);
      },
    );
  }

  /**
   * A JSON value of the model as GraphQL takes it as input: a map as a list of entries, a value
   * of an enum as the name of its value, a value of a union in the field of its variant.
   */
  toInput(value: unknown, expression: Json, stack: readonly string[] = []): unknown {
    if (value === null || block(expression)['type'] !== undefined) return value;
    switch (kindOf(expression)) {
      case 'type': {
        const id = String(expression['type']);
        const type = this.#entity('types', id);
        const typeBlock = block(type);
        if (typeBlock['type'] !== undefined || typeBlock['kind'] === 'scalar') return value;
        return stack.includes(id) ? value : this.toInput(value, type, [...stack, id]);
      }
      case 'scalar': {
        const mapped = text(this.#mapping[String(expression['scalar'])]);
        return mapped === undefined || stack.includes(mapped)
          ? value
          : this.toInput(value, { type: mapped }, stack);
      }
      case 'list': {
        const item = record(expression['list']) ?? {};
        return Array.isArray(value)
          ? value.map((entry) => this.toInput(entry, item, stack))
          : value;
      }
      case 'map': {
        const keys = record(expression['keys']) ?? { scalar: 'string' };
        const values = record(expression['map']) ?? {};
        return Object.entries(record(value) ?? {}).map(([key, entry]) => {
          const typed = [key, Number(key), key === 'true'].find((candidate) =>
            this.#fits(candidate, keys),
          );
          return {
            key: this.toInput(typed ?? key, keys),
            value: this.toInput(entry, values),
          };
        });
      }
      case 'fields': {
        const object = record(value) ?? {};
        return Object.fromEntries(
          this.#fields(expression, '', undefined)
            .map(({ field }) => String(field['name']))
            .filter((name) => Object.hasOwn(object, name))
            .map((name) => {
              const field = this.#fields(expression, '', undefined).find(
                (item) => item.field['name'] === name,
              )!.field;
              return [graphqlName(name), this.toInput(object[name], field)];
            }),
        );
      }
      case 'union': {
        const chosen = this.#variants(expression).find(({ variant }) => this.#fits(value, variant));
        return chosen === undefined
          ? value
          : { [graphqlName(chosen.name)]: this.toInput(value, chosen.variant, stack) };
      }
      case 'enum': {
        const chosen = items(expression['enum']).find((item) =>
          isDeepStrictEqual(Object.hasOwn(item, 'value') ? item['value'] : item['name'], value),
        );
        return chosen === undefined ? value : enumValueName(String(chosen['name']));
      }
      default:
        return value;
    }
  }

  /** Whether a JSON value is a value of an expression of the model. */
  #fits(value: unknown, expression: Json, stack: readonly string[] = []): boolean {
    if (value === null) return this.#allowsNull(expression);
    if (block(expression)['type'] !== undefined) return true;
    switch (kindOf(expression)) {
      case 'type': {
        const id = String(expression['type']);
        return stack.includes(id) || this.#fits(value, this.#entity('types', id), [...stack, id]);
      }
      case 'scalar':
        return fitsScalar(value, String(expression['scalar']));
      case 'list':
        return (
          Array.isArray(value) &&
          value.every((item) => this.#fits(item, record(expression['list']) ?? {}, stack))
        );
      case 'map':
        return (
          record(value) !== undefined &&
          Object.values(record(value)!).every((item) =>
            this.#fits(item, record(expression['map']) ?? {}, stack),
          )
        );
      case 'fields': {
        const object = record(value);
        if (object === undefined) return false;
        const fields = this.#fields(expression, '', undefined).map(({ field }) => field);
        return (
          Object.keys(object).every((key) => fields.some((field) => field['name'] === key)) &&
          fields.every((field) =>
            Object.hasOwn(object, String(field['name']))
              ? this.#fits(object[String(field['name'])], field)
              : field['required'] !== true || Object.hasOwn(field, 'default'),
          )
        );
      }
      case 'union':
        return items(expression['union']).some((variant) => this.#fits(value, variant, stack));
      case 'enum':
        return items(expression['enum']).some((item) =>
          isDeepStrictEqual(Object.hasOwn(item, 'value') ? item['value'] : item['name'], value),
        );
      case 'const':
        return isDeepStrictEqual(value, expression['const']);
      case 'tuple':
        return Array.isArray(value);
      default:
        return true;
    }
  }
}

/** Reads back the schema of each interface of the model that has GraphQL requests. */
function readBack(model: ModelResult, result: ExportResult): ReadBack['counts'] {
  const check = new ReadBack(model);
  // The file of an interface is at its namespace, then its local identifier.
  for (const file of result.files) {
    const id = file.path.replace(/\.graphql$/, '');
    expect(record(model.normalized!['interfaces'])?.[id], file.path).toBeDefined();
    check.check(id, file.content);
  }
  return check.counts;
}

/** Models of the cases that the export reports, by what they are about. */
const CASES = {
  names: `components: { c: {} }
formats:
  graphql:
    directiveDefinitions:
      tag:
        arguments: [{ name: x-y, scalar: string }, { name: x_y, scalar: string }]
        locations: [OBJECT]
interfaces:
  i:
    provider: c
    formats: { graphql: { mutation: String } }
types:
  query-type: { name: Query, fields: [{ name: x, scalar: string }] }
  string-type: { name: String, fields: [{ name: x, scalar: string }] }
  subscription-type: { name: Subscription, fields: [{ name: x, scalar: string }] }
  2d-point: { fields: [{ name: x, scalar: float64 }] }
  order:
    formats: { graphql: { inputName: Order } }
    fields: [{ name: x, scalar: string }]
  thing:
    fields:
      - { name: id-code, scalar: string }
      - { name: id_code, scalar: string }
      - { name: __meta, scalar: string }
      - { name: 1st, scalar: string }
      - { name: related, scalar: string }
      - name: mode
        enum: [{ name: 'true' }, { name: 'null' }, { name: on-off }, { name: on_off }]
operations:
  related:
    interface: i
    output: { scalar: string }
    bindings: { graphql: { parent: thing } }
  get-thing:
    interface: i
    input: { fields: [{ name: a-b, scalar: string }, { name: a_b, scalar: string }] }
    output: { type: thing }
    bindings: { graphql: {} }
  get-queries:
    interface: i
    output: { list: { type: query-type } }
    bindings: { graphql: {} }
  points:
    interface: i
    output: { list: { type: 2d-point } }
    bindings: { graphql: {} }
  set-order:
    interface: i
    input: { fields: [{ name: order, type: order }] }
    output: { type: order }
    bindings: { graphql: { root: mutation } }
  strings:
    interface: i
    output: { type: string-type }
    bindings: { graphql: { root: mutation } }
  watch:
    interface: i
    output: { type: subscription-type }
    streaming: output
    bindings: { graphql: { root: subscription } }
`,
  shapes: `components: { c: {} }
interfaces:
  i: { provider: c }
types:
  secret: { fields: [{ name: password, scalar: string, writeOnly: true }] }
  stamp: { fields: [{ name: at, scalar: date-time, readOnly: true }] }
  link:
    fields:
      - { name: next, type: link, required: true }
      - { name: label, scalar: string }
  choice:
    union: [{ name: again, type: choice }, { name: other, type: choice }]
  nothing:
    union: [{ scalar: 'null' }, { const: null }]
  mutation-type: { name: Mutation, fields: [{ name: x, scalar: string }] }
  orphan: { fields: [{ name: x, scalar: string }] }
operations:
  get-secret:
    interface: i
    input: { fields: [{ name: stamp, type: stamp }, { name: link, type: link }, { name: choice, type: choice }] }
    output: { type: secret }
    bindings: { graphql: {} }
  get-mutation:
    interface: i
    input: { type: nothing }
    output: { type: mutation-type }
    bindings: { graphql: {} }
  on-nothing:
    interface: i
    output: { scalar: string }
    bindings: { graphql: { parent: nothing } }
  on-orphan:
    interface: i
    output: { scalar: string }
    bindings: { graphql: { parent: orphan } }
`,
  blocks: `components:
  c: { formats: { graphql: { kind: scalar } } }
formats:
  graphql:
    directiveDefinitions:
      tag: { locations: [OBJECT, SCALAR, ENUM, INPUT_OBJECT, UNION, FIELD_DEFINITION] }
interfaces:
  i: { provider: c }
types:
  over:
    fields: [{ name: x, scalar: string }]
    formats:
      graphql:
        type: ID
        kind: interface
        inputName: OverIn
        specifiedBy: https://scalars.example.com/over
        directives: [{ name: tag }]
  money:
    scalar: decimal
    formats: { graphql: { kind: scalar, inputName: MoneyIn } }
  color:
    enum: [{ name: red }]
    formats:
      graphql: { kind: interface, inputName: ColorIn, specifiedBy: https://scalars.example.com/c }
  code:
    scalar: string
    formats: { graphql: { inputName: CodeIn, directives: [{ name: tag }] } }
  pick:
    union: [{ name: a, scalar: string, formats: { graphql: { directives: [{ name: tag }] } } }]
messages:
  m:
    payload: { scalar: string }
    formats: { graphql: { directives: [{ name: tag }] } }
operations:
  get:
    interface: i
    input: { fields: [{ name: over, type: over }, { name: money, type: money }, { name: color, type: color }, { name: code, type: code }] }
    output: { list: { type: pick } }
    bindings: { graphql: {} }
`,
  directives: `components: { c: {} }
formats:
  graphql:
    directiveDefinitions:
      once: { locations: [OBJECT, FIELD_DEFINITION] }
      tag:
        repeatable: true
        arguments:
          - { name: label, scalar: string, required: true }
          - { name: level, enum: [{ name: low }, { name: high }] }
        locations: [OBJECT, INPUT_OBJECT, ARGUMENT_DEFINITION, ENUM_VALUE]
      hidden: { locations: [ENUM] }
interfaces:
  i: { provider: c }
types:
  thing:
    formats:
      graphql:
        directives:
          - { name: once }
          - { name: once }
          - { name: unknown }
          - { name: tag, arguments: { label: a, colour: red } }
          - { name: tag, arguments: { label: 5 } }
          - { name: tag, arguments: { label: b, level: medium } }
          - { name: tag }
          - { name: hidden }
    fields:
      - { name: code, scalar: string, required: true, deprecated: Use id. }
      - { name: page, scalar: int32, required: true, default: 1, deprecated: true }
      - { name: count, scalar: int32, default: many }
      - { name: tags, list: { scalar: string }, default: [a, null] }
      - { name: amount, scalar: decimal, default: 5 }
      - name: quantity
        union: [{ name: exact, scalar: decimal }, { name: whole, scalar: int32 }]
        default: 5
      - name: size
        enum:
          - { name: small, formats: { graphql: { directives: [{ name: tag, arguments: { label: s } }] } } }
operations:
  get-thing:
    interface: i
    input:
      fields:
        - { name: key, scalar: string, required: true, deprecated: true }
        - { name: thing, type: thing }
    output: { type: thing }
    bindings: { graphql: {} }
`,
} as const;

/** Exports a case, whose schema is the file i.graphql, as test/fixtures/graphql/cases has it. */
async function exportCase(name: keyof typeof CASES): Promise<[ExportResult, GraphQLSchema]> {
  const result = graphql.export(await modelOf(CASES[name]));
  expect(result.files.map((file) => file.path)).toEqual(['i.graphql']);
  await expectGolden(`graphql/cases/${name}`, result);
  return [result, build(contentOf(result, 'i.graphql'))];
}

function paths(result: ExportResult): Array<string | undefined> {
  return result.diagnostics.map((diagnostic) => diagnostic.path);
}

describe('GraphQL export', () => {
  it('writes the types that the interface adds, with the requests on them', async () => {
    const model = await modelOf(`components: { api: {} }
interfaces: { i: { provider: api, formats: { graphql: { types: [extra] } } } }
types:
  extra: { description: Not reached by a request., fields: [{ name: part, type: part }] }
  part: { fields: [{ name: n, scalar: int32, required: true }] }
  unused: { scalar: string }
operations:
  ping: { interface: i, output: { scalar: string }, bindings: { graphql: {} } }
  more: { interface: i, output: { scalar: int32 }, bindings: { graphql: { parent: extra } } }
`);
    const result = graphql.export(model);
    expect(messages(result)).toEqual([]);
    const schema = build(contentOf(result, 'i.graphql'));
    const extra = schema.getType('Extra') as GraphQLObjectType;
    expect(extra.description).toBe('Not reached by a request.');
    expect(Object.keys(extra.getFields())).toEqual(['part', 'more']);
    expect(String(extra.getFields()['part']!.type)).toBe('Part');
    expect(String((schema.getType('Part') as GraphQLObjectType).getFields()['n']!.type)).toBe(
      'Int!',
    );
    expect(schema.getType('Unused')).toBeUndefined();
  });

  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = graphql.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['orders/orders-http.graphql']);
    await expectGolden('platform/graphql', result);
    expect(readBack(model, result)).toEqual({
      schemas: 1,
      types: 8,
      fields: 15,
      arguments: 4,
      values: 4,
      members: 0,
      directives: 0,
      uses: 0,
      defaults: 1,
    });
    // Without uses of directives, the files are as graphql-js prints them.
    const content = contentOf(result, 'orders/orders-http.graphql');
    expect(printSchema(build(content)) + '\n').toBe(content);
  });

  it('exports every construct, and reports what GraphQL cannot hold', async () => {
    const model = await loadConstructs();
    const result = graphql.export(model);
    await expectGolden('graphql', result);
    expect(result.files.map((file) => file.path)).toEqual([
      'admin/admin.graphql',
      'storefront.graphql',
    ]);
    expect(messages(result)).toEqual([
      'export-ignored-member: GraphQL has no field for "daily-report", which has no GraphQL binding; "directives" of its block is left out',
      'export-left-out: GraphQL has no requests that the provider sends; "notify" is left out',
      'export-changed: GraphQL needs a query, and "admin" has no GraphQL request for one; the query type has the field "_"',
      'export-ignored-member: GraphQL has no schema for "reports", which has no GraphQL requests; "query" of its block is left out',
      'export-left-out: GraphQL has no type for "tree", whose expression holds itself; it is written as JSON',
      'export-changed: GraphQL needs a name for each variant of a union; variant 5 of "Payment" is written as "variant5"',
      'export-left-out: GraphQL streams only the results of subscriptions; "streaming" of "set-prices" is left out',
      'export-changed: GraphQL needs names of letters, digits and "_" that do not start with a digit; the field "id-code" is written as "id_code"',
    ]);
    expect(paths(result)).toEqual([
      '/operations/daily-report/formats/graphql/directives',
      '/operations/notify/action',
      '/models/0/interfaces/admin',
      '/interfaces/reports/formats/graphql/query',
      '/types/tree/list',
      '/types/payment/union/4',
      '/operations/set-prices/streaming',
      '/types/item/fields/31/name',
    ]);
    expect(readBack(model, result)).toEqual({
      schemas: 2,
      types: 56,
      fields: 143,
      arguments: 30,
      values: 16,
      members: 8,
      directives: 6,
      uses: 15,
      defaults: 15,
    });
  });

  it('writes input types that take the JSON of the model', async () => {
    const model = await loadConstructs();
    const schema = build(contentOf(graphql.export(model), 'storefront.graphql'));
    const check = new ReadBack(model);
    const item = {
      id: '5f1c2d3e-0000-4000-8000-000000000001',
      name: 'Lamp',
      sku: 'L-1',
      price: { amount: '12.50', currency: 'EUR' },
      aliases: ['lamp', null],
      stock: { '1': 5, '2': 0 },
      kind: 'digital',
      dimensions: { width: 10.5, height: 20 },
      availability: { date: '2026-03-01' },
      extra: { any: ['thing', 1, true, null] },
      pair: ['a', 1],
      code: 9007199254740991,
      weight: '0.25',
      nothing: null,
      flag: null,
      secret: 'hidden',
      categories: [[], [[]]],
      'id-code': 'lamp',
    };
    const input = check.toInput(item, { type: 'item' });
    // Maps are lists of entries, the value of a union is in the field of its variant, and the
    // names of fields are those that GraphQL writes.
    expect(input).toEqual({
      ...item,
      stock: [
        { key: 1, value: 5 },
        { key: 2, value: 0 },
      ],
      availability: { preorder: { date: '2026-03-01' } },
      'id-code': undefined,
      id_code: 'lamp',
    });
    const errors: string[] = [];
    validateInputValue(input, schema.getType('ItemInput') as GraphQLInputType, (error) =>
      errors.push(error.message),
    );
    expect(errors).toEqual([]);
    // The fields of an order are the arguments of placeOrder.
    const order = {
      status: 'paid',
      lines: [{ item, quantity: 2 }],
      payment: { code: 'WELCOME' },
      notes: { gift: { text: 'Wrap it.' } },
      priority: 1,
    };
    const fields = items(record(record(model.normalized!['types'])?.['order'])?.['fields']);
    const placeOrder = schema.getMutationType()!.getFields()['placeOrder']!;
    const values = Object.fromEntries(
      placeOrder.args.map((argument) => {
        const field = fields.find((candidate) => candidate['name'] === argument.name)!;
        return [argument.name, check.toInput(order[argument.name as keyof typeof order], field)];
      }),
    );
    expect(values).toEqual({
      ...order,
      lines: [{ item: input, quantity: 2 }],
      payment: { Voucher: { code: 'WELCOME' } },
      notes: [{ key: 'gift', value: { text: 'Wrap it.' } }],
      priority: 'LOW',
    });
    for (const argument of placeOrder.args) {
      validateInputValue(values[argument.name], argument.type, (error) =>
        errors.push(`${argument.name}: ${error.message}`),
      );
    }
    expect(errors).toEqual([]);
  });

  it('writes the same bytes for the same model', async () => {
    const contents = (result: ExportResult): string[] => result.files.map((file) => file.content);
    expect(contents(graphql.export(await loadExample()))).toEqual(
      contents(graphql.export(await loadExample())),
    );
    expect(contents(graphql.export(await loadConstructs()))).toEqual(
      contents(graphql.export(await loadConstructs())),
    );
  });

  it('renames what GraphQL cannot read or would read as another name', async () => {
    const [result, schema] = await exportCase('names');
    expect(messages(result)).toEqual([
      'export-changed: "String" is a scalar of GraphQL, so the root type "String" is written as "String_2"',
      'export-changed: GraphQL needs names of letters, digits and "_" that do not start with a digit; the type "2dPoint" is written as "_2dPoint"',
      'export-changed: "Order" is already defined, so the input type "Order" is written as "Order_2"',
      'export-changed: "Query" is the root type of queries, so the type "Query" is written as "Query_2"',
      'export-changed: "String" is a scalar of GraphQL, so the type "String" is written as "String_3"',
      'export-changed: "Subscription" is the root type of subscriptions, so the type "Subscription" is written as "Subscription_2"',
      'export-changed: GraphQL needs names of letters, digits and "_" that do not start with a digit; the argument "a-b" is written as "a_b"',
      'export-changed: "getThing" has an argument "a_b" already, so the argument "a_b" is written as "a_b_2"',
      'export-changed: GraphQL needs names of letters, digits and "_" that do not start with a digit; the field "id-code" is written as "id_code"',
      'export-changed: "Thing" has a field "id_code" already, so the field "id_code" is written as "id_code_2"',
      'export-changed: GraphQL keeps the names that start with "__" for introspection; the field "__meta" is written as "_meta"',
      'export-changed: GraphQL needs names of letters, digits and "_" that do not start with a digit; the field "1st" is written as "_1st"',
      'export-changed: "Thing" has a field "related" already, so the field "related" is written as "related_2"',
      'export-changed: GraphQL reads "true" as a value of its own; the enum value "true" is written as "true_"',
      'export-changed: GraphQL reads "null" as a value of its own; the enum value "null" is written as "null_"',
      'export-changed: GraphQL needs names of letters, digits and "_" that do not start with a digit; the enum value "on-off" is written as "on_off"',
      'export-changed: "ThingMode" has a value "on_off" already, so the enum value "on_off" is written as "on_off_2"',
      'export-changed: GraphQL needs names of letters, digits and "_" that do not start with a digit; the argument "x-y" is written as "x_y"',
      'export-changed: "@tag" has an argument "x_y" already, so the argument "x_y" is written as "x_y_2"',
    ]);
    expect(paths(result)).toEqual([
      '/interfaces/i/formats/graphql/mutation',
      '/types/2d-point',
      '/types/order/formats/graphql/inputName',
      '/types/query-type/name',
      '/types/string-type/name',
      '/types/subscription-type/name',
      '/operations/get-thing/input/fields/0/name',
      '/operations/get-thing/input/fields/1/name',
      '/types/thing/fields/0/name',
      '/types/thing/fields/1/name',
      '/types/thing/fields/2/name',
      '/types/thing/fields/3/name',
      '/operations/related',
      '/types/thing/fields/5/enum/0/name',
      '/types/thing/fields/5/enum/1/name',
      '/types/thing/fields/5/enum/2/name',
      '/types/thing/fields/5/enum/3/name',
      '/formats/graphql/directiveDefinitions/tag/arguments/0/name',
      '/formats/graphql/directiveDefinitions/tag/arguments/1/name',
    ]);
    expect(schema.getMutationType()?.name).toBe('String_2');
  });

  it('gives types what GraphQL needs them to have', async () => {
    const [result, schema] = await exportCase('shapes');
    expect(messages(result)).toEqual([
      'export-left-out: GraphQL has fields with arguments only in object types, and the parent "nothing" of "on-nothing" is not written as one; "on-nothing" is left out',
      'export-left-out: GraphQL writes "on-orphan" as a field of "orphan", which no other request of "i" reaches; it is left out',
      'export-changed: GraphQL needs object types to have fields, and "Secret" has none it can write; it has the field "_"',
      'export-changed: GraphQL needs input object types to have fields, and "StampInput" has none that is not read-only; it has the field "_"',
      'export-left-out: GraphQL needs values of input types that do not hold themselves, and "LinkInput" holds itself through required fields; "next" is written as nullable',
      'export-left-out: GraphQL needs values of input types that do not hold themselves, and every variant of "ChoiceInput" holds it; "again" is written as JSON',
    ]);
    expect(paths(result)).toEqual([
      '/operations/on-nothing/bindings/graphql/parent',
      '/operations/on-orphan/bindings/graphql/parent',
      '/types/secret',
      '/types/stamp',
      '/types/link/fields/0/name',
      '/types/choice/union/0/name',
    ]);
    // The schema definition keeps GraphQL from reading the type Mutation as the root type.
    expect(schema.getMutationType()).toBeUndefined();
    expect(isObjectType(schema.getType('Mutation'))).toBe(true);
  });

  it('reports the members of blocks that do not apply', async () => {
    const [result] = await exportCase('blocks');
    expect(messages(result)).toEqual([
      'export-ignored-member: GraphQL has no place for "kind" of a component; it is left out',
      'export-ignored-member: GraphQL has no place for "directives" of a message; it is left out',
      'export-ignored-member: GraphQL has no definition for the type "code", which is written as its expression where it is used; "inputName" of its block is left out',
      'export-ignored-member: GraphQL has no definition for the type "code", which is written as its expression where it is used; "directives" of its block is left out',
      'export-ignored-member: GraphQL gives a URL only to custom scalars, and the type "color" is not written as one; "specifiedBy" of its block is left out',
      'export-ignored-member: GraphQL writes only object types as interfaces, and "color" is not an object type; "kind" of its block is left out',
      'export-ignored-member: GraphQL writes the enum "color" as one type, for input and for output; "inputName" of its block is left out',
      'export-ignored-member: GraphQL writes the type "money" as a custom scalar, which has no input object type; "inputName" of its block is left out',
      'export-ignored-member: GraphQL writes the type "over" as ID; "kind" of its block is left out',
      'export-ignored-member: GraphQL writes the type "over" as ID; "inputName" of its block is left out',
      'export-ignored-member: GraphQL writes the type "over" as ID; "specifiedBy" of its block is left out',
      'export-ignored-member: GraphQL writes the type "over" as ID; "directives" of its block is left out',
      'export-ignored-member: GraphQL has no directives on the members of unions, and "@tag" is used on one; it is left out',
    ]);
    expect(paths(result)).toEqual([
      '/components/c/formats/graphql/kind',
      '/messages/m/formats/graphql/directives',
      '/types/code/formats/graphql/inputName',
      '/types/code/formats/graphql/directives',
      '/types/color/formats/graphql/specifiedBy',
      '/types/color/formats/graphql/kind',
      '/types/color/formats/graphql/inputName',
      '/types/money/formats/graphql/inputName',
      '/types/over/formats/graphql/kind',
      '/types/over/formats/graphql/inputName',
      '/types/over/formats/graphql/specifiedBy',
      '/types/over/formats/graphql/directives',
      '/types/pick/union/0/formats/graphql/directives/0',
    ]);
  });

  it('writes the uses of directives and the defaults that GraphQL can read', async () => {
    const [result, schema] = await exportCase('directives');
    expect(messages(result)).toEqual([
      'export-ignored-member: "@once" is not repeatable, so its use 2 is left out',
      'export-left-out: GraphQL needs directives to be defined, and "@unknown" is not in "directiveDefinitions" of the block of the model; it is left out',
      'export-ignored-member: "@tag" has no argument "colour"; it is left out',
      'export-ignored-member: the locations of "@hidden" do not include OBJECT or INPUT_OBJECT, where it is used; it is left out',
      'export-left-out: GraphQL needs a default to be a value of its type, Int; the default of "count" is left out',
      'export-left-out: GraphQL needs a default to be a value of its type, [String!]; the default of "tags" is left out',
      'export-left-out: GraphQL needs a default to be a value of its type, Decimal; the default of "amount" is left out',
      'export-left-out: GraphQL cannot deprecate a required argument, and "key" is one; its deprecation is left out',
      'export-left-out: GraphQL cannot deprecate a required field, and "code" is one; its deprecation is left out',
      'export-left-out: GraphQL needs the value of an argument to be a value of its type, String!; the value of "label" of "@tag" is left out',
      'export-left-out: "@tag" needs the argument "label"; this use of it is left out',
      'export-left-out: GraphQL needs the value of an argument to be a value of its type, TagLevel; the value of "level" of "@tag" is left out',
      'export-left-out: "@tag" needs the argument "label"; this use of it is left out',
    ]);
    expect(paths(result)).toEqual([
      '/types/thing/formats/graphql/directives/1',
      '/types/thing/formats/graphql/directives/2/name',
      '/types/thing/formats/graphql/directives/3/arguments/colour',
      '/types/thing/formats/graphql/directives/7',
      '/types/thing/fields/2/default',
      '/types/thing/fields/3/default',
      '/types/thing/fields/4/default',
      '/operations/get-thing/input/fields/0/deprecated',
      '/types/thing/fields/0/deprecated',
      '/types/thing/formats/graphql/directives/4/arguments/label',
      '/types/thing/formats/graphql/directives/4',
      '/types/thing/formats/graphql/directives/5/arguments/level',
      '/types/thing/formats/graphql/directives/6',
    ]);
    // A value of a union is in the first variant that it is a value of in the model.
    const quantity = (schema.getType('ThingInput') as GraphQLInputObjectType).getFields()[
      'quantity'
    ]!;
    expect(quantity.default !== undefined && 'literal' in quantity.default).toBe(true);
    if (quantity.default !== undefined && 'literal' in quantity.default) {
      expect(print(quantity.default.literal!)).toBe('{ whole: 5 }');
    }
  });
});
