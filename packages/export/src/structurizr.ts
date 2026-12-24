// Structurizr DSL: one workspace with the C4 model (people, software systems, containers and
// components), the deployment environments, and generated views. spec/formats/structurizr.md has
// the coverage matrix.

import { MODEL_RECORD_MEMBERS } from '@oecm/core';
import type { Exporter } from './index.ts';
import { compare, list, record, technologyNames, text, texts, View, type Json } from './view.ts';

const INDENT = '    ';
const GROUP_SEPARATOR = '/';

const BLOCK_MEMBERS: Record<string, readonly string[]> = {
  actor: ['perspectives'],
  system: ['perspectives'],
  component: ['perspectives'],
  interaction: ['perspectives'],
  relationship: ['perspectives'],
  resource: ['perspectives', 'infrastructureNode'],
  deployment: ['perspectives'],
};

/** Members that the exporter writes in their own place, by entity type. */
const MAPPED: Record<string, readonly string[]> = {
  actor: ['kind', 'external'],
  system: ['kind', 'external', 'domain'],
  component: ['kind', 'technologies', 'system'],
  resource: ['kind', 'technologies', 'instances', 'environment', 'parent'],
  deployment: ['component', 'system', 'resources', 'healthChecks'],
  interaction: ['source', 'target', 'style', 'protocol', 'technologies'],
  relationship: ['source', 'target', 'type'],
};

export const structurizr: Exporter = {
  id: 'structurizr',
  name: 'Structurizr DSL',
  target: 'Structurizr DSL, as structurizr-dsl 6.2 parses it',
  export(result) {
    const view = new View(result);
    view.checkBlocks('structurizr', 'Structurizr', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
    const content = new StructurizrWriter(view).write();
    return { files: [{ path: 'workspace.dsl', content }], diagnostics: view.diagnostics };
  },
};

/** DSL text with indented blocks. */
class Lines {
  readonly #lines: string[] = [];
  #depth = 0;

  line(...tokens: string[]): void {
    this.#lines.push(INDENT.repeat(this.#depth) + tokens.join(' '));
  }

  open(...tokens: string[]): void {
    this.line(...tokens, '{');
    this.#depth += 1;
  }

  /** Ends a block; `collapse` turns a block without content into its opening line alone. */
  close(collapse = false): void {
    this.#depth -= 1;
    if (this.#lines[this.#lines.length - 1] === '') this.#lines.pop();
    const last = this.#lines.length - 1;
    const opening = this.#lines[last];
    if (collapse && opening !== undefined && opening.endsWith(' {') && this.#isAtDepth(opening)) {
      this.#lines[last] = opening.slice(0, -2);
      return;
    }
    this.line('}');
  }

  #isAtDepth(line: string): boolean {
    const indent = INDENT.repeat(this.#depth);
    return line.startsWith(indent) && !line.startsWith(`${indent} `);
  }

  /** An empty line between sections, never at the start of a block. */
  gap(): void {
    const last = this.#lines[this.#lines.length - 1];
    if (last !== undefined && last !== '' && !last.endsWith('{')) this.#lines.push('');
  }

  toString(): string {
    return `${this.#lines.join('\n')}\n`;
  }
}

/** A string in the DSL: quotes and line breaks escaped. The DSL has no escape for "\". */
function quote(value: string): string {
  const escaped = value.replace(/\r\n?/g, '\n').replace(/"/g, '\\"').replace(/\n/g, '\\n');
  return `"${escaped.endsWith('\\') ? `${escaped} ` : escaped}"`;
}

/** Identifiers in a message. */
function quoted(ids: Iterable<string>): string {
  return [...ids].map((id) => `"${id}"`).join(', ');
}

/** A static element of the C4 model. */
interface Element {
  id: string;
  keyword: 'person' | 'softwareSystem' | 'container' | 'component';
  /** The element that contains it: the system of a container, the container of a component. */
  parent?: string;
}

/** How deep an element is in C4. A view shows elements down to a level: its own. */
const LEVELS = { person: 0, softwareSystem: 0, container: 1, component: 2 } as const;

/** The tag that Structurizr gives every element and node of a kind, besides "Element". */
const DEFAULT_TAGS = {
  person: 'Person',
  softwareSystem: 'Software System',
  container: 'Container',
  component: 'Component',
  deploymentNode: 'Deployment Node',
  infrastructureNode: 'Infrastructure Node',
} as const;

/** What a static view is of, which decides what it can show. */
interface Frame {
  /** The deepest level that it shows. */
  level: number;
  scope?: string;
  /**
   * Of a deployment view: what its environment holds, which are nodes and what is deployed in
   * them, each with the nodes that hold it.
   */
  places?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Of a deployment view: its environment. */
  environment?: string;
}

/** What a view includes or excludes, in terms of what Structurizr can show in it. */
interface Selection {
  all: boolean;
  elements: string[];
  relationships: string[];
  elementTags: string[];
  relationshipTags: string[];
  around: string[];
}

class StructurizrWriter {
  readonly #view: View;
  readonly #out = new Lines();
  readonly #identifiers = new Map<string, string>();
  readonly #names = new Map<string, string>();
  readonly #elements = new Map<string, Element>();
  /** Resources in a deployment environment, which become nodes, with the node they are in. */
  readonly #nodes = new Map<string, string | undefined>();
  /** The nodes of each environment. */
  readonly #inside = new Map<string, ReadonlySet<string>>();
  /** The identifiers, by environment, of nodes and of their relationships that several have. */
  readonly #copies = new Map<string, Map<string, string>>();
  /** The nodes that are infrastructure nodes. */
  readonly #infrastructure = new Set<string>();
  /** Whether groups nest, which makes "/" in their names separate them. */
  #nested = false;
  /** The interactions and relationships between whose ends the DSL has a relationship. */
  readonly #connected = new Set<string>();
  /** The interactions and relationships written, which views can name. */
  readonly #related = new Set<string>();
  /** The elements and nodes that each one has relationships with, the derived ones included. */
  readonly #neighbours = new Map<string, Set<string>>();
  /** The tags written for each element and node. */
  readonly #tags = new Map<string, string[]>();

  constructor(view: View) {
    this.#view = view;
  }

  write(): string {
    const view = this.#view;
    const out = this.#out;
    this.#collect();
    this.#assignIdentifiers();
    const root = view.normalized;
    const name = text(root['name']);
    const description = text(root['description']);
    out.open(
      'workspace',
      ...(name !== undefined || description !== undefined ? [quote(name ?? '')] : []),
      ...(description !== undefined ? [quote(description.trimEnd())] : []),
    );
    out.open('model');
    const groups = this.#groups();
    this.#nested = [...groups.keys()].some(
      (domain) => domain !== undefined && view.get(domain)?.['parent'] !== undefined,
    );
    if (this.#nested) {
      out.open('properties');
      out.line(quote('structurizr.groupSeparator'), quote(GROUP_SEPARATOR));
      out.close();
      out.gap();
    }
    for (const [id] of view.all('actors')) this.#person(id);
    out.gap();
    for (const id of groups.get(undefined) ?? []) this.#system(id);
    this.#writeGroups(groups, undefined);
    out.gap();
    // Before the instances, which take over the relationships of their containers.
    this.#relationships((id) => this.#elements.has(id));
    out.gap();
    this.#environments();
    out.gap();
    this.#relationships((id) => this.#nodes.has(id), true);
    out.close();
    out.gap();
    this.#views();
    out.close();
    return out.toString();
  }

  // Elements

  /**
   * The C4 elements: actors are people, systems are software systems, components with a system are
   * containers, and the components inside them are components. A component outside any system is
   * a software system of its own, with the components inside it as its containers. Then the
   * resources that become deployment or infrastructure nodes.
   */
  #collect(): void {
    const view = this.#view;
    for (const [id] of view.all('actors')) this.#elements.set(id, { id, keyword: 'person' });
    for (const [id] of view.all('systems')) {
      this.#elements.set(id, { id, keyword: 'softwareSystem' });
    }
    for (const [id, component] of view.all('components')) {
      const system = text(component['system']);
      if (system !== undefined)
        this.#elements.set(id, { id, keyword: 'container', parent: system });
    }
    for (const [id] of view.all('components')) {
      if (this.#elements.has(id)) continue;
      const container = this.#containerOf(id);
      if (container !== undefined) {
        this.#elements.set(id, { id, keyword: 'component', parent: container });
        continue;
      }
      // Outside any system: the outermost component is a system, those inside it containers.
      const chain = this.#parents(id);
      const root = chain[chain.length - 1];
      if (root === undefined) this.#elements.set(id, { id, keyword: 'softwareSystem' });
      else if (chain.length === 1)
        this.#elements.set(id, { id, keyword: 'container', parent: root });
      else this.#elements.set(id, { id, keyword: 'component', parent: chain[chain.length - 2]! });
    }
    const resources = view.all('resources');
    for (const [environment] of view.all('environments')) {
      const inside = this.#nodesOf(environment);
      if (inside.size === 0) continue;
      // In the order of the model.
      this.#inside.set(
        environment,
        new Set(resources.map(([id]) => id).filter((id) => inside.has(id))),
      );
    }
    for (const [id, resource] of resources) {
      const parent = text(resource['parent']);
      if ([...this.#inside.values()].some((inside) => inside.has(id))) {
        this.#nodes.set(id, parent);
      } else if (parent === undefined) {
        const message =
          'Structurizr places deployment nodes in deployment environments: set "environment"';
        view.report('export-left-out', message, id, 'environment');
      }
    }
  }

  /**
   * The resources of an environment: those that name it or are in one that does, and those that
   * something is deployed on in it. With them, the resources that they are in, such as the account
   * and the network of a cluster, and what is in these without belonging to any environment, such
   * as a VPN that all of them share.
   */
  #nodesOf(environment: string): Set<string> {
    const resources = this.#view.all('resources');
    const inside = new Set<string>();
    const add = (id: string): void => {
      for (const one of [id, ...this.#parents(id)]) inside.add(one);
    };
    for (const [id] of resources) {
      if (this.#environmentOf(id) === environment) add(id);
      if (this.#deployedOn(id, environment).length > 0) add(id);
    }
    const shared = resources.filter(([id]) => this.#isShared(id)).map(([id]) => id);
    for (const id of shared) {
      if (this.#parents(id).some((holder) => inside.has(holder))) inside.add(id);
    }
    return inside;
  }

  /** The environment that a resource names, else that of the resource it is in. */
  #environmentOf(id: string): string | undefined {
    return [id, ...this.#parents(id)]
      .map((one) => text(this.#view.get(one)?.['environment']))
      .find((environment) => environment !== undefined);
  }

  /** Whether neither a resource nor anything in it belongs to an environment. */
  #isShared(id: string): boolean {
    const view = this.#view;
    if (this.#environmentOf(id) !== undefined) return false;
    return view
      .all('resources')
      .filter(([other]) => other === id || this.#parents(other).includes(id))
      .every(
        ([other, resource]) =>
          text(resource['environment']) === undefined &&
          view
            .all('deployments')
            .every(([, deployment]) => !texts(deployment['resources']).includes(other)),
      );
  }

  /** What is deployed on a resource in an environment: its own, else that of the resource. */
  #deployedOn(id: string, environment: string): Array<[string, Json]> {
    return this.#view
      .all('deployments')
      .filter(([, deployment]) => texts(deployment['resources']).includes(id))
      .filter(([, deployment]) => {
        return (text(deployment['environment']) ?? this.#environmentOf(id)) === environment;
      });
  }

  /** The components or resources that one is inside, from its parent outwards. */
  #parents(id: string): string[] {
    const chain: string[] = [];
    for (let current = text(this.#view.get(id)?.['parent']); current !== undefined;) {
      if (chain.includes(current) || current === id) break;
      chain.push(current);
      current = text(this.#view.get(current)?.['parent']);
    }
    return chain;
  }

  /** The nearest component above an inner component that has a system: its C4 container. */
  #containerOf(id: string): string | undefined {
    const seen = new Set<string>();
    for (let current = text(this.#view.get(id)?.['parent']); current !== undefined;) {
      if (seen.has(current)) return undefined;
      seen.add(current);
      const component = this.#view.get(current);
      if (text(component?.['system']) !== undefined) return current;
      current = text(component?.['parent']);
    }
    return undefined;
  }

  /**
   * DSL identifiers: the qualified identifier with "/" written as "__" and "." as "_". Element
   * names must be unique among their siblings: names that repeat get the identifier added.
   */
  #assignIdentifiers(): void {
    const view = this.#view;
    const taken = new Map<string, string>();
    for (const id of view.ids()) {
      const identifier = id.replace('/', '__').replace(/\./g, '_');
      const other = taken.get(identifier);
      if (other !== undefined) {
        const message = `the identifier "${id}" becomes the Structurizr identifier "${identifier}", which "${other}" also becomes`;
        view.report('export-invalid-name', message, id);
      }
      taken.set(identifier, id);
      this.#identifiers.set(id, identifier);
    }
    const scopes = new Map<string, string[]>();
    const add = (scope: string, id: string): void => {
      scopes.set(scope, [...(scopes.get(scope) ?? []), id]);
    };
    for (const element of this.#elements.values()) {
      const scope =
        element.keyword === 'person' || element.keyword === 'softwareSystem'
          ? element.keyword
          : `${element.keyword}:${element.parent ?? ''}`;
      add(scope, element.id);
    }
    for (const [id] of view.all('environments')) add('environment', id);
    for (const [id, parent] of this.#nodes) if (parent !== undefined) add(`node:${parent}`, id);
    // The outermost nodes: one that is in several environments has the same name in each.
    for (const [environment] of this.#inside) {
      for (const id of this.#topNodes(environment)) add(`nodes:${environment}`, id);
    }
    for (const ids of scopes.values()) {
      const counts = new Map<string, number>();
      for (const id of ids) counts.set(view.name(id), (counts.get(view.name(id)) ?? 0) + 1);
      for (const id of ids) {
        const name = view.name(id);
        if ((counts.get(name) ?? 0) > 1) this.#names.set(id, `${name} (${id})`);
        else if (!this.#names.has(id)) this.#names.set(id, name);
      }
    }
    for (const [id] of this.#nodes) {
      const environments = this.#environmentsWith(id);
      if (environments.length > 1) this.#copy(id, environments);
    }
  }

  /** The environments that have a node. */
  #environmentsWith(id: string): string[] {
    return [...this.#inside]
      .filter(([, nodes]) => nodes.has(id))
      .map(([environment]) => environment);
  }

  /** Identifiers for what several environments have; those of the model have no "--". */
  #copy(id: string, environments: readonly string[]): void {
    const identifier = this.#identifiers.get(id) ?? id;
    this.#copies.set(
      id,
      new Map(
        environments.map((one) => [one, `${identifier}--${this.#identifiers.get(one) ?? one}`]),
      ),
    );
  }

  /** The identifier in the DSL, in an environment for what several of them have. */
  #identifier(id: string, environment?: string): string {
    const copy = environment === undefined ? undefined : this.#copies.get(id)?.get(environment);
    return copy ?? this.#identifiers.get(id) ?? id;
  }

  /**
   * Software systems by the domain of their group: their own domain, or that of the nearest parent;
   * components that are software systems by their own domain.
   */
  #groups(): Map<string | undefined, string[]> {
    const view = this.#view;
    const groups = new Map<string | undefined, string[]>();
    for (const [id] of view.all('components')) {
      if (this.#elements.get(id)?.keyword !== 'softwareSystem') continue;
      const domain = text(view.get(id)?.['domain']);
      groups.set(domain, [...(groups.get(domain) ?? []), id]);
    }
    for (const [id] of view.all('systems')) {
      let domain: string | undefined;
      const seen = new Set<string>();
      for (let current: string | undefined = id; current !== undefined && !seen.has(current);) {
        seen.add(current);
        domain = text(view.get(current)?.['domain']);
        if (domain !== undefined) break;
        current = text(view.get(current)?.['parent']);
      }
      groups.set(domain, [...(groups.get(domain) ?? []), id]);
    }
    for (const ids of groups.values()) ids.sort(compare);
    // Parent domains hold the groups of their subdomains, even without systems of their own.
    for (const domain of [...groups.keys()]) {
      for (let current = domain; current !== undefined;) {
        const parent = text(view.get(current)?.['parent']);
        if (parent === undefined) break;
        if (!groups.has(parent)) groups.set(parent, []);
        current = parent;
      }
    }
    return groups;
  }

  #writeGroups(groups: Map<string | undefined, string[]>, parent: string | undefined): void {
    const view = this.#view;
    const domains = [...groups.keys()]
      .filter((domain): domain is string => domain !== undefined)
      .filter((domain) => text(view.get(domain)?.['parent']) === parent)
      .sort(compare);
    const names = new Map<string, number>();
    for (const domain of domains)
      names.set(view.name(domain), (names.get(view.name(domain)) ?? 0) + 1);
    for (const domain of domains) {
      let name = view.name(domain);
      if ((names.get(name) ?? 0) > 1) name = `${name} (${domain})`;
      if (name.includes(GROUP_SEPARATOR) && this.#nested) {
        const message = `the domain name "${name}" cannot be a Structurizr group name, as "${GROUP_SEPARATOR}" separates nested groups`;
        view.report('export-invalid-name', message, domain, 'name');
      }
      this.#out.gap();
      this.#out.open('group', quote(name));
      for (const id of groups.get(domain) ?? []) this.#system(id);
      this.#writeGroups(groups, domain);
      this.#out.close();
    }
  }

  #person(id: string): void {
    const actor = this.#view.get(id) ?? {};
    this.#element('person', id, actor, [], () => undefined);
  }

  #system(id: string): void {
    const system = this.#view.get(id) ?? {};
    // A component as a system keeps its technologies and domain as properties; a system its parent.
    const extra =
      this.#view.type(id) === 'component'
        ? ['technologies']
        : text(system['parent']) === undefined
          ? []
          : ['parent'];
    this.#element('softwareSystem', id, system, extra, () => {
      for (const container of this.#children(id, 'container')) {
        const component = this.#view.get(container) ?? {};
        this.#element('container', container, component, [], () => {
          for (const inner of this.#children(container, 'component')) {
            const value = this.#view.get(inner) ?? {};
            // A component inside an inner component keeps its parent as a property.
            const parent = text(value['parent']) === container ? [] : ['parent'];
            this.#element('component', inner, value, parent, () => undefined);
          }
        });
      }
    });
  }

  #children(parent: string, keyword: Element['keyword']): string[] {
    return [...this.#elements.values()]
      .filter((element) => element.keyword === keyword && element.parent === parent)
      .map((element) => element.id)
      .sort(compare);
  }

  /**
   * Writes `identifier = keyword "name"` with a block of attributes and children. `kept` names
   * members that would otherwise count as mapped, but stay properties.
   */
  #element(
    keyword: string,
    id: string,
    entity: Json,
    kept: readonly string[],
    children: () => void,
  ): void {
    const type = this.#view.type(id) ?? '';
    const used = new Set(
      ['name', 'formats', ...(MAPPED[type] ?? [])].filter((member) => !kept.includes(member)),
    );
    if (type === 'component' && text(entity['parent']) !== undefined && !kept.includes('parent')) {
      used.add('parent');
    }
    const tags = [
      ...(text(entity['kind']) === undefined ? [] : [String(entity['kind'])]),
      ...(entity['external'] === true ? ['External'] : []),
      ...texts(entity['tags']),
    ];
    const out = this.#out;
    out.open(this.#identifier(id), '=', keyword, quote(this.#names.get(id) ?? this.#view.name(id)));
    this.#description(entity, used, false);
    const technologies = technologyNames(entity['technologies']);
    if (technologies.length > 0 && (keyword === 'container' || keyword === 'component')) {
      out.line('technology', quote(technologies.join(', ')));
    }
    this.#attributes(id, entity, used, tags);
    children();
    out.close(true);
  }

  #description(entity: Json, used: Set<string>, name: boolean): void {
    for (const member of name ? ['name', 'summary', 'description'] : ['summary', 'description']) {
      const value = text(entity[member]);
      if (value === undefined) continue;
      used.add(member);
      this.#out.line('description', quote(value.trimEnd()));
      return;
    }
  }

  /** Tags, the URL of the first link, properties and perspectives. */
  #attributes(id: string, entity: Json, used: Set<string>, tags: readonly string[]): void {
    const out = this.#out;
    used.add('tags');
    const written: string[] = [];
    for (const tag of tags) {
      if (tag.includes(',')) {
        const message = `the tag "${tag}" cannot be a Structurizr tag, as "," separates tags; it is left out`;
        this.#view.report('export-left-out', message, id, 'tags');
      } else if (!written.includes(tag)) {
        written.push(tag);
      }
    }
    if (written.length > 0) out.line('tags', ...written.map(quote));
    this.#tags.set(id, written);
    const links = list(entity['links']);
    used.add('links');
    if (links[0] !== undefined) out.line('url', quote(String(links[0]['url'])));
    // Further links, and what the first one holds besides its URL, keep all links as a property.
    const more = links.length > 1 || Object.keys(links[0] ?? {}).some((key) => key !== 'url');
    const properties = this.#properties(entity, used, more ? links : []);
    if (properties.length > 0) {
      out.open('properties');
      for (const [key, value] of properties) out.line(quote(key), quote(value));
      out.close();
    }
    const perspectives = list(this.#view.block(id, 'structurizr')['perspectives']);
    if (perspectives.length > 0) {
      out.open('perspectives');
      for (const perspective of perspectives) {
        const value = text(perspective['value']);
        out.line(
          quote(String(perspective['name'])),
          quote(String(perspective['description'])),
          ...(value === undefined ? [] : [quote(value)]),
        );
      }
      out.close();
    }
  }

  /** The members without a place of their own, then the entries of "properties", as strings. */
  #properties(entity: Json, used: Set<string>, links: Json[]): Array<[string, string]> {
    const result = new Map<string, string>();
    for (const [key, value] of Object.entries(entity)) {
      if (used.has(key) || key === 'properties' || MODEL_RECORD_MEMBERS.includes(key)) continue;
      result.set(key, this.#stringOf(key, value));
    }
    if (links.length > 0) result.set('links', JSON.stringify(links));
    for (const [key, value] of Object.entries(record(entity['properties']) ?? {})) {
      result.set(key, String(value));
    }
    return [...result].sort(([a], [b]) => compare(a, b));
  }

  #stringOf(key: string, value: unknown): string {
    if (key === 'source' && record(value) !== undefined) {
      return this.#view.sourceUrl(value) ?? JSON.stringify(value);
    }
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      return value.join(', ');
    }
    return JSON.stringify(value);
  }

  // Relationships

  /** What a reference at an end of a relationship stands for: the provider of an interface. */
  #endOf(ref: string): string {
    return this.#view.type(ref) === 'interface' ? String(this.#view.get(ref)?.['provider']) : ref;
  }

  /** The element or node that a written element or node is in. */
  #parentOf(id: string): string | undefined {
    return this.#elements.get(id)?.parent ?? this.#nodes.get(id);
  }

  /** The elements or nodes that a written element or node is in, the nearest first. */
  #ancestors(id: string): string[] {
    const ancestors: string[] = [];
    for (
      let current = this.#parentOf(id);
      current !== undefined;
      current = this.#parentOf(current)
    ) {
      if (ancestors.includes(current)) break;
      ancestors.push(current);
    }
    return ancestors;
  }

  /**
   * The interactions and relationships whose ends `written` accepts: elements of the static model,
   * or deployment and infrastructure nodes. Structurizr derives relationships between the elements
   * that contain their ends; writing higher levels first keeps those from clashing with written
   * ones. Between nodes, each environment that has both ends has the relationship.
   */
  #relationships(written: (id: string) => boolean, nodes = false): void {
    const view = this.#view;
    const candidates: Array<{ id: string; source: string; target: string; depth: number }> = [];
    for (const [id, entity] of [...view.all('interactions'), ...view.all('relationships')]) {
      const source = this.#endOf(String(entity['source']));
      const target = this.#endOf(String(entity['target']));
      if (!written(source) || !written(target)) continue;
      const depth = this.#ancestors(source).length + this.#ancestors(target).length;
      candidates.push({ id, source, target, depth });
    }
    candidates.sort((a, b) => a.depth - b.depth || compare(a.id, b.id));
    const seen = new Set<string>();
    for (const { id, source, target } of candidates) {
      const entity = view.get(id) ?? {};
      if (this.#ancestors(target).includes(source) || this.#ancestors(source).includes(target)) {
        const message =
          'Structurizr has no relationships between an element and an element inside it';
        view.report('export-left-out', message, id);
        continue;
      }
      const key = JSON.stringify([source, target, this.#relationshipDescription(entity)]);
      if (seen.has(key)) {
        const message =
          'Structurizr allows one relationship with the same description between two elements';
        view.report('export-left-out', message, id);
        this.#connected.add(id); // the other one connects the same elements
        continue;
      }
      seen.add(key);
      this.#connected.add(id);
      this.#related.add(id);
      this.#connect(source, target);
      if (!nodes) {
        this.#relationship(id, source, target, entity);
        continue;
      }
      const [from, to] = [this.#environmentsWith(source), this.#environmentsWith(target)];
      const both = from.filter((environment) => to.includes(environment));
      if (both.length === 0) this.#relationship(id, source, target, entity, from[0], to[0]);
      if (both.length > 1) this.#copy(id, both);
      for (const one of both) this.#relationship(id, source, target, entity, one, one);
    }
  }

  /** Makes neighbours of the ends of a relationship, and of the elements that hold them. */
  #connect(source: string, target: string): void {
    const sources = [source, ...this.#ancestors(source)];
    const targets = [target, ...this.#ancestors(target)];
    for (const one of sources) {
      if (targets.includes(one)) continue;
      for (const other of targets) {
        if (sources.includes(other)) continue;
        for (const [a, b] of [
          [one, other],
          [other, one],
        ] as const) {
          this.#neighbours.set(a, (this.#neighbours.get(a) ?? new Set()).add(b));
        }
      }
    }
  }

  #relationshipDescription(entity: Json): string {
    const type = text(entity['type']);
    return (
      text(entity['name']) ??
      text(entity['summary']) ??
      text(entity['description']) ??
      (type === undefined ? '' : type.replace(/-/g, ' '))
    );
  }

  #relationship(
    id: string,
    source: string,
    target: string,
    entity: Json,
    from?: string,
    to?: string,
  ): void {
    const view = this.#view;
    const used = new Set(['name', 'formats', ...(MAPPED[view.type(id) ?? ''] ?? [])]);
    // The relationship connects the provider of an interface; the interface stays a property.
    for (const end of ['source', 'target']) {
      if (view.type(String(entity[end])) === 'interface') used.delete(end);
    }
    for (const member of ['name', 'summary', 'description']) {
      if (text(entity[member]) !== undefined) {
        used.add(member);
        break;
      }
    }
    const technology = [
      ...(text(entity['protocol']) === undefined ? [] : [String(entity['protocol'])]),
      ...technologyNames(entity['technologies']),
    ].join(', ');
    const style = text(entity['style']);
    const tags = [
      ...(style === undefined ? [] : [style === 'synchronous' ? 'Synchronous' : 'Asynchronous']),
      ...(text(entity['type']) === undefined ? [] : [String(entity['type'])]),
      ...texts(entity['tags']),
    ];
    const out = this.#out;
    out.open(
      this.#identifier(id, from),
      '=',
      this.#identifier(source, from),
      '->',
      this.#identifier(target, to),
      quote(this.#relationshipDescription(entity)),
      ...(technology === '' ? [] : [quote(technology)]),
    );
    this.#attributes(id, entity, used, tags);
    out.close(true);
  }

  // Deployment

  /** The nodes of an environment that are not inside another one. */
  #topNodes(environment: string): string[] {
    const inside = [...(this.#inside.get(environment) ?? [])];
    return inside.filter((id) => this.#nodes.get(id) === undefined);
  }

  /** The element that a deployment places: a container or a software system, else none. */
  #deployedElement(deployment: Json): string | undefined {
    const id = text(deployment['component']) ?? text(deployment['system']);
    const keyword = id === undefined ? undefined : this.#elements.get(id)?.keyword;
    return keyword === 'container' || keyword === 'softwareSystem' ? id : undefined;
  }

  #environments(): void {
    const view = this.#view;
    for (const [id, deployment] of view.all('deployments')) {
      if (texts(deployment['resources']).length === 0) {
        const message = 'Structurizr places instances in deployment nodes: set "resources"';
        view.report('export-left-out', message, id, 'resources');
      }
      if (this.#deployedElement(deployment) === undefined) {
        const message =
          'Structurizr deploys containers and software systems only, not inner components';
        view.report('export-left-out', message, id, 'component');
      }
    }
    for (const [id] of view.all('environments')) {
      const top = this.#topNodes(id);
      const out = this.#out;
      const name = quote(this.#names.get(id) ?? view.name(id));
      if (top.length === 0) {
        out.line(this.#identifier(id), '=', 'deploymentEnvironment', name);
        continue;
      }
      out.open(this.#identifier(id), '=', 'deploymentEnvironment', name);
      for (const resource of top) this.#node(resource, id);
      out.close();
      out.gap();
    }
  }

  /**
   * A resource in an environment: a deployment node, or an infrastructure node if its block says
   * so.
   */
  #node(id: string, environment: string): void {
    const view = this.#view;
    const resource = view.get(id) ?? {};
    const children = view.all('resources').filter(([, other]) => other['parent'] === id);
    let keyword = 'deploymentNode';
    if (view.block(id, 'structurizr')['infrastructureNode'] === true) {
      const holds = view
        .all('deployments')
        .some(([, deployment]) => texts(deployment['resources']).includes(id));
      if (text(resource['parent']) !== undefined && children.length === 0 && !holds) {
        keyword = 'infrastructureNode';
        this.#infrastructure.add(id);
      } else {
        const message =
          'Structurizr has no place for "infrastructureNode" of a resource that is not inside another one, or that holds resources or deployments; it is left out';
        if (this.#environmentsWith(id)[0] === environment) {
          view.report('export-ignored-member', message, id, 'formats');
        }
      }
    }
    const used = new Set(['name', 'formats', ...(MAPPED['resource'] ?? [])]);
    // A node is in its parent; the environment it also names stays a property.
    if (text(resource['parent']) !== undefined) used.delete('environment');
    // Infrastructure nodes have no instances: the member stays a property.
    if (keyword === 'infrastructureNode') used.delete('instances');
    const tags = [
      ...(text(resource['kind']) === undefined ? [] : [String(resource['kind'])]),
      ...texts(resource['tags']),
    ];
    const out = this.#out;
    const name = quote(this.#names.get(id) ?? view.name(id));
    out.open(this.#identifier(id, environment), '=', keyword, name);
    this.#description(resource, used, false);
    const technologies = technologyNames(resource['technologies']);
    if (technologies.length > 0) out.line('technology', quote(technologies.join(', ')));
    this.#attributes(id, resource, used, tags);
    const instances = resource['instances'];
    if (typeof instances === 'number' && keyword === 'deploymentNode') {
      out.line('instances', String(instances));
    }
    const inside = this.#inside.get(environment);
    for (const [child] of children) if (inside?.has(child)) this.#node(child, environment);
    for (const [deployment, value] of this.#deployedOn(id, environment)) {
      this.#instance(deployment, value);
    }
    out.close(true);
  }

  #instance(id: string, deployment: Json): void {
    const element = this.#deployedElement(deployment);
    if (element === undefined) return; // reported
    const keyword =
      this.#elements.get(element)?.keyword === 'container'
        ? 'containerInstance'
        : 'softwareSystemInstance';
    const used = new Set(['formats', ...(MAPPED['deployment'] ?? [])]);
    const checks = list(deployment['healthChecks']);
    // Health checks with members that the DSL has no place for also stay a property.
    const known = ['name', 'url', 'interval', 'timeout'];
    if (checks.some((check) => Object.keys(check).some((key) => !known.includes(key)))) {
      used.delete('healthChecks');
    }
    const out = this.#out;
    out.open(keyword, this.#identifier(element));
    this.#description(deployment, used, true);
    this.#attributes(id, deployment, used, texts(deployment['tags']));
    for (const check of checks) {
      const interval =
        typeof check['interval'] === 'number' ? String(check['interval']) : undefined;
      const timeout = typeof check['timeout'] === 'number' ? String(check['timeout']) : undefined;
      out.line(
        'healthCheck',
        quote(String(check['name'])),
        quote(String(check['url'])),
        // The timeout comes after the interval, which Structurizr sets to 60 seconds by default.
        ...(interval !== undefined || timeout !== undefined ? [interval ?? '60'] : []),
        ...(timeout === undefined ? [] : [timeout]),
      );
    }
    out.close(true);
  }

  // Views

  /**
   * A dynamic view of a flow: the flow's own generated one, or a view of the model. Without a
   * scope of its own, its scope is the one software system whose containers or components the
   * flow names; else it is unscoped. Elements become the level that the scope shows: inside a
   * container scope components, inside a system scope containers, and elsewhere software systems.
   */
  #dynamic(flowId: string, flow: Json, own?: { id: string; entity: Json }): boolean {
    const view = this.#view;
    const at = own?.id ?? flowId;
    const steps = this.#flowSteps(flow['steps'], new Set([flowId]));
    const ends = flatten(steps).flatMap((step) => [step.source, step.target]);
    let scope = own === undefined ? undefined : text(own.entity['scope']);
    if (scope !== undefined) {
      const keyword = this.#elements.get(scope)?.keyword;
      if (keyword !== 'softwareSystem' && keyword !== 'container') {
        const message =
          'Structurizr scopes dynamic views to software systems and containers: the scope is neither, so the view is left out';
        view.report('export-left-out', message, at, 'scope');
        return false;
      }
    } else {
      const inner = new Set(
        ends
          .filter((end) => {
            const keyword = this.#elements.get(end)?.keyword;
            return keyword === 'container' || keyword === 'component';
          })
          .map((end) => this.#systemOf(end)),
      );
      const [only] = inner;
      scope = inner.size === 1 && !ends.includes(String(only)) ? only : undefined;
    }
    const scoped = scope === undefined ? undefined : this.#elements.get(scope);
    const scopeSystem = scope === undefined ? undefined : this.#systemOf(scope);
    const lift = (end: string): string => {
      const element = this.#elements.get(end);
      if (element === undefined || element.keyword === 'person') return end;
      const system = this.#systemOf(end);
      if (scoped === undefined || system !== scopeSystem) return system;
      if (element.keyword === 'component' && element.parent === scope) return end;
      return element.keyword === 'component' ? String(element.parent) : end;
    };
    const isWritten = (step: FlowLine): boolean => {
      const [source, target] = [lift(step.source), lift(step.target)];
      return source !== target && source !== scope && target !== scope;
    };
    if (!flatten(steps).some(isWritten)) {
      const message =
        'a Structurizr dynamic view needs interactions between elements: the flow has none, so it has no view';
      view.report('export-left-out', message, at, own === undefined ? 'steps' : 'flow');
      return false;
    }
    if (own !== undefined && !flatten(steps).every(isWritten)) {
      const message =
        'Structurizr shows no interactions in a dynamic view with its scope, or inside one element of it; they are left out';
      view.report('export-left-out', message, at, 'scope');
    }
    const out = this.#out;
    const write = (items: FlowItem[]): void => {
      for (const item of items) {
        if ('branches' in item) {
          const branches = item.branches.filter((branch) => flatten(branch).some(isWritten));
          if (branches.length === 1) write(branches[0]!);
          if (branches.length < 2) continue;
          out.open();
          for (const branch of branches) {
            out.open();
            write(branch);
            out.close();
          }
          out.close();
        } else if (isWritten(item)) {
          out.line(
            this.#identifier(lift(item.source)),
            '->',
            this.#identifier(lift(item.target)),
            quote(item.description),
          );
        }
      }
    };
    const scopeToken = scope === undefined ? '*' : this.#identifier(scope);
    if (own === undefined) {
      const identifier = this.#identifier(flowId);
      const summary = text(flow['summary']);
      out.open(
        'dynamic',
        scopeToken,
        quote(identifier),
        ...(summary === undefined ? [] : [quote(summary)]),
      );
      write(steps);
      const name = text(flow['name']);
      if (name !== undefined) out.line('title', quote(name));
      out.line('autoLayout');
      out.close();
    } else {
      const header = this.#viewHeader(own.id, own.entity);
      const summary = text(flow['summary']);
      if (header.length === 1 && summary !== undefined) header.push(quote(summary));
      out.open('dynamic', scopeToken, ...header);
      write(steps);
      this.#viewBody(own.id, own.entity, new Set(['scope', 'flow']));
      out.close();
    }
    return true;
  }

  /**
   * The interaction steps between elements that the DSL relates, in the order they are written:
   * the branches of choices, failure paths and the steps of subflows in line, each subflow once on
   * a path; parallel branches as branches. A response goes from the target to the source.
   */
  #flowSteps(steps: unknown, flows: ReadonlySet<string>): FlowItem[] {
    const view = this.#view;
    const items: FlowItem[] = [];
    for (const step of list(steps)) {
      const kind = text(step['kind']);
      const interaction = text(step['interaction']);
      if (kind === 'interaction' && interaction !== undefined && this.#connected.has(interaction)) {
        const entity = view.get(interaction) ?? {};
        const source = this.#endOf(String(entity['source']));
        const target = this.#endOf(String(entity['target']));
        const response = step['leg'] === 'response';
        if (this.#elements.has(source) && this.#elements.has(target)) {
          items.push({
            source: response ? target : source,
            target: response ? source : target,
            description: text(step['description']) ?? this.#relationshipDescription(entity),
          });
        }
      }
      const branches = list(step['branches']).map((branch) =>
        this.#flowSteps(branch['steps'], flows),
      );
      if (kind === 'parallel') items.push({ branches });
      else items.push(...branches.flat());
      for (const path of [step['onFailure'], step['onTimeout']]) {
        items.push(...this.#flowSteps(record(path)?.['steps'], flows));
      }
      const flow = text(step['flow']);
      if (kind === 'subflow' && flow !== undefined && !flows.has(flow)) {
        items.push(...this.#flowSteps(view.get(flow)?.['steps'], new Set([...flows, flow])));
      }
    }
    return items;
  }

  /** The software system of an element; a person has none, and stays itself. */
  #systemOf(id: string): string {
    let current = id;
    for (let element = this.#elements.get(current); element?.parent !== undefined;) {
      current = element.parent;
      element = this.#elements.get(current);
    }
    return current;
  }

  /** The views of the model, or else generated ones; then the styles. */
  #views(): void {
    const out = this.#out;
    out.open('views');
    const own = this.#view.all('views').filter(([, entity]) => entity['kind'] !== 'data');
    if (own.length === 0) this.#generatedViews();
    else this.#ownViews(own);
    this.#styles();
    out.close();
  }

  /** Generated views: the landscape, a context and container view per system, a component view
   * per container with components, a deployment view per environment and a dynamic view per flow. */
  #generatedViews(): void {
    const view = this.#view;
    const out = this.#out;
    const autoLayout = (...header: string[]): void => {
      out.open(...header);
      out.line('include', '*');
      out.line('autoLayout');
      out.close();
    };
    if (this.#elements.size > 0) autoLayout('systemLandscape', quote('landscape'));
    const systems = [...this.#elements.values()]
      .filter((element) => element.keyword === 'softwareSystem')
      .map((element) => element.id)
      .sort(compare);
    for (const id of systems) {
      if (view.get(id)?.['external'] === true) continue;
      const identifier = this.#identifier(id);
      autoLayout('systemContext', identifier, quote(`${identifier}-context`));
      if (this.#children(id, 'container').length > 0) {
        autoLayout('container', identifier, quote(`${identifier}-containers`));
      }
    }
    for (const element of [...this.#elements.values()].sort((a, b) => compare(a.id, b.id))) {
      if (element.keyword !== 'container' || this.#children(element.id, 'component').length === 0) {
        continue;
      }
      const identifier = this.#identifier(element.id);
      autoLayout('component', identifier, quote(`${identifier}-components`));
    }
    for (const [id] of view.all('environments')) {
      if (this.#topNodes(id).length === 0) continue;
      const identifier = this.#identifier(id);
      autoLayout('deployment', '*', identifier, quote(`${identifier}-deployment`));
    }
    for (const [id, flow] of view.all('flows')) this.#dynamic(id, flow);
  }

  /** The views of the model; filtered views after the others, as they name their base. */
  #ownViews(views: Array<[string, Json]>): void {
    const written = new Set<string>();
    const ordered = [
      ...views.filter(([, entity]) => entity['kind'] !== 'filtered'),
      ...views.filter(([, entity]) => entity['kind'] === 'filtered'),
    ];
    for (const [id, entity] of ordered) {
      if (this.#ownView(id, entity, written)) written.add(id);
    }
  }

  #ownView(id: string, entity: Json, written: ReadonlySet<string>): boolean {
    const view = this.#view;
    const out = this.#out;
    const kind = text(entity['kind']);
    const scope = text(entity['scope']);
    const keyword = scope === undefined ? undefined : this.#elements.get(scope)?.keyword;
    const leaveOut = (message: string, member: string): false => {
      view.report('export-left-out', `${message}, so the view is left out`, id, member);
      return false;
    };
    switch (kind) {
      case 'landscape': {
        const inside = this.#landscapeScope(entity);
        if (inside === undefined) {
          return this.#staticView(id, entity, ['systemLandscape'], { level: 0 });
        }
        const level = LEVELS[this.#elements.get(inside)!.keyword] + 1;
        return this.#staticView(
          id,
          entity,
          [level === 1 ? 'container' : 'component', this.#identifier(inside)],
          { level, scope: inside },
        );
      }
      case 'context':
      case 'container':
        if (keyword !== 'softwareSystem') {
          return leaveOut('the scope is not a software system in Structurizr', 'scope');
        }
        return this.#staticView(
          id,
          entity,
          [kind === 'context' ? 'systemContext' : 'container', this.#identifier(String(scope))],
          { level: kind === 'context' ? 0 : 1, scope: String(scope) },
        );
      case 'component':
        if (keyword !== 'container') {
          return leaveOut(
            'the scope is not a container in Structurizr: a component with a "system"',
            'scope',
          );
        }
        return this.#staticView(id, entity, ['component', this.#identifier(String(scope))], {
          level: 2,
          scope: String(scope),
        });
      case 'deployment': {
        if (scope !== undefined && keyword !== 'softwareSystem') {
          return leaveOut('the scope is not a software system in Structurizr', 'scope');
        }
        const environment = String(entity['environment']);
        if (this.#topNodes(environment).length === 0) {
          return leaveOut('the environment has no deployment nodes in Structurizr', 'environment');
        }
        return this.#staticView(
          id,
          entity,
          [
            'deployment',
            scope === undefined ? '*' : this.#identifier(scope),
            this.#identifier(environment),
          ],
          {
            level: 1,
            places: this.#placesIn(environment),
            environment,
            ...(scope === undefined ? {} : { scope }),
          },
        );
      }
      case 'dynamic': {
        const flow = text(entity['flow']);
        const value = flow === undefined ? undefined : view.get(flow);
        if (flow === undefined || value === undefined)
          return leaveOut('the flow is not in the model', 'flow');
        return this.#dynamic(flow, value, { id, entity });
      }
      case 'filtered': {
        const base = text(entity['base']);
        if (base === undefined || !written.has(base)) {
          return leaveOut('its base view is not written', 'base');
        }
        if (record(view.get(base)?.['layout'])?.['automatic'] !== false) {
          return leaveOut('Structurizr filters only views without automatic layout', 'base');
        }
        const filter = record(entity['filter']) ?? {};
        const tags = texts(filter['tags']);
        const used = new Set(['kind', 'base', 'filter', 'description', 'formats']);
        const header = this.#viewHeader(id, entity);
        for (const member of ['name', 'title']) used.add(member);
        this.#ignored(id, entity, used, 'filtered views');
        out.line(
          'filtered',
          quote(this.#identifier(base)),
          String(filter['mode']),
          quote(tags.join(',')),
          ...header,
        );
        return true;
      }
      default:
        return false;
    }
  }

  /** The key, and the description if there is one, of a view. */
  #viewHeader(id: string, entity: Json): string[] {
    const description = text(entity['description']);
    return [
      quote(this.#identifier(id)),
      ...(description === undefined ? [] : [quote(description)]),
    ];
  }

  /** A view that shows elements: what it includes and excludes, then the rest of its body. */
  #staticView(id: string, entity: Json, header: string[], frame: Frame): boolean {
    const out = this.#out;
    const include = this.#included(id, entity, header[0]!, frame);
    const { environment } = frame;
    const expressions = this.#expressions(include, environment);
    if (expressions.length === 0) {
      const message = 'Structurizr can show nothing that it includes, so the view is left out';
      this.#view.report('export-left-out', message, id, 'include');
      return false;
    }
    const exclude = this.#excluded(entity, frame);
    const context = frame.places === undefined && frame.level === 0 ? frame.scope : undefined;
    const spared = this.#spared(id, exclude, context, frame);
    const excluded = this.#expressions(exclude, environment, spared);
    out.open(...header, ...this.#viewHeader(id, entity));
    out.line('include', ...expressions);
    if (excluded.length > 0) out.line('exclude', ...excluded);
    const steps = this.#animation(id, entity, frame, (element) => {
      if (element === context) return true;
      if (this.#selects(exclude, element, frame)) return false;
      // Of an element and those inside it, a view shows the ones that it comes to first.
      return (
        this.#selects(include, element, frame) &&
        !this.#rivals(element, frame).some((other) => this.#selects(include, other, frame))
      );
    });
    const used = new Set(['scope', 'environment', 'include', 'exclude']);
    const named = steps.map((step) => step.map((one) => this.#identifier(one, environment)));
    this.#viewBody(id, entity, used, named);
    out.close();
    return true;
  }

  /**
   * The scope of the container or component view that shows a landscape naming inner elements,
   * which a landscape of Structurizr, of people and software systems, cannot hold: the element
   * that holds most of the deepest ones. None when a landscape can show them all.
   */
  #landscapeScope(entity: Json): string | undefined {
    const include = record(entity['include']);
    if (include === undefined || include['all'] === true) return undefined;
    const named = [...new Set([...texts(include['elements']), ...texts(include['around'])])]
      .map((id) => this.#elements.get(id))
      .filter((element) => element !== undefined);
    const deepest = Math.max(0, ...named.map((element) => LEVELS[element.keyword]));
    if (deepest === 0) return undefined;
    const held = new Map<string, number>();
    for (const { keyword, parent } of named) {
      if (LEVELS[keyword] === deepest) held.set(parent!, (held.get(parent!) ?? 0) + 1);
    }
    return [...held].reduce((most, other) => (other[1] > most[1] ? other : most))[0];
  }

  /** What is in an environment: nodes, and what they deploy, each with the nodes that hold it. */
  #placesIn(environment: string): Map<string, Set<string>> {
    const places = new Map<string, Set<string>>();
    for (const id of this.#inside.get(environment) ?? []) {
      places.set(id, new Set([id, ...this.#ancestors(id)]));
    }
    for (const [resource, nodes] of [...places]) {
      for (const [, deployment] of this.#deployedOn(resource, environment)) {
        const element = this.#deployedElement(deployment);
        if (element === undefined) continue;
        places.set(element, new Set([...(places.get(element) ?? []), ...nodes]));
      }
    }
    return places;
  }

  /**
   * What a view shows for an element: itself, or the nearest one that holds it and that the view
   * can show. A deployment stands for what it deploys, whose instances Structurizr shows.
   */
  #standIn(id: string, frame: Frame): string | undefined {
    const { places, level } = frame;
    if (places !== undefined) {
      const deployed =
        this.#view.type(id) === 'deployment'
          ? this.#deployedElement(this.#view.get(id) ?? {})
          : undefined;
      const start = deployed ?? id;
      return [start, ...this.#ancestors(start)].find((one) => places.has(one));
    }
    return [id, ...this.#ancestors(id)].find((one) => {
      const element = this.#elements.get(one);
      return element !== undefined && LEVELS[element.keyword] <= level;
    });
  }

  /** What the view includes, with elements that it cannot show as the ones that hold them. */
  #included(id: string, entity: Json, keyword: string, frame: Frame): Selection {
    const include = record(entity['include']) ?? { all: true };
    const missing = new Set<string>();
    const changed = new Set<string>();
    const shown = (names: string[]): string[] => {
      const found = new Set<string>();
      for (const name of names) {
        const other = this.#standIn(name, frame);
        if (other === undefined) missing.add(name);
        else found.add(other);
        if (other !== undefined && other !== name && this.#view.type(name) !== 'deployment') {
          changed.add(name);
        }
      }
      return [...found];
    };
    const elements = shown(texts(include['elements']));
    const around = shown(texts(include['around']));
    if (changed.size > 0) {
      const message = `a ${keyword} view of Structurizr does not show ${quoted(changed)}, but the elements that hold them`;
      this.#view.report('export-changed', message, id, 'include');
    }
    if (missing.size > 0) {
      const message = `a ${keyword} view of Structurizr cannot show ${quoted(missing)}, which it leaves out`;
      this.#view.report('export-left-out', message, id, 'include');
    }
    return {
      ...this.#selection(include, frame),
      // Structurizr shows an element or those inside it: around these, it draws the boundary.
      elements: elements.filter((element) => {
        if (frame.places !== undefined) return true;
        return !elements.some((other) => this.#ancestors(other).includes(element));
      }),
      around,
    };
  }

  /** What the view excludes, of the elements that it can show. */
  #excluded(entity: Json, frame: Frame): Selection {
    const exclude = this.#selection(record(entity['exclude']) ?? {}, frame);
    const itself = (name: string): boolean => this.#standIn(name, frame) === name;
    return {
      ...exclude,
      elements: exclude.elements.filter(itself),
      around: exclude.around.filter(itself),
    };
  }

  #selection(selection: Json, { environment }: Frame): Selection {
    // Of a relationship that several environments have, a view of one of them can name its own.
    const named = (id: string): boolean => {
      const copies = this.#copies.get(id);
      return this.#related.has(id) && (copies === undefined || copies.has(environment ?? ''));
    };
    return {
      all: selection['all'] === true,
      elements: texts(selection['elements']),
      relationships: texts(selection['relationships']).filter(named),
      elementTags: texts(selection['elementTags']),
      relationshipTags: texts(selection['relationshipTags']),
      around: texts(selection['around']),
    };
  }

  /**
   * The scope of a context view, when what the view excludes holds it: Structurizr does not take
   * such a view, so the expressions have to spare the scope.
   */
  #spared(
    id: string,
    exclude: Selection,
    scope: string | undefined,
    frame: Frame,
  ): string | undefined {
    if (scope === undefined || !this.#selects(exclude, scope, frame)) return undefined;
    const message = 'Structurizr always shows the scope of a context view, so it stays';
    this.#view.report('export-left-out', message, id, 'exclude');
    return scope;
  }

  /** The DSL expressions of a selection, which spare an element if they have to. */
  #expressions(selection: Selection, environment?: string, spared?: string): string[] {
    const identifier = (id: string): string => this.#identifier(id, environment);
    const but = spared === undefined ? '' : ` && element!=${identifier(spared)}`;
    const around = (id: string): string => `->${identifier(id)}->`;
    return [
      ...(selection.all ? ['*'] : []),
      ...selection.elements.filter((id) => id !== spared).map(identifier),
      ...selection.relationships.map(identifier),
      ...selection.elementTags.map((tag) => quote(`element.tag==${tag}${but}`)),
      ...selection.relationshipTags.map((tag) => quote(`relationship.tag==${tag}`)),
      ...selection.around.map((id) => (but === '' ? around(id) : quote(`${around(id)}${but}`))),
    ];
  }

  /** Whether a selection holds an element, or an infrastructure node, in a view. */
  #selects(selection: Selection, id: string, frame: Frame): boolean {
    const { places, scope } = frame;
    const element = this.#elements.get(id);
    // A node brings what is in it, though in a view with a scope only the containers of the scope.
    const brought =
      scope === undefined || element?.keyword !== 'container' || element.parent === scope;
    const ones = [id, ...(brought ? (places?.get(id) ?? []) : [])];
    return (
      (selection.all && (places === undefined ? this.#showsByDefault(id, frame) : brought)) ||
      selection.elements.some((other) => ones.includes(other)) ||
      selection.elementTags.some((tag) => ones.some((one) => this.#tagsOf(one).includes(tag))) ||
      selection.around.some((other) => {
        const near = this.#neighbours.get(other);
        return ones.some((one) => one === other || near?.has(one) === true);
      })
    );
  }

  /** The tags of an element or node, with the ones that Structurizr gives it. */
  #tagsOf(id: string): string[] {
    const keyword =
      this.#elements.get(id)?.keyword ??
      (this.#infrastructure.has(id) ? 'infrastructureNode' : 'deploymentNode');
    return [...(this.#tags.get(id) ?? []), 'Element', DEFAULT_TAGS[keyword]];
  }

  /** The elements that a view cannot show together with an element: around it, or inside it. */
  #rivals(id: string, { places, level, scope }: Frame): string[] {
    if (level === 0) return [];
    return [...this.#elements.values()]
      .filter((other) => LEVELS[other.keyword] <= level && !this.#holds(other.id, scope))
      .map((other) => other.id)
      .filter((other) => {
        if (places !== undefined && !places.has(other)) return false;
        return this.#ancestors(id).includes(other) || this.#ancestors(other).includes(id);
      });
  }

  /** Whether an element is another one, or holds it. */
  #holds(id: string, other: string | undefined): boolean {
    return other !== undefined && (id === other || this.#ancestors(other).includes(id));
  }

  /** Whether a view of the static model with `include *` shows an element. */
  #showsByDefault(id: string, { level, scope }: Frame): boolean {
    if (scope === undefined) return true;
    const near = (other: string): boolean => this.#neighbours.get(other)?.has(id) === true;
    if (level === 0) return id === scope || near(scope);
    if (this.#parentOf(id) === scope) return true;
    // Around what is inside the scope: elements of the same system, and other people and systems.
    const nearby = this.#systemOf(id) === this.#systemOf(scope) || this.#parentOf(id) === undefined;
    return (
      nearby && [...this.#elements.values()].some((one) => one.parent === scope && near(one.id))
    );
  }

  /**
   * The steps of the animation, each with the elements that it adds. A step of Structurizr names
   * elements that the view shows; a node shows with what is in it.
   */
  #animation(
    id: string,
    entity: Json,
    frame: Frame,
    shows: (element: string) => boolean,
  ): string[][] {
    const { places, level, scope } = frame;
    // Only a context view shows its scope: in the others, what is in the scope shows instead.
    const outside = (one: string): boolean => level > 0 && this.#holds(one, scope);
    const seen = new Set<string>();
    const missing = new Set<string>();
    const animation = Array.isArray(entity['animation']) ? entity['animation'] : [];
    const steps = animation.map((step) => {
      const added: string[] = [];
      for (const name of texts(step)) {
        const element = this.#standIn(name, frame);
        const group =
          element === undefined || !this.#nodes.has(element)
            ? [element]
            : [...places!]
                .filter(([one, holders]) => {
                  return (
                    holders.has(element) &&
                    (this.#elements.has(one) || this.#infrastructure.has(one))
                  );
                })
                .map(([one]) => one);
        for (const one of group) {
          if (one === undefined || outside(one) || !shows(one)) missing.add(name);
          else if (!seen.has(one)) added.push(one);
          if (one !== undefined) seen.add(one);
        }
      }
      return added;
    });
    if (missing.size > 0) {
      const message = `Structurizr animates only what the view shows, which leaves out ${quoted(missing)}`;
      this.#view.report('export-left-out', message, id, 'animation');
    }
    return steps.filter((step) => step.length > 0);
  }

  /** The title, animation, with its steps in the DSL, layout and properties of a view. */
  #viewBody(id: string, entity: Json, used: Set<string>, steps: string[][] = []): void {
    const out = this.#out;
    for (const member of ['kind', 'name', 'title', 'description', 'layout', 'animation']) {
      used.add(member);
    }
    const title = text(entity['title']) ?? text(entity['name']);
    if (title !== undefined) out.line('title', quote(title));
    if (steps.length > 0) {
      out.open('animation');
      for (const step of steps) out.line(...step);
      out.close();
    }
    const layout = record(entity['layout']) ?? {};
    if (layout['automatic'] !== false) {
      const direction = DIRECTIONS[text(layout['direction']) ?? ''];
      const rank = layout['rankSeparation'];
      const node = layout['nodeSeparation'];
      const numbers = [
        ...(typeof rank === 'number' || typeof node === 'number' ? [String(rank ?? 300)] : []),
        ...(typeof node === 'number' ? [String(node)] : []),
      ];
      out.line(
        'autoLayout',
        ...(direction !== undefined || numbers.length > 0 ? [direction ?? 'tb'] : []),
        ...numbers,
      );
    }
    this.#ignored(id, entity, used, 'views');
    const properties = this.#properties(
      entity,
      new Set([...used, 'positions', 'vertices', 'links', 'formats']),
      list(entity['links']),
    );
    if (properties.length > 0) {
      out.open('properties');
      for (const [key, value] of properties) out.line(quote(key), quote(value));
      out.close();
    }
  }

  /** Positions and vertices, which the DSL has no place for; and anything a filtered view has. */
  #ignored(id: string, entity: Json, used: ReadonlySet<string>, what: string): void {
    for (const member of what === 'views' ? ['positions', 'vertices'] : Object.keys(entity)) {
      if (
        entity[member] === undefined ||
        used.has(member) ||
        MODEL_RECORD_MEMBERS.includes(member)
      ) {
        continue;
      }
      const message = `the Structurizr DSL has no place for "${member}" of ${what}; it is left out`;
      this.#view.report('export-ignored-member', message, id, member);
    }
  }

  /** The styles of the model, and default shapes for the tags that no element style names. */
  #styles(): void {
    const out = this.#out;
    const styles = this.#view.all('styles');
    out.open('styles');
    const named = new Set(
      styles
        .filter(([, style]) => style['target'] === 'element')
        .map(([, style]) => String(style['tag'])),
    );
    for (const [tag, shape] of DEFAULT_SHAPES) {
      if (named.has(tag)) continue;
      out.open('element', quote(tag));
      out.line('shape', shape);
      out.close();
    }
    for (const [styleId, style] of styles) {
      const element = style['target'] === 'element';
      out.open(element ? 'element' : 'relationship', quote(String(style['tag'])));
      for (const [member, keyword] of element ? ELEMENT_STYLE : RELATIONSHIP_STYLE) {
        const value = style[member];
        if (value === undefined) continue;
        if (value === 'none') {
          const message = 'Structurizr has no background "none"; it is left out';
          this.#view.report('export-left-out', message, styleId, member);
          continue;
        }
        const written =
          member === 'shape'
            ? String(value).replace(/-/g, '')
            : member === 'icon'
              ? quote(String(value))
              : String(value);
        out.line(keyword, written);
      }
      out.close();
    }
    out.close();
  }
}

/** The DSL's automatic layout directions. */
const DIRECTIONS: Record<string, string> = {
  'top-bottom': 'tb',
  'bottom-top': 'bt',
  'left-right': 'lr',
  'right-left': 'rl',
};

/** The shapes of the tags that the exporter writes, unless a style names the tag. */
const DEFAULT_SHAPES: ReadonlyArray<[string, string]> = [
  ['Person', 'person'],
  ['database', 'cylinder'],
  ['queue', 'pipe'],
  ['website', 'webbrowser'],
];

/** Members of styles, with their DSL keywords, in the order the exporter writes them. */
const ELEMENT_STYLE: ReadonlyArray<[string, string]> = [
  ['shape', 'shape'],
  ['icon', 'icon'],
  ['width', 'width'],
  ['height', 'height'],
  ['background', 'background'],
  ['color', 'color'],
  ['stroke', 'stroke'],
  ['strokeWidth', 'strokeWidth'],
  ['border', 'border'],
  ['opacity', 'opacity'],
  ['fontSize', 'fontSize'],
  ['showMetadata', 'metadata'],
  ['showDescription', 'description'],
];
const RELATIONSHIP_STYLE: ReadonlyArray<[string, string]> = [
  ['thickness', 'thickness'],
  ['color', 'color'],
  ['line', 'style'],
  ['routing', 'routing'],
  ['position', 'position'],
  ['opacity', 'opacity'],
  ['fontSize', 'fontSize'],
];

/** A line of a dynamic view, or parallel branches. */
interface FlowLine {
  source: string;
  target: string;
  description: string;
}
type FlowItem = FlowLine | { branches: FlowItem[][] };

/** The lines of flow items, parallel branches included. */
function flatten(items: readonly FlowItem[]): FlowLine[] {
  return items.flatMap((item) => ('branches' in item ? item.branches.flatMap(flatten) : [item]));
}
