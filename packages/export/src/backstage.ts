// Backstage Software Catalog: catalog-info.yaml with Domain, System, Component, Resource, Group,
// User, API, AiResource and Location entities (backstage.io/v1alpha1). spec/formats/backstage.md
// has the coverage matrix.

import type { ModelResult } from '@oecm/core';
import { stringify } from 'yaml';
import { asyncapi } from './asyncapi.ts';
import { graphql } from './graphql.ts';
import type { Exporter } from './index.ts';
import { openapi } from './openapi.ts';
import { protobufServices } from './protobuf.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

const API_VERSION = 'backstage.io/v1alpha1';

const KINDS: Record<string, string> = {
  domain: 'Domain',
  system: 'System',
  component: 'Component',
  resource: 'Resource',
  group: 'Group',
  person: 'User',
  interface: 'API',
  document: 'API',
  'ai-resource': 'AiResource',
};
const KIND_ORDER = [...new Set(Object.values(KINDS)), 'Location'];

/** The members of AI resources that Backstage holds, written as they are, in this order. */
const AI_TEXTS = ['version', 'category', 'rationale', 'allowedTools', 'license', 'compatibility'];
const AI_LISTS = ['disciplines', 'categories', 'agents'];
const AI_REFERENCES = ['dependsOn', 'skills', 'plugins'];

/** The members that Backstage requires of AI resources of a kind. */
const AI_REQUIRED: Record<string, readonly string[]> = {
  rule: ['category', 'rationale'],
  plugin: ['skills'],
  marketplace: ['plugins'],
};

/** The members of a location of the model's block, written in its spec. */
const LOCATION_SPEC = ['type', 'target', 'targets', 'presence'];

const LIFECYCLES: Record<string, string> = { active: 'production' };

// The syntax rules of @backstage/catalog-model (KubernetesValidatorFunctions, makeValidator).
const OBJECT_NAME = /^([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9]$/;
const DNS_LABEL = /^[a-z0-9]+(?:-+[a-z0-9]+)*$/;
const TAG = /^[a-z0-9:+#]+(?:-[a-z0-9:+#]+)*$/;

function isObjectName(value: string): boolean {
  return value.length <= 63 && OBJECT_NAME.test(value);
}

function isDnsLabel(value: string): boolean {
  return value.length <= 63 && DNS_LABEL.test(value);
}

/** A label or annotation key: a name, optionally after a DNS subdomain and "/". */
function isKey(key: string): boolean {
  const parts = key.split('/');
  if (parts.length === 1) return isObjectName(key);
  const [prefix = '', name = ''] = parts;
  return (
    parts.length === 2 &&
    prefix.length <= 253 &&
    prefix.split('.').every(isDnsLabel) &&
    isObjectName(name)
  );
}

export const backstage: Exporter = {
  id: 'backstage',
  name: 'Backstage Software Catalog',
  target: 'backstage.io/v1alpha1, @backstage/catalog-model 1.10',
  export(result) {
    const view = new View(result);
    view.checkBlocks('backstage', 'Backstage', (type) =>
      type === 'interface'
        ? ['annotations', 'labels', 'apiType']
        : type !== undefined && KINDS[type]
          ? ['annotations', 'labels']
          : type === undefined
            ? ['owner', 'locations']
            : [],
    );
    const entities = new BackstageWriter(view, definitions(result)).write();
    const content = entities.map((entity) => stringify(entity, { lineWidth: 0 })).join('---\n');
    return { files: [{ path: 'catalog-info.yaml', content }], diagnostics: view.diagnostics };
  },
};

interface Definition {
  type: string;
  definition: string;
}

/**
 * The definitions of the interfaces that the contract exporters write: an OpenAPI, AsyncAPI or
 * GraphQL document of the interface, or the protobuf file that holds its service.
 */
function definitions(result: ModelResult): Map<string, Definition[]> {
  const found = new Map<string, Definition[]>();
  const add = (id: string, type: string, definition: string): void => {
    found.set(id, [...(found.get(id) ?? []), { type, definition }]);
  };
  const byPath = (exporter: Exporter, suffix: string, type: string): void => {
    const files = new Map(exporter.export(result).files.map((file) => [file.path, file.content]));
    for (const id of result.entities.keys()) {
      if (result.entities.get(id)?.type !== 'interface') continue;
      const { namespace, localId } = splitId(id);
      const content = files.get(
        `${namespace === undefined ? '' : `${namespace}/`}${localId}${suffix}`,
      );
      if (content !== undefined) add(id, type, content);
    }
  };
  byPath(openapi, '.openapi.yaml', 'openapi');
  byPath(asyncapi, '.asyncapi.yaml', 'asyncapi');
  byPath(graphql, '.graphql', 'graphql');
  const { files, services } = protobufServices(result);
  const contents = new Map(files.map((file) => [file.path, file.content]));
  for (const [id, path] of services) {
    const content = contents.get(path);
    if (content !== undefined) add(id, 'grpc', content);
  }
  return found;
}

/** The patterns of interactions whose source sends messages, rather than calling the target. */
const MESSAGE_PATTERNS = new Set(['one-way', 'publish-subscribe', 'point-to-point', 'streaming']);

/** The API types of Backstage for the formats of documents. */
const DOCUMENT_TYPES: Record<string, string> = {
  openapi: 'openapi',
  asyncapi: 'asyncapi',
  graphql: 'graphql',
  protobuf: 'grpc',
  grpc: 'grpc',
};

class BackstageWriter {
  readonly #view: View;
  readonly #namespaces = new Map<string, string>();
  readonly #definitions: Map<string, Definition[]>;
  /** The interfaces and documents written as APIs. */
  readonly #apis = new Set<string>();
  /** Of the documents written as APIs: what provides each, what the document describes first. */
  readonly #providers = new Map<string, string[]>();
  /** The documents written as APIs that a component consumes. */
  readonly #contracts = new Map<string, Set<string>>();

  constructor(view: View, definitions: Map<string, Definition[]>) {
    this.#view = view;
    this.#definitions = definitions;
  }

  write(): Json[] {
    const view = this.#view;
    this.#checkNamespaces();
    const entities: Json[] = [];
    for (const [id, domain] of view.all('domains')) {
      entities.push(
        this.#entity('Domain', id, domain, {
          owner: this.#owner(id, domain),
          subdomainOf: this.#ref(domain['parent']),
          type: text(domain['kind']),
        }),
      );
    }
    for (const [id, system] of view.all('systems')) {
      entities.push(
        this.#entity('System', id, system, {
          owner: this.#owner(id, system),
          domain: this.#ref(system['domain']),
          type: text(system['kind']),
        }),
      );
    }
    const apis: Json[] = [];
    for (const [id, value] of view.all('interfaces')) {
      if (isMcp(value)) {
        const api = this.#mcpServer(id, value);
        if (api !== undefined) apis.push(api);
        continue;
      }
      const definition = this.#definition(id, value);
      if (definition === undefined) continue;
      this.#apis.add(id);
      const provider = text(value['provider']);
      apis.push(
        this.#entity('API', id, value, {
          type: definition.type,
          lifecycle: lifecycle(value),
          owner: this.#owner(id, value),
          system: this.#ref(provider === undefined ? undefined : this.#systemWith(provider)),
          definition: definition.definition,
        }),
      );
    }
    entities.push(...apis, ...this.#contractApis());
    for (const [id, component] of view.all('components')) {
      entities.push(
        this.#entity('Component', id, component, {
          type: this.#required(id, component, 'kind', 'a type'),
          lifecycle: lifecycle(component),
          owner: this.#owner(id, component),
          system: this.#ref(this.#systemOf(id)),
          subcomponentOf: this.#ref(component['parent']),
          providesApis: this.#provided(id),
          consumesApis: this.#consumed(id),
          dependsOn: this.#dependencies(id),
        }),
      );
    }
    for (const [id, resource] of view.all('resources')) {
      entities.push(
        this.#entity('Resource', id, resource, {
          type: this.#required(id, resource, 'kind', 'a type'),
          owner: this.#owner(id, resource),
          system: this.#ref(resource['system']),
          dependsOn: this.#dependencies(id),
        }),
      );
    }
    const people = view.all('people');
    const groups = view.all('groups');
    for (const [id, group] of groups) {
      entities.push(
        this.#entity('Group', id, group, {
          type: this.#required(id, group, 'kind', 'a type'),
          profile: profile(group),
          parent: this.#ref(group['parent']),
          children: groups
            .filter(([, other]) => other['parent'] === id)
            .map(([child]) => this.#ref(child)!),
          members: people
            .filter(([, person]) => texts(person['memberOf']).includes(id))
            .map(([person]) => this.#ref(person)!),
        }),
      );
    }
    for (const [id, person] of people) {
      entities.push(
        this.#entity('User', id, person, {
          profile: profile(person),
          memberOf: texts(person['memberOf']).map((group) => this.#ref(group)!),
        }),
      );
    }
    for (const [id, resource] of view.all('aiResources')) {
      entities.push(this.#aiResource(id, resource));
    }
    entities.push(...this.#locations());
    return entities.sort(
      (a, b) =>
        KIND_ORDER.indexOf(String(a['kind'])) - KIND_ORDER.indexOf(String(b['kind'])) ||
        compare(namespaceOf(a), namespaceOf(b)) ||
        compare(nameOf(a), nameOf(b)),
    );
  }

  #entity(kind: string, id: string, entity: Json, spec: Json): Json {
    const { namespace, localId } = splitId(id);
    if (localId.length > 63) {
      this.#view.report('export-invalid-name', 'Backstage names have at most 63 characters', id);
    }
    const block = record(record(entity['formats'])?.['backstage']) ?? {};
    const annotations = { ...this.#annotations(entity), ...record(block['annotations']) };
    const metadata = compact({
      name: localId,
      namespace: namespace === undefined ? undefined : this.#namespaces.get(namespace),
      title: text(entity['title']) ?? text(entity['name']),
      description: text(entity['summary']) ?? text(entity['description']),
      labels: this.#keyed(id, record(block['labels']), 'label'),
      annotations: this.#keyed(id, annotations, 'annotation'),
      tags: this.#tags(id, entity),
      links: list(entity['links']).map((link) =>
        compact({
          url: text(link['url']),
          title: text(link['title']),
          icon: text(record(record(link['formats'])?.['backstage'])?.['icon']),
          type: text(link['type']),
        }),
      ),
    });
    return { apiVersion: API_VERSION, kind, metadata, spec: compact(spec) };
  }

  /**
   * The APIs of the contracts that the model keeps as documents: those with their content in a
   * format of APIs. A document of an interface describes the API of the interface instead.
   */
  #contractApis(): Json[] {
    const view = this.#view;
    const described = new Set(view.all('interfaces').flatMap(([, value]) => documentsOf(value)));
    const written = view.all('documents').filter(([id, document]) => {
      if (DOCUMENT_TYPES[text(document['format']) ?? ''] === undefined) return false;
      if (described.has(id)) return false;
      if ((text(document['content']) ?? '') !== '') return true;
      const message =
        'a Backstage API needs a definition: give the document its "content"; it is left out';
      view.report('export-left-out', message, id);
      return false;
    });
    for (const [id] of written) {
      this.#apis.add(id);
      this.#connect(id);
    }
    return written.map(([id, document]) => {
      const provider = this.#providers.get(id)?.[0];
      return this.#entity('API', id, document, {
        type: DOCUMENT_TYPES[String(document['format'])],
        lifecycle: lifecycle(document),
        owner: this.#owner(id, { provider, ...document }),
        system: this.#ref(provider === undefined ? undefined : this.#systemWith(provider)),
        definition: text(document['content']),
      });
    });
  }

  /**
   * Who provides and who consumes the contract of a document. The systems and components that it
   * describes provide it, and so do those that send its messages; without any, those that are
   * called with it. Who calls with it, or receives its messages, consumes it.
   */
  #connect(document: string): void {
    const view = this.#view;
    const providers = new Set(
      [...view.all('components'), ...view.all('systems')]
        .filter(([, element]) => documentsOf(element).includes(document))
        .map(([id]) => id),
    );
    const called = new Set<string>();
    const consumers = new Set<string>();
    for (const [, interaction] of view.all('interactions')) {
      if (!documentsOf(interaction).includes(document)) continue;
      const source = String(interaction['source']);
      const target = String(interaction['target']);
      const messages =
        interaction['style'] === 'asynchronous' ||
        MESSAGE_PATTERNS.has(text(interaction['pattern']) ?? '');
      (messages ? providers : consumers).add(source);
      (messages ? consumers : called).add(target);
    }
    for (const id of providers.size > 0 ? [] : called) providers.add(id);
    this.#providers.set(document, [...providers]);
    for (const id of consumers) {
      if (providers.has(id)) continue;
      this.#contracts.set(id, (this.#contracts.get(id) ?? new Set()).add(document));
    }
  }

  /** The APIs a component provides: its interfaces, and the contracts that it offers. */
  #provided(id: string): string[] {
    const interfaces = this.#view
      .all('interfaces')
      .filter(([api, value]) => this.#apis.has(api) && value['provider'] === id)
      .map(([api]) => api);
    const contracts = [...this.#providers]
      .filter(([, providers]) => providers.includes(id))
      .map(([document]) => document);
    return [...interfaces, ...contracts].map((api) => this.#ref(api)!);
  }

  /** An MCP server: an API of type mcp-server whose remotes are the endpoints that reach it. */
  #mcpServer(id: string, value: Json): Json | undefined {
    const remotes: Json[] = [];
    const seen = new Set<string>();
    for (const [, deployment] of this.#view.all('deployments')) {
      for (const endpoint of list(deployment['endpoints'])) {
        if (endpoint['interface'] !== id) continue;
        const command = text(endpoint['command']);
        const url = text(endpoint['url']) ?? command ?? '';
        const type =
          text(endpoint['transport']) ?? (command === undefined ? 'streamable-http' : 'stdio');
        const key = `${type} ${url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        remotes.push({ type, url });
      }
    }
    if (remotes.length === 0) {
      this.#view.report(
        'export-left-out',
        'a Backstage MCP server needs remotes: give a deployment an endpoint for the interface; the interface is left out',
        id,
      );
      return undefined;
    }
    this.#apis.add(id);
    const provider = text(value['provider']);
    return this.#entity('API', id, value, {
      type: 'mcp-server',
      lifecycle: lifecycle(value),
      owner: this.#owner(id, value),
      system: this.#ref(provider === undefined ? undefined : this.#systemWith(provider)),
      remotes,
    });
  }

  #aiResource(id: string, resource: Json): Json {
    const type = this.#required(id, resource, 'kind', 'a type');
    for (const member of AI_REQUIRED[type ?? ''] ?? []) {
      if (resource[member] === undefined) {
        this.#view.report(
          'export-missing-member',
          `Backstage needs "${member}" for an AI resource of type ${type}`,
          id,
        );
      }
    }
    const spec: Json = {
      type,
      lifecycle: lifecycle(resource),
      owner: this.#owner(id, resource),
      system: this.#ref(resource['system']),
    };
    for (const member of AI_LISTS) spec[member] = texts(resource[member]);
    for (const member of AI_REFERENCES) {
      spec[member] = texts(resource[member]).map((target) => this.#ref(target)!);
    }
    for (const member of AI_TEXTS) spec[member] = text(resource[member]);
    return this.#entity('AiResource', id, resource, spec);
  }

  /** The locations of the model's block: where a catalog reads further catalog files. */
  #locations(): Json[] {
    return list(this.#view.block(undefined, 'backstage')['locations']).map((location) => {
      const name = String(location['name']); // the schema allows only Backstage names
      const spec: Json = {};
      for (const member of LOCATION_SPEC) spec[member] = location[member];
      return {
        apiVersion: API_VERSION,
        kind: 'Location',
        metadata: compact({
          name,
          title: text(location['title']),
          description: text(location['description']),
        }),
        spec: compact(spec),
      };
    });
  }

  #annotations(entity: Json): Json {
    const location = this.#view.sourceUrl(entity['source']);
    return location === undefined ? {} : { 'backstage.io/source-location': `url:${location}` };
  }

  /** Labels or annotations, sorted by key, without the ones Backstage refuses. */
  #keyed(id: string, entries: Json | undefined, what: 'label' | 'annotation'): Json | undefined {
    const result: Json = {};
    for (const [key, value] of Object.entries(entries ?? {}).sort(([a], [b]) => compare(a, b))) {
      if (!isKey(key)) {
        const message = `the ${what} key "${key}" cannot be a Backstage ${what} key; it is left out`;
        this.#view.report('export-left-out', message, id, 'formats');
      } else if (what === 'label' && value !== '' && !isObjectName(String(value))) {
        const message = `the value of the label "${key}" cannot be a Backstage label value; the label is left out`;
        this.#view.report('export-left-out', message, id, 'formats');
      } else {
        result[key] = value;
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  #tags(id: string, entity: Json): string[] | undefined {
    const tags: string[] = [];
    // The versions are left out: a tag finds everything that is built with a technology.
    const technologies = Array.isArray(entity['technologies']) ? entity['technologies'] : [];
    const names = technologies.map((item) => text(item) ?? text(record(item)?.['name']) ?? '');
    const all: Array<[what: string, tag: string, member: string]> = [
      ...texts(entity['tags']).map((tag) => ['tag', tag, 'tags'] as [string, string, string]),
      ...names.map((name) => ['technology', name, 'technologies'] as [string, string, string]),
    ];
    for (const [what, tag, member] of all) {
      const converted = tag
        .toLowerCase()
        .replace(/[^a-z0-9:+#]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (!TAG.test(converted) || converted.length > 63) {
        this.#view.report(
          'export-left-out',
          `the ${what} "${tag}" cannot be a Backstage tag; it is left out`,
          id,
          member,
        );
      } else if (!tags.includes(converted)) {
        tags.push(converted);
      }
    }
    return tags;
  }

  /**
   * Namespaces become Backstage namespaces, which are DNS labels: "." and "_" become "-". The
   * namespace syntax makes every result a DNS label, but two namespaces can become the same.
   */
  #checkNamespaces(): void {
    const taken = new Map<string, string>([['default', '']]);
    for (const id of this.#view.ids()) {
      const { namespace } = splitId(id);
      if (namespace === undefined || this.#namespaces.has(namespace)) continue;
      const converted = namespace.replace(/[._]/g, '-');
      this.#namespaces.set(namespace, converted);
      const other = taken.get(converted);
      if (other !== undefined) {
        const owner = other === '' ? 'holds the root namespace' : `"${other}" also becomes`;
        const message = `the namespace "${namespace}" becomes the Backstage namespace "${converted}", which ${owner}`;
        this.#view.report('export-invalid-name', message, id);
      } else {
        taken.set(converted, namespace);
      }
    }
  }

  /** An entity reference, such as "component:orders/orders-api". */
  #ref(id: unknown): string | undefined {
    if (typeof id !== 'string') return undefined;
    const kind = KINDS[this.#view.type(id) ?? ''];
    if (!kind) return undefined;
    if (this.#view.type(id) === 'document' && !this.#apis.has(id)) return undefined;
    const { namespace, localId } = splitId(id);
    const target =
      namespace === undefined ? 'default' : (this.#namespaces.get(namespace) ?? namespace);
    return `${kind.toLowerCase()}:${target}/${localId}`;
  }

  /**
   * The owner; inner modules and nested resources inherit it from their parents and systems, and
   * the others from the `owner` of the model's block.
   */
  #owner(id: string, entity: Json): string | undefined {
    for (let current: Json | undefined = entity; current;) {
      const owner = this.#ref(current['owner']);
      if (owner) return owner;
      const next: string | undefined =
        text(current['parent']) ?? text(current['system']) ?? text(current['provider']);
      current = next === undefined ? undefined : this.#view.get(next);
    }
    const fallback = text(this.#view.block(undefined, 'backstage')['owner']);
    if (fallback !== undefined) return fallback;
    this.#view.report(
      'export-missing-member',
      'Backstage needs an owner for this entity',
      id,
      'owner',
    );
    return undefined;
  }

  #required(id: string, entity: Json, member: string, what: string): string | undefined {
    const value = text(entity[member]);
    if (value === undefined) {
      this.#view.report(
        'export-missing-member',
        `Backstage needs ${what}: set "${member}"`,
        id,
        member,
      );
    }
    return value;
  }

  /** The system of the provider of an API: itself, or the one of a component. */
  #systemWith(provider: string): string | undefined {
    return this.#view.type(provider) === 'system' ? provider : this.#systemOf(provider);
  }

  /** The system of a component, or of the component it is an inner module of. */
  #systemOf(id: string): string | undefined {
    for (let current = this.#view.get(id); current;) {
      const system = text(current['system']);
      if (system) return system;
      const parent = text(current['parent']);
      current = parent === undefined ? undefined : this.#view.get(parent);
    }
    return undefined;
  }

  /**
   * The definition of an API: the one a contract exporter writes, else the content of a document
   * in `documentation`. An interface with none is left out.
   */
  #definition(id: string, value: Json): Definition | undefined {
    const written = this.#definitions.get(id) ?? [];
    const wanted = text(this.#view.block(id, 'backstage')['apiType']);
    const chosen = written.find((definition) => definition.type === wanted);
    if (wanted !== undefined && chosen === undefined) {
      this.#view.reportIn(
        'export-ignored-member',
        `the interface has no ${wanted} definition, so "apiType" is left out`,
        id,
        ['formats', 'backstage', 'apiType'],
      );
    }
    if (chosen !== undefined) return chosen;
    if (written.length > 1) {
      const rest = written.slice(1).map((definition) => definition.type);
      this.#view.report(
        'export-left-out',
        `a Backstage API has one definition: the ${written[0]!.type} one is written, and the ${rest.join(' and ')} one is left out; "apiType" of the backstage block chooses`,
        id,
      );
    }
    if (written[0] !== undefined) return written[0];
    for (const locator of list(value['documentation'])) {
      const document = this.#view.get(String(locator['document']));
      const content = text(document?.['content']);
      const type = DOCUMENT_TYPES[text(document?.['format']) ?? ''];
      if (content !== undefined && content !== '' && type !== undefined) {
        return { type, definition: content };
      }
    }
    this.#view.report(
      'export-left-out',
      'a Backstage API needs a definition: give the interface operations or messages, or name a document with its content in "documentation"; the interface is left out',
      id,
    );
    return undefined;
  }

  /** The APIs a component consumes: those its interactions target or use, and its contracts. */
  #consumed(id: string): string[] {
    const view = this.#view;
    const consumed = new Set<string>(this.#contracts.get(id));
    for (const [, interaction] of view.all('interactions')) {
      if (interaction['source'] !== id) continue;
      const target = String(interaction['target']);
      if (view.type(target) === 'interface') consumed.add(target);
      for (const used of texts(interaction['uses'])) {
        for (const [operationId, operation] of view.all('operations')) {
          const named =
            used === operation['channel'] ||
            texts(operation['messages']).includes(used) ||
            used === operationId;
          const owner = text(operation['interface']);
          if (named && owner !== undefined) consumed.add(owner);
        }
      }
    }
    return [...consumed]
      .filter((api) => this.#apis.has(api))
      .map((api) => this.#ref(api)!)
      .sort(compare);
  }

  /** What an entity depends on: interaction targets, the resources it runs on, depends-on links. */
  #dependencies(id: string): string[] {
    const view = this.#view;
    const targets: unknown[] = [];
    for (const [, interaction] of view.all('interactions')) {
      if (interaction['source'] !== id) continue;
      const target = String(interaction['target']);
      targets.push(view.type(target) === 'interface' ? view.get(target)?.['provider'] : target);
    }
    for (const [, deployment] of view.all('deployments')) {
      if (deployment['component'] === id) targets.push(...texts(deployment['resources']));
    }
    if (view.type(id) === 'resource') targets.push(view.get(id)?.['parent']);
    for (const [, relationship] of view.all('relationships')) {
      if (relationship['source'] === id && relationship['type'] === 'depends-on') {
        targets.push(relationship['target']);
      }
    }
    const refs = targets
      .filter((target) => target !== id && view.type(String(target)) !== 'actor')
      .map((target) => this.#ref(target))
      .filter((ref): ref is string => ref !== undefined);
    return [...new Set(refs)].sort(compare);
  }
}

/** The documents that the documentation of an entity names. */
function documentsOf(entity: Json): string[] {
  return list(entity['documentation']).map((locator) => String(locator['document']));
}

/** Whether an interface is an MCP server, which Backstage describes by its remotes. */
function isMcp(entity: Json): boolean {
  return text(entity['protocol'])?.toLowerCase() === 'mcp';
}

function lifecycle(entity: Json): string {
  const value = text(entity['lifecycle']) ?? 'active';
  return LIFECYCLES[value] ?? value;
}

function profile(entity: Json): Json | undefined {
  const result = compact({
    displayName: text(entity['name']),
    email: text(entity['email']),
    picture: text(entity['picture']),
  });
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Drops undefined members and empty lists, keeping the order of the others. */
function compact(value: Json): Json {
  const result: Json = {};
  for (const [key, member] of Object.entries(value)) {
    if (member === undefined) continue;
    if (Array.isArray(member) && member.length === 0 && key !== 'children' && key !== 'memberOf') {
      continue;
    }
    result[key] = member;
  }
  return result;
}

function namespaceOf(entity: Json): string {
  return String(record(entity['metadata'])?.['namespace'] ?? 'default');
}

function nameOf(entity: Json): string {
  return String(record(entity['metadata'])?.['name']);
}
