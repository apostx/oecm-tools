// SKOS: one Turtle file with the glossaries, topics and terms of the model as concept schemes,
// collections and concepts. What SKOS has no property for is written with the properties of the
// OECM vocabulary, so that nothing is lost. spec/formats/skos.md has the coverage matrix.

import { MODEL_RECORD_MEMBERS } from '@oecm/core';
import type { Exporter } from './index.ts';
import { compare, list, record, text, texts, View, type Json } from './view.ts';

/** The namespace of the OECM vocabulary: properties for what SKOS has none for. */
export const OECM_VOCABULARY = 'https://apostx.github.io/open-enterprise-context-model/vocab/0.1/';

const PREFIXES: ReadonlyArray<[string, string]> = [
  ['dct', 'http://purl.org/dc/terms/'],
  ['oecm', OECM_VOCABULARY],
  ['owl', 'http://www.w3.org/2002/07/owl#'],
  ['rdf', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'],
  ['rdfs', 'http://www.w3.org/2000/01/rdf-schema#'],
  ['skos', 'http://www.w3.org/2004/02/skos/core#'],
  ['xsd', 'http://www.w3.org/2001/XMLSchema#'],
];

const MATCHES: Readonly<Record<string, string>> = {
  exact: 'skos:exactMatch',
  close: 'skos:closeMatch',
  broader: 'skos:broadMatch',
  narrower: 'skos:narrowMatch',
  related: 'skos:relatedMatch',
};

/** Members that are written in their own place, or not at all. */
const HANDLED = new Set([...MODEL_RECORD_MEMBERS, 'formats', 'language', 'name', 'title']);

/** The members of each entity type that name other entities, with the property for each. */
const LINKS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  glossary: { owner: 'oecm:owner', domain: 'oecm:domain', reviewers: 'oecm:reviewer' },
  topic: {},
  term: {
    owner: 'oecm:owner',
    reviewers: 'oecm:reviewer',
    broader: 'skos:broader',
    related: 'skos:related',
    parts: 'oecm:part',
    validValues: 'oecm:validValue',
    antonyms: 'oecm:antonym',
    replacedBy: 'dct:isReplacedBy',
  },
};

/** Text members, in English as every text of a model, with the property for each. */
const TEXTS: Readonly<Record<string, string>> = {
  summary: 'dct:abstract',
  description: 'dct:description',
  definition: 'skos:definition',
  usage: 'skos:scopeNote',
  history: 'skos:historyNote',
  editorialNote: 'skos:editorialNote',
};

/** Lists of names, in the language of the names of the entity, with the property for each. */
const NAME_LISTS: Readonly<Record<string, string>> = {
  aliases: 'skos:altLabel',
  hiddenLabels: 'skos:hiddenLabel',
};

export const skos: Exporter = {
  id: 'skos',
  name: 'SKOS',
  target: 'SKOS (W3C Recommendation 2009) in RDF 1.1 Turtle',
  export(result) {
    const view = new View(result);
    view.checkBlocks('skos', 'SKOS', (type) => (type === undefined ? ['base'] : ['iri']));
    const writer = new SkosWriter(view);
    const content = writer.write();
    return {
      files: content === undefined ? [] : [{ path: 'glossary.ttl', content }],
      diagnostics: view.diagnostics,
    };
  },
};

type Statements = Map<string, string[]>;

class SkosWriter {
  readonly #view: View;
  readonly #base: string;
  /** Statements by subject, written as an IRI in Turtle. */
  readonly #subjects = new Map<string, Statements>();

  constructor(view: View) {
    this.#view = view;
    this.#base = text(view.block(undefined, 'skos')['base']) ?? 'urn:oecm:';
  }

  write(): string | undefined {
    const view = this.#view;
    const glossaries = view.all('glossaries');
    const topics = view.all('topics');
    const terms = view.all('terms');
    if (glossaries.length + topics.length + terms.length === 0) return undefined;
    for (const [id, glossary] of glossaries) {
      this.#add(id, 'a', 'skos:ConceptScheme');
      this.#common(id, glossary, 'glossary');
    }
    for (const [id, topic] of topics) {
      this.#add(id, 'a', 'skos:Collection');
      this.#common(id, topic, 'topic');
      const parent = text(topic['parent']);
      if (parent !== undefined) this.#add(parent, 'skos:member', this.#iri(id));
      const glossary = text(topic['glossary']);
      if (glossary !== undefined) this.#add(id, 'skos:inScheme', this.#iri(glossary));
    }
    for (const [id, term] of terms) {
      this.#add(id, 'a', 'skos:Concept');
      this.#common(id, term, 'term');
      for (const broader of references(term['broader'])) {
        this.#add(broader, 'skos:narrower', this.#iri(id));
      }
    }
    const prefixes = PREFIXES.map(([prefix, iri]) => `@prefix ${prefix}: ${iriRef(iri)} .`);
    const blocks = [...this.#subjects.keys()]
      .sort(compare)
      .map((iri) => subject(iri, this.#subjects.get(iri)!));
    return `${prefixes.join('\n')}\n\n${blocks.join('\n\n')}\n`;
  }

  /** The members that every glossary, topic and term has, and the members of the OECM vocabulary. */
  #common(id: string, entity: Json, type: string): void {
    const language = this.#language(id);
    this.#add(id, 'skos:prefLabel', literal(this.#view.name(id), language));
    const title = text(entity['title']);
    if (title !== undefined) {
      const english = /^en(-|$)/i.test(language);
      this.#add(id, english ? 'oecm:title' : 'skos:prefLabel', literal(title, 'en'));
    }
    const links = LINKS[type] ?? {};
    for (const [member, value] of Object.entries(entity)) {
      if (HANDLED.has(member)) continue;
      const property = links[member];
      if (property !== undefined) {
        for (const target of references(value)) this.#link(id, property, target);
      } else if (TEXTS[member] !== undefined) {
        this.#add(id, TEXTS[member], literal(String(value), 'en'));
      } else if (NAME_LISTS[member] !== undefined) {
        for (const item of texts(value)) this.#add(id, NAME_LISTS[member], literal(item, language));
      } else if (member === 'examples') {
        for (const item of texts(value)) this.#add(id, 'skos:example', literal(item, 'en'));
      } else if (!this.#special(id, entity, type, member, value)) {
        this.#add(id, vocabulary(member), data(value));
      }
    }
  }

  /** Writes the members that need more than one statement; returns whether `member` is one. */
  #special(id: string, entity: Json, type: string, member: string, value: unknown): boolean {
    const language = this.#language(id);
    switch (member) {
      case 'tags':
        for (const tag of texts(value)) this.#add(id, 'oecm:tag', literal(tag));
        return true;
      case 'links':
        for (const link of list(value)) {
          const url = text(link['url']);
          if (url === undefined) continue;
          this.#add(id, 'rdfs:seeAlso', iriRef(url));
          const title = text(link['title']);
          if (title !== undefined) this.#statement(iriRef(url), 'dct:title', literal(title));
          const kind = text(link['type']);
          if (kind !== undefined) this.#statement(iriRef(url), 'dct:type', literal(kind));
        }
        return true;
      case 'environments':
        for (const target of references(value)) this.#link(id, 'oecm:environment', target);
        return true;
      case 'exceptEnvironments':
        for (const target of references(value)) this.#link(id, 'oecm:exceptEnvironment', target);
        return true;
      case 'glossary':
        if (type === 'term') this.#inGlossary(id, entity, String(value));
        return type !== 'glossary';
      case 'parent':
        return type === 'topic';
      case 'topics':
        if (type !== 'term') return false;
        for (const topic of references(value)) this.#add(topic, 'skos:member', this.#iri(id));
        return true;
      case 'abbreviation':
        this.#add(id, 'skos:altLabel', literal(String(value), language));
        this.#add(id, 'oecm:abbreviation', literal(String(value), language));
        return true;
      case 'notation':
        this.#add(id, 'skos:notation', literal(String(value)));
        return true;
      case 'status':
        this.#add(id, 'oecm:status', literal(String(value)));
        if (value === 'deprecated') this.#add(id, 'owl:deprecated', '"true"^^xsd:boolean');
        return true;
      case 'matches':
        for (const match of list(value)) this.#match(id, match);
        return true;
      case 'about':
        for (const target of references(value)) {
          this.#label(target);
          this.#add(target, 'dct:subject', this.#iri(id));
        }
        return true;
      default:
        return false;
    }
  }

  #match(id: string, match: Json): void {
    const uri = text(match['uri']);
    if (uri === undefined) return;
    const target = iriRef(uri);
    this.#add(id, MATCHES[text(match['kind']) ?? 'exact'] ?? 'skos:exactMatch', target);
    const name = text(match['vocabulary']);
    if (name !== undefined) this.#statement(target, 'oecm:vocabulary', literal(name));
    for (const [key, value] of Object.entries(match)) {
      if (key.startsWith('x-')) this.#statement(target, vocabulary(key), data(value));
    }
  }

  /** A term in its glossary, as a top concept unless a broader term is in the same glossary. */
  #inGlossary(id: string, term: Json, glossary: string): void {
    this.#add(id, 'skos:inScheme', this.#iri(glossary));
    const inside = references(term['broader']).some(
      (broader) => text(this.#view.get(broader)?.['glossary']) === glossary,
    );
    if (inside) return;
    this.#add(id, 'skos:topConceptOf', this.#iri(glossary));
    this.#add(glossary, 'skos:hasTopConcept', this.#iri(id));
  }

  #link(id: string, property: string, target: string): void {
    this.#label(target);
    this.#add(id, property, this.#iri(target));
  }

  /** Gives an entity that is not a glossary, topic or term a label and its entity type. */
  #label(id: string): void {
    const type = this.#view.type(id);
    if (type === 'glossary' || type === 'topic' || type === 'term') return;
    this.#add(id, 'rdfs:label', literal(this.#view.name(id), this.#language(id)));
    this.#add(id, 'oecm:entityType', literal(type ?? 'entity'));
  }

  #iri(id: string): string {
    return iriRef(text(this.#view.block(id, 'skos')['iri']) ?? `${this.#base}${id}`);
  }

  #language(id: string): string {
    return text(this.#view.get(id)?.['language']) ?? 'en';
  }

  #add(id: string, property: string, object: string): void {
    this.#statement(this.#iri(id), property, object);
  }

  #statement(subject: string, property: string, object: string): void {
    let statements = this.#subjects.get(subject);
    if (!statements) {
      statements = new Map();
      this.#subjects.set(subject, statements);
    }
    const objects = statements.get(property) ?? [];
    if (!objects.includes(object)) objects.push(object);
    statements.set(property, objects);
  }
}

/** The statements about a subject: the type first, then by property. */
function subject(iri: string, statements: Statements): string {
  const lines = [...statements]
    .sort(([a], [b]) => (a === 'a' ? -1 : b === 'a' ? 1 : compare(a, b)))
    .map(([property, objects]) => `  ${property} ${objects.join(', ')}`);
  return `${iri}\n${lines.join(' ;\n')} .`;
}

function references(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return texts(value);
}

/** An IRI in Turtle: the characters that an IRI reference cannot hold are percent-encoded. */
function iriRef(iri: string): string {
  return `<${iri.replace(/[\x00-\x20<>"{}|^`\\]/g, (char) => encodeURIComponent(char))}>`;
}

function literal(value: string, language?: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return language === undefined ? `"${escaped}"` : `"${escaped}"@${language}`;
}

/** The property of the OECM vocabulary for a member. */
function vocabulary(member: string): string {
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(member)
    ? `oecm:${member}`
    : iriRef(`${OECM_VOCABULARY}${encodeURIComponent(member)}`);
}

/** A value of the OECM vocabulary: a string, a typed boolean or number, or JSON. */
function data(value: unknown): string {
  if (typeof value === 'string') return literal(value);
  if (typeof value === 'boolean') return `"${value}"^^xsd:boolean`;
  if (typeof value === 'number') {
    return Number.isInteger(value) ? `"${value}"^^xsd:integer` : `"${value}"^^xsd:double`;
  }
  return `${literal(JSON.stringify(record(value) ?? value))}^^rdf:JSON`;
}
