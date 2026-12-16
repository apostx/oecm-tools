import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { archimate } from '../src/index.ts';
import { archimateId, ELEMENTS } from '../src/archimate.ts';
import { ELEMENT_TYPES, MEMBERS, RELATIONSHIP_TYPES, VALUES } from './archimate-definition.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const ARRAYS = new Set(['element', 'relationship', 'property', 'propertyDefinition', 'name']);
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  isArray: (name) => ARRAYS.has(name),
});

async function loadConstructs(): Promise<ModelResult> {
  return loadModel(join(repository, 'packages/export/test/fixtures/archimate/oecm.yaml'));
}

interface Read {
  model: Json;
  elements: Map<string, Json>;
  relationships: Map<string, Json>;
  /** The property keys by property definition identifier. */
  keys: Map<string, string>;
}

/** The model file, read with fast-xml-parser after its well-formedness is checked. */
function read(content: string): Read {
  expect(XMLValidator.validate(content)).toBe(true);
  const model = parser.parse(content)['model'] as Json;
  const byId = (items: Json[] | undefined): Map<string, Json> =>
    new Map((items ?? []).map((item) => [String(item['identifier']), item]));
  const keys = new Map<string, string>(
    (model['propertyDefinitions']?.['propertyDefinition'] ?? []).map((definition: Json) => [
      definition['identifier'],
      textOf(definition['name'][0]),
    ]),
  );
  return {
    model,
    elements: byId(model['elements']?.['element']),
    relationships: byId(model['relationships']?.['relationship']),
    keys,
  };
}

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : String((value as Json)['#text'] ?? '');

/** The properties of a concept as [key, value] pairs. */
function properties(concept: Json, keys: Map<string, string>): Array<[string, string]> {
  return (concept['properties']?.['property'] ?? []).map((property: Json) => [
    keys.get(property['propertyDefinitionRef']),
    textOf(property['value']),
  ]);
}

/** The relationships of a file as "Type source target" lines, sorted. */
function edges(file: Read, filter: (relationship: Json) => boolean = () => true): string[] {
  return [...file.relationships.values()]
    .filter(filter)
    .map(
      (r) =>
        `${r['xsi:type']}${r['accessType'] ? `:${r['accessType']}` : ''} ${r.source} ${r.target}`,
    )
    .sort();
}

/**
 * Checks that the file holds what the model gives, as spec/formats/archimate.md maps it: each
 * element with its type, name and documentation, every reference that is written as a
 * relationship, and each interaction and relationship of the model.
 */
function expectReadBack(result: ModelResult, content: string): void {
  const file = read(content);
  const normalized = result.normalized as Json;
  const all = (collection: string): Array<[string, Json]> =>
    Object.entries((normalized[collection] ?? {}) as Json);
  const id = archimateId;
  const identifiers = [...file.elements.keys(), ...file.relationships.keys()];
  expect(new Set(identifiers).size, 'unique identifiers').toBe(identifiers.length);
  for (const relationship of file.relationships.values()) {
    for (const end of [relationship['source'], relationship['target']]) {
      expect(file.elements.has(end), `${relationship['identifier']}: ${end}`).toBe(true);
    }
  }
  for (const concept of [file.model, ...file.elements.values(), ...file.relationships.values()]) {
    for (const property of concept['properties']?.['property'] ?? []) {
      expect(file.keys.has(property['propertyDefinitionRef'])).toBe(true);
    }
  }
  const clean = (value: string): string =>
    value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  // Elements
  let count = 0;
  for (const [collection, type] of ELEMENTS) {
    for (const [entityId, entity] of all(collection)) {
      count++;
      const element = file.elements.get(id(entityId));
      expect(element?.['xsi:type'], entityId).toBe(type);
      const names = (element!['name'] as Json[]).map((name) => [name['xml:lang'], textOf(name)]);
      const language = entity['language'] ?? 'en';
      const expected = [[language, entity['name'] ?? entityId.split('/').pop()]];
      if (entity['title'] !== undefined && language !== 'en')
        expected.push(['en', entity['title']]);
      expect(names, entityId).toEqual(expected);
      const documentation = entity['description'] ?? entity['summary'];
      expect(element!['documentation'] && textOf(element!['documentation']), entityId).toBe(
        documentation && clean(documentation),
      );
      const keys = properties(element!, file.keys).map(([key]) => key);
      for (const member of ['kind', 'lifecycle', 'external', 'email', 'engine', 'protocol']) {
        if (entity[member] !== undefined) expect(keys, `${entityId}: ${member}`).toContain(member);
      }
      if (entity['links'])
        expect(keys.filter((key) => key === 'link')).toHaveLength(entity['links'].length);
    }
  }
  expect(file.elements.size).toBe(count);

  // Relationships derived from members, as the rows of Relationships give them.
  const derived: string[] = [];
  const add = (type: string, source: unknown, target: unknown): void => {
    if (typeof source === 'string' && typeof target === 'string') {
      derived.push(`${type} ${id(source)} ${id(target)}`);
    }
  };
  for (const [key, domain] of all('domains')) add('Composition', domain['parent'], key);
  for (const [key, group] of all('groups')) add('Composition', group['parent'], key);
  for (const [key, person] of all('people')) {
    for (const group of person['memberOf'] ?? []) add('Aggregation', group, key);
  }
  for (const [key, system] of all('systems')) {
    add('Composition', system['parent'], key);
    add('Aggregation', system['domain'], key);
  }
  for (const [key, component] of all('components')) {
    add('Composition', component['parent'] ?? component['system'], key);
    if (component['parent'] !== undefined) add('Aggregation', component['system'], key);
    add('Aggregation', component['domain'], key);
  }
  for (const [key, item] of all('interfaces')) add('Composition', item['provider'], key);
  for (const [key, store] of all('dataStores')) add('Association', store['provider'], key);
  for (const [key, table] of all('tables')) {
    add('Composition', table['store'], key);
    add('Aggregation', table['domain'], key);
    for (const relation of table['relations'] ?? [])
      add('Association', key, relation['table'] ?? key);
  }
  for (const [key, snapshot] of all('dataSnapshots')) {
    add('Association', key, snapshot['store']);
    add('Aggregation', snapshot['environment'], key);
  }
  for (const [key, logs] of all('logSources')) {
    for (const writer of logs['writers']) {
      const deployment = normalized['deployments']?.[writer['subject']] !== undefined;
      add(deployment ? 'Association' : 'Access:Write', writer['subject'], key);
    }
  }
  for (const [key, resource] of all('resources')) {
    add('Composition', resource['parent'] ?? resource['environment'], key);
    if (resource['parent'] !== undefined) add('Aggregation', resource['environment'], key);
    add('Association', resource['system'], key);
  }
  for (const [key, deployment] of all('deployments')) {
    add('Realization', key, deployment['component'] ?? deployment['system']);
    for (const resource of deployment['resources'] ?? []) add('Assignment', resource, key);
    add('Aggregation', deployment['environment'], key);
  }
  for (const [, entities] of Object.entries(normalized)) {
    if (entities === null || typeof entities !== 'object' || Array.isArray(entities)) continue;
    for (const [key, entity] of Object.entries(entities as Json)) {
      if (entity === null || typeof entity !== 'object') continue;
      for (const repository of entity['repositories'] ?? []) add('Association', key, repository);
      if (file.elements.has(id(key)) || file.relationships.has(id(key))) {
        add('Association', entity['owner'], key);
      }
      // A relationship has its documents as properties.
      const relationship = file.relationships.get(id(key));
      if (relationship !== undefined) {
        const written = properties(relationship, file.keys)
          .filter(([name]) => name === 'documentation')
          .map(([, value]) => JSON.parse(value));
        expect(written, key).toEqual(entity['documentation'] ?? []);
      } else if (file.elements.has(id(key))) {
        for (const locator of entity['documentation'] ?? [])
          add('Association', key, locator['document']);
      }
    }
  }
  expect(edges(file, (r) => String(r['identifier']).startsWith('rel-'))).toEqual(derived.sort());

  // Interactions and relationships of the model.
  const own: string[] = [];
  for (const [key, interaction] of all('interactions')) {
    const flow =
      interaction['style'] === 'asynchronous' ||
      ['one-way', 'publish-subscribe', 'point-to-point', 'streaming', 'batch'].includes(
        interaction['pattern'],
      );
    if (flow) add('Flow', interaction['source'], interaction['target']);
    else add('Serving', interaction['target'], interaction['source']);
    own.push(derived.pop()!);
    const label = interaction['name'] ?? interaction['summary'];
    const written = file.relationships.get(id(key))!;
    expect(written['name']?.[0] && textOf(written['name'][0]), key).toBe(label);
    for (const access of interaction['dataAccess'] ?? []) {
      const mode = { read: 'Read', write: 'Write', 'read-write': 'ReadWrite' }[
        access['mode'] as string
      ];
      own.push(`Access:${mode} ${id(interaction['source'])} ${id(access['table'])}`);
    }
  }
  for (const [, relationship] of all('relationships')) {
    const [source, target] = [relationship['source'], relationship['target']];
    if (!file.elements.has(id(source)) || !file.elements.has(id(target))) continue;
    const access = { reads: 'Read', writes: 'Write' }[relationship['type'] as string];
    own.push(`${access ? `Access:${access}` : 'Association'} ${id(source)} ${id(target)}`);
  }
  expect(edges(file, (r) => !String(r['identifier']).startsWith('rel-'))).toEqual(own.sort());
}

describe('ArchiMate export', () => {
  it('exports the example as expected', async () => {
    const result = archimate.export(await loadExample());
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['model.xml']);
    await expectGolden('platform/archimate', result);
  });

  it('exports every construct, and reports what XML and ArchiMate cannot hold', async () => {
    const result = archimate.export(await loadConstructs());
    expect(messages(result)).toEqual([
      'export-changed: XML 1.0 cannot hold the control characters of "description"; they are left out',
      'export-left-out: ArchiMate has no element for the target of the relationship; it is left out',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/interactions/web-calls-cart/description',
      '/relationships/shop-about-basket/target',
    ]);
    await expectGolden('archimate', result);
  });

  it('writes files that hold every element and relationship of the model', async () => {
    for (const result of [await loadExample(), await loadConstructs()]) {
      expectReadBack(result, archimate.export(result).files[0]!.content);
    }
  });

  it('writes names, documentation and properties as the page maps them', async () => {
    const file = read(archimate.export(await loadConstructs()).files[0]!.content);
    expect(file.model['name'].map(textOf)).toEqual(['Example shop']);
    expect(textOf(file.model['documentation'])).toBe('The shop of Example Corp & its data.');
    expect(properties(file.model, file.keys)).toEqual([
      ['link', 'https://wiki.example.com/shop'],
      ['x-example-review', '2026-11'],
    ]);
    const checkout = file.elements.get('id-checkout')!;
    expect(checkout['name'].map((name: Json) => [name['xml:lang'], textOf(name)])).toEqual([
      ['de', 'Kasse'],
      ['en', 'Checkout'],
    ]);
    expect(textOf(checkout['documentation'])).toBe(
      'Paying for the basket, from the cart to the receipt.',
    );
    expect(properties(checkout, file.keys)).toEqual([['summary', 'Paying for the basket.']]);
    expect(properties(file.elements.get('id-web')!, file.keys)).toEqual([
      ['kind', 'website'],
      ['source', 'https://git.example.com/shop/tree/main/web/'],
      ['tags', 'frontend, public'],
      ['technologies', 'TypeScript, React 19'],
    ]);
    expect(properties(file.elements.get('id-cart')!, file.keys)).toEqual([
      ['kind', 'service'],
      ['tier', 'gold'],
    ]);
    expect(properties(file.elements.get('id-carts')!, file.keys)).toContainEqual([
      'columns',
      '[{"name":"id","nullable":false,"type":"uuid"}]',
    ]);
    const documented = file.relationships.get('rel-association..cart..cart-spec')!;
    expect(textOf(documented['name'][0])).toBe('documented by');
    expect(properties(documented, file.keys)).toEqual([['operationId', 'getCart']]);
    const replaces = file.relationships.get('id-admin-replaces-spec')!;
    expect(textOf(replaces['name'][0])).toBe('Replaces');
    expect(properties(replaces, file.keys)).toEqual([['type', 'replaces']]);
    const access = file.relationships.get('id-cart-stores..access..1')!;
    expect(textOf(access['documentation'])).toBe('Keeps the carts');
  });

  it('writes the same bytes for the same model', async () => {
    const first = archimate.export(await loadConstructs()).files[0]!.content;
    expect(archimate.export(await loadConstructs()).files[0]!.content).toBe(first);
  });

  it('writes a model without entities', async () => {
    const result = archimate.export(await modelOf('name: Empty\n'));
    expect(result.files[0]!.content).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<model xmlns="http://www.opengroup.org/xsd/archimate/3.0/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.opengroup.org/xsd/archimate/3.0/ http://www.opengroup.org/xsd/archimate/3.1/archimate3_Model.xsd" identifier="model">',
        '  <name xml:lang="en">Empty</name>',
        '</model>',
        '',
      ].join('\n'),
    );
  });
});

// The XML schemas and Archi's table of relationships, when OECM_ARCHIMATE_SCHEMAS names their
// directory: see CONTRIBUTING.md.
const schemas = process.env['OECM_ARCHIMATE_SCHEMAS'];

describe.skipIf(schemas === undefined)('ArchiMate export, checked with the schemas', () => {
  const directory = schemas ?? '';

  it('writes files that the XML schema of the exchange format validates', async () => {
    for (const result of [await loadExample(), await loadConstructs()]) {
      const content = archimate.export(result).files[0]!.content;
      const out = execFileSync(
        'xmllint',
        ['--nonet', '--noout', '--schema', join(directory, 'archimate3_Model.xsd'), '-'],
        { input: content, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
      );
      expect(out).toBe('');
    }
  });

  it('writes only relationships that ArchiMate allows between the types of their ends', async () => {
    const table = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      isArray: (_name, _path, _leaf, attribute) => !attribute,
    }).parse(readFileSync(join(directory, 'relationships.xml'), 'utf8'))['relationships'][0];
    const allowed = new Map<string, string>();
    for (const source of table['source']) {
      for (const target of source['target']) {
        allowed.set(`${source['concept']} ${target['concept']}`, target['relations']);
      }
    }
    const letters: Record<string, string> = {
      Access: 'a',
      Composition: 'c',
      Flow: 'f',
      Aggregation: 'g',
      Assignment: 'i',
      Influence: 'n',
      Association: 'o',
      Realization: 'r',
      Specialization: 's',
      Triggering: 't',
      Serving: 'v',
    };
    for (const result of [await loadExample(), await loadConstructs()]) {
      const file = read(archimate.export(result).files[0]!.content);
      const refused: string[] = [];
      for (const relationship of file.relationships.values()) {
        const ends = [relationship['source'], relationship['target']].map(
          (end) => file.elements.get(end)!['xsi:type'],
        );
        const relations = allowed.get(ends.join(' ')) ?? '';
        if (!relations.includes(letters[relationship['xsi:type']]!)) {
          refused.push(
            `${relationship['identifier']}: ${relationship['xsi:type']} ${ends.join(' ')}`,
          );
        }
      }
      expect(refused).toEqual([]);
    }
  });

  it('lists the constructs of the schema, as the spec-sources test reads them', () => {
    const xsd = ['archimate3_Model.xsd', 'archimate3_View.xsd', 'archimate3_Diagram.xsd']
      .map((file) => readFileSync(join(directory, file), 'utf8'))
      .join('\n');
    const concrete = [
      ...xsd.matchAll(/<xs:complexType name="(\w+)">([\s\S]*?)<\/xs:complexType>/g),
    ].map((match) => [match[1]!, /base="(\w+)"/.exec(match[2]!)?.[1]] as const);
    const of = (bases: string[]): string[] =>
      concrete.filter(([, base]) => bases.includes(base ?? '')).map(([name]) => name);
    expect(of(['RealElementType', 'CompositeType', 'RelationshipConnectorType']).sort()).toEqual(
      [...ELEMENT_TYPES].sort(),
    );
    expect(of(['RelationshipType']).sort()).toEqual([...RELATIONSHIP_TYPES].sort());
    for (const [type, values] of Object.entries(VALUES)) {
      const body =
        new RegExp(`<xs:simpleType name="${type}">([\\s\\S]*?)</xs:simpleType>`).exec(xsd)?.[1] ??
        '';
      expect(
        [...body.matchAll(/<xs:enumeration value="([^"]+)"/g)].map((m) => m[1]),
        type,
      ).toEqual(values);
    }
    for (const names of Object.values(MEMBERS)) {
      for (const name of names) {
        if (name === 'xml:lang') continue;
        expect(xsd, name).toMatch(new RegExp(`name="${name}"`));
      }
    }
  });
});
