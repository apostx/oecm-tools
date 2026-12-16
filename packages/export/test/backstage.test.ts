import {
  apiEntityV1alpha1Validator,
  componentEntityV1alpha1Validator,
  DefaultNamespaceEntityPolicy,
  domainEntityV1alpha1Validator,
  EntityPolicies,
  FieldFormatEntityPolicy,
  groupEntityV1alpha1Validator,
  NoForeignRootFieldsEntityPolicy,
  resourceEntityV1alpha1Validator,
  SchemaValidEntityPolicy,
  systemEntityV1alpha1Validator,
  userEntityV1alpha1Validator,
  type Entity,
} from '@backstage/catalog-model';
import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { backstage } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf } from './helpers.ts';

const validators: Record<string, { check(entity: Entity): Promise<boolean> }> = {
  API: apiEntityV1alpha1Validator,
  Component: componentEntityV1alpha1Validator,
  Domain: domainEntityV1alpha1Validator,
  Group: groupEntityV1alpha1Validator,
  Resource: resourceEntityV1alpha1Validator,
  System: systemEntityV1alpha1Validator,
  User: userEntityV1alpha1Validator,
};

const policy = EntityPolicies.allOf([
  new DefaultNamespaceEntityPolicy(),
  new NoForeignRootFieldsEntityPolicy(),
  new FieldFormatEntityPolicy(),
  new SchemaValidEntityPolicy(),
]);

function entities(content: string): Entity[] {
  return parseAllDocuments(content).map((document) => document.toJS() as Entity);
}

describe('Backstage exporter', () => {
  it('exports the example as expected', async () => {
    const result = backstage.export(await loadExample());
    expect(result.diagnostics).toEqual([]);
    await expectGolden('platform/backstage', result);
  });

  it('writes entities that the Backstage catalog model accepts', async () => {
    const result = backstage.export(await loadExample());
    const exported = entities(result.files[0]!.content);
    expect(exported.map((entity) => entity.kind)).toEqual([
      'Domain',
      'Domain',
      'Domain',
      'System',
      'System',
      'Component',
      'Component',
      'Component',
      'Resource',
      'Resource',
      'Resource',
      'Resource',
      'Group',
      'Group',
      'User',
      'API',
      'API',
    ]);
    for (const entity of exported) {
      await expect(policy.enforce(structuredClone(entity))).resolves.toBeDefined();
      await expect(validators[entity.kind]!.check(entity)).resolves.toBe(true);
    }
  });

  it('writes the same bytes for the same model', async () => {
    const model = await loadExample();
    expect(backstage.export(model).files).toEqual(backstage.export(model).files);
  });

  it('reports what Backstage needs and the model lacks', async () => {
    const model = await modelOf(`systems:
  orphan: { name: Orphan, tags: [Core Banking, '!!'] }
groups:
  team: {}
components:
  api: { system: orphan, owner: team }
`);
    expect(messages(backstage.export(model))).toEqual([
      'export-missing-member: Backstage needs an owner for this entity',
      'export-left-out: the tag "!!" cannot be a Backstage tag; it is left out',
      'export-missing-member: Backstage needs a type: set "kind"',
      'export-missing-member: Backstage needs a type: set "kind"',
    ]);
  });

  it('gives the owner of the model block to entities without one', async () => {
    const model = await modelOf(`formats: { backstage: { owner: 'group:default/guests' } }
groups: { team: { kind: team } }
systems:
  orphan: { name: Orphan }
  owned: { name: Owned, owner: team }
components:
  api: { system: orphan, kind: service, formats: { backstage: { owner: team } } }
`);
    const result = backstage.export(model);
    expect(messages(result)).toEqual([
      'export-ignored-member: Backstage has no place for "owner" of a component; it is left out',
    ]);
    const owners = parseAllDocuments(result.files[0]!.content).map((document) => {
      const entity = document.toJS();
      return `${entity.kind}:${entity.metadata.name} ${entity.spec.owner ?? '-'}`;
    });
    expect(owners).toEqual([
      'System:orphan group:default/guests',
      'System:owned group:default/team',
      'Component:api group:default/guests',
      'Group:team -',
    ]);
  });

  it('inherits owners and systems, and converts namespaces and tags', async () => {
    const model = await modelOf(`groups: { team: { kind: team } }
systems: { shop: { owner: team } }
components: { api: { kind: service, system: shop, tags: [Core Banking] } }
models:
  - namespace: billing.eu
    components: { inner: { kind: module, parent: /api, lifecycle: experimental } }
`);
    const result = backstage.export(model);
    expect(result.diagnostics).toEqual([]);
    const exported = entities(result.files[0]!.content);
    const api = exported.find((entity) => entity.metadata.name === 'api');
    const inner = exported.find((entity) => entity.metadata.name === 'inner');
    expect(api?.metadata.tags).toEqual(['core-banking']);
    expect(inner?.metadata.namespace).toBe('billing-eu');
    expect(inner?.spec).toEqual({
      type: 'module',
      lifecycle: 'experimental',
      owner: 'group:default/team',
      system: 'system:default/shop',
      subcomponentOf: 'component:default/api',
    });
  });

  it('writes labels, annotations and link icons, and reports keys Backstage refuses', async () => {
    const long = 'k'.repeat(64);
    const model = await modelOf(`groups:
  team:
    kind: team
    links: [{ url: 'https://example.com/chat', title: Chat, formats: { backstage: { icon: chat } } }]
    formats:
      backstage:
        labels: { example.com/tier: '1', empty: '' }
        annotations: { backstage.io/techdocs-ref: 'dir:.', ${long}: x }
`);
    const result = backstage.export(model);
    expect(messages(result)).toEqual([
      `export-left-out: the annotation key "${long}" cannot be a Backstage annotation key; it is left out`,
    ]);
    const [team] = entities(result.files[0]!.content);
    expect(team?.metadata).toEqual({
      name: 'team',
      labels: { empty: '', 'example.com/tier': '1' },
      annotations: { 'backstage.io/techdocs-ref': 'dir:.' },
      links: [{ url: 'https://example.com/chat', title: 'Chat', icon: 'chat' }],
    });
    await expect(policy.enforce(team!)).resolves.toBeDefined();
  });

  it('writes the title of an entity, or else its name, as the title', async () => {
    const model = await modelOf(`groups:
  equipe: { kind: team, name: Équipe, title: Team, language: fr }
  ops: { kind: team, name: Operations }
`);
    const result = backstage.export(model);
    expect(messages(result)).toEqual([]);
    expect(entities(result.files[0]!.content).map((entity) => entity.metadata['title'])).toEqual([
      'Team',
      'Operations',
    ]);
  });

  it('writes the profile of groups and users', async () => {
    const model = await modelOf(`groups:
  team: { kind: team, name: Team, email: team@example.com, picture: 'https://people.example.com/team.png' }
people:
  ada: { name: Ada, email: ada@example.com, picture: 'https://people.example.com/ada.png', memberOf: [team] }
`);
    const result = backstage.export(model);
    expect(messages(result)).toEqual([]);
    expect(entities(result.files[0]!.content).map((entity) => entity.spec?.['profile'])).toEqual([
      {
        displayName: 'Team',
        email: 'team@example.com',
        picture: 'https://people.example.com/team.png',
      },
      {
        displayName: 'Ada',
        email: 'ada@example.com',
        picture: 'https://people.example.com/ada.png',
      },
    ]);
  });

  it('reports format block members that Backstage has no place for', async () => {
    const model = await modelOf(`formats: { backstage: { labels: { a: b } } }
actors: { customer: { formats: { backstage: { annotations: { a: b } } } } }
`);
    expect(messages(backstage.export(model))).toEqual([
      'export-ignored-member: Backstage has no place for "labels" of the model; it is left out',
      'export-ignored-member: Backstage has no place for "annotations" of an actor; it is left out',
    ]);
  });

  it('reports namespaces that become the same in Backstage', async () => {
    const model = await modelOf(`models:
  - { namespace: a.b, groups: { x: { kind: team } } }
  - { namespace: a_b, groups: { y: { kind: team } } }
  - { namespace: default, groups: { z: { kind: team } } }
`);
    expect(messages(backstage.export(model))).toEqual([
      'export-invalid-name: the namespace "a_b" becomes the Backstage namespace "a-b", which "a.b" also becomes',
      'export-invalid-name: the namespace "default" becomes the Backstage namespace "default", which holds the root namespace',
    ]);
  });

  it('reports identifiers longer than Backstage names', async () => {
    const id = `a${'-b'.repeat(32)}`;
    const model = await modelOf(
      `groups: { team: { kind: team } }\ndomains: { ${id}: { owner: team } }\n`,
    );
    expect(messages(backstage.export(model))).toEqual([
      'export-invalid-name: Backstage names have at most 63 characters',
    ]);
  });

  it('writes interfaces as APIs with their definitions, providers and consumers', async () => {
    const model = await modelOf(`groups: { team: { kind: team } }
systems: { shop: { owner: team } }
components:
  api: { kind: service, system: shop }
  web: { kind: website, system: shop }
  worker: { kind: service, system: shop }
interfaces:
  http: { provider: api, protocol: https, version: v1 }
  both: { provider: api, formats: { backstage: { apiType: asyncapi } } }
  legacy: { provider: api, documentation: [{ document: legacy-spec }] }
  bare: { provider: api }
types:
  order: { fields: [{ name: id, scalar: string }] }
messages:
  placed: { payload: { type: order } }
channels:
  orders: { address: orders, messages: [placed] }
operations:
  get-order:
    interface: http
    input: { fields: [{ name: id, scalar: string, required: true }] }
    output: { type: order }
    bindings: { http: { method: get, path: '/orders/{id}' } }
  list-orders:
    interface: both
    output: { type: order }
    bindings: { http: { method: get, path: /orders } }
  publish-placed: { interface: both, action: send, channel: orders, messages: [placed] }
documents:
  legacy-spec: { format: graphql, content: 'type Query { ping: String }' }
interactions:
  web-calls: { source: web, target: http }
  worker-hears: { source: worker, target: api, uses: [placed] }
`);
    const result = backstage.export(model);
    expect(messages(result)).toEqual([
      'export-left-out: a Backstage API needs a definition: give the interface operations or messages, or name a document with its content in "documentation"; the interface is left out',
    ]);
    const exported = entities(result.files[0]!.content);
    for (const entity of exported) {
      await expect(policy.enforce(structuredClone(entity))).resolves.toBeDefined();
      await expect(validators[entity.kind]!.check(entity)).resolves.toBe(true);
    }
    const byName = (name: string): Entity => exported.find((e) => e.metadata.name === name)!;
    expect(
      exported.filter((e) => e.kind === 'API').map((e) => [e.metadata.name, e.spec?.['type']]),
    ).toEqual([
      ['both', 'asyncapi'],
      ['http', 'openapi'],
      ['legacy', 'graphql'],
    ]);
    expect(byName('legacy').spec?.['definition']).toBe('type Query { ping: String }');
    expect(byName('http').spec?.['owner']).toBe('group:default/team');
    expect(byName('http').spec?.['system']).toBe('system:default/shop');
    expect(String(byName('http').spec?.['definition'])).toMatch(/^openapi: 3\.1/);
    expect(byName('api').spec?.['providesApis']).toEqual([
      'api:default/both',
      'api:default/http',
      'api:default/legacy',
    ]);
    expect(byName('web').spec?.['consumesApis']).toEqual(['api:default/http']);
    expect(byName('worker').spec?.['consumesApis']).toEqual(['api:default/both']);
  });

  it('reports an API type the interface has no definition of, and definitions left out', async () => {
    const model = await modelOf(`groups: { team: { kind: team } }
components: { api: { kind: service, owner: team } }
interfaces:
  both: { provider: api, formats: { backstage: { apiType: grpc } } }
types:
  order: { fields: [{ name: id, scalar: string }] }
messages:
  placed: { payload: { type: order } }
channels:
  orders: { address: orders, messages: [placed] }
operations:
  list-orders:
    interface: both
    output: { type: order }
    bindings: { http: { method: get, path: /orders } }
  publish-placed: { interface: both, action: send, channel: orders, messages: [placed] }
`);
    expect(messages(backstage.export(model))).toEqual([
      'export-ignored-member: the interface has no grpc definition, so "apiType" is left out',
      'export-left-out: a Backstage API has one definition: the openapi one is written, and the asyncapi one is left out; "apiType" of the backstage block chooses',
    ]);
  });
});
