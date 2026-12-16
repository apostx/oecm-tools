import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { DataFactory, Parser, Store, type Quad, type Term } from 'n3';
import { describe, expect, it } from 'vitest';
import { prov } from '../src/index.ts';
import { OECM_VOCABULARY } from '../src/turtle.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PROV = 'http://www.w3.org/ns/prov#';
const DQV = 'http://www.w3.org/ns/dqv#';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const DCT = 'http://purl.org/dc/terms/';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const OWL = 'http://www.w3.org/2002/07/owl#';
const { namedNode } = DataFactory;
const parsers = join(repository, 'packages/export/test/parsers/prov');

async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(join(repository, 'packages/export/test/fixtures/prov/oecm.yaml'));
  expect(result.diagnostics).toEqual([]);
  return result;
}

/** The triples that N3.js reads from a Turtle file; it throws on any syntax error. */
function parse(content: string): Store {
  return new Store(new Parser({ format: 'text/turtle' }).parse(content));
}

/** The classes and properties of PROV-O and DQV, from the vendored namespace documents. */
function vocabularies(): Store {
  const store = new Store();
  for (const file of ['prov-o.nq', 'dqv.nq']) {
    const content = readFileSync(join(parsers, file), 'utf8');
    store.addQuads(new Parser({ format: 'application/n-quads' }).parse(content));
  }
  return store;
}

/** A class and the classes it is a subclass of, transitively. */
function superclasses(vocabulary: Store, start: string): Set<string> {
  const found = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    for (const parent of vocabulary.getObjects(
      namedNode(queue.pop()!),
      RDFS + 'subClassOf',
      null,
    )) {
      if (parent.termType === 'NamedNode' && !found.has(parent.value)) {
        found.add(parent.value);
        queue.push(parent.value);
      }
    }
  }
  return found;
}

/** The named classes of a domain or range: the class, or the members of an owl:unionOf. */
function classesOf(vocabulary: Store, term: Term): string[] {
  if (term.termType === 'NamedNode') return [term.value];
  const [union] = vocabulary.getObjects(term, OWL + 'unionOf', null);
  const classes: string[] = [];
  for (let item = union; item && item.value !== RDF + 'nil';) {
    const [first] = vocabulary.getObjects(item, RDF + 'first', null);
    if (first) classes.push(first.value);
    [item] = vocabulary.getObjects(item, RDF + 'rest', null);
  }
  return classes;
}

/**
 * The problems of the PROV-O and DQV statements of a file: terms that the vocabularies do not
 * define, classes used as properties or the other way round, and subjects and objects outside the
 * domain or range of their property.
 */
function problems(store: Store): string[] {
  const vocabulary = vocabularies();
  const isA = (term: string, kind: string) =>
    vocabulary.getObjects(namedNode(term), RDF + 'type', null).some((t) => t.value === kind);
  const ours = (term: string) => term.startsWith(PROV) || term.startsWith(DQV);
  const typesOf = (term: Term) => {
    const types = new Set<string>();
    for (const type of store.getObjects(term, RDF + 'type', null)) {
      for (const parent of superclasses(vocabulary, type.value)) types.add(parent);
    }
    return types;
  };
  const within = (term: Term, allowed: string[]): boolean => {
    if (term.termType === 'Literal') {
      const datatype = (term as Quad['object'] & { datatype: Term }).datatype.value;
      const literalTypes = allowed.filter(
        (type) => type.startsWith(XSD) || type === RDFS + 'Literal',
      );
      return (
        literalTypes.length === 0 ||
        literalTypes.some((type) => type === datatype || type === RDFS + 'Literal')
      );
    }
    const types = typesOf(term);
    // Resources without a type in the file, such as locations given only by their IRI, are not
    // checked, and neither are ranges of literals.
    if (types.size === 0) return true;
    return allowed.some((type) => types.has(type) || type.startsWith(XSD));
  };
  const found: string[] = [];
  for (const quad of store.getQuads(null, null, null, null)) {
    const property = quad.predicate.value;
    if (property === RDF + 'type') {
      if (ours(quad.object.value) && !isA(quad.object.value, OWL + 'Class')) {
        found.push(`${quad.object.value} is not a class`);
      }
      continue;
    }
    if (!ours(property)) continue;
    const kinds = [OWL + 'ObjectProperty', OWL + 'DatatypeProperty', RDF + 'Property'];
    if (!kinds.some((kind) => isA(property, kind))) {
      found.push(`${property} is not a property`);
      continue;
    }
    for (const domain of vocabulary.getObjects(namedNode(property), RDFS + 'domain', null)) {
      if (!within(quad.subject, classesOf(vocabulary, domain))) {
        found.push(`the subject of ${property} is outside its domain`);
      }
    }
    for (const range of vocabulary.getObjects(namedNode(property), RDFS + 'range', null)) {
      if (!within(quad.object, classesOf(vocabulary, range))) {
        found.push(`the object of ${property} is outside its range`);
      }
    }
  }
  return [...new Set(found)].sort();
}

/** A value of the file, back as JSON: typed literals as their type, rdf:JSON parsed. */
function valueOf(term: Term): unknown {
  if (term.termType !== 'Literal') return term.value;
  const datatype = (term as Term & { datatype: Term }).datatype.value;
  if (datatype === RDF + 'JSON') return JSON.parse(term.value);
  if (datatype === XSD + 'boolean') return term.value === 'true';
  if (datatype === XSD + 'integer' || datatype === XSD + 'double') return Number(term.value);
  return term.value;
}

/**
 * The knowledge of a file, read back into the members of the model: for each entity of the
 * model, by its IRI, the members that the exporter writes.
 */
class Reader {
  readonly #store: Store;
  readonly #ids: Map<string, string>;

  constructor(store: Store, ids: Map<string, string>) {
    this.#store = store;
    this.#ids = ids;
  }

  objects(subject: Term, property: string): Term[] {
    return this.#store.getObjects(subject, property, null);
  }

  one(subject: Term, property: string): Term | undefined {
    const objects = this.objects(subject, property);
    expect(objects.length).toBeLessThanOrEqual(1);
    return objects[0];
  }

  id(term: Term): string | undefined {
    return term.termType === 'NamedNode' ? this.#ids.get(term.value) : undefined;
  }

  /** The members of the OECM vocabulary that no other row reads, such as extensions. */
  extensions(subject: Term, skip: readonly string[]): Json {
    const found: Json = {};
    for (const quad of this.#store.getQuads(subject, null, null, null)) {
      const property = quad.predicate.value;
      if (!property.startsWith(OECM_VOCABULARY)) continue;
      const member = decodeURIComponent(property.slice(OECM_VOCABULARY.length));
      if (skip.includes(member)) continue;
      found[member] = valueOf(quad.object);
    }
    return found;
  }

  citations(subject: Term): Json[] {
    return this.objects(subject, PROV + 'qualifiedDerivation').map((derivation) => {
      const citation: Json = {};
      const source = this.one(derivation, PROV + 'entity')!;
      if (source.termType === 'NamedNode') {
        citation['source'] = this.id(source);
        expect(this.objects(subject, PROV + 'wasDerivedFrom').map((t) => t.value)).toContain(
          source.value,
        );
      }
      const basis = this.one(derivation, OECM_VOCABULARY + 'basis');
      if (basis) citation['basis'] = basis.value;
      const about = this.objects(derivation, OECM_VOCABULARY + 'about').map((t) => t.value);
      if (about.length > 0) citation['about'] = about.sort();
      const usage = this.one(derivation, PROV + 'hadUsage');
      if (usage) citation['capturedAt'] = this.one(usage, PROV + 'atTime')!.value;
      const note = this.one(derivation, RDFS + 'comment');
      if (note) citation['note'] = note.value;
      return { ...citation, ...this.extensions(derivation, ['basis', 'about']) };
    });
  }

  reliability(subject: Term): number | undefined {
    const measurement = this.one(subject, DQV + 'hasQualityMeasurement');
    if (!measurement) return undefined;
    expect(this.one(measurement, DQV + 'isMeasurementOf')!.value).toBe(
      OECM_VOCABULARY + 'reliability',
    );
    return Number(this.one(measurement, DQV + 'value')!.value);
  }

  /** The knowledge about an entity. */
  knowledge(subject: Term): Json {
    const entity: Json = {};
    const citations = this.citations(subject);
    if (citations.length > 0) entity['citations'] = citations;
    const alternatives = this.objects(subject, OECM_VOCABULARY + 'alternative').map((claim) => {
      const alternative: Json = { member: this.one(claim, OECM_VOCABULARY + 'member')!.value };
      const value = this.one(claim, PROV + 'value');
      if (value) alternative['value'] = valueOf(value);
      const rank = this.one(claim, OECM_VOCABULARY + 'rank');
      if (rank) alternative['rank'] = rank.value;
      const reliability = this.reliability(claim);
      if (reliability !== undefined) alternative['reliability'] = reliability;
      const note = this.one(claim, RDFS + 'comment');
      if (note) alternative['note'] = note.value;
      const claimCitations = this.citations(claim);
      if (claimCitations.length > 0) alternative['citations'] = claimCitations;
      return { ...alternative, ...this.extensions(claim, ['member', 'rank']) };
    });
    if (alternatives.length > 0) entity['alternatives'] = alternatives;
    const reliability = this.reliability(subject);
    if (reliability !== undefined) entity['reliability'] = reliability;
    const known = this.one(subject, OECM_VOCABULARY + 'coverage');
    if (known) {
      const coverage: Json = this.extensions(known, []);
      const note = this.one(known, RDFS + 'comment');
      if (note) coverage['note'] = note.value;
      entity['coverage'] = coverage;
    }
    const formerIds = this.objects(subject, OECM_VOCABULARY + 'formerId').map((t) => t.value);
    if (formerIds.length > 0) entity['formerIds'] = formerIds.sort();
    return entity;
  }
}

/** JSON with the members of objects sorted, to compare values that RDF does not order. */
function canonical(value: unknown): string {
  const sortKeys = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(sortKeys)
      : item !== null && typeof item === 'object'
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, sortKeys((item as Json)[key])]),
          )
        : item;
  return JSON.stringify(sortKeys(value));
}

/** A model member compared as a set: lists sorted, citations and alternatives by content. */
function sorted(entity: Json): Json {
  const json = canonical;
  const citations = (list: Json[] | undefined) =>
    list
      ?.map((citation) =>
        citation['about'] ? { ...citation, about: [...citation['about']].sort() } : citation,
      )
      .sort((a, b) => json(a).localeCompare(json(b)));
  const result: Json = { ...entity };
  if (result['citations']) result['citations'] = citations(result['citations']);
  if (result['alternatives']) {
    result['alternatives'] = result['alternatives']
      .map((alternative: Json) =>
        alternative['citations']
          ? { ...alternative, citations: citations(alternative['citations']) }
          : alternative,
      )
      .sort((a: Json, b: Json) => json(a).localeCompare(json(b)));
  }
  for (const member of ['formerIds', 'tags', 'aliases']) {
    if (result[member]) result[member] = [...result[member]].sort();
  }
  return result;
}

describe('the PROV-O exporter', () => {
  it('writes the knowledge about the model', async () => {
    const result = prov.export(await loadConstructs());
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['provenance.ttl']);
    await expectGolden('prov', result);
  });

  it('uses the terms of PROV-O and DQV as they are defined', async () => {
    const store = parse(prov.export(await loadConstructs()).files[0]!.content);
    expect(problems(store)).toEqual([]);
    // The check finds misuse: an entity as an agent, and an unknown term.
    const wrong = parse(`@prefix prov: <${PROV}> .
<urn:a> a prov:Entity . <urn:b> a prov:Activity ; prov:wasAttributedTo <urn:a> .
<urn:c> prov:wasAttributedBy <urn:a> .`);
    expect(problems(wrong)).toEqual([
      `${PROV}wasAttributedBy is not a property`,
      `the object of ${PROV}wasAttributedTo is outside its range`,
      `the subject of ${PROV}wasAttributedTo is outside its domain`,
    ]);
  });

  it('writes Turtle that N3.js reads back, with every source and all knowledge', async () => {
    const model = await loadConstructs();
    const normalized = model.normalized as Json;
    const store = parse(prov.export(model).files[0]!.content);
    const base = 'https://models.example.com/shop/';
    const iris = new Map<string, string>();
    for (const id of model.entities.keys()) iris.set(id, `${base}${id}`);
    iris.set('copy', 'https://docs.example.com/design.md#data');
    const iriOf = (id: string) => iris.get(id)!;
    const reader = new Reader(store, new Map([...iris].map(([id, iri]) => [iri, id])));
    for (const [id, { collection }] of model.entities) {
      const entity = normalized[collection][id];
      const subject = namedNode(iriOf(id));
      const expected: Json = {};
      for (const member of ['citations', 'alternatives', 'reliability', 'coverage', 'formerIds']) {
        if (entity[member] !== undefined) expected[member] = entity[member];
      }
      expect(sorted(reader.knowledge(subject)), id).toEqual(sorted(expected));
    }

    // Sources: every member, from its property.
    for (const [id, source] of Object.entries(normalized['sources'] as Json)) {
      const subject = namedNode(iriOf(id));
      const read: Json = { kind: reader.one(subject, OECM_VOCABULARY + 'kind')?.value };
      const name = reader.one(subject, RDFS + 'label')!;
      expect(name.value).toBe(source['name'] ?? id.split('/').pop());
      expect((name as Term & { language: string }).language).toBe(source['language'] ?? 'en');
      if (source['name']) read['name'] = name.value;
      const texts: Record<string, string> = {
        title: DCT + 'title',
        summary: DCT + 'abstract',
        description: DCT + 'description',
      };
      for (const [member, property] of Object.entries(texts)) {
        const value = reader.one(subject, property);
        if (value) read[member] = value.value;
      }
      const url = reader.one(subject, PROV + 'atLocation');
      if (url) {
        read['url'] = url.value;
        expect(reader.objects(url, RDF + 'type').map((t) => t.value)).toEqual([PROV + 'Location']);
      }
      const links: Record<string, string> = {
        repository: OECM_VOCABULARY + 'repository',
        document: OECM_VOCABULARY + 'document',
        author: PROV + 'wasAttributedTo',
        derivedFrom: PROV + 'wasDerivedFrom',
      };
      for (const [member, property] of Object.entries(links)) {
        const targets = reader.objects(subject, property).map((t) => reader.id(t));
        if (member === 'derivedFrom') {
          // Citations of the source are derivations too.
          const cited = (source['citations'] ?? []).map((c: Json) => c['source']);
          const own = targets.filter((target) => !cited.includes(target));
          if (own.length > 0) read[member] = own[0];
        } else if (targets.length > 0) read[member] = targets[0];
      }
      const author = reader.one(subject, PROV + 'wasAttributedTo');
      if (author) {
        const type = model.entities.get(reader.id(author)!)!.type;
        expect(reader.objects(author, RDF + 'type').map((t) => t.value)).toEqual([
          type === 'person' ? PROV + 'Person' : PROV + 'Organization',
        ]);
      }
      const tags = reader.objects(subject, OECM_VOCABULARY + 'tag').map((t) => t.value);
      if (tags.length > 0) read['tags'] = tags;
      const aliases = reader.objects(subject, OECM_VOCABULARY + 'alias').map((t) => t.value);
      if (aliases.length > 0) read['aliases'] = aliases;
      const seeAlso = reader.objects(subject, RDFS + 'seeAlso').map((link) => ({
        url: link.value,
        title: reader.one(link, DCT + 'title')?.value,
        type: reader.one(link, DCT + 'type')?.value,
      }));
      if (seeAlso.length > 0) read['links'] = seeAlso;
      Object.assign(
        read,
        reader.extensions(subject, [
          'kind',
          'entityType',
          'repository',
          'document',
          'tag',
          'alias',
        ]),
      );
      const expected: Json = { ...source };
      for (const member of ['citations', 'alternatives', 'reliability', 'coverage', 'formerIds']) {
        delete expected[member];
      }
      delete expected['formats'];
      delete expected['language'];
      expect(sorted(read), id).toEqual(sorted(expected));
    }

    // The models: what they say about how they were made.
    const readModel = (subject: Term): Json => {
      const read: Json = {};
      const id = reader.one(subject, DCT + 'identifier');
      if (id) read['id'] = id.value;
      const name = reader.one(subject, RDFS + 'label');
      if (name) read['name'] = name.value;
      const revision = reader.one(subject, OECM_VOCABULARY + 'revision');
      if (revision) read['revision'] = revision.value;
      const generatedAt =
        reader.one(subject, PROV + 'generatedAtTime') ??
        reader.one(subject, OECM_VOCABULARY + 'generatedAt');
      if (generatedAt) read['generatedAt'] = generatedAt.value;
      const agent = reader.one(subject, PROV + 'wasAttributedTo');
      if (agent) {
        expect(reader.objects(agent, RDF + 'type').map((t) => t.value)).toEqual([
          PROV + 'SoftwareAgent',
        ]);
        read['generator'] = {
          name: reader.one(agent, RDFS + 'label')!.value,
          ...reader.extensions(agent, []),
        };
      }
      const rules = reader.one(subject, OECM_VOCABULARY + 'reliabilityRules');
      if (rules) read['reliabilityRules'] = valueOf(rules);
      return read;
    };
    const pick = (model: Json): Json =>
      Object.fromEntries(
        ['id', 'name', 'revision', 'generatedAt', 'generator', 'reliabilityRules']
          .filter((key) => model[key] !== undefined)
          .map((key) => [key, model[key]]),
      );
    const rootSubject = namedNode(`${base}_model/shop-model`);
    expect(readModel(rootSubject)).toEqual(pick(normalized));
    const byJson = (list: Json[]) => list.map(canonical).sort();
    const parts = reader.objects(rootSubject, DCT + 'hasPart').map(readModel);
    expect(byJson(parts)).toEqual(byJson((normalized['nestedModels'] as Json[]).map(pick)));
  });

  it('writes nothing for a model without knowledge about it', async () => {
    const result = prov.export(await loadExample());
    expect(messages(result)).toEqual([]);
    expect(result.files).toEqual([]);
    const empty = prov.export(await modelOf('systems:\n  s: { name: S }\n'));
    expect(empty.files).toEqual([]);
  });

  it('writes a citation without a source as a derivation from an unknown entity', async () => {
    const result = prov.export(
      await modelOf(`systems:
  s: { name: S, citations: [{ basis: inferred, capturedAt: '2026-01-02' }] }
`),
    );
    const store = parse(result.files[0]!.content);
    expect(problems(store)).toEqual([]);
    const reader = new Reader(store, new Map([['urn:oecm:s', 's']]));
    expect(reader.knowledge(namedNode('urn:oecm:s'))).toEqual({
      citations: [{ basis: 'inferred', capturedAt: '2026-01-02' }],
    });
    expect(result.files[0]!.content).toContain('oecm:capturedAt "2026-01-02"^^xsd:date');
    expect(reader.objects(namedNode('urn:oecm:s'), PROV + 'wasDerivedFrom')).toEqual([]);
  });
});
