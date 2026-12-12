// Reads schemas back against the type expressions of the model, as spec/formats/json-schema.md
// maps them; the JSON Schema and OpenAPI tests share it.

import { kindOf, pascalCase, type ModelResult } from '@oecm/core';
import { expect } from 'vitest';

export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const SUBSCHEMAS = [
  'not',
  'if',
  'then',
  'else',
  'contains',
  'propertyNames',
  'contentSchema',
];
export const BOOLEAN_OR_SUBSCHEMA = ['unevaluatedItems', 'unevaluatedProperties'];
export const RETIRING = ['deprecated', 'retired'];

export interface ReadBackOptions {
  /** Whether the schemas have the keywords that OpenAPI adds: discriminator, xml, externalDocs. */
  openapi?: boolean;
}

/** The External Documentation Object that OpenAPI writes for a link. */
export function externalDocsOf(link: Json): Json {
  const docs: Json = { url: link['url'] };
  if (link['title'] !== undefined) docs['description'] = link['title'];
  for (const [key, value] of Object.entries(link)) if (key.startsWith('x-')) docs[key] = value;
  return docs;
}

export class SchemaReadBack {
  readonly types: Record<string, Json>;
  readonly #openapi: boolean;
  #refs = new Map<string, string>();
  #where = '';
  #anchors = new Set<string>();
  checked = 0;

  constructor(model: ModelResult, options: ReadBackOptions = {}) {
    this.types = (model.normalized as Json)['types'] ?? {};
    this.#openapi = options.openapi === true;
  }

  /**
   * Starts a file or a document: its schemas refer to types with these $refs, and its anchors
   * must differ.
   */
  begin(refs: Map<string, string>, where: string): void {
    this.#refs = refs;
    this.#where = where;
    this.#anchors = new Set();
  }

  name(id: string): string {
    return this.types[id]?.['name'] ?? pascalCase(id.slice(id.indexOf('/') + 1));
  }

  package(id: string): string | undefined {
    return this.types[id]!['package'] ?? (id.includes('/') ? id.split('/')[0] : undefined);
  }

  /**
   * The keys of types in $defs or components: their names, or their packages and names where
   * another of the types has the same name.
   */
  keys(ids: Iterable<string>): Map<string, string> {
    const all = [...ids];
    const keys = new Map<string, string>();
    for (const id of all) {
      const name = this.name(id);
      const twins = all.filter((other) => this.name(other) === name);
      const pkg = this.package(id);
      keys.set(id, twins.length === 1 || pkg === undefined ? name : `${pkg}.${name}`);
    }
    return keys;
  }

  /** The types that a type refers to, and the type, through the members that hold expressions. */
  referencedBy(id: string, found = new Set<string>()): Set<string> {
    if (found.has(id)) return found;
    found.add(id);
    this.referenced(this.types[id]!, found);
    return found;
  }

  /** The types that an expression refers to, directly or through other types. */
  referenced(value: unknown, found = new Set<string>()): Set<string> {
    if (value === null || typeof value !== 'object') return found;
    const expression = value as Json;
    if (typeof expression['type'] === 'string') this.referencedBy(expression['type'], found);
    const extended: string[] = expression['extends'] ?? [];
    if (extended.some((base) => this.closed(base))) {
      this.inherited(extended).forEach((field) => this.referenced(field, found));
    } else extended.forEach((base) => this.referencedBy(base, found));
    for (const member of ['list', 'map', 'keys', 'rest', 'additionalFields']) {
      this.referenced(expression[member], found);
    }
    for (const member of ['fields', 'union', 'tuple']) {
      (expression[member] ?? []).forEach((item: unknown) => this.referenced(item, found));
    }
    const block = this.#block(expression);
    for (const member of [...SUBSCHEMAS, ...BOOLEAN_OR_SUBSCHEMA]) {
      this.referenced(block[member], found);
    }
    for (const member of ['allOf', 'anyOf']) {
      (block[member] ?? []).forEach((item: unknown) => this.referenced(item, found));
    }
    for (const member of ['patternProperties', 'dependentSchemas']) {
      Object.values(block[member] ?? {}).forEach((item) => this.referenced(item, found));
    }
    return found;
  }

  #ref(id: string): string {
    const ref = this.#refs.get(id);
    expect(ref, `${this.#where}: the $ref of ${id}`).toBeDefined();
    return ref!;
  }

  #block(value: Json): Json {
    return value['formats']?.['json-schema'] ?? {};
  }

  /** Checks the schema of a named type. */
  type(id: string, schema: Json): void {
    const type = this.types[id]!;
    this.expression(type, schema, `${this.#where}: ${id}`, true);
    expect(schema['title']).toBe(type['title'] ?? this.name(id));
    const description = [type['summary'], type['description']].filter((part) => part !== undefined);
    expect(schema['description']).toBe(
      description.length > 0 ? description.join('\n\n') : undefined,
    );
    if (type['deprecated'] === undefined) {
      expect(schema['deprecated']).toBe(RETIRING.includes(type['lifecycle']) ? true : undefined);
    }
    this.checked++;
  }

  /** Checks the schema of a type expression, a field or a variant. */
  expression(value: Json, schema: Json, where: string, named = false): void {
    for (const member of ['readOnly', 'writeOnly', 'default', 'examples']) {
      expect(schema[member], `${where}: ${member}`).toEqual(value[member]);
    }
    if (!named) {
      expect(schema['title'], where).toBe(value['title']);
      expect(schema['description'], where).toBe(value['description']);
    }
    if (value['deprecated'] !== undefined) {
      expect(schema['deprecated'], where).toBe(value['deprecated'] !== false);
    }
    for (const [key, extension] of Object.entries(value)) {
      if (key.startsWith('x-')) expect(schema[key], `${where}: ${key}`).toEqual(extension);
    }
    const nullable = value['nullable'] === true;
    const kind = kindOf(value);
    switch (kind) {
      case 'type': {
        const ref = { $ref: this.#ref(value['type']) };
        if (nullable) expect(schema['anyOf'], where).toEqual([ref, { type: 'null' }]);
        else expect(schema['$ref'], where).toBe(ref.$ref);
        break;
      }
      case 'scalar':
        this.#scalar(value, schema, where);
        break;
      case 'list':
        expect(schema['type'], where).toEqual(nullable ? ['array', 'null'] : 'array');
        this.expression(value['list'], schema['items'], `${where}/list`);
        for (const member of ['minItems', 'maxItems', 'uniqueItems']) {
          expect(schema[member], `${where}: ${member}`).toEqual(value[member]);
        }
        break;
      case 'map':
        expect(schema['type'], where).toEqual(nullable ? ['object', 'null'] : 'object');
        this.expression(value['map'], schema['additionalProperties'], `${where}/map`);
        this.#keysOfMap(value, schema, where);
        break;
      case 'fields':
        this.#object(value, schema, where);
        break;
      case 'union':
        this.#union(value, schema, where);
        break;
      case 'enum':
        this.#enum(value, schema, where);
        break;
      case 'const':
        if (nullable) expect(schema['enum'], where).toEqual([value['const'], null]);
        else expect(schema['const'], where).toEqual(value['const']);
        break;
      case 'tuple':
        expect(schema['type'], where).toEqual(nullable ? ['array', 'null'] : 'array');
        value['tuple'].forEach((item: Json, index: number) =>
          this.expression(item, schema['prefixItems'][index], `${where}/tuple/${index}`),
        );
        if (value['rest'] === undefined || value['rest'] === false) {
          expect(schema['items'], where).toBe(false);
        } else if (value['rest'] === true) expect(schema['items'], where).toBeUndefined();
        else this.expression(value['rest'], schema['items'], `${where}/rest`);
        break;
      case undefined:
        break;
    }
    this.#keywords(value, schema, `${where}/formats/json-schema`);
    this.#openapiKeywords(value, schema, where);
  }

  /** The keywords that OpenAPI adds; JSON Schema files have none of them. */
  #openapiKeywords(value: Json, schema: Json, where: string): void {
    if (!this.#openapi) {
      for (const keyword of ['discriminator', 'xml', 'externalDocs']) {
        expect(schema[keyword], `${where}: ${keyword}`).toBeUndefined();
      }
      return;
    }
    const link = value['links']?.[0];
    expect(schema['externalDocs'], `${where}: externalDocs`).toEqual(
      link === undefined ? undefined : externalDocsOf(link),
    );
    expect(schema['xml'], `${where}: xml`).toEqual(value['formats']?.['openapi']?.['xml']);
    const discriminator = value['discriminator'];
    if (kindOf(value) !== 'union' || discriminator === undefined) {
      expect(schema['discriminator'], `${where}: discriminator`).toBeUndefined();
      return;
    }
    const mapping: Json = {};
    for (const variant of value['union'] as Json[]) {
      if (kindOf(variant) !== 'type') continue;
      mapping[variant['name'] ?? this.name(variant['type'])] = this.#ref(variant['type']);
    }
    expect(schema['discriminator'], `${where}: discriminator`).toEqual(
      Object.keys(mapping).length > 0
        ? { propertyName: discriminator, mapping }
        : { propertyName: discriminator },
    );
  }

  /** Keywords that the expression writes itself, which the same keyword of its block meets. */
  #generated(value: Json): Set<string> {
    const generated = new Set<string>();
    const kind = kindOf(value);
    const keys = value['keys'];
    if (kind === 'map' && keys !== undefined && keys['list'] === undefined) {
      generated.add('propertyNames');
    }
    if (kind === 'type' && value['nullable'] === true) generated.add('anyOf');
    if (kind === 'union' && this.#block(value)['union'] === 'anyOf') generated.add('anyOf');
    const extended: string[] = value['extends'] ?? [];
    const flat = extended.some((id) => this.closed(id));
    if (
      kind === 'fields' &&
      extended.length > 0 &&
      !flat &&
      value['additionalFields'] !== undefined
    ) {
      generated.add('unevaluatedProperties');
    }
    return generated;
  }

  #scalar(value: Json, schema: Json, where: string): void {
    const scalar: string = value['scalar'];
    const expected: Json =
      {
        bytes: { type: 'string', contentEncoding: 'base64' },
        integer: { type: 'integer' },
        number: { type: 'number' },
        float32: { type: 'number', format: 'float' },
        float64: { type: 'number', format: 'double' },
        decimal: { type: 'string', format: 'decimal' },
        boolean: { type: 'boolean' },
        string: { type: 'string' },
        null: { type: 'null' },
      }[scalar] ??
      (/^u?int\d+$/.test(scalar)
        ? { type: 'integer', format: scalar }
        : { type: 'string', format: scalar });
    const type =
      value['nullable'] === true && scalar !== 'null'
        ? [expected['type'], 'null']
        : expected['type'];
    expect(schema['type'], where).toEqual(type);
    if (!this.#block(value)['contentEncoding']) {
      expect(schema['contentEncoding'], where).toBe(expected['contentEncoding']);
    }
    expect(schema['format'], where).toBe(value['format'] ?? expected['format']);
    const constraints =
      scalar === 'string'
        ? ['minLength', 'maxLength', 'pattern']
        : expected['type'] === 'integer' || expected['type'] === 'number'
          ? ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf']
          : [];
    for (const member of constraints) {
      expect(schema[member], `${where}: ${member}`).toEqual(value[member]);
    }
  }

  #keysOfMap(value: Json, schema: Json, where: string): void {
    const keys = value['keys'];
    if (keys === undefined) return;
    const names = schema['propertyNames'];
    switch (keys['scalar']) {
      case 'uint32':
        expect(names, where).toEqual({ type: 'string', pattern: '^(0|[1-9][0-9]*)$' });
        return;
      case 'int32':
        expect(names, where).toEqual({ type: 'string', pattern: '^(0|-?[1-9][0-9]*)$' });
        return;
      case 'boolean':
        expect(names, where).toEqual({ enum: ['false', 'true'] });
        return;
    }
    if (keys['list'] !== undefined) expect(names, where).toBeUndefined();
    else this.expression(keys, names, `${where}/keys`);
  }

  #object(value: Json, schema: Json, where: string): void {
    expect(schema['type'], where).toEqual(
      value['nullable'] === true ? ['object', 'null'] : 'object',
    );
    const extended: string[] = value['extends'] ?? [];
    const flat = extended.some((id) => this.closed(id));
    const fields = [...(flat ? this.inherited(extended) : []), ...value['fields']];
    if (!flat && extended.length > 0) {
      expect(schema['allOf'].slice(0, extended.length), where).toEqual(
        extended.map((id) => ({ $ref: this.#ref(id) })),
      );
    }
    this.properties(fields, schema, where);
    const additional = value['additionalFields'];
    const keyword = !flat && extended.length > 0 ? 'unevaluatedProperties' : 'additionalProperties';
    // Without additionalFields, the keyword is the block's, if it has one.
    if (additional !== undefined) {
      this.additional(additional, schema[keyword], `${where}/additionalFields`);
    }
  }

  /** Checks the properties and required of an object's schema against its fields. */
  properties(fields: Json[], schema: Json, where: string): void {
    expect(Object.keys(schema['properties'] ?? {}), where).toEqual(
      fields.map((field: Json) => field['name']),
    );
    for (const field of fields) {
      this.expression(field, schema['properties'][field['name']], `${where}/${field['name']}`);
    }
    const required = fields.filter((field: Json) => field['required'] === true);
    expect(schema['required'], where).toEqual(
      required.length > 0 ? required.map((field: Json) => field['name']) : undefined,
    );
  }

  /** Checks what an object's schema says of other members against its additionalFields. */
  additional(additional: unknown, written: unknown, where: string): void {
    if (additional === undefined || typeof additional === 'boolean') {
      expect(written, where).toBe(additional);
    } else this.expression(additional as Json, written as Json, where);
  }

  /** Whether an object type, or a type it extends, forbids members other than its fields. */
  closed(id: string): boolean {
    const type = this.types[id]!;
    const additional = type['additionalFields'];
    const unevaluated = this.#block(type)['unevaluatedProperties'];
    return (
      (additional !== undefined && additional !== true) ||
      (unevaluated !== undefined && unevaluated !== true) ||
      (type['extends'] ?? []).some((base: string) => this.closed(base))
    );
  }

  /** The fields of object types, with those they extend before their own. */
  inherited(ids: string[]): Json[] {
    return ids.flatMap((id) => [
      ...this.inherited(this.types[id]!['extends'] ?? []),
      ...this.types[id]!['fields'],
    ]);
  }

  #union(value: Json, schema: Json, where: string): void {
    const keyword = this.#block(value)['union'] === 'anyOf' ? 'anyOf' : 'oneOf';
    const variants: Json[] = schema[keyword];
    const nullable = value['nullable'] === true;
    expect(variants, where).toHaveLength(value['union'].length + (nullable ? 1 : 0));
    if (nullable) expect(variants.at(-1), where).toEqual({ type: 'null' });
    const discriminator = value['discriminator'];
    value['union'].forEach((variant: Json, index: number) => {
      const written = variants[index]!;
      const at = `${where}/union/${index}`;
      if (discriminator === undefined) {
        this.expression(variant, written, at);
        return;
      }
      const name = variant['name'] ?? this.name(variant['type']);
      expect(written['properties'][discriminator]['const'], at).toBe(
        variant['fields']?.find((field: Json) => field['name'] === discriminator)?.['const'] ??
          name,
      );
      expect(written['required'], at).toContain(discriminator);
      if (variant['fields'] === undefined) {
        const { properties: _properties, required: _required, ...rest } = written;
        this.expression(variant, rest, at);
        return;
      }
      const field = variant['fields'].find((item: Json) => item['name'] === discriminator);
      const required = (written['required'] as string[]).filter(
        (item) => item !== discriminator || field?.['required'] === true,
      );
      this.expression(
        variant,
        { ...written, required: required.length > 0 ? required : undefined },
        at,
      );
    });
  }

  #enum(value: Json, schema: Json, where: string): void {
    const values: Json[] = value['enum'];
    const json = values.map((item) => ('value' in item ? item['value'] : item['name']));
    const nullable = value['nullable'] === true;
    if (schema['enum'] !== undefined) {
      expect(schema['enum'], where).toEqual(nullable ? [...json, null] : json);
      for (const item of values) expect(item['value'] ?? item['name'], where).toBe(item['name']);
      return;
    }
    const constants: Json[] = schema['oneOf'];
    expect(constants, where).toHaveLength(values.length + (nullable ? 1 : 0));
    values.forEach((item, index) => {
      const constant = constants[index]!;
      expect(constant['const'], where).toEqual(json[index]);
      expect(constant['title'] ?? constant['const'], where).toEqual(item['name']);
      expect(constant['description'], where).toBe(item['description']);
      if (item['deprecated'] !== undefined) {
        expect(constant['deprecated'], where).toBe(item['deprecated'] !== false);
      }
      for (const [key, extension] of Object.entries(item)) {
        if (key.startsWith('x-')) expect(constant[key], where).toEqual(extension);
      }
    });
  }

  /**
   * The keywords of a JSON Schema block: in their place, or in allOf where the expression writes
   * the keyword itself. Its unevaluatedProperties is then left out, and so is an anchor that the
   * file has already.
   */
  #keywords(value: Json, schema: Json, where: string): void {
    const renamed: Json = {
      comment: '$comment',
      anchor: '$anchor',
      dynamicAnchor: '$dynamicAnchor',
      dynamicRef: '$dynamicRef',
    };
    const block = this.#block(value);
    const generated = this.#generated(value);
    const allOf: Json[] = schema['allOf'] ?? [];
    const extended: string[] = value['extends'] ?? [];
    const offset = extended.some((id) => this.closed(id)) ? 0 : extended.length;
    for (const [member, item] of Object.entries(block)) {
      if (['id', 'vocabulary', 'union'].includes(member)) continue;
      const keyword = renamed[member] ?? member;
      const at = `${where}/${member}`;
      if (member === 'anchor' || member === 'dynamicAnchor') {
        const repeated = this.#anchors.has(item as string);
        this.#anchors.add(item as string);
        expect(schema[keyword], at).toBe(repeated ? undefined : item);
        continue;
      }
      if (generated.has(member) && member === 'unevaluatedProperties') continue;
      const written = generated.has(member)
        ? allOf.find((entry) => member in entry)?.[member]
        : schema[keyword];
      if (
        SUBSCHEMAS.includes(member) ||
        (BOOLEAN_OR_SUBSCHEMA.includes(member) && typeof item === 'object')
      ) {
        this.expression(item as Json, written, at);
      } else if (member === 'allOf') {
        (item as Json[]).forEach((entry, index) =>
          this.expression(entry, allOf[offset + index]!, `${at}/${index}`),
        );
      } else if (member === 'anyOf') {
        (item as Json[]).forEach((entry, index) =>
          this.expression(entry, written[index], `${at}/${index}`),
        );
      } else if (member === 'patternProperties' || member === 'dependentSchemas') {
        expect(Object.keys(written), at).toEqual(Object.keys(item as Json));
        for (const [key, entry] of Object.entries(item as Json)) {
          this.expression(entry, written[key], `${at}/${key}`);
        }
      } else expect(written, at).toEqual(item);
    }
  }
}
