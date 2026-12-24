// The Open Group ArchiMate Model Exchange File Format 3.1: one file with the elements, the
// relationships and the views of the model, which Archi and other ArchiMate tools import.
// spec/formats/archimate.md has the coverage matrix.

import { MODEL_RECORD_MEMBERS } from '@oecm/core';
import {
  DiagramWriter,
  domainOf,
  flowSteps,
  pathOf,
  type Diagram,
  type DiagramConnection,
  type DiagramNode,
  type Link,
} from './archimate-views.ts';
import type { Exporter } from './index.ts';
import { escapeText as escape, NOT_XML } from './xml.ts';
import { compare, list, record, technologyNames, text, texts, View, type Json } from './view.ts';

export const ARCHIMATE_NAMESPACE = 'http://www.opengroup.org/xsd/archimate/3.0/';
/** The schema of diagrams includes that of the model. */
const SCHEMA_LOCATION = 'http://www.opengroup.org/xsd/archimate/3.1/archimate3_Diagram.xsd';
const XSI = 'http://www.w3.org/2001/XMLSchema-instance';

/** The collections that become elements, in the order of the elements, with their types. */
export const ELEMENTS: ReadonlyArray<[collection: string, type: string]> = [
  ['domains', 'Grouping'],
  ['groups', 'BusinessActor'],
  ['people', 'BusinessActor'],
  ['actors', 'BusinessActor'],
  ['flows', 'BusinessProcess'],
  ['systems', 'ApplicationComponent'],
  ['components', 'ApplicationComponent'],
  ['interfaces', 'ApplicationInterface'],
  ['dataStores', 'DataObject'],
  ['tables', 'DataObject'],
  ['dataSnapshots', 'DataObject'],
  ['logSources', 'DataObject'],
  ['environments', 'Grouping'],
  ['resources', 'Node'],
  ['deployments', 'Artifact'],
  ['repositories', 'Artifact'],
  ['documents', 'Representation'],
  ['aiResources', 'Artifact'],
];

/** Members that become relationships rather than properties, by entity type. */
const STRUCTURE: Record<string, readonly string[]> = {
  domain: ['parent'],
  group: ['parent'],
  person: ['memberOf'],
  // The steps and phases are in BPMN.
  flow: ['domain', 'startedBy', 'steps', 'phases'],
  system: ['parent', 'domain', 'repositories'],
  component: ['system', 'parent', 'domain', 'repositories'],
  interface: ['provider'],
  'data-store': ['provider'],
  table: ['store', 'domain', 'relations'],
  'data-snapshot': ['store', 'environment'],
  'log-source': ['writers'],
  resource: ['environment', 'parent', 'system'],
  deployment: ['component', 'system', 'environment', 'resources'],
  interaction: ['source', 'target', 'dataAccess'],
  relationship: ['source', 'target', 'type'],
  'ai-resource': ['system', 'dependsOn', 'skills', 'plugins'],
  view: [
    ...['kind', 'scope', 'environment', 'flow', 'base', 'filter', 'include', 'exclude'],
    ...['layout', 'positions', 'vertices', 'animation'],
  ],
};

/**
 * What entities of these collections are built with or run on. An interaction is a relationship,
 * which nothing can serve: its technologies are only a property.
 */
const BUILT_WITH = ['systems', 'components', 'resources'];

/** The words that tools which colour by lifecycle know; other values are written as they are. */
const LIFECYCLE_STATUS: Record<string, string> = {
  planned: 'Planned',
  experimental: 'Pilot',
  active: 'Production',
  deprecated: 'Retiring',
  retired: 'Decommissioned',
};

/** The members of the model that are written, besides its extensions. */
const MODEL_MEMBERS = ['name', 'title', 'language', 'description', 'links'];

/** The patterns of interactions that are no call: these become flows rather than serving. */
const FLOW_PATTERNS = new Set([
  'one-way',
  'publish-subscribe',
  'point-to-point',
  'streaming',
  'batch',
]);

/** The relationship types of the model that are accesses. */
const RELATIONSHIP_ACCESS: Record<string, string> = { reads: 'Read', writes: 'Write' };

const ACCESS_TYPES: Record<string, string> = {
  read: 'Read',
  write: 'Write',
  'read-write': 'ReadWrite',
};

export const archimate: Exporter = {
  id: 'archimate',
  name: 'ArchiMate Model Exchange File Format',
  target: 'ArchiMate 3.1 Model Exchange File Format',
  export(result) {
    const view = new View(result);
    const content = new ArchimateWriter(view).write();
    return { files: [{ path: 'model.xml', content }], diagnostics: view.diagnostics };
  },
};

/** The identifier of the element or relationship of an entity, as "/" is not in an xs:ID. */
export function archimateId(id: string): string {
  return `id-${id.replace('/', '--')}`;
}

interface Property {
  key: string;
  value: string;
}

/** What an element, a relationship or the model has: names, documentation and properties. */
interface Concept {
  names: Array<[lang: string, text: string]>;
  documentation?: string;
  properties: Property[];
}

interface Element extends Concept {
  identifier: string;
  type: string;
}

interface Relationship extends Concept {
  identifier: string;
  type: string;
  source: string;
  target: string;
  accessType?: string;
  directed?: boolean;
}

class ArchimateWriter {
  readonly #view: View;
  /** The element identifiers of the entities that become elements. */
  readonly #ids = new Map<string, string>();
  /** The element types of those entities. */
  readonly #types = new Map<string, string>();
  readonly #elements: Element[] = [];
  readonly #relationships: Relationship[] = [];
  readonly #identifiers = new Set<string>();
  /** The elements of technologies, by name and version, in the order of the names. */
  readonly #technologies = new Map<string, Element>();
  /** The interactions and relationships of the model that are written, by their identifiers. */
  readonly #entities = new Map<string, string>();

  constructor(view: View) {
    this.#view = view;
    for (const [collection, type] of ELEMENTS) {
      for (const [id] of view.all(collection)) {
        this.#ids.set(id, archimateId(id));
        this.#types.set(id, type);
      }
    }
    this.#collectTechnologies();
  }

  write(): string {
    const view = this.#view;
    for (const [collection, type] of ELEMENTS) {
      for (const [id, entity] of view.all(collection)) this.#element(id, entity, type);
    }
    for (const [id, entity] of view.all('interactions')) this.#interaction(id, entity);
    for (const [id, entity] of view.all('relationships')) this.#relationship(id, entity);
    this.#elements.push(...this.#technologies.values());
    const root = view.normalized;
    const members = Object.fromEntries(
      Object.entries(root).filter(([key]) => MODEL_MEMBERS.includes(key) || key.startsWith('x-')),
    );
    const model = this.#concept(undefined, members, new Set(), text(root['name']) ?? 'Model');
    const relationships = this.#relationships.sort((a, b) => compare(a.identifier, b.identifier));
    const views = new DiagramWriter(view, this.#links())
      .diagrams()
      .map((diagram) => ({ diagram, concept: this.#viewConcept(diagram) }));
    const concepts = [...this.#elements, ...relationships, ...views.map(({ concept }) => concept)];
    const keys = [
      ...new Set(
        [model, ...concepts].flatMap((concept) =>
          concept.properties.map((property) => property.key),
        ),
      ),
    ].sort(compare);
    const definitions = new Map(keys.map((key, index) => [key, `propid-${index + 1}`]));
    const body = (concept: Concept): string[] => conceptXml(concept, definitions);
    const out: string[] = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<model xmlns="${ARCHIMATE_NAMESPACE}" xmlns:xsi="${XSI}" xsi:schemaLocation="${ARCHIMATE_NAMESPACE} ${SCHEMA_LOCATION}" identifier="model">`,
      ...indent(body(model)),
    ];
    if (this.#elements.length > 0) {
      out.push('  <elements>');
      for (const element of this.#elements) {
        out.push(
          ...indent(
            [
              `<element identifier="${element.identifier}" xsi:type="${element.type}">`,
              ...indent(body(element)),
              '</element>',
            ],
            2,
          ),
        );
      }
      out.push('  </elements>');
    }
    if (relationships.length > 0) {
      out.push('  <relationships>');
      for (const relationship of relationships) {
        out.push(...indent(relationshipXml(relationship, body(relationship)), 2));
      }
      out.push('  </relationships>');
    }
    if (keys.length > 0) {
      out.push('  <propertyDefinitions>');
      for (const key of keys) {
        out.push(
          `    <propertyDefinition identifier="${definitions.get(key)}" type="string">`,
          `      <name xml:lang="en">${escape(key)}</name>`,
          '    </propertyDefinition>',
        );
      }
      out.push('  </propertyDefinitions>');
    }
    if (views.length > 0) {
      out.push('  <views>', '    <diagrams>');
      for (const { diagram, concept } of views) {
        out.push(...indent(this.#viewXml(diagram, body(concept)), 3));
      }
      out.push('    </diagrams>', '  </views>');
    }
    out.push('</model>', '');
    return out.join('\n');
  }

  // Elements

  #element(id: string, entity: Json, type: string): void {
    const entityType = this.#view.type(id) ?? '';
    const used = new Set(STRUCTURE[entityType] ?? []);
    const concept = this.#concept(id, entity, used, this.#view.name(id));
    this.#toolProperties(id, entityType, entity, concept.properties);
    this.#elements.push({ identifier: archimateId(id), type, ...concept });
    this.#structure(id, entityType, entity);
    this.#common(id, entity);
  }

  /**
   * One element for each technology that the model names, with its version: what several entities
   * are built with is the same. Of its other members, it has the first that one of them gives.
   */
  #collectTechnologies(): void {
    const found = new Map<string, Json>();
    for (const collection of BUILT_WITH) {
      for (const [, entity] of this.#view.all(collection)) {
        for (const technology of technologiesOf(entity)) {
          const name = technologyNames([technology])[0]!;
          found.set(name, { ...technology, ...found.get(name) });
        }
      }
    }
    for (const [name, technology] of [...found].sort(([a], [b]) => compare(a, b))) {
      const base = `tech-${slug(name)}`;
      let identifier = base;
      for (let n = 2; this.#identifiers.has(identifier); n++) identifier = `${base}..${n}`;
      this.#identifiers.add(identifier);
      const properties = this.#propertiesOf(technology, ['name']);
      if (properties.every(({ key }) => key !== 'category')) {
        properties.push({ key: 'category', value: text(technology['kind']) ?? 'technology' });
      }
      this.#technologies.set(name, {
        identifier,
        type: 'SystemSoftware',
        names: [['en', name.replace(NOT_XML, '')]],
        properties: properties.map(({ key, value }) => ({
          key,
          value: value.replace(NOT_XML, ''),
        })),
      });
    }
  }

  /**
   * The names, documentation and properties of an entity, or of the model for `undefined`: the
   * name in the entity's language and the title in English, the description (else the summary),
   * and a property for each link and each member that has no other place.
   */
  #concept(id: string | undefined, entity: Json, used: Set<string>, name: string): Concept {
    for (const member of ['name', 'title', 'summary', 'description', 'language', 'formats']) {
      used.add(member);
    }
    for (const member of ['owner', 'documentation', 'links', 'properties']) used.add(member);
    const language = text(entity['language']) ?? 'en';
    const names: Array<[string, string]> = [[language, this.#clean(name, id, 'name')]];
    const properties: Property[] = [];
    const title = text(entity['title']);
    if (title !== undefined) {
      if (language === 'en') properties.push({ key: 'title', value: title });
      else names.push(['en', this.#clean(title, id, 'title')]);
    }
    const description = text(entity['description']);
    const summary = text(entity['summary']);
    if (description !== undefined && summary !== undefined) {
      properties.push({ key: 'summary', value: summary });
    }
    for (const link of list(entity['links'])) {
      // The blocks of other formats, such as a Backstage icon, are theirs.
      const { formats: _formats, ...written } = link;
      const plain = Object.keys(written).every((key) => key === 'url');
      const value = plain ? String(link['url']) : JSON.stringify(written);
      properties.push({ key: 'link', value });
    }
    // A relationship has its documents as properties, since it cannot be associated with them.
    if (id !== undefined && !this.#ids.has(id)) {
      for (const locator of list(entity['documentation'])) {
        properties.push({ key: 'documentation', value: JSON.stringify(locator) });
      }
    }
    for (const [key, value] of Object.entries(entity)) {
      if (used.has(key) || MODEL_RECORD_MEMBERS.includes(key)) continue;
      properties.push({ key, value: this.#stringOf(key, value) });
    }
    for (const [key, value] of Object.entries(record(entity['properties']) ?? {})) {
      properties.push({ key, value: String(value) });
    }
    const documentation = description ?? summary;
    return {
      names,
      documentation:
        documentation === undefined
          ? undefined
          : this.#clean(documentation, id, description === undefined ? 'summary' : 'description'),
      properties: this.#cleanAll(properties, id),
    };
  }

  /**
   * What tools that group and colour elements by their properties look for: the format has no
   * standard names, and these are the ones that ArchiPulse knows. A property of the entity with
   * the same name stays instead.
   */
  #toolProperties(id: string, type: string, entity: Json, properties: Property[]): void {
    const view = this.#view;
    const add = (key: string, value: string | undefined): void => {
      if (value === undefined || properties.some((property) => property.key === key)) return;
      properties.push({ key, value: this.#clean(value, id, key) });
    };
    const nameOf = (other: string | undefined): string | undefined =>
      other === undefined ? undefined : view.name(other);
    switch (type) {
      case 'system':
      case 'component':
      case 'interface': {
        const lifecycle = text(entity['lifecycle']) ?? 'active';
        const owner = pathOf(view, id)
          .map((element) => text(view.get(element)?.['owner']))
          .find((group) => group !== undefined);
        add('domain', nameOf(domainOf(view, id)));
        add('business_owner', nameOf(owner));
        add('lifecycle_status', LIFECYCLE_STATUS[lifecycle] ?? lifecycle);
        break;
      }
      case 'flow':
        add('domain', nameOf(text(entity['domain'])));
        add('business_owner', nameOf(text(entity['owner'])));
        break;
      case 'resource':
        add('category', text(entity['kind']) ?? type);
        add('vendor', text(entity['provider']));
        break;
      case 'deployment':
      case 'repository':
      case 'document':
      case 'ai-resource':
        add('category', type);
        break;
    }
  }

  #cleanAll(properties: Property[], id: string | undefined): Property[] {
    return properties.map((property) => ({
      key: property.key,
      value: this.#clean(property.value, id, property.key),
    }));
  }

  /** A member as the text of a property. */
  #stringOf(key: string, value: unknown): string {
    if (key === 'source' && record(value) !== undefined) {
      return this.#view.sourceUrl(value) ?? JSON.stringify(value);
    }
    // Their kinds are with the elements of the technologies.
    if (key === 'technologies') return technologyNames(value).join(', ');
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      return value.join(', ');
    }
    return JSON.stringify(value);
  }

  /** The members of a part of an entity, other than those named, as properties. */
  #propertiesOf(part: Json, skip: readonly string[]): Property[] {
    return Object.entries(part)
      .filter(([key]) => !skip.includes(key))
      .map(([key, value]) => ({ key, value: this.#stringOf(key, value) }));
  }

  /** The text without the characters that XML cannot hold; a change is reported. */
  #clean(value: string, id: string | undefined, member: string): string {
    const cleaned = value.replace(NOT_XML, '');
    if (cleaned === value) return value;
    const message = `XML 1.0 cannot hold the control characters of "${member}"; they are left out`;
    if (id === undefined) this.#view.reportIn('export-changed', message, undefined, [member]);
    else this.#view.report('export-changed', message, id, member);
    return cleaned;
  }

  // Views

  /** The relationships as views read them: between entities. */
  #links(): Link[] {
    const entities = new Map([...this.#ids].map(([id, identifier]) => [identifier, id]));
    return this.#relationships
      .filter(({ source }) => entities.has(source)) // else a technology, which no view shows
      .map(({ identifier, names, type, source, target }) => ({
        identifier,
        type,
        source: entities.get(source)!,
        target: entities.get(target)!,
        ...(this.#entities.has(identifier) ? { entity: this.#entities.get(identifier)! } : {}),
        ...(names[0] === undefined ? {} : { name: names[0][1] }),
      }));
  }

  /** The name, text and properties of a view; a generated one has the text of what it is about. */
  #viewConcept(diagram: Diagram): Concept {
    const id = diagram.view;
    if (id === undefined) {
      const about = diagram.about === undefined ? undefined : this.#view.get(diagram.about);
      const documentation = text(about?.['description']) ?? text(about?.['summary']);
      return {
        names: [['en', diagram.name.replace(NOT_XML, '')]],
        documentation: documentation?.replace(NOT_XML, ''),
        properties: [],
      };
    }
    const entity = this.#view.get(id) ?? {};
    const concept = this.#concept(id, entity, new Set(STRUCTURE['view']), diagram.name);
    // A view cannot be associated with its owner.
    const owner = text(entity['owner']);
    if (owner !== undefined)
      concept.properties.push({ key: 'owner', value: this.#view.name(owner) });
    return concept;
  }

  #viewXml(diagram: Diagram, body: string[]): string[] {
    const view =
      diagram.view === undefined
        ? diagram.identifier.replace('/', '--')
        : archimateId(diagram.view);
    const nodeId = (id: string): string => `${view}..${this.#ids.get(id)!}`;
    const node = ({ id, place, style, children }: DiagramNode): string[] => [
      `<node identifier="${nodeId(id)}" elementRef="${this.#ids.get(id)!}" xsi:type="Element" x="${place.x}" y="${place.y}" w="${place.width}" h="${place.height}">`,
      ...indent([...styleXml(style, 'element'), ...children.flatMap(node)]),
      '</node>',
    ];
    const connection = ({ link, label, style, bends }: DiagramConnection): string[] => [
      `<connection identifier="${view}..${link.identifier}" relationshipRef="${link.identifier}" xsi:type="Relationship" source="${nodeId(link.source)}" target="${nodeId(link.target)}">`,
      ...indent([
        ...(label === undefined
          ? []
          : [`<label xml:lang="en">${escape(label.replace(NOT_XML, ''))}</label>`]),
        ...styleXml(style, 'relationship'),
        ...bends.map(({ x, y }) => `<bendpoint x="${x}" y="${y}" />`),
      ]),
      '</connection>',
    ];
    return [
      `<view identifier="${view}" xsi:type="Diagram">`,
      ...indent([
        ...body,
        ...diagram.nodes.flatMap(node),
        ...diagram.connections.flatMap(connection),
      ]),
      '</view>',
    ];
  }

  // Relationships

  /** Adds a relationship; a derived one gets an identifier from its type and its ends. */
  #add(
    relationship: Omit<Relationship, 'identifier' | 'names' | 'properties'> & Partial<Concept>,
    identifier?: string,
  ): void {
    let key = identifier;
    if (key === undefined) {
      const ends = [relationship.source, relationship.target].map((end) => end.replace(/^id-/, ''));
      const base = `rel-${relationship.type.toLowerCase()}..${ends.join('..')}`;
      key = base;
      for (let n = 2; this.#identifiers.has(key); n++) key = `${base}..${n}`;
    }
    this.#identifiers.add(key);
    this.#relationships.push({ names: [], properties: [], ...relationship, identifier: key });
  }

  /** A relationship between the elements of two entities, when both are written. */
  #link(
    type: string,
    source: string | undefined,
    target: string | undefined,
    extra: Partial<Relationship> = {},
  ): void {
    const a = source === undefined ? undefined : this.#ids.get(source);
    const b = target === undefined ? undefined : this.#ids.get(target);
    if (a === undefined || b === undefined) return;
    this.#add({ type, source: a, target: b, ...extra });
  }

  /** A relationship that several members give, once. */
  #linkOnce(type: string, source: string | undefined, target: string | undefined): void {
    const [a, b] = [source, target].map((end) => this.#ids.get(end ?? '')?.slice(3));
    if (!this.#identifiers.has(`rel-${type.toLowerCase()}..${a}..${b}`)) {
      this.#link(type, source, target);
    }
  }

  /** Who takes part in a flow is assigned to it; systems and components serve it. */
  #takesPart(id: string, flow: string): void {
    const part = this.#view.type(id) === 'interface' ? this.#view.get(id)?.['provider'] : id;
    const type = this.#view.type(id) === 'actor' ? 'Assignment' : 'Serving';
    this.#linkOnce(type, text(part), flow);
  }

  /** An association with a name, read from source to target. */
  #associate(
    source: string | undefined,
    target: string | undefined,
    name: string,
    id?: string,
    properties: Property[] = [],
  ): void {
    this.#link('Association', source, target, {
      names: [['en', name]],
      directed: true,
      properties: this.#cleanAll(properties, id),
    });
  }

  /** Containment, membership, deployment and the other references between elements. */
  #structure(id: string, type: string, entity: Json): void {
    const parent = text(entity['parent']);
    const domain = text(entity['domain']);
    switch (type) {
      case 'domain':
      case 'group':
        this.#link('Composition', parent, id);
        break;
      case 'person':
        for (const group of texts(entity['memberOf'])) this.#link('Aggregation', group, id);
        break;
      case 'system':
        this.#link('Composition', parent, id);
        this.#link('Aggregation', domain, id);
        break;
      case 'component': {
        const system = text(entity['system']);
        // A part is in one composition: its parent's, when it names a system too.
        this.#link('Composition', parent ?? system, id);
        if (parent !== undefined) this.#link('Aggregation', system, id);
        this.#link('Aggregation', domain, id);
        break;
      }
      case 'interface':
        this.#link('Composition', text(entity['provider']), id);
        break;
      case 'data-store':
        this.#associate(text(entity['provider']), id, 'provides');
        break;
      case 'data-snapshot':
        this.#associate(id, text(entity['store']), 'snapshot of');
        this.#link('Aggregation', text(entity['environment']), id);
        break;
      case 'table':
        this.#link('Composition', text(entity['store']), id);
        this.#link('Aggregation', domain, id);
        for (const relation of list(entity['relations'])) {
          const name = text(relation['name']) ?? 'references';
          const properties = this.#propertiesOf(relation, ['table', 'name']);
          this.#associate(id, text(relation['table']) ?? id, name, id, properties);
        }
        break;
      case 'log-source':
        for (const writer of list(entity['writers'])) {
          const subject = String(writer['subject']);
          const properties = this.#cleanAll(this.#propertiesOf(writer, ['subject']), id);
          // An artifact does not access data in ArchiMate: a deployment is associated.
          if (this.#view.type(subject) === 'deployment') {
            this.#associate(subject, id, 'writes', id, properties);
          } else {
            this.#link('Access', subject, id, { accessType: 'Write', properties });
          }
        }
        break;
      case 'resource': {
        const environment = text(entity['environment']);
        this.#link('Composition', parent ?? environment, id);
        if (parent !== undefined) this.#link('Aggregation', environment, id);
        this.#associate(text(entity['system']), id, 'runs on');
        break;
      }
      case 'ai-resource':
        this.#associate(id, text(entity['system']), 'part of');
        for (const target of texts(entity['dependsOn'])) this.#associate(id, target, 'depends on');
        for (const part of [...texts(entity['skills']), ...texts(entity['plugins'])]) {
          this.#link('Aggregation', id, part);
        }
        break;
      case 'deployment': {
        const deployed = text(entity['component']) ?? text(entity['system']);
        this.#link('Realization', id, deployed);
        for (const resource of texts(entity['resources'])) {
          this.#link('Assignment', resource, id);
          // ArchiMate derives it from the two: the resource realizes what is deployed on it.
          this.#linkOnce('Realization', resource, deployed);
        }
        this.#link('Aggregation', text(entity['environment']), id);
        break;
      }
      case 'flow': {
        this.#link('Aggregation', domain, id);
        for (const starter of texts(entity['startedBy'])) this.#link('Triggering', starter, id);
        for (const step of flowSteps(this.#view, id, false)) {
          const interaction = this.#view.get(text(step['interaction']) ?? '') ?? {};
          const involved = [interaction['source'], interaction['target'], step['performer']];
          for (const part of texts(involved)) this.#takesPart(part, id);
          if (step['kind'] === 'subflow') this.#linkOnce('Aggregation', id, text(step['flow']));
        }
        break;
      }
    }
    for (const repository of texts(entity['repositories'])) {
      this.#associate(id, repository, 'source code');
    }
  }

  /**
   * The owner, the technologies and the documents of an entity. A relationship cannot be the
   * source of an association, so the documents of interactions and relationships are properties of
   * their own; and so are their technologies.
   */
  #common(id: string, entity: Json): void {
    this.#associate(text(entity['owner']), id, 'owns');
    const element = this.#ids.get(id);
    if (element === undefined) return;
    for (const name of new Set(technologyNames(technologiesOf(entity)))) {
      const technology = this.#technologies.get(name);
      if (technology === undefined) continue;
      this.#add({ type: 'Serving', source: technology.identifier, target: element });
    }
    for (const locator of list(entity['documentation'])) {
      const properties = this.#propertiesOf(locator, ['document']);
      this.#associate(id, text(locator['document']), 'documented by', id, properties);
    }
  }

  /**
   * An interaction: the target serves the source, or, for an asynchronous one or one of the
   * patterns of messages, the source flows to the target. The tables it reads or writes are
   * accessed by the source.
   */
  #interaction(id: string, entity: Json): void {
    const source = this.#ids.get(String(entity['source']))!;
    const target = this.#ids.get(String(entity['target']))!;
    // A relationship is labelled by its name, else its summary.
    const label = text(entity['name']) ?? text(entity['summary']);
    const labelled =
      text(entity['name']) !== undefined || label === undefined
        ? entity
        : { ...entity, name: label, summary: undefined };
    const concept = this.#concept(id, labelled, new Set(STRUCTURE['interaction']), label ?? '');
    const flow =
      entity['style'] === 'asynchronous' || FLOW_PATTERNS.has(text(entity['pattern']) ?? '');
    this.#add(
      {
        type: flow ? 'Flow' : 'Serving',
        source: flow ? source : target,
        target: flow ? target : source,
        ...concept,
        names: label === undefined ? concept.names.slice(1) : concept.names,
      },
      archimateId(id),
    );
    this.#entities.set(archimateId(id), id);
    this.#common(id, entity);
    list(entity['dataAccess']).forEach((access, index) => {
      const description = text(access['description']);
      this.#add(
        {
          type: 'Access',
          source,
          target: this.#ids.get(String(access['table']))!,
          documentation:
            description === undefined ? undefined : this.#clean(description, id, 'dataAccess'),
          accessType: ACCESS_TYPES[String(access['mode'])],
          properties: this.#cleanAll(
            this.#propertiesOf(access, ['table', 'mode', 'description']),
            id,
          ),
        },
        `${archimateId(id)}..access..${index + 1}`,
      );
    });
  }

  /**
   * A relationship of the model: an access for "reads" and "writes" of data by what can access
   * it, otherwise an association named by its name, else by its type.
   */
  #relationship(id: string, entity: Json): void {
    const ends = [String(entity['source']), String(entity['target'])];
    const [source, target] = ends.map((end) => this.#ids.get(end));
    if (source === undefined || target === undefined) {
      const end = source === undefined ? 'source' : 'target';
      const message = `ArchiMate has no element for the ${end} of the relationship; it is left out`;
      this.#view.report('export-left-out', message, id, end);
      return;
    }
    const type = String(entity['type']);
    const name = text(entity['name']);
    // Systems and components read and write data stores and tables.
    const access =
      this.#types.get(ends[1]!) === 'DataObject' ? RELATIONSHIP_ACCESS[type] : undefined;
    const used = new Set(STRUCTURE['relationship']);
    const concept = this.#concept(id, entity, used, name ?? type);
    if (access !== undefined) {
      this.#add(
        {
          type: 'Access',
          source,
          target,
          accessType: access,
          ...concept,
          names: name === undefined ? concept.names.slice(1) : concept.names,
        },
        archimateId(id),
      );
    } else {
      if (name !== undefined) concept.properties.unshift({ key: 'type', value: type });
      this.#add(
        { type: 'Association', source, target, directed: true, ...concept },
        archimateId(id),
      );
    }
    this.#entities.set(archimateId(id), id);
    this.#common(id, entity);
  }
}

/** The technologies of an entity as objects. */
function technologiesOf(entity: Json): Json[] {
  const technologies = Array.isArray(entity['technologies']) ? entity['technologies'] : [];
  return list(technologies.map((item) => (typeof item === 'string' ? { name: item } : item)));
}

/** A name as a part of an identifier: "Node.js 22" is "node.js-22". */
function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '');
}

/** The style of a node or connection, from the merged styles of its tags. */
function styleXml(style: Json, target: 'element' | 'relationship'): string[] {
  const element = target === 'element';
  const width = style[element ? 'strokeWidth' : 'thickness'];
  const opacity = typeof style['opacity'] === 'number' ? style['opacity'] : undefined;
  const color = (tag: string, value: unknown): string[] => {
    if (value === 'none') return [`<${tag} r="255" g="255" b="255" a="0" />`];
    const digits = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text(value) ?? '');
    if (digits === null) return [];
    const [r, g, b] = digits.slice(1).map((part) => Number.parseInt(part, 16));
    const alpha = opacity === undefined ? '' : ` a="${opacity}"`;
    return [`<${tag} r="${r}" g="${g}" b="${b}"${alpha} />`];
  };
  const size = style['fontSize'];
  const fontColor = color('color', style['color']);
  const font =
    typeof size !== 'number' && fontColor.length === 0
      ? []
      : [
          `<font${typeof size === 'number' ? ` size="${size}"` : ''}>`,
          ...indent(fontColor),
          '</font>',
        ];
  const inside = [
    ...color('lineColor', element ? style['stroke'] : style['color']),
    ...(element ? color('fillColor', style['background']) : []),
    ...font,
  ];
  if (inside.length === 0 && typeof width !== 'number') return [];
  const start = typeof width === 'number' ? `<style lineWidth="${width}">` : '<style>';
  return [start, ...indent(inside), '</style>'];
}

/** The names, documentation and properties, in the order of the schema. */
function conceptXml(concept: Concept, definitions: ReadonlyMap<string, string>): string[] {
  const out = concept.names.map(
    ([lang, name]) => `<name xml:lang="${lang}">${escape(name)}</name>`,
  );
  if (concept.documentation !== undefined) {
    out.push(`<documentation xml:lang="en">${escape(concept.documentation)}</documentation>`);
  }
  if (concept.properties.length > 0) {
    out.push('<properties>');
    for (const property of concept.properties) {
      out.push(
        `  <property propertyDefinitionRef="${definitions.get(property.key)}">`,
        `    <value>${escape(property.value)}</value>`,
        '  </property>',
      );
    }
    out.push('</properties>');
  }
  return out;
}

function relationshipXml(relationship: Relationship, body: string[]): string[] {
  const attributes = [
    `identifier="${relationship.identifier}"`,
    `source="${relationship.source}"`,
    `target="${relationship.target}"`,
    `xsi:type="${relationship.type}"`,
  ];
  if (relationship.accessType !== undefined) {
    attributes.push(`accessType="${relationship.accessType}"`);
  }
  if (relationship.directed) attributes.push('isDirected="true"');
  const start = `<relationship ${attributes.join(' ')}`;
  return body.length === 0 ? [`${start} />`] : [`${start}>`, ...indent(body), '</relationship>'];
}

function indent(lines: readonly string[], depth = 1): string[] {
  const pad = '  '.repeat(depth);
  return lines.map((line) => pad + line);
}
