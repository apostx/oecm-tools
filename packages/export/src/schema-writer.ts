// Type expressions of the model as JSON Schema 2020-12 schemas. The JSON Schema exporter writes
// them in files; the OpenAPI and AsyncAPI exporters embed them. spec/formats/json-schema.md has the
// coverage matrix.

import { kindOf, NUMERIC_SCALARS, type DiagnosticCode } from '@oecm/core';
import { compare, record, text, type Json, type View } from './view.ts';

/** Where a type expression is in the model: its entity, and the steps inside the entity. */
export interface Place {
  readonly id: string;
  readonly tokens: ReadonlyArray<string | number>;
}

export type Report = (code: DiagnosticCode, message: string, place: Place) => void;

export const DIALECT = 'https://json-schema.org/draft/2020-12/schema';

/** The identifier of the format block that JSON Schema, OpenAPI and AsyncAPI share. */
export const BLOCK = 'json-schema';

/** The members of the block of a type: its keywords, and those only the type's own file has. */
export const TYPE_BLOCK_MEMBERS = [
  'id',
  'vocabulary',
  'comment',
  'anchor',
  'dynamicAnchor',
  'dynamicRef',
  'not',
  'if',
  'then',
  'else',
  'allOf',
  'anyOf',
  'union',
  'contains',
  'minContains',
  'maxContains',
  'patternProperties',
  'propertyNames',
  'dependentRequired',
  'dependentSchemas',
  'unevaluatedItems',
  'unevaluatedProperties',
  'minProperties',
  'maxProperties',
  'contentEncoding',
  'contentMediaType',
  'contentSchema',
];

const SCALARS: Readonly<Record<string, Json>> = {
  boolean: { type: 'boolean' },
  string: { type: 'string' },
  bytes: { type: 'string', contentEncoding: 'base64' },
  integer: { type: 'integer' },
  int8: { type: 'integer', format: 'int8' },
  int16: { type: 'integer', format: 'int16' },
  int32: { type: 'integer', format: 'int32' },
  int64: { type: 'integer', format: 'int64' },
  uint8: { type: 'integer', format: 'uint8' },
  uint16: { type: 'integer', format: 'uint16' },
  uint32: { type: 'integer', format: 'uint32' },
  uint64: { type: 'integer', format: 'uint64' },
  number: { type: 'number' },
  float32: { type: 'number', format: 'float' },
  float64: { type: 'number', format: 'double' },
  decimal: { type: 'string', format: 'decimal' },
  date: { type: 'string', format: 'date' },
  time: { type: 'string', format: 'time' },
  'date-time': { type: 'string', format: 'date-time' },
  duration: { type: 'string', format: 'duration' },
  uuid: { type: 'string', format: 'uuid' },
  null: { type: 'null' },
};

const UNSIGNED = new Set(['uint8', 'uint16', 'uint32', 'uint64']);

const STRING_CONSTRAINTS = ['minLength', 'maxLength', 'pattern', 'format'];
const NUMBER_CONSTRAINTS = [
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
];
const ITEM_CONSTRAINTS = ['minItems', 'maxItems', 'uniqueItems'];

/** Members of the block written under another name. */
const RENAMED: Readonly<Record<string, string>> = {
  comment: '$comment',
  anchor: '$anchor',
  dynamicAnchor: '$dynamicAnchor',
  dynamicRef: '$dynamicRef',
};
const SUBSCHEMA = new Set([
  'not',
  'if',
  'then',
  'else',
  'contains',
  'propertyNames',
  'contentSchema',
]);
const BOOLEAN_OR_SUBSCHEMA = new Set(['unevaluatedItems', 'unevaluatedProperties']);
const SUBSCHEMA_LISTS = new Set(['allOf', 'anyOf']);
const SUBSCHEMA_MAPS = new Set(['patternProperties', 'dependentSchemas']);
/** Members of the block that the writer does not write as keywords. */
const NOT_KEYWORDS = new Set(['id', 'vocabulary', 'union']);

/** Lifecycles in which a type is written as deprecated. */
const RETIRING = new Set(['deprecated', 'retired']);

/** The order of keywords in a schema; other keywords, such as extensions, follow, sorted. */
const ORDER = [
  '$schema',
  '$id',
  '$vocabulary',
  '$anchor',
  '$dynamicAnchor',
  '$comment',
  'title',
  'description',
  'deprecated',
  'readOnly',
  'writeOnly',
  '$ref',
  '$dynamicRef',
  'type',
  'const',
  'enum',
  'format',
  'contentEncoding',
  'contentMediaType',
  'contentSchema',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'exclusiveMinimum',
  'maximum',
  'exclusiveMaximum',
  'multipleOf',
  'prefixItems',
  'items',
  'contains',
  'minContains',
  'maxContains',
  'minItems',
  'maxItems',
  'uniqueItems',
  'unevaluatedItems',
  'properties',
  'required',
  'patternProperties',
  'additionalProperties',
  'propertyNames',
  'minProperties',
  'maxProperties',
  'dependentRequired',
  'dependentSchemas',
  'unevaluatedProperties',
  'allOf',
  'anyOf',
  'oneOf',
  'discriminator',
  'not',
  'if',
  'then',
  'else',
  'xml',
  'externalDocs',
  'default',
  'examples',
];
const RANK = new Set(ORDER);

/** Sets a member, also one named "__proto__", as an own member. */
export function put(target: Json, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** A schema with its keywords in the usual order. */
export function ordered(schema: Json): Json {
  const result: Json = {};
  for (const key of ORDER) if (Object.hasOwn(schema, key)) put(result, key, schema[key]);
  const others = Object.keys(schema).filter((key) => !RANK.has(key));
  for (const key of others.sort(compare)) put(result, key, schema[key]);
  return result;
}

/** A JSON Pointer token as it is written in the fragment of a URI reference. */
export function fragmentToken(token: string): string {
  return token
    .replace(/~/g, '~0')
    .replace(/\//g, '~1')
    .replace(/[^-A-Za-z0-9._~!$&'()*+,;=:@]/gu, (character) => encodeURIComponent(character));
}

/** The JSON type that every value has, if they have one. */
function commonType(values: unknown[]): string | undefined {
  const types = new Set(values.map(jsonType));
  if (types.size === 1) return [...types][0];
  if (types.size === 2 && types.has('integer') && types.has('number')) return 'number';
  return undefined;
}

function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function joined(...parts: Array<string | undefined>): string | undefined {
  const present = parts.filter((part) => part !== undefined);
  return present.length > 0 ? present.join('\n\n') : undefined;
}

function at(place: Place, ...tokens: Array<string | number>): Place {
  return { id: place.id, tokens: [...place.tokens, ...tokens] };
}

function blockOf(value: Json): Json {
  return record(record(value['formats'])?.[BLOCK]) ?? {};
}

function items(value: unknown): Json[] {
  return Array.isArray(value) ? value.map((item) => record(item) ?? {}) : [];
}

function references(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

/** Writes the schemas of type expressions; `ref` gives the $ref of a named type. */
export class SchemaWriter {
  readonly #view: View;
  readonly #ref: (id: string) => string;
  readonly #report: Report;
  /** The anchors written, as anchors of one file must differ. */
  readonly #anchors = new Set<string>();

  constructor(view: View, ref: (id: string) => string, report: Report) {
    this.#view = view;
    this.#ref = ref;
    this.#report = report;
  }

  /** The schema of a named type, without the keywords that only its own file has. */
  type(id: string): Json {
    const entity = this.#view.get(id) ?? {};
    const schema = this.expression(entity, { id, tokens: [] });
    if (!Object.hasOwn(schema, 'title')) schema['title'] = this.#view.contractName(id);
    const description = joined(text(entity['summary']), text(entity['description']));
    if (description !== undefined) schema['description'] = description;
    if (!Object.hasOwn(schema, 'deprecated') && RETIRING.has(String(entity['lifecycle']))) {
      schema['deprecated'] = true;
    }
    return ordered(schema);
  }

  /** The schema of a type expression, a field or a variant. */
  expression(value: Json, place: Place): Json {
    const schema: Json = {};
    const block = blockOf(value);
    const kind = kindOf(value);
    switch (kind) {
      case 'type':
        schema['$ref'] = this.#ref(String(value['type']));
        break;
      case 'scalar':
        Object.assign(schema, this.#scalar(value));
        break;
      case 'list':
        schema['type'] = 'array';
        schema['items'] = this.expression(record(value['list']) ?? {}, at(place, 'list'));
        this.#copy(value, schema, ITEM_CONSTRAINTS);
        break;
      case 'map':
        this.#map(value, place, schema);
        break;
      case 'fields':
        this.#object(value, place, schema);
        break;
      case 'union':
        this.#union(value, place, schema, block);
        break;
      case 'enum':
        this.#enum(value, schema);
        break;
      case 'const':
        schema['const'] = value['const'];
        break;
      case 'tuple':
        this.#tuple(value, place, schema);
        break;
      case undefined:
        break;
    }
    if (value['nullable'] === true) nullable(schema);
    for (const member of ['title', 'description', 'readOnly', 'writeOnly', 'default', 'examples']) {
      if (Object.hasOwn(value, member)) schema[member] = value[member];
    }
    const deprecated = value['deprecated'];
    if (deprecated !== undefined) schema['deprecated'] = deprecated !== false;
    for (const [key, extension] of Object.entries(value)) {
      if (key.startsWith('x-')) put(schema, key, extension);
    }
    if (Object.hasOwn(block, 'union') && kind !== 'union') {
      this.#report(
        'export-ignored-member',
        'JSON Schema has no place for "union" of an expression that is not a union; it is left out',
        at(place, 'formats', BLOCK, 'union'),
      );
    }
    this.#block(block, at(place, 'formats', BLOCK), schema);
    return ordered(schema);
  }

  #copy(value: Json, schema: Json, members: string[]): void {
    for (const member of members) if (Object.hasOwn(value, member)) schema[member] = value[member];
  }

  #scalar(value: Json): Json {
    const scalar = String(value['scalar']);
    const schema = { ...SCALARS[scalar] };
    // Lengths of bytes count bytes, not the characters of their base64 form; constraints of
    // decimals are of the number, not of the string that JSON holds: JSON Schema has neither.
    if (scalar === 'string') this.#copy(value, schema, STRING_CONSTRAINTS);
    else if (NUMERIC_SCALARS.has(scalar) && scalar !== 'decimal') {
      this.#copy(value, schema, NUMBER_CONSTRAINTS);
    }
    return schema;
  }

  #map(value: Json, place: Place, schema: Json): void {
    schema['type'] = 'object';
    schema['additionalProperties'] = this.expression(record(value['map']) ?? {}, at(place, 'map'));
    const keys = record(value['keys']);
    if (!keys) return;
    const resolved = this.#resolve(keys);
    const kind = kindOf(resolved);
    const scalar = String(resolved['scalar']);
    if (kind === undefined || this.#jsonType(resolved) === 'string') {
      schema['propertyNames'] = this.expression(keys, at(place, 'keys'));
    } else if (kind === 'scalar' && scalar === 'boolean') {
      schema['propertyNames'] = { enum: ['false', 'true'] };
    } else if (kind === 'scalar' && SCALARS[scalar]?.['type'] === 'integer') {
      const pattern = UNSIGNED.has(scalar) ? '^(0|[1-9][0-9]*)$' : '^(0|-?[1-9][0-9]*)$';
      schema['propertyNames'] = { type: 'string', pattern };
    } else {
      this.#report(
        'export-left-out',
        'JSON Schema writes the keys of a map as strings, and these keys are not strings, integers or booleans; the keys are left out',
        at(place, 'keys'),
      );
    }
  }

  #object(value: Json, place: Place, schema: Json): void {
    schema['type'] = 'object';
    const extended = references(value['extends']);
    // A schema that forbids other members cannot be extended with allOf: the derived schema gets
    // the fields of the types it extends instead.
    const flatten = extended.some((id) => this.#closed(id, new Set()));
    const properties: Json = {};
    const required: string[] = [];
    const add = (field: Json, where: Place): void => {
      const name = String(field['name']);
      if (Object.hasOwn(properties, name)) return;
      put(properties, name, this.expression(field, where));
      if (field['required'] === true) required.push(name);
    };
    if (flatten) {
      for (const inherited of this.#inherited(extended, new Set()))
        add(inherited.field, inherited.place);
    } else if (extended.length > 0) {
      schema['allOf'] = extended.map((id) => ({ $ref: this.#ref(id) }));
    }
    items(value['fields']).forEach((field, index) => add(field, at(place, 'fields', index)));
    if (Object.keys(properties).length > 0) schema['properties'] = properties;
    if (required.length > 0) schema['required'] = required;
    const additional = value['additionalFields'];
    if (additional === undefined) return;
    const keyword =
      extended.length > 0 && !flatten ? 'unevaluatedProperties' : 'additionalProperties';
    schema[keyword] =
      typeof additional === 'boolean'
        ? additional
        : this.expression(record(additional) ?? {}, at(place, 'additionalFields'));
  }

  /** Whether an object type, or a type it extends, forbids members other than its fields. */
  #closed(id: string, seen: Set<string>): boolean {
    const type = this.#view.get(id);
    if (!type || seen.has(id) || kindOf(type) !== 'fields') return false;
    seen.add(id);
    const additional = type['additionalFields'];
    const unevaluated = blockOf(type)['unevaluatedProperties'];
    if (additional !== undefined && additional !== true) return true;
    if (unevaluated !== undefined && unevaluated !== true) return true;
    return references(type['extends']).some((base) => this.#closed(base, seen));
  }

  /** The fields of object types, with those they extend before their own. */
  #inherited(ids: string[], seen: Set<string>): Array<{ field: Json; place: Place }> {
    const fields: Array<{ field: Json; place: Place }> = [];
    for (const id of ids) {
      const type = this.#view.get(id);
      if (!type || seen.has(id) || kindOf(type) !== 'fields') continue;
      fields.push(...this.#inherited(references(type['extends']), new Set([...seen, id])));
      items(type['fields']).forEach((field, index) =>
        fields.push({ field, place: { id, tokens: ['fields', index] } }),
      );
    }
    return fields;
  }

  #union(value: Json, place: Place, schema: Json, block: Json): void {
    const keyword = block['union'] === 'anyOf' ? 'anyOf' : 'oneOf';
    const discriminator = text(value['discriminator']);
    schema[keyword] = items(value['union']).map((variant, index) => {
      const written = this.expression(variant, at(place, 'union', index));
      const name =
        text(variant['name']) ??
        (kindOf(variant) === 'type' ? this.#view.contractName(String(variant['type'])) : undefined);
      if (discriminator === undefined || name === undefined) return written;
      if (kindOf(this.#resolve(variant)) !== 'fields') return written;
      // The value of the discriminator field selects the variant.
      const properties: Json = { ...record(written['properties']) };
      const property = record(properties[discriminator]) ?? {};
      if (!Object.hasOwn(property, 'const')) {
        put(properties, discriminator, ordered({ ...property, const: name }));
      }
      const required = Array.isArray(written['required']) ? [...written['required']] : [];
      if (!required.includes(discriminator)) required.push(discriminator);
      return ordered({ ...written, properties, required });
    });
  }

  #enum(value: Json, schema: Json): void {
    const values = items(value['enum']);
    const json = values.map((item) =>
      Object.hasOwn(item, 'value') ? item['value'] : item['name'],
    );
    const type = commonType(json);
    if (type !== undefined) schema['type'] = type;
    const plain = values.every((item) =>
      Object.keys(item).every(
        (member) => member === 'name' || (member === 'value' && item['value'] === item['name']),
      ),
    );
    if (plain) {
      schema['enum'] = json;
      return;
    }
    // Names that differ from the values, descriptions, deprecation and extensions of values: each
    // value is a constant of its own.
    schema['oneOf'] = values.map((item, index) => {
      const constant: Json = { const: json[index] };
      if (json[index] !== item['name']) constant['title'] = item['name'];
      if (Object.hasOwn(item, 'description')) constant['description'] = item['description'];
      if (item['deprecated'] !== undefined) constant['deprecated'] = item['deprecated'] !== false;
      for (const [key, extension] of Object.entries(item)) {
        if (key.startsWith('x-')) put(constant, key, extension);
      }
      return ordered(constant);
    });
  }

  #tuple(value: Json, place: Place, schema: Json): void {
    schema['type'] = 'array';
    schema['prefixItems'] = items(value['tuple']).map((item, index) =>
      this.expression(item, at(place, 'tuple', index)),
    );
    const rest = value['rest'];
    if (rest === undefined || rest === false) schema['items'] = false;
    else if (rest !== true)
      schema['items'] = this.expression(record(rest) ?? {}, at(place, 'rest'));
    this.#copy(value, schema, ITEM_CONSTRAINTS);
  }

  /** Writes the keywords of a JSON Schema block into a schema. */
  #block(block: Json, place: Place, schema: Json): void {
    for (const [member, value] of Object.entries(block)) {
      if (NOT_KEYWORDS.has(member)) continue;
      const keyword = RENAMED[member] ?? member;
      if (keyword === '$anchor' || keyword === '$dynamicAnchor') {
        const anchor = String(value);
        if (this.#anchors.has(anchor)) {
          this.#report(
            'export-invalid-name',
            `JSON Schema needs the anchors of a file to differ, and another schema of the file has the anchor "${anchor}"; it is left out`,
            at(place, member),
          );
          continue;
        }
        this.#anchors.add(anchor);
      }
      this.#merge(schema, keyword, this.#keyword(member, value, at(place, member)), place, member);
    }
  }

  #keyword(member: string, value: unknown, place: Place): unknown {
    if (SUBSCHEMA.has(member)) return this.expression(record(value) ?? {}, place);
    if (BOOLEAN_OR_SUBSCHEMA.has(member)) {
      return typeof value === 'boolean' ? value : this.expression(record(value) ?? {}, place);
    }
    if (SUBSCHEMA_LISTS.has(member)) {
      return items(value).map((item, index) => this.expression(item, at(place, index)));
    }
    if (SUBSCHEMA_MAPS.has(member)) {
      const map: Json = {};
      for (const [key, item] of Object.entries(record(value) ?? {})) {
        put(map, key, this.expression(record(item) ?? {}, at(place, key)));
      }
      return map;
    }
    return value;
  }

  /** Adds a keyword of the block to the keywords that the expression gives. */
  #merge(schema: Json, keyword: string, value: unknown, place: Place, member: string): void {
    if (!Object.hasOwn(schema, keyword)) {
      schema[keyword] = value;
      return;
    }
    switch (keyword) {
      case 'allOf':
        schema['allOf'] = [...(schema['allOf'] as unknown[]), ...(value as unknown[])];
        return;
      case 'contentEncoding':
        // The block's encoding is more specific than the base64 of bytes.
        schema['contentEncoding'] = value;
        return;
      case 'anyOf':
      case 'propertyNames': {
        const allOf = Array.isArray(schema['allOf']) ? schema['allOf'] : [];
        schema['allOf'] = [...allOf, { [keyword]: value }];
        return;
      }
      default:
        this.#report(
          'export-left-out',
          `"additionalFields" of an object that extends others is written as "${keyword}", which the block gives too; the block's is left out`,
          at(place, member),
        );
    }
  }

  /** The expression that a type expression names, through references to named types. */
  #resolve(value: Json): Json {
    let current = value;
    const seen = new Set<string>();
    while (kindOf(current) === 'type') {
      const id = String(current['type']);
      const target = this.#view.get(id);
      if (!target || seen.has(id)) return {};
      seen.add(id);
      current = target;
    }
    return current;
  }

  /** The JSON type of the values of a type expression that names no type, if it has one. */
  #jsonType(value: Json): string | undefined {
    switch (kindOf(value)) {
      case 'scalar':
        return text(SCALARS[String(value['scalar'])]?.['type']);
      case 'enum':
        return commonType(
          items(value['enum']).map((item) =>
            Object.hasOwn(item, 'value') ? item['value'] : item['name'],
          ),
        );
      case 'const':
        return jsonType(value['const']);
      case 'fields':
      case 'map':
        return 'object';
      case 'list':
      case 'tuple':
        return 'array';
      case 'union': {
        const types = new Set(
          items(value['union']).map((variant) => this.#jsonType(this.#resolve(variant))),
        );
        return types.size === 1 ? [...types][0] : undefined;
      }
      default:
        return undefined;
    }
  }
}

/** Makes a schema allow null too. */
function nullable(schema: Json): void {
  if (Object.hasOwn(schema, '$ref')) {
    schema['anyOf'] = [{ $ref: schema['$ref'] }, { type: 'null' }];
    delete schema['$ref'];
    return;
  }
  const type = schema['type'];
  if (typeof type === 'string' && type !== 'null') schema['type'] = [type, 'null'];
  const values = schema['enum'];
  if (Array.isArray(values) && !values.includes(null)) schema['enum'] = [...values, null];
  if (Object.hasOwn(schema, 'const') && schema['const'] !== null) {
    schema['enum'] = [schema['const'], null];
    delete schema['const'];
  }
  for (const keyword of ['oneOf', 'anyOf']) {
    const variants = schema[keyword];
    if (Array.isArray(variants)) schema[keyword] = [...variants, { type: 'null' }];
  }
}
