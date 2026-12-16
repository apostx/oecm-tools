// Rules of the contracts module that the schema cannot state, and the contract names that exporters
// share. spec/modules/contracts.md has the rules.

import { canonicalize } from './canonical.ts';
import { isPlainObject } from './parse.ts';
import { formatPointer, parsePointer } from './pointer.ts';
import type { RuleContext } from './rules.ts';
import type { Entity } from './validate.ts';

type Json = Record<string, unknown>;

/** The groups of letters and digits of an identifier, each with a capital: order-item → OrderItem. */
export function pascalCase(id: string): string {
  return id
    .split(/[-_.]/)
    .filter((group) => group !== '')
    .map((group) => group.charAt(0).toUpperCase() + group.slice(1))
    .join('');
}

/** As pascalCase, with the first letter lowercase: get-order → getOrder. */
export function camelCase(id: string): string {
  const pascal = pascalCase(id);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

/** The contract name of a type, message or operation: its name, else derived from its local id. */
export function contractName(entity: { type: string; localId: string; value: unknown }): string {
  const name = isPlainObject(entity.value) ? entity.value['name'] : undefined;
  if (typeof name === 'string') return name;
  return entity.type === 'operation' ? camelCase(entity.localId) : pascalCase(entity.localId);
}

/** The package of a type or interface: its package, else its namespace. */
export function contractPackage(entity: {
  namespace?: string;
  value: unknown;
}): string | undefined {
  const value = isPlainObject(entity.value) ? entity.value['package'] : undefined;
  return typeof value === 'string' ? value : entity.namespace;
}

export const KINDS = [
  'type',
  'scalar',
  'list',
  'map',
  'fields',
  'union',
  'enum',
  'const',
  'tuple',
] as const;

export type Kind = (typeof KINDS)[number];

/** The kind member of a type expression; undefined for an expression that allows any value. */
export function kindOf(expression: Json): Kind | undefined {
  return KINDS.find((kind) => Object.hasOwn(expression, kind));
}

export const NUMERIC_SCALARS: ReadonlySet<string> = new Set([
  'integer',
  'int8',
  'int16',
  'int32',
  'int64',
  'uint8',
  'uint16',
  'uint32',
  'uint64',
  'number',
  'float32',
  'float64',
  'decimal',
]);

interface Constraint {
  applies(kind: Kind | undefined, scalar: unknown): boolean;
  to: string;
}

const STRING_LIKE: Constraint = {
  applies: (kind, scalar) => kind === 'scalar' && (scalar === 'string' || scalar === 'bytes'),
  to: 'the string and bytes scalars',
};
const STRING: Constraint = {
  applies: (kind, scalar) => kind === 'scalar' && scalar === 'string',
  to: 'the string scalar',
};
const NUMERIC: Constraint = {
  applies: (kind, scalar) => kind === 'scalar' && NUMERIC_SCALARS.has(String(scalar)),
  to: 'numeric scalars',
};
const DECIMAL: Constraint = {
  applies: (kind, scalar) => kind === 'scalar' && scalar === 'decimal',
  to: 'the decimal scalar',
};
const ITEMS: Constraint = {
  applies: (kind) => kind === 'list' || kind === 'tuple',
  to: 'lists and tuples',
};
const only = (wanted: Kind, to: string): Constraint => ({
  applies: (kind) => kind === wanted,
  to,
});

/** The constraint members of type expressions and the kinds they apply to. */
const CONSTRAINTS: Readonly<Record<string, Constraint>> = {
  minLength: STRING_LIKE,
  maxLength: STRING_LIKE,
  pattern: STRING,
  format: STRING,
  minimum: NUMERIC,
  maximum: NUMERIC,
  exclusiveMinimum: NUMERIC,
  exclusiveMaximum: NUMERIC,
  multipleOf: NUMERIC,
  precision: DECIMAL,
  scale: DECIMAL,
  minItems: ITEMS,
  maxItems: ITEMS,
  uniqueItems: ITEMS,
  rest: only('tuple', 'tuples'),
  keys: only('map', 'maps'),
  extends: only('fields', 'objects'),
  additionalFields: only('fields', 'objects'),
  discriminator: only('union', 'unions'),
};

function describeKind(kind: Kind | undefined, scalar: unknown): string {
  switch (kind) {
    case undefined:
      return 'an expression without a kind';
    case 'type':
      return 'a reference to a type';
    case 'scalar':
      return `the ${String(scalar)} scalar`;
    case 'fields':
      return 'an object';
    case 'enum':
      return 'an enum';
    case 'const':
      return 'a constant';
    default:
      return `a ${kind}`;
  }
}

/** A type expression met in the model, with its JSON Pointer tokens. */
interface Located {
  value: Json;
  tokens: string[];
}

/** Calls `visit` with a type expression and every expression nested in it. */
function walk(value: unknown, tokens: string[], visit: (expression: Located) => void): void {
  if (!isPlainObject(value)) return;
  visit({ value, tokens });
  for (const member of ['list', 'map', 'keys', 'rest', 'additionalFields']) {
    walk(value[member], [...tokens, member], visit);
  }
  for (const member of ['fields', 'union', 'tuple']) {
    const items = value[member];
    if (!Array.isArray(items)) continue;
    items.forEach((item, index) => walk(item, [...tokens, member, String(index)], visit));
  }
  const formats = isPlainObject(value['formats']) ? value['formats'] : {};
  walkExtensions(formats['protobuf'], [...tokens, 'formats', 'protobuf'], visit);
  const block = formats['json-schema'];
  if (!isPlainObject(block)) return;
  const at = [...tokens, 'formats', 'json-schema'];
  for (const member of JSON_SCHEMA_SUBSCHEMAS) walk(block[member], [...at, member], visit);
  for (const member of ['allOf', 'anyOf']) {
    const items = block[member];
    if (!Array.isArray(items)) continue;
    items.forEach((item, index) => walk(item, [...at, member, String(index)], visit));
  }
  for (const member of ['patternProperties', 'dependentSchemas']) {
    const map = block[member];
    if (!isPlainObject(map)) continue;
    for (const [key, item] of Object.entries(map)) walk(item, [...at, member, key], visit);
  }
}

/** Calls `walk` with the extension fields of a protobuf block, of a type or of a file. */
function walkExtensions(
  block: unknown,
  tokens: string[],
  visit: (expression: Located) => void,
): void {
  if (!isPlainObject(block) || !Array.isArray(block['extend'])) return;
  block['extend'].forEach((entry, index) => {
    if (!isPlainObject(entry) || !Array.isArray(entry['fields'])) return;
    entry['fields'].forEach((field, fieldIndex) =>
      walk(field, [...tokens, 'extend', String(index), 'fields', String(fieldIndex)], visit),
    );
  });
}

/** Members of the JSON Schema block whose value can be one type expression. */
const JSON_SCHEMA_SUBSCHEMAS = [
  'not',
  'if',
  'then',
  'else',
  'contains',
  'propertyNames',
  'contentSchema',
  'unevaluatedItems',
  'unevaluatedProperties',
];

/** A field of an object, and the type it comes from when it is inherited. */
interface FieldEntry extends Located {
  name: string;
  from?: string;
}

type Shape =
  | { kind: 'object'; fields: FieldEntry[] }
  | { kind: 'union'; variants: Array<Located & { name?: string }> }
  | { kind: 'other'; what: string };

export function checkContracts(context: RuleContext): void {
  new ContractRules(context).run();
}

class ContractRules {
  readonly #context: RuleContext;

  constructor(context: RuleContext) {
    this.#context = context;
  }

  run(): void {
    // The extensions of the files of the protobuf block of the model are fields of the model.
    const root = isPlainObject(this.#context.root) ? this.#context.root : {};
    const formats = isPlainObject(root['formats']) ? root['formats'] : {};
    const protobuf = isPlainObject(formats['protobuf']) ? formats['protobuf'] : {};
    const files = isPlainObject(protobuf['files']) ? protobuf['files'] : {};
    for (const [key, file] of Object.entries(files)) {
      walkExtensions(file, ['formats', 'protobuf', 'files', key], (expression) =>
        this.#expression(expression),
      );
    }
    // So are the arguments of the directives of the GraphQL block of the model.
    const graphql = isPlainObject(formats['graphql']) ? formats['graphql'] : {};
    const directives = isPlainObject(graphql['directiveDefinitions'])
      ? graphql['directiveDefinitions']
      : {};
    for (const [name, directive] of Object.entries(directives)) {
      if (!isPlainObject(directive) || !Array.isArray(directive['arguments'])) continue;
      directive['arguments'].forEach((argument, index) =>
        walk(
          argument,
          ['formats', 'graphql', 'directiveDefinitions', name, 'arguments', String(index)],
          (expression) => this.#expression(expression),
        ),
      );
    }
    const byInterface = new Map<string, Array<{ name: string; tokens: string[] }>>();
    const byPackage = new Map<string, Array<{ name: string; tokens: string[] }>>();
    for (const entity of this.#context.entities.values()) {
      if (!isPlainObject(entity.value)) continue;
      const base = parsePointer(entity.path);
      switch (entity.type) {
        case 'type': {
          this.#expressions(entity.value, base);
          const key = contractPackage(entity) ?? '';
          const list = byPackage.get(key) ?? [];
          list.push({ name: contractName(entity), tokens: this.#nameTokens(entity, base) });
          byPackage.set(key, list);
          this.#checkCycle(entity);
          break;
        }
        case 'operation': {
          this.#operation(entity, entity.value, base);
          const owner = this.#context.referenced(formatPointer([...base, 'interface']));
          if (owner) {
            const list = byInterface.get(owner.id) ?? [];
            list.push({ name: contractName(entity), tokens: this.#nameTokens(entity, base) });
            byInterface.set(owner.id, list);
          }
          break;
        }
        case 'message': {
          for (const member of ['payload', 'headers', 'key']) {
            this.#expressions(entity.value[member], [...base, member]);
          }
          // Headers are names with values: an object, or a map.
          const at = [...base, 'headers'];
          const headers = this.#shape(entity.value['headers'], at, new Set());
          const what =
            headers?.kind === 'union' ? 'a union' : headers?.kind === 'other' && headers.what;
          if (what && what !== 'a map') {
            this.#context.report(
              'invalid-value',
              `the headers of a message are an object or a map, not ${what}`,
              at,
            );
          }
          break;
        }
        case 'channel':
          this.#channel(entity.value, base);
          break;
        case 'deployment':
          this.#endpoints(entity.value, base);
          break;
      }
    }
    for (const [owner, names] of byInterface) {
      this.#unique(names, (name) => `another operation of interface "${owner}" is named "${name}"`);
    }
    for (const [key, names] of byPackage) {
      const where = key === '' ? 'without a package' : `of package "${key}"`;
      this.#unique(names, (name) => `another type ${where} is named "${name}"`);
    }
  }

  #nameTokens(entity: Entity, base: string[]): string[] {
    return isPlainObject(entity.value) && typeof entity.value['name'] === 'string'
      ? [...base, 'name']
      : base;
  }

  /** Checks a type expression and the expressions nested in it. */
  #expressions(value: unknown, tokens: string[]): void {
    walk(value, tokens, (expression) => this.#expression(expression));
  }

  #expression({ value, tokens }: Located): void {
    const kind = kindOf(value);
    for (const [member, constraint] of Object.entries(CONSTRAINTS)) {
      if (!Object.hasOwn(value, member) || constraint.applies(kind, value['scalar'])) continue;
      this.#context.report(
        'invalid-value',
        `"${member}" applies only to ${constraint.to}, not to ${describeKind(kind, value['scalar'])}`,
        [...tokens, member],
        'key',
      );
    }
    if (kind === 'fields') this.#object(value, tokens);
    if (kind === 'union') this.#union(value, tokens);
    if (kind === 'enum') this.#enum(value, tokens);
  }

  #object(value: Json, tokens: string[]): void {
    const inherited = new Map<string, FieldEntry>();
    const extended = value['extends'];
    if (Array.isArray(extended)) {
      extended.forEach((_, index) => {
        const at = [...tokens, 'extends', String(index)];
        const target = this.#context.referenced(formatPointer(at));
        if (!target || !isPlainObject(target.value)) return;
        if (kindOf(target.value) !== 'fields') {
          this.#context.report(
            'invalid-value',
            `type "${target.id}" is not an object type: "extends" names types whose kind is "fields"`,
            at,
          );
          return;
        }
        const shape = this.#shape(target.value, parsePointer(target.path), new Set([target.id]));
        if (shape?.kind !== 'object') return;
        for (const field of shape.fields) {
          const from = field.from ?? target.id;
          const earlier = inherited.get(field.name);
          if (earlier && earlier.from !== from) {
            this.#context.report(
              'duplicate-name',
              `type "${target.id}" gives the field "${field.name}" that type "${earlier.from}" gives already`,
              at,
            );
          }
          if (!earlier) inherited.set(field.name, { ...field, from });
        }
      });
    }
    const own = new Set<string>();
    const fields = value['fields'];
    if (!Array.isArray(fields)) return;
    fields.forEach((field, index) => {
      if (!isPlainObject(field) || typeof field['name'] !== 'string') return;
      const name = field['name'];
      const at = [...tokens, 'fields', String(index), 'name'];
      const from = inherited.get(name)?.from;
      if (own.has(name)) {
        this.#context.report(
          'duplicate-name',
          `another field of the object is named "${name}"`,
          at,
        );
      } else if (from !== undefined) {
        this.#context.report(
          'duplicate-name',
          `the object has the field "${name}" already, from type "${from}"`,
          at,
        );
      }
      own.add(name);
    });
  }

  #union(value: Json, tokens: string[]): void {
    const variants = this.#variants(value, tokens);
    this.#unique(
      variants.flatMap((variant) =>
        variant.name === undefined
          ? []
          : [{ name: variant.name, tokens: [...variant.tokens, 'name'] }],
      ),
      (name) => `another variant of the union is named "${name}"`,
    );
    const discriminator = value['discriminator'];
    if (typeof discriminator !== 'string') return;
    variants.forEach((variant, index) => {
      const shape = this.#shape(variant.value, variant.tokens, new Set());
      if (!shape) return;
      const label =
        variant.name === undefined ? `variant ${index + 1}` : `variant "${variant.name}"`;
      if (shape.kind !== 'object') {
        this.#context.report(
          'invalid-value',
          `${label} is ${shape.kind === 'union' ? 'a union' : shape.what}; the variants of a union with a discriminator are objects`,
          variant.tokens,
        );
      } else if (!shape.fields.some((field) => field.name === discriminator)) {
        this.#context.report('unknown-name', `${label} has no field "${discriminator}"`, [
          ...tokens,
          'discriminator',
        ]);
      }
    });
  }

  /** The variants of a union expression, with their names. */
  #variants(value: Json, tokens: string[]): Array<Located & { name?: string }> {
    const union = value['union'];
    if (!Array.isArray(union)) return [];
    return union.flatMap((variant, index) => {
      if (!isPlainObject(variant)) return [];
      const at = [...tokens, 'union', String(index)];
      let name = typeof variant['name'] === 'string' ? variant['name'] : undefined;
      if (name === undefined && typeof variant['type'] === 'string') {
        const target = this.#context.referenced(formatPointer([...at, 'type']));
        if (target) name = contractName(target);
      }
      return [{ value: variant, tokens: at, ...(name === undefined ? {} : { name }) }];
    });
  }

  #enum(value: Json, tokens: string[]): void {
    const values = value['enum'];
    if (!Array.isArray(values)) return;
    const names: Array<{ name: string; tokens: string[] }> = [];
    const jsonValues: Array<{ name: string; tokens: string[] }> = [];
    values.forEach((item, index) => {
      if (!isPlainObject(item) || typeof item['name'] !== 'string') return;
      const at = [...tokens, 'enum', String(index)];
      names.push({ name: item['name'], tokens: [...at, 'name'] });
      const json = Object.hasOwn(item, 'value') ? item['value'] : item['name'];
      jsonValues.push({
        name: canonicalize(json),
        tokens: Object.hasOwn(item, 'value') ? [...at, 'value'] : [...at, 'name'],
      });
    });
    this.#unique(names, (name) => `another value of the enum is named "${name}"`);
    this.#unique(jsonValues, (json) => `another value of the enum has the value ${json}`);
  }

  /**
   * What a type expression is, through references to types: an object with its fields (inherited
   * ones first), a union with its variants, or something else. Undefined when a referenced type
   * is not in the model.
   */
  #shape(value: unknown, tokens: string[], seen: Set<string>): Shape | undefined {
    if (!isPlainObject(value)) return undefined;
    const kind = kindOf(value);
    if (kind === 'type') {
      const target = this.#context.referenced(formatPointer([...tokens, 'type']));
      if (!target || seen.has(target.id)) return undefined;
      return this.#shape(target.value, parsePointer(target.path), new Set([...seen, target.id]));
    }
    if (kind === 'union') return { kind: 'union', variants: this.#variants(value, tokens) };
    if (kind !== 'fields') return { kind: 'other', what: describeKind(kind, value['scalar']) };
    const fields: FieldEntry[] = [];
    const extended = value['extends'];
    if (Array.isArray(extended)) {
      extended.forEach((_, index) => {
        const target = this.#context.referenced(
          formatPointer([...tokens, 'extends', String(index)]),
        );
        if (!target || seen.has(target.id)) return;
        const shape = this.#shape(
          target.value,
          parsePointer(target.path),
          new Set([...seen, target.id]),
        );
        if (shape?.kind !== 'object') return;
        for (const field of shape.fields) {
          if (!fields.some((known) => known.name === field.name)) {
            fields.push({ ...field, from: field.from ?? target.id });
          }
        }
      });
    }
    const own = value['fields'];
    if (Array.isArray(own)) {
      own.forEach((field, index) => {
        if (!isPlainObject(field) || typeof field['name'] !== 'string') return;
        if (fields.some((known) => known.name === field['name'])) return;
        fields.push({
          name: field['name'],
          value: field,
          tokens: [...tokens, 'fields', String(index)],
        });
      });
    }
    return { kind: 'object', fields };
  }

  /** Reports a type that extends itself, at the reference that leads back to it. */
  #checkCycle(entity: Entity): void {
    if (!isPlainObject(entity.value) || !Array.isArray(entity.value['extends'])) return;
    const base = parsePointer(entity.path);
    entity.value['extends'].forEach((_, index) => {
      const at = [...base, 'extends', String(index)];
      const first = this.#context.referenced(formatPointer(at));
      if (!first) return;
      const path = this.#pathBack(first, entity.id, new Set());
      if (!path) return;
      const through = path.length === 0 ? '' : ` through ${path.map((id) => `"${id}"`).join(', ')}`;
      this.#context.report('invalid-value', `type "${entity.id}" extends itself${through}`, at);
    });
  }

  /** The types between `from` and `target` along "extends"; undefined when there is no way. */
  #pathBack(from: Entity, target: string, seen: Set<string>): string[] | undefined {
    if (from.id === target) return [];
    if (seen.has(from.id) || !isPlainObject(from.value)) return undefined;
    seen.add(from.id);
    const extended = from.value['extends'];
    if (!Array.isArray(extended)) return undefined;
    for (let index = 0; index < extended.length; index++) {
      const next = this.#context.referenced(`${from.path}/extends/${index}`);
      if (!next) continue;
      const rest = this.#pathBack(next, target, seen);
      if (rest) return [from.id, ...rest];
    }
    return undefined;
  }

  #operation(entity: Entity, value: Json, base: string[]): void {
    for (const member of ['input', 'output']) this.#expressions(value[member], [...base, member]);
    const errors = new Map<string, Located>();
    const errorNames: Array<{ name: string; tokens: string[] }> = [];
    if (Array.isArray(value['errors'])) {
      value['errors'].forEach((error, index) => {
        const at = [...base, 'errors', String(index)];
        this.#expressions(error, at);
        if (!isPlainObject(error) || typeof error['name'] !== 'string') return;
        errorNames.push({ name: error['name'], tokens: [...at, 'name'] });
        if (!errors.has(error['name'])) errors.set(error['name'], { value: error, tokens: at });
      });
    }
    this.#unique(errorNames, (name) => `another error of the operation is named "${name}"`);
    const bindings = value['bindings'];
    const http = isPlainObject(bindings) ? bindings['http'] : undefined;
    if (isPlainObject(http)) this.#http(entity, value, http, [...base, 'bindings', 'http'], errors);
    this.#messages(value, base);
  }

  #http(
    entity: Entity,
    operation: Json,
    http: Json,
    tokens: string[],
    errors: ReadonlyMap<string, Located>,
  ): void {
    const base = parsePointer(entity.path);
    const sent = operation['action'] === 'send';
    const input = this.#shape(operation['input'], [...base, 'input'], new Set());
    const inputFields =
      operation['input'] === undefined
        ? new Map<string, FieldEntry>()
        : input?.kind === 'object'
          ? new Map(input.fields.map((field) => [field.name, field]))
          : undefined;
    const knownInput = (name: unknown, at: string[], prefer?: 'key'): void => {
      if (typeof name !== 'string' || inputFields === undefined || inputFields.has(name)) return;
      this.#context.report('unknown-name', `the input has no field "${name}"`, at, prefer);
    };
    const path = http['path'];
    const inPath = new Set<string>();
    if (typeof path === 'string' && !sent) {
      for (const match of path.matchAll(/\{([^{}]*)\}/g)) {
        inPath.add(match[1]!);
        knownInput(match[1], [...tokens, 'path']);
      }
    }
    const parameters = isPlainObject(http['parameters']) ? http['parameters'] : {};
    for (const [name, parameter] of Object.entries(parameters)) {
      knownInput(name, [...tokens, 'parameters', name], 'key');
      if (!isPlainObject(parameter) || typeof parameter['in'] !== 'string' || sent) continue;
      if (parameter['in'] === 'path' && !inPath.has(name)) {
        this.#context.report(
          'invalid-value',
          `"${name}" is a path parameter, but the path has no "{${name}}"`,
          [...tokens, 'parameters', name, 'in'],
        );
      } else if (parameter['in'] !== 'path' && inPath.has(name)) {
        this.#context.report(
          'invalid-value',
          `"${name}" is in braces in the path, so it is a path parameter: "in" is "path"`,
          [...tokens, 'parameters', name, 'in'],
        );
      }
    }
    const body = http['body'];
    knownInput(body, [...tokens, 'body']);
    if (typeof body === 'string' && inputFields?.has(body)) {
      // With a body field, the other fields have no place but parameters.
      for (const name of inputFields.keys()) {
        if (name === body || inPath.has(name) || Object.hasOwn(parameters, name)) continue;
        this.#context.report(
          'invalid-value',
          `the body is field "${body}", so field "${name}" is a parameter, which "parameters" does not have`,
          [...tokens, 'body'],
        );
      }
    }
    const encoding = http['encoding'];
    if (isPlainObject(encoding)) {
      let bodyFields: ReadonlySet<string> | undefined;
      if (typeof http['body'] === 'string') {
        const field = inputFields?.get(http['body']);
        const shape = field ? this.#shape(field.value, field.tokens, new Set()) : undefined;
        if (shape?.kind === 'object') bodyFields = new Set(shape.fields.map((item) => item.name));
      } else if (inputFields) {
        bodyFields = new Set(inputFields.keys());
      }
      for (const name of Object.keys(encoding)) {
        if (bodyFields && !bodyFields.has(name)) {
          this.#context.report(
            'unknown-name',
            `the body has no field "${name}"`,
            [...tokens, 'encoding', name],
            'key',
          );
        }
      }
    }
    const callback = http['callback'];
    if (typeof callback === 'string') this.#callback(sent, [...tokens, 'callback']);
    this.#responses(operation, http, tokens, errors, base);
  }

  #callback(sent: boolean, at: string[]): void {
    if (!sent) {
      this.#context.report(
        'invalid-value',
        'only a sent request is a callback: the operation needs "action: send"',
        at,
        'key',
      );
    }
    const target = this.#context.referenced(formatPointer(at));
    if (!target || !isPlainObject(target.value)) return;
    const bindings = target.value['bindings'];
    const http = isPlainObject(bindings) ? bindings['http'] : undefined;
    if (target.value['action'] === 'send' || !isPlainObject(http)) {
      this.#context.report(
        'invalid-value',
        `operation "${target.id}" is not a received request with an HTTP binding`,
        at,
      );
    }
  }

  #responses(
    operation: Json,
    http: Json,
    tokens: string[],
    errors: ReadonlyMap<string, Located>,
    base: string[],
  ): void {
    const responses = http['responses'];
    if (!Array.isArray(responses)) return;
    const output = this.#shape(operation['output'], [...base, 'output'], new Set());
    const variants = new Map(
      (output?.kind === 'union' ? output.variants : []).flatMap((variant) =>
        variant.name === undefined ? [] : [[variant.name, variant] as const],
      ),
    );
    const statuses: Array<{ name: string; tokens: string[] }> = [];
    responses.forEach((response, index) => {
      if (!isPlainObject(response)) return;
      const at = [...tokens, 'responses', String(index)];
      if (response['status'] !== undefined) {
        statuses.push({ name: String(response['status']), tokens: [...at, 'status'] });
      }
      const carried: Array<{ label: string; value: unknown; tokens: string[] }> = [];
      if (Array.isArray(response['outcomes'])) {
        response['outcomes'].forEach((outcome, position) => {
          if (typeof outcome !== 'string') return;
          const error = errors.get(outcome);
          const variant = variants.get(outcome);
          if (error) {
            carried.push({ label: `error "${outcome}"`, value: error.value, tokens: error.tokens });
          } else if (variant) {
            carried.push({ label: `variant "${outcome}"`, ...variant });
          } else if (output !== undefined || operation['output'] === undefined) {
            this.#context.report(
              'unknown-name',
              `the operation has no error or output variant "${outcome}"`,
              [...at, 'outcomes', String(position)],
            );
          }
        });
      } else {
        carried.push({
          label: 'the output',
          value: operation['output'],
          tokens: [...base, 'output'],
        });
      }
      const named: Array<[string, string[], 'key' | undefined]> = [];
      if (isPlainObject(response['headers'])) {
        for (const name of Object.keys(response['headers'])) {
          named.push([name, [...at, 'headers', name], 'key']);
        }
      }
      if (typeof response['body'] === 'string')
        named.push([response['body'], [...at, 'body'], undefined]);
      if (named.length === 0) return;
      for (const outcome of carried) {
        const shape =
          outcome.value === undefined
            ? { kind: 'other' as const, what: 'nothing' }
            : this.#shape(outcome.value, outcome.tokens, new Set());
        if (!shape) continue;
        const fields =
          shape.kind === 'object' ? new Set(shape.fields.map((field) => field.name)) : new Set();
        for (const [name, where, prefer] of named) {
          if (fields.has(name)) continue;
          this.#context.report(
            'unknown-name',
            `${outcome.label} has no field "${name}"`,
            where,
            prefer,
          );
        }
        const body = response['body'];
        if (typeof body !== 'string' || !fields.has(body)) continue;
        // With a body field, the other fields have no place but headers.
        const headers = isPlainObject(response['headers']) ? response['headers'] : {};
        for (const name of fields) {
          if (name === body || Object.hasOwn(headers, String(name))) continue;
          this.#context.report(
            'invalid-value',
            `the body is field "${body}", so field "${String(name)}" of ${outcome.label} is a header, which "headers" does not have`,
            [...at, 'body'],
          );
        }
      }
    });
    this.#unique(statuses, (status) => `another response of the operation has status ${status}`);
  }

  /** The messages of an operation belong to its channel, and those of its reply to the reply's. */
  #messages(value: Json, base: string[]): void {
    const check = (owner: string[], list: unknown, channelAt: string[]): void => {
      if (!Array.isArray(list)) return;
      const channel = this.#context.referenced(formatPointer(channelAt));
      if (!channel || !isPlainObject(channel.value)) return;
      const known = new Set<string>();
      const messages = channel.value['messages'];
      if (Array.isArray(messages)) {
        messages.forEach((_, index) => {
          const message = this.#context.referenced(`${channel.path}/messages/${index}`);
          if (message) known.add(message.id);
        });
      }
      list.forEach((_, index) => {
        const at = [...owner, String(index)];
        const message = this.#context.referenced(formatPointer(at));
        if (message && !known.has(message.id)) {
          this.#context.report(
            'unknown-name',
            `channel "${channel.id}" has no message "${message.id}"`,
            at,
          );
        }
      });
    };
    check([...base, 'messages'], value['messages'], [...base, 'channel']);
    const reply = value['reply'];
    if (isPlainObject(reply) && reply['channel'] !== undefined) {
      check([...base, 'reply', 'messages'], reply['messages'], [...base, 'reply', 'channel']);
    }
  }

  #channel(value: Json, base: string[]): void {
    const parameters = new Map<string, string[]>();
    const names: Array<{ name: string; tokens: string[] }> = [];
    if (Array.isArray(value['parameters'])) {
      value['parameters'].forEach((parameter, index) => {
        if (!isPlainObject(parameter) || typeof parameter['name'] !== 'string') return;
        const at = [...base, 'parameters', String(index), 'name'];
        names.push({ name: parameter['name'], tokens: at });
        if (!parameters.has(parameter['name'])) parameters.set(parameter['name'], at);
      });
    }
    this.#unique(names, (name) => `another parameter of the channel is named "${name}"`);
    const address = typeof value['address'] === 'string' ? value['address'] : '';
    const used = new Set([...address.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]!));
    for (const name of used) {
      if (!parameters.has(name)) {
        this.#context.report('unknown-name', `the channel has no parameter "${name}"`, [
          ...base,
          'address',
        ]);
      }
    }
    for (const [name, at] of parameters) {
      if (!used.has(name)) {
        this.#context.report('unknown-name', `the address has no "{${name}}"`, at);
      }
    }
  }

  /** The names in braces of an endpoint's URL template are its variables, and the reverse. */
  #endpoints(value: Json, base: string[]): void {
    const endpoints = value['endpoints'];
    if (!Array.isArray(endpoints)) return;
    endpoints.forEach((endpoint, index) => {
      if (!isPlainObject(endpoint)) return;
      const at = [...base, 'endpoints', String(index)];
      const variables = isPlainObject(endpoint['variables']) ? endpoint['variables'] : {};
      const url = typeof endpoint['url'] === 'string' ? endpoint['url'] : '';
      const used = new Set([...url.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]!));
      for (const name of used) {
        if (!Object.hasOwn(variables, name)) {
          this.#context.report('unknown-name', `the endpoint has no variable "${name}"`, [
            ...at,
            'url',
          ]);
        }
      }
      for (const name of Object.keys(variables)) {
        if (!used.has(name)) {
          this.#context.report(
            'unknown-name',
            `the URL has no "{${name}}"`,
            [...at, 'variables', name],
            'key',
          );
        }
      }
    });
  }

  /** Reports each name that an earlier item already has. */
  #unique(
    items: ReadonlyArray<{ name: string; tokens: string[] }>,
    message: (name: string) => string,
  ): void {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.name))
        this.#context.report('duplicate-name', message(item.name), item.tokens);
      seen.add(item.name);
    }
  }
}
