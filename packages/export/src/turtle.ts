// Writing RDF 1.1 Turtle: subjects with their statements, blank nodes written in place, and the
// terms of the OECM vocabulary for what a format's vocabulary has no property for.

import { compare, record } from './view.ts';

/** The namespace of the OECM vocabulary: properties for what other vocabularies have none for. */
export const OECM_VOCABULARY = 'https://apostx.github.io/open-enterprise-context-model/vocab/0.1/';

/** The subject of statements: an IRI of the graph, or a blank node written where it is used. */
export class Node {
  /** The objects of each property, written in Turtle, or blank nodes. */
  readonly statements = new Map<string, Array<string | Node>>();

  /** Adds a statement; an object that the property has already is not repeated. */
  add(property: string, object: string | Node): this {
    const objects = this.statements.get(property) ?? [];
    if (typeof object !== 'string' || !objects.includes(object)) objects.push(object);
    this.statements.set(property, objects);
    return this;
  }

  /** The statements, the type first and then by property, indented for the given depth. */
  write(depth: number): string {
    const indent = ' '.repeat(2 * depth);
    return [...this.statements]
      .sort(([a], [b]) => (a === 'a' ? -1 : b === 'a' ? 1 : compare(a, b)))
      .map(([property, objects]) => {
        const written = objects.map((object) =>
          typeof object === 'string' ? object : `[\n${object.write(depth + 1)}\n${indent}]`,
        );
        return `${indent}${property} ${written.join(', ')}`;
      })
      .join(' ;\n');
  }
}

/** The subjects of a Turtle file, by IRI. */
export class Graph {
  readonly #subjects = new Map<string, Node>();

  /** The statements about the subject with an IRI, written as an IRI in Turtle. */
  node(iri: string): Node {
    let node = this.#subjects.get(iri);
    if (!node) {
      node = new Node();
      this.#subjects.set(iri, node);
    }
    return node;
  }

  /** The file: the prefixes, then each subject in the order of its IRI. */
  write(prefixes: ReadonlyArray<readonly [string, string]>): string {
    const lines = prefixes.map(([prefix, iri]) => `@prefix ${prefix}: ${iriRef(iri)} .`);
    const blocks = [...this.#subjects.keys()]
      .sort(compare)
      .map((iri) => `${iri}\n${this.#subjects.get(iri)!.write(1)} .`);
    return `${lines.join('\n')}\n\n${blocks.join('\n\n')}\n`;
  }
}

/** An IRI in Turtle: the characters that an IRI reference cannot hold are percent-encoded. */
export function iriRef(iri: string): string {
  return `<${iri.replace(/[\x00-\x20<>"{}|^`\\]/g, (char) => encodeURIComponent(char))}>`;
}

export function literal(value: string, language?: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return language === undefined ? `"${escaped}"` : `"${escaped}"@${language}`;
}

/** A date or date-time of a model: typed when it has the form of `xsd:date` or `xsd:dateTime`. */
export function dateTime(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${literal(value)}^^xsd:date`;
  if (/T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return `${literal(value)}^^xsd:dateTime`;
  }
  return literal(value);
}

/** The property of the OECM vocabulary for a member. */
export function vocabulary(member: string): string {
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(member)
    ? `oecm:${member}`
    : iriRef(`${OECM_VOCABULARY}${encodeURIComponent(member)}`);
}

/** A value of the OECM vocabulary: a string, a typed boolean or number, or JSON. */
export function data(value: unknown): string {
  if (typeof value === 'string') return literal(value);
  if (typeof value === 'boolean') return `"${value}"^^xsd:boolean`;
  if (typeof value === 'number') {
    return Number.isInteger(value) ? `"${value}"^^xsd:integer` : `"${value}"^^xsd:double`;
  }
  return `${literal(JSON.stringify(record(value) ?? value))}^^rdf:JSON`;
}
