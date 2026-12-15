// FINOS CALM 1.3: one architecture document with the nodes, relationships and interfaces of the
// model. spec/formats/calm.md has the coverage matrix.

import { MODEL_RECORD_MEMBERS } from '@oecm/core';
import type { Exporter } from './index.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

const SCHEMA = 'https://calm.finos.org/release/1.3/meta/calm.json';

const PROTOCOLS = [
  'HTTP',
  'HTTPS',
  'FTP',
  'SFTP',
  'JDBC',
  'WebSocket',
  'SocketIO',
  'LDAP',
  'AMQP',
  'TLS',
  'mTLS',
  'TCP',
];

/** The collections that become nodes, in the order of the nodes, with their fixed node types. */
const NODES: ReadonlyArray<[collection: string, nodeType: string | undefined]> = [
  ['actors', 'actor'],
  ['systems', 'system'],
  ['components', undefined],
  ['environments', 'environment'],
  ['resources', undefined],
];
const NODE_TYPES = new Set(['actor', 'system', 'component', 'environment', 'resource']);

/** Kinds whose CALM node type has another name. */
const KIND_NODE_TYPES: Record<string, string> = { website: 'webclient' };

/** Members that become relationships rather than metadata. */
const STRUCTURE: Record<string, readonly string[]> = {
  system: ['parent'],
  component: ['system', 'parent'],
  resource: ['environment', 'parent'],
};

const BLOCK_MEMBERS: Record<string, readonly string[]> = {
  node: ['nodeType', 'detailedArchitecture', 'requiredPattern', 'controls', 'metadata'],
  relationship: ['controls', 'metadata'],
  interface: ['definitionUrl', 'config', 'metadata'],
  model: ['controls', 'metadata'],
  flow: ['controls', 'metadata'],
};

function role(type: string | undefined): string | undefined {
  if (type === undefined) return 'model';
  if (NODE_TYPES.has(type)) return 'node';
  if (type === 'interaction' || type === 'relationship' || type === 'deployment') {
    return 'relationship';
  }
  if (type === 'flow') return 'flow';
  return type === 'interface' ? 'interface' : undefined;
}

export const calm: Exporter = {
  id: 'calm',
  name: 'FINOS CALM',
  target: 'CALM 1.3 architecture documents',
  export(result) {
    const view = new View(result);
    view.checkBlocks('calm', 'CALM', (type) => BLOCK_MEMBERS[role(type) ?? ''] ?? []);
    const architecture = new CalmWriter(view).write();
    const content = `${JSON.stringify(architecture, null, 2)}\n`;
    return { files: [{ path: 'architecture.json', content }], diagnostics: view.diagnostics };
  },
};

class CalmWriter {
  readonly #view: View;

  constructor(view: View) {
    this.#view = view;
  }

  write(): Json {
    const view = this.#view;
    const nodes: Json[] = [];
    for (const [collection, nodeType] of NODES) {
      for (const [id, entity] of view.all(collection)) nodes.push(this.#node(id, entity, nodeType));
    }
    const relationships: Json[] = [];
    for (const [id, interaction] of view.all('interactions')) {
      relationships.push(this.#interaction(id, interaction));
    }
    for (const [id, relationship] of view.all('relationships')) {
      const written = this.#dependency(id, relationship);
      if (written) relationships.push(written);
    }
    relationships.push(...this.#containment());
    for (const [id, deployment] of view.all('deployments')) {
      relationships.push(...this.#deployment(id, deployment));
    }
    const flows: Json[] = [];
    for (const [id, flow] of view.all('flows')) {
      const written = this.#flow(id, flow);
      if (written) flows.push(written);
    }
    const root = view.normalized;
    const block = view.block(undefined, 'calm');
    const links = list(root['links']);
    const adrs = links.filter((link) => link['type'] === 'adr').map((link) => String(link['url']));
    const others = links.filter((link) => link['type'] !== 'adr');
    const extensions = Object.entries(root).filter(([key]) => key.startsWith('x-'));
    const metadata = sorted({
      name: text(root['name']),
      description: text(root['description']),
      links: others.length > 0 ? others : undefined,
      ...Object.fromEntries(extensions),
      ...record(block['metadata']),
    });
    return compact({
      $schema: SCHEMA,
      nodes,
      relationships,
      metadata,
      controls: record(block['controls']),
      flows: flows.length > 0 ? flows : undefined,
      adrs: adrs.length > 0 ? adrs : undefined,
    });
  }

  #node(id: string, entity: Json, fixedType: string | undefined): Json {
    const view = this.#view;
    const type = view.type(id) ?? '';
    const block = view.block(id, 'calm');
    const used = new Set(['name', 'formats', ...(STRUCTURE[type] ?? [])]);
    const name = text(entity['name']) ?? splitId(id).localId;
    const description = describe(entity, used, false) ?? name;
    let nodeType = text(block['nodeType']) ?? fixedType;
    if (nodeType === undefined) {
      const kind = text(entity['kind']);
      if (kind === undefined) {
        view.report('export-missing-member', 'CALM needs a node type: set "kind"', id, 'kind');
      } else if (!KIND_NODE_TYPES[kind]) {
        used.add('kind'); // the node type says it
      }
      nodeType = kind === undefined ? type : (KIND_NODE_TYPES[kind] ?? kind);
    }
    const details = compact({
      'detailed-architecture': text(block['detailedArchitecture']),
      'required-pattern': text(block['requiredPattern']),
    });
    const interfaces = view
      .all('interfaces')
      .filter(([, item]) => item['provider'] === id)
      .map(([interfaceId, item]) => this.#interface(interfaceId, item));
    return compact({
      'unique-id': id,
      'node-type': nodeType,
      name,
      description,
      details: Object.keys(details).length > 0 ? details : undefined,
      interfaces: interfaces.length > 0 ? interfaces : undefined,
      controls: record(block['controls']),
      metadata: metadataOf(entity, used, block),
    });
  }

  #interface(id: string, entity: Json): Json {
    const block = this.#view.block(id, 'calm');
    const definitionUrl = text(block['definitionUrl']);
    if (definitionUrl !== undefined) {
      if (block['metadata'] !== undefined) {
        const message =
          'CALM has no place for "metadata" of an interface with "definitionUrl"; it is left out';
        this.#view.report('export-ignored-member', message, id, 'formats');
      }
      return { 'unique-id': id, 'definition-url': definitionUrl, config: block['config'] };
    }
    const used = new Set(['name', 'formats', 'provider', 'protocol', 'version']);
    return compact({
      'unique-id': id,
      name: text(entity['name']),
      description: describe(entity, used, false),
      protocol: text(entity['protocol']),
      version: text(entity['version']),
      metadata: metadataOf(entity, used, block),
    });
  }

  /** The node, and the interface if the reference names one, of one end of a connection. */
  #end(ref: string): Json {
    if (this.#view.type(ref) !== 'interface') return { node: ref };
    return { node: String(this.#view.get(ref)?.['provider']), interfaces: [ref] };
  }

  #interaction(id: string, entity: Json): Json {
    const source = String(entity['source']);
    const target = String(entity['target']);
    const used = new Set(['source', 'target', 'formats']);
    let relationshipType: Json;
    if (this.#view.type(source) === 'actor') {
      const end = this.#end(target);
      // "interacts" names nodes only: a target interface stays in the metadata.
      if (end['interfaces'] !== undefined) used.delete('target');
      relationshipType = { interacts: { actor: source, nodes: [end['node']] } };
    } else {
      relationshipType = {
        connects: { source: this.#end(source), destination: this.#end(target) },
      };
    }
    return this.#relationship(id, entity, used, relationshipType);
  }

  /** "depends-on" relationships between nodes become connections. */
  #dependency(id: string, entity: Json): Json | undefined {
    const source = String(entity['source']);
    const target = String(entity['target']);
    const ends = [source, target].map((ref) => this.#view.type(ref) ?? '');
    if (
      entity['type'] !== 'depends-on' ||
      !ends.every((type) => NODE_TYPES.has(type) || type === 'interface')
    ) {
      return undefined;
    }
    return this.#relationship(id, entity, new Set(['source', 'target', 'formats']), {
      connects: { source: this.#end(source), destination: this.#end(target) },
    });
  }

  #relationship(id: string, entity: Json, used: Set<string>, relationshipType: Json): Json {
    const block = this.#view.block(id, 'calm');
    const description = describe(entity, used, true);
    const protocol = PROTOCOLS.find(
      (known) => known.toLowerCase() === text(entity['protocol'])?.toLowerCase(),
    );
    if (protocol !== undefined) used.add('protocol');
    return compact({
      'unique-id': id,
      description,
      'relationship-type': relationshipType,
      protocol,
      metadata: metadataOf(entity, used, block),
      controls: record(block['controls']),
    });
  }

  /** A flow, with a transition for each interaction step; the steps stay in the metadata. */
  #flow(id: string, entity: Json): Json | undefined {
    const view = this.#view;
    const transitions: Json[] = [];
    this.#transitions(entity['steps'], transitions, new Set([id]));
    if (transitions.length === 0) {
      const message =
        'a CALM flow needs transitions: the flow has no interaction steps, so it is left out';
      view.report('export-left-out', message, id, 'steps');
      return undefined;
    }
    const block = view.block(id, 'calm');
    const used = new Set(['name', 'formats']);
    const links = list(entity['links']);
    const requirement = links.find((link) => link['type'] === 'requirement');
    const others = links.filter((link) => link !== requirement);
    const rest = { ...entity, links: others.length > 0 ? others : undefined };
    return compact({
      'unique-id': id,
      name: text(entity['name']) ?? splitId(id).localId,
      description: describe(entity, used, false) ?? text(entity['name']) ?? splitId(id).localId,
      'requirement-url': requirement === undefined ? undefined : text(requirement['url']),
      transitions,
      controls: record(block['controls']),
      metadata: metadataOf(rest, used, block),
    });
  }

  /**
   * The interaction steps, depth first in the order they are written: branches, failure paths and
   * the steps of subflows included, each subflow once on a path.
   */
  #transitions(steps: unknown, out: Json[], flows: ReadonlySet<string>): void {
    for (const step of list(steps)) {
      const kind = text(step['kind']);
      if (kind === 'interaction') {
        const interaction = String(step['interaction']);
        const entity = this.#view.get(interaction) ?? {};
        out.push(
          compact({
            'relationship-unique-id': interaction,
            'sequence-number': out.length + 1,
            description:
              text(step['description']) ??
              describe(entity, new Set(), true) ??
              splitId(interaction).localId,
            direction: step['leg'] === 'response' ? 'destination-to-source' : undefined,
          }),
        );
      }
      for (const branch of list(step['branches'])) this.#transitions(branch['steps'], out, flows);
      for (const path of [step['onFailure'], step['onTimeout']]) {
        this.#transitions(record(path)?.['steps'], out, flows);
      }
      const flow = text(step['flow']);
      if (kind === 'subflow' && flow !== undefined && !flows.has(flow)) {
        this.#transitions(this.#view.get(flow)?.['steps'], out, new Set([...flows, flow]));
      }
    }
  }

  /**
   * Systems and components are composed of the systems and components inside them; environments
   * and resources hold the resources deployed in them.
   */
  #containment(): Json[] {
    const composed = new Map<string, string[]>();
    const deployed = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, container: string | undefined, id: string): void => {
      if (container === undefined) return;
      map.set(container, [...(map.get(container) ?? []), id]);
    };
    for (const [id, system] of this.#view.all('systems')) add(composed, text(system['parent']), id);
    // An element that names both lives in its parent and is part of the system or environment.
    for (const [id, component] of this.#view.all('components')) {
      add(composed, text(component['system']), id);
      add(composed, text(component['parent']), id);
    }
    for (const [id, resource] of this.#view.all('resources')) {
      add(deployed, text(resource['environment']), id);
      add(deployed, text(resource['parent']), id);
    }
    const relationships = (map: Map<string, string[]>, type: string): Json[] =>
      [...map]
        .sort(([a], [b]) => compare(a, b))
        .map(([container, nodes]) => ({
          'unique-id': `${container}:${type}`,
          'relationship-type': { [type]: { container, nodes: nodes.sort(compare) } },
        }));
    return [...relationships(composed, 'composed-of'), ...relationships(deployed, 'deployed-in')];
  }

  /** A deployment is placed in each of its resources, or else in its environment. */
  #deployment(id: string, entity: Json): Json[] {
    const node = text(entity['component']) ?? text(entity['system']);
    const used = new Set(['component', 'system', 'resources', 'formats']);
    const containers = texts(entity['resources']);
    const environment = text(entity['environment']);
    if (containers.length === 0 && environment !== undefined) {
      containers.push(environment);
      used.add('environment');
    }
    if (containers.length === 0) {
      const message = 'CALM places deployments in nodes: set "resources" or "environment"';
      this.#view.report('export-left-out', message, id, 'resources');
    }
    return containers.map((container) =>
      this.#relationship(
        containers.length === 1 ? id : `${id}:${container}`,
        entity,
        new Set(used),
        {
          'deployed-in': { container, nodes: [node] },
        },
      ),
    );
  }
}

/** The CALM description: the summary, else the description, else (if `name` is set) the name. */
function describe(entity: Json, used: Set<string>, name: boolean): string | undefined {
  for (const member of name ? ['summary', 'description', 'name'] : ['summary', 'description']) {
    const value = text(entity[member]);
    if (value !== undefined) {
      used.add(member);
      return value;
    }
  }
  return undefined;
}

/** The members that CALM has no field for, with the metadata of the format block. */
function metadataOf(entity: Json, used: ReadonlySet<string>, block: Json): Json | undefined {
  const members = Object.entries(entity).filter(
    ([key]) => !used.has(key) && !MODEL_RECORD_MEMBERS.includes(key),
  );
  return sorted({ ...Object.fromEntries(members), ...record(block['metadata']) });
}

/** The defined members, sorted by name; undefined when there are none. */
function sorted(value: Json): Json | undefined {
  const entries = Object.entries(value)
    .filter(([, member]) => member !== undefined)
    .sort(([a], [b]) => compare(a, b));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** Drops undefined members, keeping the order of the others. */
function compact(value: Json): Json {
  return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined));
}
