// Reads exported catalogs and architectures back and checks them against the model they came from:
// every reference names a written entity or node, and every structure and interaction of the
// model is in the output with the same ends. The expectations come from the model, so the test
// covers any model it is given, not only one fixed output.

import { parseEntityRef, stringifyEntityRef, type Entity } from '@backstage/catalog-model';
import type { ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { backstage, calm } from '../src/index.ts';
import { loadExample, modelOf } from './helpers.ts';

type Json = Record<string, unknown>;

const COMPLEX = `domains:
  sales: {}
  sales.web: { parent: sales }
groups:
  team: { kind: team }
  sub_team: { kind: team, parent: team }
people:
  ann: { name: Ann, memberOf: [team, sub_team] }
systems:
  shop: { owner: team, domain: sales.web }
  checkout: { owner: sub_team, parent: shop }
components:
  api: { kind: service, system: shop }
  api-core: { kind: module, parent: api }
  pay: { kind: service, system: checkout, owner: sub_team }
  pay-core: { kind: module, parent: pay }
  topic: { kind: queue, parent: pay, system: shop }
  web: { kind: website, system: shop }
resources:
  env-cluster: { kind: kubernetes-cluster, environment: prod, owner: team }
  queue: { kind: queue, parent: env-cluster, owner: team }
  staging-ns: { kind: namespace, parent: env-cluster, environment: staging, owner: team }
environments:
  prod: {}
  staging: {}
actors:
  buyer: { kind: person }
interfaces:
  http: { provider: api, protocol: https }
  events: { provider: pay, protocol: amqp }
types:
  order: { fields: [{ name: id, scalar: string }] }
messages:
  placed: { payload: { type: order } }
channels:
  orders: { address: orders, messages: [placed] }
operations:
  get-order: { interface: http, output: { type: order }, bindings: { http: { method: get, path: /o } } }
  publish: { interface: events, action: send, channel: orders, messages: [placed] }
deployments:
  api-prod: { component: api, environment: prod, resources: [env-cluster, queue] }
  web-prod: { component: web, environment: prod }
relationships:
  web-needs-queue: { type: depends-on, source: web, target: queue }
  pay-needs-queue: { type: depends-on, source: pay, target: queue }
  shop-needs-env: { type: depends-on, source: shop, target: env-cluster }
  pay-replaces-web: { type: replaces, source: pay, target: web }
interactions:
  buyer-browses: { source: buyer, target: web }
  web-calls: { source: web, target: http, protocol: https }
  web-hears: { source: web, target: pay, uses: [placed] }
  api-to-pay: { source: api, target: events }
`;

const MODELS: Array<[string, () => Promise<ModelResult>]> = [
  ['the example', loadExample],
  ['a model of every structure at once', () => modelOf(COMPLEX)],
];

const KINDS: Record<string, string> = {
  domains: 'domain',
  systems: 'system',
  components: 'component',
  resources: 'resource',
  groups: 'group',
  people: 'user',
  interfaces: 'api',
};

function collection(model: Json, name: string): Array<[string, Json]> {
  return Object.entries((model[name] ?? {}) as Record<string, Json>);
}

/** The collection that holds an ID. */
function typeOf(model: Json, id: string): string | undefined {
  return Object.keys(KINDS)
    .concat('actors', 'environments')
    .find((name) => Object.hasOwn((model[name] ?? {}) as Json, id));
}

/** The Backstage reference of a model ID, from the rules of the Backstage page. */
function refOf(model: Json, id: string): string {
  const slash = id.lastIndexOf('/');
  const namespace = slash < 0 ? 'default' : id.slice(0, slash).replace(/[._]/g, '-');
  return `${KINDS[typeOf(model, id)!]}:${namespace}/${id.slice(slash + 1)}`;
}

function refs(value: unknown): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

const SPEC_REFS = [
  'owner',
  'system',
  'domain',
  'parent',
  'subdomainOf',
  'subcomponentOf',
  'dependsOn',
  'dependencyOf',
  'providesApis',
  'consumesApis',
  'memberOf',
  'children',
];

describe.each(MODELS)('Backstage read back: %s', (_name, load) => {
  it('writes every reference to an entity it writes, with the ends the model gives', async () => {
    const result = await load();
    const model = result.normalized as Json;
    const content = backstage.export(result).files[0]!.content;
    const entities = parseAllDocuments(content).map((document) => document.toJS() as Entity);
    const byRef = new Map(entities.map((entity) => [stringifyEntityRef(entity), entity]));
    const spec = (id: string): Json => {
      const entity = byRef.get(refOf(model, id));
      expect(entity, refOf(model, id)).toBeDefined();
      return entity!.spec ?? {};
    };

    // Every reference parses with Backstage's own parser and names an entity of the catalog.
    for (const entity of entities) {
      for (const member of SPEC_REFS) {
        for (const ref of refs(entity.spec?.[member])) {
          const parsed = parseEntityRef(ref);
          expect(byRef.has(stringifyEntityRef(parsed)), `${entity.metadata.name}.${member}`).toBe(
            true,
          );
        }
      }
    }

    // Structure: domains, systems, components and resources keep their places and owners.
    const systemOf = (id: string): string | undefined => {
      for (let current: Json | undefined = (model['components'] as Json)[id] as Json; current;) {
        if (current['system']) return String(current['system']);
        current = (model['components'] as Json)[String(current['parent'])] as Json | undefined;
      }
      return undefined;
    };
    const expectRef = (actual: unknown, id: unknown, what: string): void => {
      expect(actual, what).toBe(id === undefined ? undefined : refOf(model, String(id)));
    };
    for (const [id, domain] of collection(model, 'domains')) {
      expectRef(spec(id)['subdomainOf'], domain['parent'], `${id} subdomainOf`);
    }
    for (const [id, system] of collection(model, 'systems')) {
      expectRef(spec(id)['domain'], system['domain'], `${id} domain`);
    }
    for (const [id, component] of collection(model, 'components')) {
      expectRef(spec(id)['system'], systemOf(id), `${id} system`);
      expectRef(spec(id)['subcomponentOf'], component['parent'], `${id} subcomponentOf`);
      expect(spec(id)['type'], `${id} type`).toBe(component['kind']);
    }
    for (const [id, resource] of collection(model, 'resources')) {
      expectRef(spec(id)['system'], resource['system'], `${id} system`);
      if (resource['parent']) {
        expect(spec(id)['dependsOn'] ?? [], `${id} parent`).toContain(
          refOf(model, String(resource['parent'])),
        );
      }
    }
    for (const name of ['domains', 'systems', 'components', 'resources', 'interfaces']) {
      for (const [id, entity] of collection(model, name)) {
        if (entity['owner'] && byRef.has(refOf(model, id))) {
          expectRef(spec(id)['owner'], entity['owner'], `${id} owner`);
        }
      }
    }

    // Interfaces: each written API has its provider, which provides it.
    for (const [id, item] of collection(model, 'interfaces')) {
      if (!byRef.has(refOf(model, id))) continue;
      const provider = String(item['provider']);
      expect(spec(provider)['providesApis'], `${provider} provides ${id}`).toContain(
        refOf(model, id),
      );
      expectRef(spec(id)['system'], systemOf(provider), `${id} system`);
    }

    // Interactions and depends-on links: the source depends on the target, or on the provider of
    // a target interface, which it consumes.
    const ends = [
      ...collection(model, 'interactions'),
      // Only components and resources have dependencies in Backstage (the Backstage page).
      ...collection(model, 'relationships').filter(
        ([, item]) =>
          item['type'] === 'depends-on' &&
          ['components', 'resources'].includes(typeOf(model, String(item['source'])) ?? ''),
      ),
    ];
    for (const [id, item] of ends) {
      const source = String(item['source']);
      const target = String(item['target']);
      if (typeOf(model, source) === 'actors') continue;
      const isInterface = typeOf(model, target) === 'interfaces';
      const node = isInterface
        ? String(((model['interfaces'] as Json)[target] as Json)['provider'])
        : target;
      expect(spec(source)['dependsOn'] ?? [], `${id} dependsOn`).toContain(refOf(model, node));
      if (isInterface && byRef.has(refOf(model, target))) {
        expect(spec(source)['consumesApis'], `${id} consumesApis`).toContain(refOf(model, target));
      }
    }

    // Deployments: a component depends on the resources it runs on.
    for (const [id, deployment] of collection(model, 'deployments')) {
      for (const resource of refs(deployment['resources'])) {
        expect(spec(String(deployment['component']))['dependsOn'] ?? [], id).toContain(
          refOf(model, resource),
        );
      }
    }

    // People: a user is a member of its groups.
    for (const [id, person] of collection(model, 'people')) {
      expect(spec(id)['memberOf'], `${id} memberOf`).toEqual(
        refs(person['memberOf']).map((group) => refOf(model, group)),
      );
    }
  });
});

describe.each(MODELS)('CALM read back: %s', (_name, load) => {
  it('writes every node, interface and relationship of the model, with the ends it gives', async () => {
    const result = await load();
    const model = result.normalized as Json;
    const architecture = JSON.parse(calm.export(result).files[0]!.content) as Json;
    const nodes = new Map(
      (architecture['nodes'] as Json[]).map((node) => [String(node['unique-id']), node]),
    );
    const relationships = new Map(
      (architecture['relationships'] as Json[]).map((item) => [String(item['unique-id']), item]),
    );
    const typed = (id: string, type: string): Json => {
      const relationship = relationships.get(id);
      expect(relationship, id).toBeDefined();
      return (relationship!['relationship-type'] as Json)[type] as Json;
    };

    // Nodes: one for every actor, system, component, environment and resource.
    const ids = ['actors', 'systems', 'components', 'environments', 'resources'].flatMap((name) =>
      collection(model, name).map(([id]) => id),
    );
    expect([...nodes.keys()].sort()).toEqual([...ids].sort());
    for (const [id, item] of collection(model, 'interfaces')) {
      const node = nodes.get(String(item['provider']))!;
      const written = ((node['interfaces'] ?? []) as Json[]).map((entry) => entry['unique-id']);
      expect(written, `${id} on its provider`).toContain(id);
    }

    // Every end of every relationship is a node, and every interface an end names is on it.
    const end = (value: Json, what: string): void => {
      const node = nodes.get(String(value['node']));
      expect(node, what).toBeDefined();
      const on = ((node!['interfaces'] ?? []) as Json[]).map((entry) => entry['unique-id']);
      for (const name of refs(value['interfaces'])) expect(on, what).toContain(name);
    };
    for (const [id, relationship] of relationships) {
      const [[type, value]] = Object.entries(relationship['relationship-type'] as Json) as [
        [string, Json],
      ];
      if (type === 'connects') {
        end(value['source'] as Json, `${id} source`);
        end(value['destination'] as Json, `${id} destination`);
      } else {
        const holder = String(value[type === 'interacts' ? 'actor' : 'container']);
        expect(nodes.has(holder), `${id} ${holder}`).toBe(true);
        for (const node of refs(value['nodes']))
          expect(nodes.has(node), `${id} ${node}`).toBe(true);
      }
    }

    // Interactions keep their IDs and ends; a target interface is the end's interface.
    for (const [id, item] of collection(model, 'interactions')) {
      const source = String(item['source']);
      const target = String(item['target']);
      const isInterface = typeOf(model, target) === 'interfaces';
      const node = isInterface
        ? String(((model['interfaces'] as Json)[target] as Json)['provider'])
        : target;
      if (typeOf(model, source) === 'actors') {
        expect(typed(id, 'interacts'), id).toEqual({ actor: source, nodes: [node] });
      } else {
        const connects = typed(id, 'connects');
        expect(connects['source'], `${id} source`).toEqual({ node: source });
        expect(connects['destination'], `${id} destination`).toEqual(
          isInterface ? { node, interfaces: [target] } : { node },
        );
      }
    }

    // Structure: what holds a system, component or resource holds it in CALM too.
    const holds = (container: string, type: string, node: string, what: string): void => {
      expect(typed(`${container}:${type}`, type)['nodes'], what).toContain(node);
    };
    for (const [id, system] of collection(model, 'systems')) {
      if (system['parent']) holds(String(system['parent']), 'composed-of', id, `${id} parent`);
    }
    // An element that names both is in its parent and in its system or environment.
    for (const [id, component] of collection(model, 'components')) {
      for (const container of [component['system'], component['parent']]) {
        if (container) holds(String(container), 'composed-of', id, `${id} in ${container}`);
      }
    }
    for (const [id, resource] of collection(model, 'resources')) {
      for (const container of [resource['environment'], resource['parent']]) {
        if (container) holds(String(container), 'deployed-in', id, `${id} in ${container}`);
      }
    }

    // Deployments: placed in each of their resources, or else in their environment.
    for (const [id, deployment] of collection(model, 'deployments')) {
      const containers = refs(deployment['resources']);
      if (containers.length === 0) containers.push(String(deployment['environment']));
      for (const container of containers) {
        const name = containers.length === 1 ? id : `${id}:${container}`;
        expect(typed(name, 'deployed-in'), name).toEqual({
          container,
          nodes: [deployment['component']],
        });
      }
    }
  });
});
