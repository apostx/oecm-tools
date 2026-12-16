import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { DataFactory, Parser, Store, type Quad } from 'n3';
import { describe, expect, it } from 'vitest';
import { skos } from '../src/index.ts';
import { OECM_VOCABULARY } from '../src/skos.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const SKOSXL = 'http://www.w3.org/2008/05/skos-xl#';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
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

/** The preferred labels of an entity: its name, its title, and the names of its translations. */
function preferred(entity: Json, name: string): string[] {
  const found = [`${name}@${entity['language'] ?? 'en'}`];
  if (entity['title'] !== undefined) found.push(`${entity['title']}@en`);
  for (const translation of entity['translations'] ?? []) {
    if (translation['name'] !== undefined) {
      found.push(`${translation['name']}@${translation['language']}`);
    }
  }
  return found.sort();
}

/** The texts of a member of an entity and of its translations, with their language. */
function inLanguages(entity: Json, member: string): string[] {
  const of = (from: Json, language: string): string[] =>
    [from[member] ?? []].flat().map((item: string) => `${item}@${language}`);
  return [
    ...of(entity, 'en'),
    ...(entity['translations'] ?? []).flatMap((translation: Json) =>
      of(translation, translation['language']),
    ),
  ].sort();
}

/** The items of an RDF list, in order. */
function listItems(store: Store, head: Quad['object']): string[] {
  const items: string[] = [];
  let node = head;
  while (node.value !== `${RDF}nil`) {
    items.push(store.getObjects(node, namedNode(`${RDF}first`), null)[0]!.value);
    node = store.getObjects(node, namedNode(`${RDF}rest`), null)[0]!;
  }
  return items;
}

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
      expect(labels(store, iri(id), `${SKOS}prefLabel`)).toEqual(
        preferred(glossary, glossary['name']),
      );
      expect(labels(store, iri(id), `${SKOS}note`)).toEqual(inLanguages(glossary, 'notes'));
    }
    for (const [id, topic] of Object.entries(normalized['topics'] as Json)) {
      const ordered = topic['memberOrder'] !== undefined;
      expect(iris(store, iri(id), RDF_TYPE)).toEqual([
        `${SKOS}${ordered ? 'OrderedCollection' : 'Collection'}`,
      ]);
      const [list] = objects(store, iri(id), `${SKOS}memberList`);
      expect(list === undefined ? undefined : listItems(store, list)).toEqual(
        topic['memberOrder']?.map(iri),
      );
      expect(labels(store, iri(id), `${SKOS}prefLabel`)).toEqual(preferred(topic, topic['name']));
      expect(labels(store, iri(id), `${SKOS}note`)).toEqual(inLanguages(topic, 'notes'));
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
      expect(labels(store, subject, `${SKOS}prefLabel`)).toEqual(preferred(term, term['name']));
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
      for (const [member, property] of Object.entries({
        definition: 'definition',
        usage: 'scopeNote',
        history: 'historyNote',
        editorialNote: 'editorialNote',
        examples: 'example',
        notes: 'note',
      })) {
        expect(labels(store, subject, `${SKOS}${property}`), member).toEqual(
          inLanguages(term, member),
        );
      }
      const names = (from: Json, tag: string, ...members: string[]): string[] =>
        members.flatMap((member) => [from[member] ?? []].flat().map((item) => `${item}@${tag}`));
      const translated = (...members: string[]): string[] =>
        (term['translations'] ?? []).flatMap((translation: Json) =>
          names(translation, translation['language'], ...members),
        );
      expect(labels(store, subject, `${SKOS}altLabel`)).toEqual(
        [
          ...names(term, language, 'aliases', 'abbreviation'),
          ...translated('aliases', 'abbreviation'),
        ].sort(),
      );
      expect(labels(store, subject, `${SKOS}hiddenLabel`)).toEqual(
        [...names(term, language, 'hiddenLabels'), ...translated('hiddenLabels')].sort(),
      );
      const given = (term['formats']?.skos?.labels ?? []) as Json[];
      for (const kind of ['pref', 'alt', 'hidden']) {
        const forms = objects(store, subject, `${SKOSXL}${kind}Label`).flatMap((label) =>
          store
            .getObjects(label, namedNode(`${SKOSXL}literalForm`), null)
            .map((form) => `${form.value}@${(form as { language?: string }).language}`),
        );
        const expected = given
          .filter((label) => label['kind'] === kind)
          .map((label) => `${label['form']}@${label['language'] ?? language}`);
        expect(forms.sort(), `${id} ${kind}`).toEqual(expected.sort());
        for (const form of forms) {
          expect(labels(store, subject, `${SKOS}${kind}Label`), 'SKOS-XL S55-S57').toContain(form);
        }
      }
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
    const eur = 'https://currencies.example.com/EUR';
    const [code] = objects(store, eur, `${SKOSXL}altLabel`);
    expect(iris(store, code!.value, `${SKOSXL}labelRelation`)).toEqual([`${eur}/name`]);
    expect(iris(store, code!.value, 'https://vocabulary.example.com/abbreviationOf')).toEqual([
      `${eur}/name`,
    ]);
    expect(labels(store, code!.value, `${SKOS}note`)).toEqual(['The code of ISO 4217.@en']);
    expect(objects(store, wallet, `${OECM_VOCABULARY}properties`)[0]?.value).toBe(
      '{"confidential":false,"weight":2}',
    );
    expect(objects(store, iri('debt'), 'http://www.w3.org/2002/07/owl#deprecated')[0]?.value).toBe(
      'true',
    );
  });

  it('leaves out SKOS-XL labels that are not labels of the entity', async () => {
    const result = skos.export(
      await modelOf(
        `terms:
  a:
    name: A
    aliases: [Alpha]
    formats:
      skos:
        labels:
          - { kind: alt, form: Alpha }
          - { kind: pref, form: Alpha }
          - { kind: hidden, form: A }
          - { kind: alt, form: Alpha, language: de }
domains:
  d: { formats: { skos: { labels: [{ kind: pref, form: D }] } } }
`,
        '1.1',
      ),
    );
    expect(messages(result)).toEqual([
      'export-ignored-member: SKOS has no place for "labels" of a domain; it is left out',
      'export-left-out: SKOS-XL label "Alpha" is not a preferred label of the entity in "en"; it is left out',
      'export-left-out: SKOS-XL label "A" is not a hidden label of the entity in "en"; it is left out',
      'export-left-out: SKOS-XL label "Alpha" is not an alternative label of the entity in "de"; it is left out',
    ]);
    const store = parse(result.files[0]!.content);
    expect(iris(store, 'urn:oecm:a', `${SKOSXL}altLabel`)).toEqual(['urn:oecm:a/label/1']);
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
