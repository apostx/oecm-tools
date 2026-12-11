import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { kindOf, loadModel, pascalCase, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { jsonSchema, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A model with every construct of the export, and the cases it reports. */
async function loadConstructs(): Promise<ModelResult> {
  const uri = join(repository, 'packages/export/test/fixtures/json-schema/oecm.yaml');
  const result = await loadModel(uri);
  expect(result.diagnostics).toEqual([]);
  return result;
}

function schemas(result: ExportResult): Map<string, Json> {
  return new Map(result.files.map((file) => [file.path, JSON.parse(file.content) as Json]));
}

/** Members whose names start with "x-", anywhere in a schema. */
function extensions(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => extensions(item, found));
  else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith('x-')) found.add(key);
      extensions(item, found);
    }
  }
  return found;
}

/**
 * Validates every file against the JSON Schema 2020-12 meta-schema with Ajv, and compiles it, in
 * strict mode except for types and tuples. Returns the validators by file.
 */
function compileAll(result: ExportResult): Map<string, (instance: unknown) => boolean> {
  const validators = new Map<string, (instance: unknown) => boolean>();
  for (const [path, schema] of schemas(result)) {
    const ajv = new Ajv2020({
      strict: true,
      strictTypes: false,
      strictTuples: false,
      validateFormats: false,
      allErrors: true,
    });
    // Ajv resolves $anchor, but its strict mode does not know the keyword in referenced schemas.
    for (const keyword of ['$anchor', ...extensions(schema)]) ajv.addKeyword({ keyword });
    expect(ajv.validateSchema(schema), `${path}: ${ajv.errorsText()}`).toBe(true);
    const validate = ajv.compile(schema);
    validators.set(path, (instance) => validate(instance) as boolean);
  }
  return validators;
}

const RETIRING = ['deprecated', 'retired'];

/**
 * Checks that the schemas hold what the model gives, as spec/formats/json-schema.md maps it: every
 * type, in its own file and in the $defs of the files that refer to it.
 */
class ReadBack {
  readonly #types: Record<string, Json>;
  #file = '';
  #root = '';
  #keys = new Map<string, string>();
  #anchors = new Set<string>();
  checked = 0;

  constructor(model: ModelResult) {
    this.#types = (model.normalized as Json)['types'] ?? {};
  }

  file(id: string, schema: Json): void {
    this.#root = id;
    this.#file = id;
    this.#keys = this.#keysOf(schema);
    this.#anchors = new Set();
    const block = this.#block(this.#types[id]!);
    expect(schema['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema['$id']).toBe(block['id']);
    expect(schema['$vocabulary']).toEqual(block['vocabulary']);
    this.#type(id, schema);
    // In the order the exporter writes them, as the first of two anchors is kept.
    const written = [...this.#keys].sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [target, key] of written) this.#type(target, schema['$defs'][key]);
  }

  /**
   * The key in $defs of each type that the file's type refers to, directly or not: its contract
   * name, or its package and name where another such type has the same name.
   */
  #keysOf(schema: Json): Map<string, string> {
    const referenced = this.#referenced(this.#root);
    referenced.delete(this.#root);
    const keys = new Map<string, string>();
    for (const id of referenced) {
      const name = this.#name(id);
      const twins = [...referenced].filter((other) => this.#name(other) === name);
      const pkg = this.#package(id);
      keys.set(id, twins.length === 1 || pkg === undefined ? name : `${pkg}.${name}`);
    }
    expect(Object.keys(schema['$defs'] ?? {}).sort()).toEqual([...keys.values()].sort());
    return keys;
  }

  #package(id: string): string | undefined {
    return this.#types[id]!['package'] ?? (id.includes('/') ? id.split('/')[0] : undefined);
  }

  /** The types that a type refers to, through the members that hold type expressions. */
  #referenced(id: string, found = new Set<string>()): Set<string> {
    if (found.has(id)) return found;
    found.add(id);
    const visit = (value: unknown): void => {
      if (value === null || typeof value !== 'object') return;
      const expression = value as Json;
      if (typeof expression['type'] === 'string') this.#referenced(expression['type'], found);
      const extended: string[] = expression['extends'] ?? [];
      if (extended.some((base) => this.#closed(base))) {
        this.#inherited(extended).forEach(visit);
      } else extended.forEach((base) => this.#referenced(base, found));
      for (const member of ['list', 'map', 'keys', 'rest', 'additionalFields']) {
        visit(expression[member]);
      }
      for (const member of ['fields', 'union', 'tuple']) (expression[member] ?? []).forEach(visit);
      const block = this.#block(expression);
      for (const member of [...SUBSCHEMAS, ...BOOLEAN_OR_SUBSCHEMA]) visit(block[member]);
      for (const member of ['allOf', 'anyOf']) (block[member] ?? []).forEach(visit);
      for (const member of ['patternProperties', 'dependentSchemas']) {
        Object.values(block[member] ?? {}).forEach(visit);
      }
    };
    visit(this.#types[id]);
    return found;
  }

  #name(id: string): string {
    return this.#types[id]?.['name'] ?? pascalCase(id.slice(id.indexOf('/') + 1));
  }

  #ref(id: string): string {
    if (id === this.#root) return '#';
    const key = this.#keys.get(id);
    expect(key, `${this.#file}: $defs of ${id}`).toBeDefined();
    return `#/$defs/${key}`;
  }

  #block(value: Json): Json {
    return value['formats']?.['json-schema'] ?? {};
  }

  #type(id: string, schema: Json): void {
    const type = this.#types[id]!;
    this.expression(type, schema, `${this.#file}: ${id}`, true);
    expect(schema['title']).toBe(type['title'] ?? this.#name(id));
    const description = [type['summary'], type['description']].filter((part) => part !== undefined);
    expect(schema['description']).toBe(
      description.length > 0 ? description.join('\n\n') : undefined,
    );
    if (type['deprecated'] === undefined) {
      expect(schema['deprecated']).toBe(RETIRING.includes(type['lifecycle']) ? true : undefined);
    }
    this.checked++;
  }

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
    const block = this.#block(value);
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
    const flat = extended.some((id) => this.#closed(id));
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
    const flat = extended.some((id) => this.#closed(id));
    const fields = [...(flat ? this.#inherited(extended) : []), ...value['fields']];
    if (!flat && extended.length > 0) {
      expect(schema['allOf'].slice(0, extended.length), where).toEqual(
        extended.map((id) => ({ $ref: this.#ref(id) })),
      );
    }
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
    const additional = value['additionalFields'];
    const keyword = !flat && extended.length > 0 ? 'unevaluatedProperties' : 'additionalProperties';
    if (typeof additional === 'boolean') expect(schema[keyword], where).toBe(additional);
    else if (additional !== undefined) {
      this.expression(additional, schema[keyword], `${where}/additionalFields`);
    }
  }

  #closed(id: string): boolean {
    const type = this.#types[id]!;
    const additional = type['additionalFields'];
    const unevaluated = this.#block(type)['unevaluatedProperties'];
    return (
      (additional !== undefined && additional !== true) ||
      (unevaluated !== undefined && unevaluated !== true) ||
      (type['extends'] ?? []).some((base: string) => this.#closed(base))
    );
  }

  #inherited(ids: string[]): Json[] {
    return ids.flatMap((id) => [
      ...this.#inherited(this.#types[id]!['extends'] ?? []),
      ...this.#types[id]!['fields'],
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
      const name = variant['name'] ?? this.#name(variant['type']);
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
    const offset = extended.some((id) => this.#closed(id)) ? 0 : extended.length;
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

const SUBSCHEMAS = ['not', 'if', 'then', 'else', 'contains', 'propertyNames', 'contentSchema'];
const BOOLEAN_OR_SUBSCHEMA = ['unevaluatedItems', 'unevaluatedProperties'];

function readBack(model: ModelResult, result: ExportResult): number {
  const check = new ReadBack(model);
  const files = schemas(result);
  for (const id of Object.keys((model.normalized as Json)['types'] ?? {})) {
    const path = `${id}.schema.json`;
    expect(files.has(path), path).toBe(true);
    check.file(id, files.get(path)!);
  }
  return check.checked;
}

describe('JSON Schema export', () => {
  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = jsonSchema.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual([
      'orders/money.schema.json',
      'orders/order.schema.json',
      'orders/order-item.schema.json',
      'orders/order-status.schema.json',
      'orders/problem.schema.json',
    ]);
    await expectGolden('platform/json-schema', result);
    compileAll(result);
    expect(readBack(model, result)).toBe(9);
  });

  it('exports every construct, and reports what JSON Schema cannot hold', async () => {
    const model = await loadConstructs();
    const result = jsonSchema.export(model);
    await expectGolden('json-schema', result);
    expect(messages(result)).toEqual([
      'export-ignored-member: JSON Schema has no place for "comment" of the model; it is left out',
      'export-ignored-member: JSON Schema has no place for "minProperties" of a component; it is left out',
      'export-ignored-member: JSON Schema has no place for "union" of an expression that is not a union; it is left out',
      'export-invalid-name: JSON Schema needs the anchors of a file to differ, and another schema of the file has the anchor "tag"; it is left out',
      'export-left-out: "additionalFields" of an object that extends others is written as "unevaluatedProperties", which the block gives too; the block\'s is left out',
      'export-left-out: JSON Schema writes the keys of a map as strings, and these keys are not strings, integers or booleans; the keys are left out',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/formats/json-schema/comment',
      '/components/api/formats/json-schema/minProperties',
      '/types/tagged/formats/json-schema/union',
      '/types/tagged/formats/json-schema/anchor',
      '/types/tagged/formats/json-schema/unevaluatedProperties',
      '/types/maps/fields/6/keys',
    ]);
    compileAll(result);
    expect(readBack(model, result)).toBe(50);
  });

  it('writes schemas that accept the values of the model, and only those', async () => {
    const validators = compileAll(jsonSchema.export(await loadConstructs()));
    const accepts = (path: string, instance: unknown): boolean =>
      validators.get(`${path}.schema.json`)!(instance);
    const cases: Array<[string, unknown, boolean]> = [
      // A discriminator field selects the variant; the variants of a nullable union and null.
      ['pet', { kind: 'Cat', lives: 3 }, true],
      ['pet', { kind: 'dog', barks: true }, true],
      ['pet', { kind: 'bird' }, true],
      ['pet', null, true],
      ['pet', { kind: 'cow' }, false],
      ['pet', { kind: 'dog', barks: 'yes' }, false],
      // Objects that extend others have their fields; additionalFields applies to all of them.
      ['derived', { id: '1', name: 'a', note: 'b' }, true],
      ['derived', { id: '1', name: 'a', other: 1 }, false],
      ['derived', { name: 'a' }, false],
      ['flat', { id: '1', name: 'a', code: 'c', extra: true, other: 'x' }, true],
      ['flat', { id: '1', name: 'a', code: 'c', other: 1 }, false],
      ['flat', { id: '1', name: 'a' }, false],
      // Only fields are inherited: what a type forbids does not limit the types that extend it.
      ['from-sealed', { kind: 'k', more: 1 }, true],
      ['sealed', { kind: 'k', more: 1 }, false],
      ['open-object', { any: 1 }, true],
      // Tuples: no items after the tuple's unless rest says what they are.
      ['point', [1, 2], true],
      ['point', [1], false],
      ['point', [1, 2, 3], false],
      ['path', ['a', [1, 2], [3, 4]], true],
      ['path', ['a', 'b'], false],
      ['free-tuple', ['a', 1, true], true],
      ['free-tuple', null, true],
      // Enums, constants and nullable values.
      ['status', 'active', true],
      ['status', null, true],
      ['status', 'other', false],
      ['level', 2, true],
      ['level', 3, false],
      ['mixed', 'a', true],
      ['mixed', 1, true],
      ['mixed', 'one', false],
      ['answer', 42, true],
      ['answer', null, true],
      ['answer', 41, false],
      ['alias', null, true],
      ['alias', { amount: '1.00', currency: 'EUR' }, true],
      ['alias', { amount: '1.00' }, false],
      // Keys of maps, as JSON writes them.
      ['maps', { labels: { abc: 'x' }, counts: { '7': 1 }, offsets: { '-7': 1 } }, true],
      ['maps', { labels: { ABC: 'x' } }, false],
      ['maps', { counts: { '-7': 1 } }, false],
      ['maps', { flags: { true: true, false: false } }, true],
      ['maps', { flags: { yes: true } }, false],
      ['maps', { 'by-status': { active: 1 } }, true],
      ['maps', { 'by-status': { other: 1 } }, false],
      ['maps', { odd: { anything: 'x' } }, true],
      // A recursive type, and a variant that is a list of a named type.
      ['node', { value: 1, children: [{ value: 2, children: [] }] }, true],
      ['node', { value: 1, children: [{ children: [] }] }, false],
      [
        'shape',
        [
          [1, 2],
          [3, 4],
        ],
        true,
      ],
      ['shape', 'label', true],
      ['shape', 7, false],
      // Keywords of the JSON Schema block.
      ['objects', { kind: 'big', size: 150 }, true],
      ['objects', { kind: 'big', size: 50 }, false],
      ['objects', { kind: 'small', size: 50 }, true],
      ['objects', { size: 5 }, false],
      ['objects', {}, false],
      ['objects', { kind: 'k', size: 1, 'x-a': 'b' }, true],
      ['objects', { kind: 'k', size: 1, 'x-a': 1 }, false],
      ['lists', [10, 11], true],
      ['lists', [1, 2], false],
      ['lists', [10, 11, 12, 13], false],
      ['clashes', { names: { abc: 'x' } }, true],
      ['clashes', { names: { abcdef: 'x' } }, false],
      ['clashes', { names: { '': 'x' } }, false],
      ['clashes', { maybe: null }, true],
      ['clashes', { maybe: { amount: '1', currency: 'EUR' } }, true],
      ['clashes', { maybe: { amount: '1', currency: 'USD' } }, false],
      ['clashes', { tagged: { id: '1', more: 1 } }, false],
    ];
    for (const [path, instance, expected] of cases) {
      expect(accepts(path, instance), `${path}: ${JSON.stringify(instance)}`).toBe(expected);
    }
  });

  it('writes the same bytes for the same model', async () => {
    const contents = (result: ExportResult): string[] => result.files.map((file) => file.content);
    expect(contents(jsonSchema.export(await loadExample()))).toEqual(
      contents(jsonSchema.export(await loadExample())),
    );
    expect(contents(jsonSchema.export(await loadConstructs()))).toEqual(
      contents(jsonSchema.export(await loadConstructs())),
    );
  });

  it('writes names as $defs keys and in $ref fragments as JSON Pointer and URIs need', async () => {
    const model = await modelOf(`types:
  holder:
    fields:
      - { name: __proto__, type: odd }
      - { name: other, type: slash }
  odd: { name: 'Odd ~ name%', scalar: string }
  slash: { name: 'a/b', scalar: string }
`);
    const result = jsonSchema.export(model);
    expect(messages(result)).toEqual([]);
    const holder = schemas(result).get('holder.schema.json')!;
    expect(Object.keys(holder['properties'])).toEqual(['__proto__', 'other']);
    expect(holder['properties']['__proto__']).toEqual({ $ref: '#/$defs/Odd%20~0%20name%25' });
    expect(holder['properties']['other']).toEqual({ $ref: '#/$defs/a~1b' });
    expect(Object.keys(holder['$defs'])).toEqual(['Odd ~ name%', 'a/b']);
    compileAll(result);
  });
});
