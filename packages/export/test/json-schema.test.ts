import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { loadModel, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { jsonSchema, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';
import { SchemaReadBack, type Json } from './schema-read-back.ts';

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

/**
 * Checks that the schemas hold what the model gives, as spec/formats/json-schema.md maps it: every
 * type, in its own file and in the $defs of the files that refer to it.
 */
function readBack(model: ModelResult, result: ExportResult): number {
  const check = new SchemaReadBack(model);
  const files = schemas(result);
  for (const id of Object.keys(check.types)) {
    const path = `${id}.schema.json`;
    expect(files.has(path), path).toBe(true);
    const schema = files.get(path)!;
    const block = check.types[id]!['formats']?.['json-schema'] ?? {};
    expect(schema['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema['$id']).toBe(block['id']);
    expect(schema['$vocabulary']).toEqual(block['vocabulary']);
    // $defs has the types that the type refers to, directly or not, by name or package and name.
    const referenced = check.referencedBy(id);
    referenced.delete(id);
    const keys = check.keys(referenced);
    expect(Object.keys(schema['$defs'] ?? {}).sort()).toEqual([...keys.values()].sort());
    const refs = new Map([[id, '#']]);
    for (const [target, key] of keys) refs.set(target, `#/$defs/${key}`);
    check.begin(refs, path);
    check.type(id, schema);
    // In the order the exporter writes them, as the first of two anchors is kept.
    const written = [...keys].sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [target, key] of written) check.type(target, schema['$defs'][key]);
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
