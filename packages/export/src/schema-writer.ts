// Type expressions of the model as JSON Schema 2020-12 schemas. The JSON Schema exporter writes
// them in files; the OpenAPI and AsyncAPI exporters embed them. spec/formats/json-schema.md has the
// coverage matrix.

import { kindOf, NUMERIC_SCALARS, type DiagnosticCode } from '@oecm/core';
import { compare, record, text, texts, type Json, type View } from './view.ts';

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
/** Members of the block whose keywords JSON Schema draft-07 does not have. */
const NOT_IN_DRAFT_07 = new Set([
  'anchor',
  'dynamicAnchor',
  'dynamicRef',
  'minContains',
  'maxContains',
  'unevaluatedItems',
  'unevaluatedProperties',
  'contentSchema',
]);

/** The names of AsyncAPI extensions: "x-", then letters, digits, "-" and "_". */
const ASYNCAPI_EXTENSION = /^x-[A-Za-z0-9_-]+$/;

/** Whether AsyncAPI allows the name of an extension; reports a name that it does not. */
export function asyncapiExtension(key: string, report: Report, place: Place): boolean {
  if (ASYNCAPI_EXTENSION.test(key)) return true;
  report(
    'export-left-out',
    `AsyncAPI needs the names of extensions to have only letters, digits, "-" and "_" after "x-"; "${key}" is left out`,
    place,
  );
  return false;
}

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
  'additionalItems',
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
  'dependencies',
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

export interface SchemaOptions {
  /**
   * Writes the keywords that OpenAPI adds to JSON Schema: discriminator objects of unions,
   * externalDocs from the first link, and xml from the openapi block.
   */
  openapi?: boolean;
  /**
   * Writes AsyncAPI Schema Objects: JSON Schema draft-07, with externalDocs from the first link.
   * Keywords that draft-07 lacks are written as draft-07 has them, or reported and left out.
   */
  asyncapi?: boolean;
}

/** A field of an object, and where it is in the model. */
export interface PlacedField {
  field: Json;
  place: Place;
}

/** An object expression, through references to named types. */
export interface ObjectShape {
  /** Its fields, with those of the types it extends first. */
  fields: PlacedField[];
  /** Its additionalFields, which applies to all of them, and where that is. */
  additional?: { value: unknown; place: Place };
  /** Where its JSON Schema block is, when the block has keywords. */
  block?: Place;
}

/** Writes the schemas of type expressions; `ref` gives the $ref of a named type. */
export class SchemaWriter {
  readonly #view: View;
  readonly #ref: (id: string) => string;
  readonly #report: Report;
  readonly #openapi: boolean;
  readonly #draft07: boolean;
  /** The anchors written, as anchors of one file must differ. */
  readonly #anchors = new Set<string>();

  constructor(
    view: View,
    ref: (id: string) => string,
    report: Report,
    options: SchemaOptions = {},
  ) {
    this.#view = view;
    this.#ref = ref;
    this.#report = report;
    this.#openapi = options.openapi === true;
    this.#draft07 = options.asyncapi === true;
  }

  /**
   * What an object expression has, through references to named types, for writing its fields in
   * other places, such as parameters; undefined when the expression is not an object.
   */
  shape(value: Json, place: Place): ObjectShape | undefined {
    let current = value;
    let where = place;
    const seen = new Set<string>();
    while (kindOf(current) === 'type') {
      const id = String(current['type']);
      const target = this.#view.get(id);
      if (!target || seen.has(id)) return undefined;
      seen.add(id);
      current = target;
      where = { id, tokens: [] };
    }
    if (kindOf(current) !== 'fields') return undefined;
    const fields: PlacedField[] = [];
    const names = new Set<string>();
    const add = (field: Json, at: Place): void => {
      const name = String(field['name']);
      if (names.has(name)) return;
      names.add(name);
      fields.push({ field, place: at });
    };
    for (const inherited of this.#inherited(references(current['extends']), new Set())) {
      add(inherited.field, inherited.place);
    }
    items(current['fields']).forEach((field, index) => add(field, at(where, 'fields', index)));
    const shape: ObjectShape = { fields };
    if (current['additionalFields'] !== undefined) {
      shape.additional = {
        value: current['additionalFields'],
        place: at(where, 'additionalFields'),
      };
    }
    if (Object.keys(blockOf(current)).length > 0) shape.block = at(where, 'formats', BLOCK);
    return shape;
  }

  /** The schema of an object with some fields, such as the fields of a request body. */
  object(fields: PlacedField[], additional?: { value: unknown; place: Place }): Json {
    const schema: Json = { type: 'object' };
    const properties: Json = {};
    const required: string[] = [];
    for (const { field, place } of fields) {
      put(properties, String(field['name']), this.expression(field, place));
      if (field['required'] === true) required.push(String(field['name']));
    }
    if (fields.length > 0) schema['properties'] = properties;
    if (required.length > 0) schema['required'] = required;
    const value = additional?.value;
    if (additional !== undefined && value !== undefined) {
      schema['additionalProperties'] =
        typeof value === 'boolean' ? value : this.expression(record(value) ?? {}, additional.place);
    }
    return ordered(schema);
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
    return this.#finish(schema);
  }

  /**
   * A schema with its keywords in order. Draft-07 ignores the other keywords of a schema that has
   * $ref, so there the reference goes first in allOf.
   */
  #finish(schema: Json): Json {
    const written = ordered(schema);
    if (!this.#draft07 || !Object.hasOwn(written, '$ref') || Object.keys(written).length === 1) {
      return written;
    }
    const { $ref, ...rest } = written;
    const allOf = Array.isArray(rest['allOf']) ? rest['allOf'] : [];
    return ordered({ ...rest, allOf: [{ $ref }, ...allOf] });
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
        this.#enum(value, place, schema);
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
    this.#extensions(value, schema, place);
    if (Object.hasOwn(block, 'union') && kind !== 'union') {
      this.#report(
        'export-ignored-member',
        'JSON Schema has no place for "union" of an expression that is not a union; it is left out',
        at(place, 'formats', BLOCK, 'union'),
      );
    }
    this.#block(block, at(place, 'formats', BLOCK), schema);
    if (this.#openapi || this.#draft07) this.#addedKeywords(value, kind, place, schema);
    return this.#finish(schema);
  }

  /** Copies the extensions of a member of the model; AsyncAPI allows only some names. */
  #extensions(value: Json, target: Json, place: Place): void {
    for (const [key, extension] of Object.entries(value)) {
      if (!key.startsWith('x-')) continue;
      if (this.#draft07 && !asyncapiExtension(key, this.#report, at(place, key))) continue;
      put(target, key, extension);
    }
  }

  /** The keywords that OpenAPI, or AsyncAPI, adds to JSON Schema. */
  #addedKeywords(value: Json, kind: string | undefined, place: Place, schema: Json): void {
    const link = record(Array.isArray(value['links']) ? value['links'][0] : undefined);
    if (link) {
      const docs: Json = { url: link['url'] };
      if (typeof link['title'] === 'string') docs['description'] = link['title'];
      this.#extensions(link, docs, at(place, 'links', 0));
      schema['externalDocs'] = docs;
    }
    // The discriminator of AsyncAPI is the field of a type that others inherit, not of a union.
    if (!this.#openapi) return;
    const xml = record(record(value['formats'])?.['openapi'])?.['xml'];
    if (xml !== undefined) schema['xml'] = xml;
    const discriminator = text(value['discriminator']);
    if (kind !== 'union' || discriminator === undefined) return;
    const mapping: Json = {};
    for (const variant of items(value['union'])) {
      if (kindOf(variant) !== 'type') continue;
      const target = String(variant['type']);
      put(mapping, text(variant['name']) ?? this.#view.contractName(target), this.#ref(target));
    }
    schema['discriminator'] = {
      propertyName: discriminator,
      ...(Object.keys(mapping).length > 0 ? { mapping } : {}),
    };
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
    // the fields of the types it extends instead. So does one with additionalFields in draft-07,
    // whose additionalProperties does not see the properties in allOf.
    const flatten =
      extended.some((id) => this.#closed(id, new Set())) ||
      (this.#draft07 && extended.length > 0 && value['additionalFields'] !== undefined);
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
        put(properties, discriminator, this.#finish({ ...property, const: name }));
      }
      const required = Array.isArray(written['required']) ? [...written['required']] : [];
      if (!required.includes(discriminator)) required.push(discriminator);
      return this.#finish({ ...written, properties, required });
    });
  }

  #enum(value: Json, place: Place, schema: Json): void {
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
      this.#extensions(item, constant, at(place, 'enum', index));
      return ordered(constant);
    });
  }

  #tuple(value: Json, place: Place, schema: Json): void {
    schema['type'] = 'array';
    // Draft-07 has the items of a tuple in items, and those after them in additionalItems.
    const [first, after] = this.#draft07 ? ['items', 'additionalItems'] : ['prefixItems', 'items'];
    schema[first] = items(value['tuple']).map((item, index) =>
      this.expression(item, at(place, 'tuple', index)),
    );
    const rest = value['rest'];
    if (rest === undefined || rest === false) schema[after] = false;
    else if (rest !== true) schema[after] = this.expression(record(rest) ?? {}, at(place, 'rest'));
    this.#copy(value, schema, ITEM_CONSTRAINTS);
  }

  /** Writes the keywords of a JSON Schema block into a schema. */
  #block(block: Json, place: Place, schema: Json): void {
    for (const [member, value] of Object.entries(block)) {
      if (NOT_KEYWORDS.has(member)) continue;
      const keyword = RENAMED[member] ?? member;
      if (this.#draft07 && NOT_IN_DRAFT_07.has(member)) {
        this.#report(
          'export-left-out',
          `AsyncAPI schemas are JSON Schema draft-07, which has no "${keyword}"; it is left out`,
          at(place, member),
        );
        continue;
      }
      if (this.#draft07 && (member === 'dependentRequired' || member === 'dependentSchemas')) {
        this.#dependencies(schema, member, value, at(place, member));
        continue;
      }
      if (keyword === '$anchor' || keyword === '$dynamicAnchor') {
        const anchor = String(value);
        if (this.#anchors.has(anchor)) {
          this.#report(
            'export-left-out',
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

  /** Writes dependentRequired or dependentSchemas as the dependencies of draft-07. */
  #dependencies(schema: Json, member: string, value: unknown, place: Place): void {
    const dependencies: Json = { ...record(schema['dependencies']) };
    for (const [key, item] of Object.entries(record(value) ?? {})) {
      const written =
        member === 'dependentRequired' ? item : this.expression(record(item) ?? {}, at(place, key));
      const earlier = dependencies[key];
      // A property with both: the properties it needs, and the schema.
      if (earlier === undefined) put(dependencies, key, written);
      else if (Array.isArray(earlier))
        put(dependencies, key, this.#finish({ required: earlier, allOf: [written] }));
      else put(dependencies, key, this.#finish({ required: written, allOf: [earlier] }));
    }
    schema['dependencies'] = dependencies;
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

/** The External Documentation Object of OpenAPI and AsyncAPI for a link. */
export function externalDocs(link: Json): Json {
  const docs: Json = { url: link['url'] };
  if (typeof link['title'] === 'string') docs['description'] = link['title'];
  for (const [key, value] of Object.entries(link)) {
    if (key.startsWith('x-')) put(docs, key, value);
  }
  return docs;
}

/**
 * The named types that `write` refers to, directly or through the schemas of other types: it is
 * called with a writer whose references are collected, and that reports nothing.
 */
export function referencedTypes(
  view: View,
  write: (writer: SchemaWriter) => void,
  options: SchemaOptions = {},
): Set<string> {
  const found = new Set<string>();
  const queue: string[] = [];
  const quiet: Report = () => undefined;
  const collect = (target: string): string => {
    if (!found.has(target) && view.get(target) !== undefined) {
      found.add(target);
      queue.push(target);
    }
    return '#';
  };
  write(new SchemaWriter(view, collect, quiet, options));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    new SchemaWriter(view, collect, quiet, options).type(next);
  }
  return found;
}

/**
 * The types that a document refers to, with those that `types` of the interface's block adds and
 * the types that they refer to.
 */
export function withTypes(
  view: View,
  id: string,
  referenced: Set<string>,
  block: string,
  options: SchemaOptions = {},
): Set<string> {
  const added = texts(view.block(id, block)['types']).filter(
    (type) => view.get(type) !== undefined,
  );
  if (added.length === 0) return referenced;
  const reached = referencedTypes(
    view,
    (writer) => added.forEach((type) => writer.type(type)),
    options,
  );
  return new Set([...referenced, ...added, ...reached]);
}

/**
 * The keys of types in a collection of schemas, such as $defs: their contract names, qualified by
 * their packages where types of different packages have the same name.
 */
export function definitionKeys(view: View, ids: Iterable<string>): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const id of ids) {
    const name = view.contractName(id);
    byName.set(name, [...(byName.get(name) ?? []), id]);
  }
  const keys = new Map<string, string>();
  for (const [name, targets] of byName) {
    for (const target of targets) {
      const pkg = view.contractPackage(target);
      keys.set(target, targets.length === 1 || pkg === undefined ? name : `${pkg}.${name}`);
    }
  }
  return keys;
}

const COMPONENT_KEY = /^[a-zA-Z0-9.\-_]+$/;

/**
 * Keys of components in OpenAPI and AsyncAPI, which allow only letters, digits, ".", "-" and "_":
 * the other characters of the keys that entities want are written as "_", numbered where two
 * would be the same. `what` names the components, such as "schemas".
 */
export function componentKeys(
  wanted: Map<string, string>,
  report: Report,
  format: string,
  what: string,
): Map<string, string> {
  const entries = [...wanted].sort(([a], [b]) => compare(a, b));
  const used = new Set(entries.map(([, key]) => key).filter((key) => COMPONENT_KEY.test(key)));
  const keys = new Map<string, string>();
  for (const [id, key] of entries) {
    if (COMPONENT_KEY.test(key)) {
      keys.set(id, key);
      continue;
    }
    const base = key.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    let fixed = base;
    for (let number = 2; used.has(fixed); number++) fixed = `${base}_${number}`;
    used.add(fixed);
    report(
      'export-changed',
      `${format} needs the names of ${what} to have only letters, digits, ".", "-" and "_"; "${key}" is written as "${fixed}"`,
      { id, tokens: ['name'] },
    );
    keys.set(id, fixed);
  }
  return keys;
}
