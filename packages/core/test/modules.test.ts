import { describe, expect, it } from 'vitest';
import { check, codes, model } from './helpers.ts';

const valid = model(`groups: { team: { name: Team } }
actors:
  customer: { name: Customer, kind: person, external: true }
systems:
  shop: { name: Shop, owner: team, kind: product }
  shop-backoffice: { name: Back office, parent: shop }
  psp: { name: Payment provider, external: true }
components:
  api: { name: API, system: shop, kind: service, technologies: [TypeScript], source: { repository: code, path: api } }
  validation: { name: Validation, parent: api, kind: module }
  db: { name: Database, system: shop, kind: database }
interfaces:
  api-http: { provider: api, protocol: https, version: v1 }
interactions:
  browse: { source: customer, target: api-http, style: synchronous, protocol: https }
  store: { source: api, target: db, technologies: [SQL] }
  pay: { source: api, target: psp, style: asynchronous }
environments:
  production: { name: Production, kind: production }
resources:
  cluster: { kind: kubernetes-cluster, environment: production, instances: 2 }
  namespace: { kind: namespace, parent: cluster, system: shop }
deployments:
  api-production:
    component: api
    environment: production
    resources: [namespace]
    version: 1.2.3
    instances: 3
    endpoints: [{ url: 'https://api.example.com/', interface: api-http }]
    healthChecks: [{ name: Health, url: 'https://api.example.com/health', interval: 30, timeout: 500 }]
  shop-production: { system: shop, environment: production }
logSources:
  api-logs: { subject: api-production, kind: application, format: json, location: logs/api }
repositories:
  code: { url: 'https://git.example.com/shop/code', kind: git, defaultBranch: main, owner: team }
`);

function messages(result: { diagnostics: Array<{ code: string; message: string }> }): string[] {
  return result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`);
}

describe('architecture, deployment, operations and source modules', () => {
  it('accept a model that uses every collection', async () => {
    const result = await check({ 'oecm.yaml': valid });
    expect(result.diagnostics).toEqual([]);
    expect(new Set([...result.entities.values()].map((entity) => entity.type))).toEqual(
      new Set([
        'group',
        'actor',
        'system',
        'component',
        'interface',
        'interaction',
        'environment',
        'resource',
        'deployment',
        'log-source',
        'repository',
      ]),
    );
  });

  it('report members that exclude each other or are missing', async () => {
    const result = await check({
      'oecm.yaml': model(`systems: { s: {} }
components:
  a: { system: s }
  b: { system: s, parent: a }
interfaces:
  i: { protocol: https }
interactions:
  x: { source: a }
environments: { e: {} }
resources:
  r: { environment: e }
  q: { environment: e, parent: r }
deployments:
  d: {}
  both: { component: a, system: s }
repositories:
  code: { kind: git }
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: component "b" cannot have both "system" and "parent"',
      'missing-member: interface "i" needs the member "provider"',
      'missing-member: interaction "x" needs the member "target"',
      'invalid-value: resource "q" cannot have both "environment" and "parent"',
      'missing-member: deployment "d" needs one of the members "component" or "system"',
      'invalid-value: deployment "both" cannot have both "component" and "system"',
      'missing-member: repository "code" needs the member "url"',
    ]);
  });

  it('check the types of references', async () => {
    const result = await check({
      'oecm.yaml': model(`systems: { s: {} }
components:
  a: { system: s, source: { repository: s } }
interactions:
  x: { source: a, target: s, style: sometimes }
environments: { e: {} }
deployments:
  d: { component: s, endpoints: [{ url: 'https://example.com/', interface: a }] }
logSources:
  l: { subject: e }
`),
    });
    expect(messages(result)).toEqual([
      'wrong-reference-type: "s" names a system; "repository" must name a repository',
      'invalid-value: "style" must be one of "synchronous", "asynchronous"',
      'wrong-reference-type: "s" names a system; "component" must name a component',
      'wrong-reference-type: "a" names a component; "interface" must name an interface',
      'wrong-reference-type: "e" names an environment; "subject" must name a system or a component or a deployment or a resource',
    ]);
  });

  it('report containment cycles of components, systems and resources', async () => {
    const result = await check({
      'oecm.yaml': model(`systems:
  s: { parent: t }
  t: { parent: s }
components:
  a: { parent: b }
  b: { parent: a }
resources:
  r: { parent: r }
`),
    });
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'containment-cycle',
      'containment-cycle',
      'containment-cycle',
    ]);
  });
});

describe('format blocks', () => {
  it('accept the data of each format', async () => {
    const result = await check({
      'oecm.yaml': model(`groups:
  team:
    links: [{ url: 'https://example.com/', formats: { backstage: { icon: chat } } }]
    formats:
      backstage:
        labels: { example.com/tier: gold, empty: '' }
        annotations: { backstage.io/techdocs-ref: 'dir:.' }
`),
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('report data that the format refuses', async () => {
    const result = await check({
      'oecm.yaml': model(`groups:
  team:
    links: [{ url: 'https://example.com/', formats: { backstage: { icon: '' }, calm: {} } }]
    formats:
      backstage:
        labels: { 'bad key': x, tier: 'not valid' }
        owner: team
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: "icon" must not be empty',
      'unknown-member: "calm" is not a member of "formats"',
      'invalid-value: the member name "bad key" does not have the expected form. A label or ' +
        "annotation key: a name of at most 63 letters, digits, '-', '_' and '.', optionally after " +
        "a DNS subdomain and '/', such as example.com/team-size.",
      'invalid-value: "tier" does not have the expected form. Letters and digits in groups ' +
        "separated by '-', '_' or '.', at most 63 characters; or empty.",
      'unknown-member: "owner" is not a member of "backstage"',
    ]);
  });
});

describe('the calm format block', () => {
  it('accepts blocks on the model, entities and interfaces', async () => {
    const result = await check({
      'oecm.yaml': model(`links: [{ url: 'https://docs.example.com/adr/1', type: adr }]
formats:
  calm:
    controls:
      security:
        description: Reviewed
        requirements: [{ requirement-url: 'https://example.com/r.json', config: { a: 1 } }]
components:
  api: { kind: service, formats: { calm: { nodeType: service, metadata: { tier: 1 } } } }
interfaces:
  api-http:
    provider: api
    formats: { calm: { definitionUrl: 'https://example.com/i.json', config: { url: x } } }
`),
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('reports members that need each other', async () => {
    const result = await check({
      'oecm.yaml': model(`components:
  api:
    formats:
      calm:
        definitionUrl: 'https://example.com/i.json'
        controls:
          'no spaces': { description: x, requirements: [] }
          audit: { description: x, requirements: [{ requirement-url: 'https://example.com/r.json' }] }
`),
    });
    expect(messages(result)).toEqual([
      'missing-member: "calm" needs the member "config" when it has "definitionUrl"',
      'invalid-value: the member name "no spaces" does not have the expected form. A control ' +
        "identifier: letters, digits and '-'.",
      'missing-member: "requirements[0]" needs one of the members "config-url" or "config"',
    ]);
  });
});

describe('the data module', () => {
  const data = model(`systems: { shop: {} }
components: { api: { system: shop } }
domains: { sales: { name: Sales } }
dataStores:
  shop-db:
    name: Shop database
    kind: relational
    engine: PostgreSQL 16
    provider: api
    enums:
      - name: order_status
        schema: shop
        values: [{ name: pending, description: Not paid yet }, { name: paid }]
tables:
  orders:
    store: shop-db
    schema: shop
    kind: table
    domain: sales
    columns:
      - { name: id, type: bigint, autoIncrement: true, nullable: false }
      - { name: status, type: shop.order_status, default: pending }
      - { name: total, type: 'numeric(10,2)', checks: [{ expression: total >= 0 }] }
      - { name: created_at, type: timestamptz, defaultExpression: now(), properties: { pii: false } }
    primaryKey: { columns: [id], name: orders_pkey }
    indexes:
      - { columns: [status, { column: created_at, order: desc }], name: orders_status_idx }
      - { columns: [{ expression: lower(status) }], unique: true, type: btree }
    checks: [{ name: positive, expression: total > 0 or status = 'pending' }]
    records:
      example: true
      rows: [{ id: 1, status: paid, total: 9.5, created_at: { expression: now() } }]
  order-lines:
    store: shop-db
    schema: shop
    columns: [{ name: order_id, type: bigint }, { name: line, type: int }]
    primaryKey: { columns: [order_id, line] }
    relations:
      - { columns: [order_id], table: orders, optional: source, onDelete: cascade }
      - { name: self, columns: [order_id, line], table: order-lines, targetColumns: [order_id, line] }
  order-totals:
    store: shop-db
    kind: view
    columns: [{ name: order_id, type: bigint }, { name: total, type: numeric }]
    lineage:
      - name: totals
        from:
          - { table: orders, sourceColumns: [id], columns: [order_id] }
          - { table: order-lines }
relationships:
  api-writes-orders: { type: writes, source: api, target: orders }
  api-reads-store: { type: reads, source: shop, target: shop-db }
`);

  it('accepts stores, tables and their parts', async () => {
    const result = await check({ 'oecm.yaml': data });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized?.['tables']).toHaveProperty(
      ['order-lines', 'relations', 0, 'table'],
      'orders',
    );
  });

  it('reports names that repeat', async () => {
    const result = await check({
      'oecm.yaml': model(`dataStores:
  s:
    enums:
      - { name: e, values: [{ name: a }, { name: a }] }
      - { name: e, schema: x, values: [{ name: a }] }
      - { name: e, values: [{ name: b }] }
  t: {}
tables:
  one: { store: s, name: orders, columns: [{ name: a, type: int }, { name: a, type: text }] }
  two: { store: s, name: orders }
  orders: { store: s, schema: public }
  three: { store: t, name: orders }
`),
    });
    expect(messages(result)).toEqual([
      'duplicate-name: another value of the enum is named "a"',
      'duplicate-name: another enum of the data store is named "e"',
      'duplicate-name: another column of the table is named "a"',
      'duplicate-name: another table of the data store is named "orders"',
    ]);
  });

  it('reports column names that name no column', async () => {
    const result = await check({
      'oecm.yaml': model(`dataStores: { s: {} }
tables:
  a:
    store: s
    columns: [{ name: id, type: int }, { name: b_id, type: int }]
    primaryKey: { columns: [key] }
    indexes: [{ columns: [nope, { column: gone }, { expression: id + 1 }] }]
    relations:
      - { columns: [b_id, missing], table: b, targetColumns: [id, other] }
      - { columns: [b_id], table: c }
      - { columns: [id, b_id], table: b }
      - { columns: [id], table: b, targetColumns: [id, code] }
    lineage: [{ from: [{ table: b, sourceColumns: [nothing], columns: [none] }] }]
    records: { rows: [{ id: 1, extra: 2 }] }
  b: { store: s, columns: [{ name: id, type: int }, { name: code, type: text }], primaryKey: { columns: [id] } }
  c: { store: s, columns: [{ name: id, type: int }] }
`),
    });
    expect(messages(result)).toEqual([
      'unknown-name: the table has no column "key"',
      'unknown-name: the table has no column "nope"',
      'unknown-name: the table has no column "gone"',
      'unknown-name: the table has no column "missing"',
      'unknown-name: table "b" has no column "other"',
      'missing-member: table "c" has no primary key, so the relation needs "targetColumns"',
      'invalid-value: "columns" names 2 columns and the primary key of table "b" 1 column; they pair up',
      'invalid-value: "targetColumns" names 2 columns and "columns" 1 column; they pair up',
      'unknown-name: table "b" has no column "nothing"',
      'unknown-name: the table has no column "none"',
      'unknown-name: the table has no column "extra"',
    ]);
  });

  it('checks the ends of reads and writes relationships', async () => {
    const result = await check({
      'oecm.yaml': model(`domains: { d: {} }
dataStores: { s: {} }
systems: { x: {} }
relationships:
  r: { type: reads, source: s, target: d }
  w: { type: writes, source: x, target: s }
  other: { type: depends-on, source: s, target: d }
`),
    });
    expect(messages(result)).toEqual([
      'wrong-reference-type: "s" names a data-store; "source" of a "reads" relationship must name a system or a component',
      'wrong-reference-type: "d" names a domain; "target" of a "reads" relationship must name a data-store or a table',
    ]);
  });

  it('skips the columns of tables that a partial model does not have', async () => {
    const result = await check(
      {
        'oecm.yaml': model(`dataStores: { s: {} }
tables:
  a:
    store: s
    columns: [{ name: id, type: int }]
    relations: [{ columns: [id], table: elsewhere/b, targetColumns: [anything] }]
`),
      },
      { partial: true },
    );
    expect(codes(result)).toEqual(['unknown-reference']);
    expect(result.diagnostics[0]?.severity).toBe('warning');
  });
});
