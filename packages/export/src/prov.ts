// PROV-O: one Turtle file with the knowledge about the model: its sources, the citations of the
// entities, the values that sources disagree on, reliabilities, coverage, former identifiers, and
// what the models say about how they were made. What PROV-O has no property for is written with
// the Data Quality Vocabulary or the OECM vocabulary. spec/formats/prov.md has the coverage matrix.

import { MODEL_RECORD_MEMBERS } from '@oecm/core';
import type { Exporter } from './index.ts';
import {
  data,
  dateTime,
  Graph,
  iriRef,
  literal,
  Node,
  OECM_VOCABULARY,
  vocabulary,
} from './turtle.ts';
import { list, record, text, texts, View, type Json } from './view.ts';

const PREFIXES: ReadonlyArray<[string, string]> = [
  ['dct', 'http://purl.org/dc/terms/'],
  ['dqv', 'http://www.w3.org/ns/dqv#'],
  ['oecm', OECM_VOCABULARY],
  ['prov', 'http://www.w3.org/ns/prov#'],
  ['rdf', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'],
  ['rdfs', 'http://www.w3.org/2000/01/rdf-schema#'],
  ['xsd', 'http://www.w3.org/2001/XMLSchema#'],
];

/** What a model says about how it was made. */
const MODEL_RECORD = ['id', 'revision', 'generatedAt', 'generator', 'reliabilityRules'];

/** Members of sources that are written in their own place, or not at all. */
const HANDLED = new Set([...MODEL_RECORD_MEMBERS, 'formats', 'language', 'name']);

/** Text members of sources, in English as every text of a model, with the property for each. */
const TEXTS: Readonly<Record<string, string>> = {
  title: 'dct:title',
  summary: 'dct:abstract',
  description: 'dct:description',
};

/** Members of sources that name other entities, with the property for each. */
const LINKS: Readonly<Record<string, string>> = {
  repository: 'oecm:repository',
  document: 'oecm:document',
  author: 'prov:wasAttributedTo',
  derivedFrom: 'prov:wasDerivedFrom',
  environments: 'oecm:environment',
  exceptEnvironments: 'oecm:exceptEnvironment',
};

/** The classes of PROV-O for the entity types that can be agents. */
const AGENTS: Readonly<Record<string, string>> = {
  person: 'prov:Person',
  group: 'prov:Organization',
};

export const prov: Exporter = {
  id: 'prov',
  name: 'PROV-O',
  target: 'W3C PROV-O (Recommendation 2013) in RDF 1.1 Turtle',
  export(result) {
    const view = new View(result);
    view.checkBlocks('prov', 'PROV-O', (type) => (type === undefined ? ['base'] : ['iri']));
    const content = new ProvWriter(view).write();
    return {
      files: content === undefined ? [] : [{ path: 'provenance.ttl', content }],
      diagnostics: view.diagnostics,
    };
  },
};

class ProvWriter {
  readonly #view: View;
  readonly #base: string;
  readonly #graph = new Graph();

  constructor(view: View) {
    this.#view = view;
    this.#base = text(view.block(undefined, 'prov')['base']) ?? 'urn:oecm:';
  }

  write(): string | undefined {
    const view = this.#view;
    const root = view.normalized;
    const nested = list(root['nestedModels']);
    const ids = view.ids().filter((id) => {
      const entity = view.get(id);
      if (entity === undefined) return false;
      return view.type(id) === 'source' || MODEL_RECORD_MEMBERS.some((member) => member in entity);
    });
    const recorded = [root, ...nested].some((model) => MODEL_RECORD.some((key) => key in model));
    if (ids.length === 0 && !recorded) return undefined;
    const model = this.#graph.node(this.#modelIri(root));
    this.#model(model, root);
    for (const item of nested) {
      const id = text(item['id']);
      const part = id === undefined ? new Node() : this.#graph.node(this.#modelIri(item));
      this.#model(part, item);
      model.add('dct:hasPart', id === undefined ? part : this.#modelIri(item));
    }
    for (const id of ids) {
      const node = this.#entity(id);
      const entity = view.get(id)!;
      if (view.type(id) === 'source') this.#source(id, node, entity);
      this.#knowledge(node, entity);
    }
    return this.#graph.write(PREFIXES);
  }

  /** A model: its names, and what it says about how it was made. */
  #model(node: Node, model: Json): void {
    node.add('a', 'prov:Entity').add('oecm:entityType', literal('model'));
    const id = text(model['id']);
    if (id !== undefined) node.add('dct:identifier', literal(id));
    const name = text(model['name']);
    const language = text(model['language']) ?? 'en';
    if (name !== undefined) node.add('rdfs:label', literal(name, language));
    for (const member of ['title', 'description']) {
      const value = text(model[member]);
      if (value !== undefined) node.add(TEXTS[member]!, literal(value, 'en'));
    }
    const revision = text(model['revision']);
    if (revision !== undefined) node.add('oecm:revision', literal(revision));
    const generatedAt = text(model['generatedAt']);
    if (generatedAt !== undefined) {
      // PROV-O times are xsd:dateTime; a date, or a time without seconds, is not one.
      node.add(
        isDateTime(generatedAt) ? 'prov:generatedAtTime' : 'oecm:generatedAt',
        dateTime(generatedAt),
      );
    }
    const generator = record(model['generator']);
    if (generator !== undefined) {
      const agent = new Node().add('a', 'prov:SoftwareAgent');
      for (const [key, value] of Object.entries(generator)) {
        if (key === 'name') agent.add('rdfs:label', literal(String(value)));
        else agent.add(vocabulary(key), data(value));
      }
      node.add('prov:wasAttributedTo', agent);
    }
    if (model['reliabilityRules'] !== undefined) {
      node.add('oecm:reliabilityRules', data(model['reliabilityRules']));
    }
  }

  /** The members of a source. */
  #source(id: string, node: Node, source: Json): void {
    const language = this.#language(id);
    for (const [member, value] of Object.entries(source)) {
      if (HANDLED.has(member)) continue;
      const property = LINKS[member];
      if (property !== undefined) {
        for (const target of references(value)) this.#link(node, property, target);
      } else if (TEXTS[member] !== undefined) {
        node.add(TEXTS[member], literal(String(value), 'en'));
      } else if (member === 'url') {
        node.add('prov:atLocation', iriRef(String(value)));
        this.#graph.node(iriRef(String(value))).add('a', 'prov:Location');
      } else if (member === 'capturedAt') {
        node.add('oecm:capturedAt', dateTime(String(value)));
      } else if (member === 'tags') {
        for (const tag of texts(value)) node.add('oecm:tag', literal(tag));
      } else if (member === 'aliases') {
        for (const alias of texts(value)) node.add('oecm:alias', literal(alias, language));
      } else if (member === 'links') {
        for (const link of list(value)) this.#seeAlso(node, link);
      } else {
        node.add(vocabulary(member), data(value));
      }
    }
  }

  /** The knowledge about an entity, and the identifiers it had before. */
  #knowledge(node: Node, entity: Json): void {
    this.#citations(node, entity['citations']);
    for (const alternative of list(entity['alternatives'])) {
      const claim = new Node().add('a', 'prov:Entity');
      for (const [key, value] of Object.entries(alternative)) {
        if (key === 'member') claim.add('oecm:member', literal(String(value)));
        else if (key === 'value') claim.add('prov:value', data(value));
        else if (key === 'rank') claim.add('oecm:rank', literal(String(value)));
        else if (key === 'note') claim.add('rdfs:comment', literal(String(value), 'en'));
        else if (key === 'reliability') this.#reliability(claim, value);
        else if (key !== 'citations') claim.add(vocabulary(key), data(value));
      }
      this.#citations(claim, alternative['citations']);
      node.add('oecm:alternative', claim);
    }
    if (entity['reliability'] !== undefined) this.#reliability(node, entity['reliability']);
    const coverage = record(entity['coverage']);
    if (coverage !== undefined) {
      const known = new Node();
      for (const [key, value] of Object.entries(coverage)) {
        if (key === 'level') known.add('oecm:level', literal(String(value)));
        else if (key === 'note') known.add('rdfs:comment', literal(String(value), 'en'));
        else known.add(vocabulary(key), data(value));
      }
      node.add('oecm:coverage', known);
    }
    for (const formerId of texts(entity['formerIds'])) {
      node.add('oecm:formerId', literal(formerId));
    }
  }

  /** Citations: derivations from their sources, or from a source that is not recorded. */
  #citations(node: Node, citations: unknown): void {
    for (const citation of list(citations)) {
      const source = text(citation['source']);
      const derivation = new Node().add('a', 'prov:Derivation');
      if (source === undefined) {
        derivation.add('prov:entity', new Node().add('a', 'prov:Entity'));
      } else {
        node.add('prov:wasDerivedFrom', this.#iri(source));
        derivation.add('prov:entity', this.#iri(source));
      }
      for (const [key, value] of Object.entries(citation)) {
        if (key === 'basis') derivation.add('oecm:basis', literal(String(value)));
        else if (key === 'about') {
          for (const pointer of texts(value)) derivation.add('oecm:about', literal(pointer));
        } else if (key === 'capturedAt' && isDateTime(String(value))) {
          const usage = new Node().add('a', 'prov:Usage');
          if (source !== undefined) usage.add('prov:entity', this.#iri(source));
          derivation.add('prov:hadUsage', usage.add('prov:atTime', dateTime(String(value))));
        } else if (key === 'capturedAt') {
          derivation.add('oecm:capturedAt', dateTime(String(value)));
        } else if (key === 'note') derivation.add('rdfs:comment', literal(String(value), 'en'));
        else if (key !== 'source') derivation.add(vocabulary(key), data(value));
      }
      node.add('prov:qualifiedDerivation', derivation);
    }
  }

  /** A reliability, as a measurement of the Data Quality Vocabulary. */
  #reliability(node: Node, value: unknown): void {
    this.#graph
      .node('oecm:reliability')
      .add('a', 'dqv:Metric')
      .add('rdfs:label', literal('reliability', 'en'))
      .add('dqv:expectedDataType', 'xsd:double');
    const measurement = new Node()
      .add('a', 'dqv:QualityMeasurement')
      .add('dqv:isMeasurementOf', 'oecm:reliability')
      .add('dqv:value', `${literal(String(value))}^^xsd:double`);
    node.add('dqv:hasQualityMeasurement', measurement);
  }

  #seeAlso(node: Node, link: Json): void {
    const url = text(link['url']);
    if (url === undefined) return;
    node.add('rdfs:seeAlso', iriRef(url));
    const target = this.#graph.node(iriRef(url));
    for (const [key, value] of Object.entries(link)) {
      if (key === 'title') target.add('dct:title', literal(String(value)));
      else if (key === 'type') target.add('dct:type', literal(String(value)));
      else if (key !== 'url') target.add(vocabulary(key), data(value));
    }
  }

  /** An entity with knowledge about it, or a source. */
  #entity(id: string): Node {
    return this.#label(id).add('a', 'prov:Entity');
  }

  #link(node: Node, property: string, target: string): void {
    const agent = property === 'prov:wasAttributedTo';
    const linked = this.#label(target);
    if (agent) linked.add('a', AGENTS[this.#view.type(target) ?? ''] ?? 'prov:Agent');
    node.add(property, this.#iri(target));
  }

  /** The node of an entity, with its label and entity type. */
  #label(id: string): Node {
    return this.#graph
      .node(this.#iri(id))
      .add('rdfs:label', literal(this.#view.name(id), this.#language(id)))
      .add('oecm:entityType', literal(this.#view.type(id) ?? 'entity'));
  }

  #iri(id: string): string {
    return iriRef(text(this.#view.block(id, 'prov')['iri']) ?? `${this.#base}${id}`);
  }

  /** Models are under `_model`, which no qualified identifier starts with. */
  #modelIri(model: Json): string {
    const id = text(model['id']);
    return iriRef(`${this.#base}_model${id === undefined ? '' : `/${id}`}`);
  }

  #language(id: string): string {
    return text(this.#view.get(id)?.['language']) ?? 'en';
  }
}

/** Whether a date-time of a model is an `xsd:dateTime`, the type of the times of PROV-O. */
function isDateTime(value: string): boolean {
  return dateTime(value).endsWith('^^xsd:dateTime');
}

function references(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return texts(value);
}
