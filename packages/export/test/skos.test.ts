import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { DataFactory, Parser, Store, type Quad } from 'n3';
import { describe, expect, it } from 'vitest';
import { skos } from '../src/index.ts';
import { OECM_VOCABULARY } from '../src/skos.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const { namedNode } = DataFactory;
const MATCHES: Record<string, string> = {
  exact: 'exactMatch',
  close: 'closeMatch',
  broader: 'broadMatch',
  narrower: 'narrowMatch',
  related: 'relatedMatch',
};

async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(join(repository, 'packages/export/test/fixtures/skos/oecm.yaml'));
  expect(result.diagnostics).toEqual([]);
  return result;
}

/** The triples that N3.js reads from a Turtle file; it throws on any syntax error. */
function parse(content: string): Store {
  return new Store(new Parser({ format: 'text/turtle' }).parse(content));
}

/** The objects of the statements about a subject with a property, as N3.js terms. */
function objects(store: Store, subject: string, property: string): Quad['object'][] {
  return store.getObjects(namedNode(subject), namedNode(property), null);
}

const iris = (store: Store, subject: string, property: string): string[] =>
  objects(store, subject, property)
    .map((object) => object.value)
    .sort();

const labels = (store: Store, subject: string, property: string): string[] =>
  objects(store, subject, property)
    .map((object) => `${object.value}@${(object as { language?: string }).language ?? ''}`)
    .sort();

describe('the SKOS exporter', () => {
  it('writes the glossaries, topics and terms of the model', async () => {
    const result = skos.export(await loadConstructs());
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['glossary.ttl']);
    await expectGolden('skos', result);
  });

  it('writes Turtle that N3.js reads back, with every term, label and relation', async () => {
    const model = await loadConstructs();
    const normalized = model.normalized as Json;
    const store = parse(skos.export(model).files[0]!.content);
    const base = 'https://glossary.example.com/';
    const iri = (id: string): string =>
      (normalized['terms'][id]?.formats?.skos?.iri as string | undefined) ?? `${base}${id}`;
    for (const [id, glossary] of Object.entries(normalized['glossaries'] as Json)) {
      expect(iris(store, iri(id), RDF_TYPE)).toEqual([`${SKOS}ConceptScheme`]);
      expect(labels(store, iri(id), `${SKOS}prefLabel`)).toEqual([`${glossary['name']}@en`]);
    }
    for (const [id, topic] of Object.entries(normalized['topics'] as Json)) {
      expect(iris(store, iri(id), RDF_TYPE)).toEqual([`${SKOS}Collection`]);
      const members = Object.entries({ ...normalized['terms'], ...normalized['topics'] } as Json)
        .filter(([, item]) => item['topics']?.includes(id) || item['parent'] === id)
        .map(([member]) => iri(member));
      expect(iris(store, iri(id), `${SKOS}member`)).toEqual(members.sort());
      expect(iris(store, iri(id), `${SKOS}inScheme`)).toEqual([iri(topic['glossary'])]);
    }
    for (const [id, term] of Object.entries(normalized['terms'] as Json)) {
      const subject = iri(id);
      expect(iris(store, subject, RDF_TYPE)).toEqual([`${SKOS}Concept`]);
      const language = term['language'] ?? 'en';
      const preferred = [`${term['name']}@${language}`];
      if (term['title'] !== undefined) preferred.push(`${term['title']}@en`);
      expect(labels(store, subject, `${SKOS}prefLabel`)).toEqual(preferred.sort());
      const tags = objects(store, subject, `${SKOS}prefLabel`).map(
        (label) => (label as { language?: string }).language,
      );
      expect(new Set(tags).size, 'one preferred label for each language').toBe(tags.length);
      const named = (member: string): string[] =>
        ((term[member] ?? []) as string[]).map(iri).sort();
      expect(iris(store, subject, `${SKOS}broader`)).toEqual(named('broader'));
      expect(iris(store, subject, `${SKOS}related`)).toEqual(named('related'));
      expect(iris(store, subject, `${OECM_VOCABULARY}part`)).toEqual(named('parts'));
      expect(iris(store, subject, `${OECM_VOCABULARY}validValue`)).toEqual(named('validValues'));
      expect(iris(store, subject, `${OECM_VOCABULARY}antonym`)).toEqual(named('antonyms'));
      expect(iris(store, subject, 'http://purl.org/dc/terms/isReplacedBy')).toEqual(
        named('replacedBy'),
      );
      const narrower = Object.entries(normalized['terms'] as Json)
        .filter(([, other]) => other['broader']?.includes(id))
        .map(([other]) => iri(other));
      expect(iris(store, subject, `${SKOS}narrower`)).toEqual(narrower.sort());
      for (const related of iris(store, subject, `${SKOS}related`)) {
        expect(iris(store, subject, `${SKOS}broader`)).not.toContain(related);
      }
      expect(iris(store, subject, `${SKOS}inScheme`)).toEqual(
        term['glossary'] === undefined ? [] : [iri(term['glossary'])],
      );
      const definition = term['definition'] === undefined ? [] : [`${term['definition']}@en`];
      expect(labels(store, subject, `${SKOS}definition`)).toEqual(definition);
      const aliases = [
        ...(term['aliases'] ?? []),
        ...(term['abbreviation'] ? [term['abbreviation']] : []),
      ];
      expect(labels(store, subject, `${SKOS}altLabel`)).toEqual(
        aliases.map((alias: string) => `${alias}@${language}`).sort(),
      );
      for (const match of term['matches'] ?? []) {
        const kind = MATCHES[String(match['kind'] ?? 'exact')];
        expect(iris(store, subject, `${SKOS}${kind}`)).toContain(match['uri']);
      }
      for (const target of term['about'] ?? []) {
        expect(iris(store, `${base}${target}`, 'http://purl.org/dc/terms/subject')).toContain(
          subject,
        );
      }
    }
    const wallet = iri('wallet');
    expect(labels(store, wallet, `${SKOS}scopeNote`)).toEqual(['Not a payment card.@en']);
    expect(objects(store, wallet, `${OECM_VOCABULARY}properties`)[0]?.value).toBe(
      '{"confidential":false,"weight":2}',
    );
    expect(objects(store, iri('debt'), 'http://www.w3.org/2002/07/owl#deprecated')[0]?.value).toBe(
      'true',
    );
  });

  it('writes the same bytes each time', async () => {
    const model = await loadConstructs();
    expect(skos.export(model)).toEqual(skos.export(model));
  });

  it('writes no file for a model without glossaries, topics or terms', async () => {
    expect(skos.export(await loadExample()).files).toEqual([]);
  });

  it('names terms by URN without a base, and reports blocks it has no place for', async () => {
    const result = skos.export(
      await modelOf(`terms:
  a: { name: 'A "quoted" term', formats: { skos: { base: 'https://example.com/' } } }
`),
    );
    expect(messages(result)).toEqual([
      'export-ignored-member: SKOS has no place for "base" of a term; it is left out',
    ]);
    const store = parse(result.files[0]!.content);
    expect(labels(store, 'urn:oecm:a', `${SKOS}prefLabel`)).toEqual(['A "quoted" term@en']);
  });
});
