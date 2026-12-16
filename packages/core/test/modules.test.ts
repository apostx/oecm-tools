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
  api-logs: { writers: [{ subject: api-production }], kind: application, format: json, locations: [{ name: logs/api }] }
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
      'missing-member: interface "i" needs the member "provider"',
      'missing-member: interaction "x" needs the member "target"',
      'missing-member: deployment "d" needs one of the members "component" or "system"',
      'invalid-value: deployment "both" cannot have both "component" and "system"',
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
  l: { writers: [{ subject: e }] }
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

  it('accept responsibilities, interaction details, shared log sources and documents', async () => {
    const result = await check({
      'oecm.yaml': model(`systems: { shop: {} }
environments: { production: {}, staging: {} }
components:
  api:
    system: shop
    responsibilities: [Takes orders, Reserves stock]
    infrastructureNames: [shop-api, sa-shop-api]
    documentation: [{ document: api-spec, method: post, path: /orders }]
  worker: { system: shop }
  db: { system: shop, peripheral: false }
  analytics: { system: shop, peripheral: true }
dataStores: { orders-db: { provider: db } }
tables: { orders: { store: orders-db, columns: [{ name: id, type: int }, { name: total, type: int }] } }
interfaces: { api-http: { provider: api } }
operations: { place-order: { interface: api-http } }
interactions:
  call:
    source: worker
    target: api
    pattern: request-response
    dataFlow: both
    uses: [place-order]
    documentation: [{ document: api-spec, operationId: placeOrder }]
  answer: { source: api, target: worker, pattern: callback, correlatesWith: call }
  store:
    source: api
    target: db
    pattern: request-response
    dataFlow: to-target
    dataAccess: [{ table: orders, mode: write, columns: [id, total] }, { table: orders, mode: read }]
logSources:
  app-logs:
    writers: [{ subject: api, value: shop-api }, { subject: worker, value: shop-worker }]
    platform: elasticsearch
    storage: data-stream
    field: service.name
    locations:
      - { name: logs-shop-prod, environments: [production], url: 'https://logs.example.com/prod' }
      - { name: logs-shop, exceptEnvironments: [production] }
documents:
  api-spec:
    name: Shop API
    format: openapi
    formatVersion: 3.1.0
    version: 2.4.0
    mediaType: application/yaml
    url: 'https://docs.example.com/shop-api.yaml'
    content: 'openapi: 3.1.0'
  design:
    format: markdown
    source: { repository: code, path: docs/design.md }
    documentation: [{ document: api-spec, channel: orders, message: placed }]
repositories: { code: { url: 'https://git.example.com/shop' } }
`),
    });
    expect(messages(result)).toEqual([]);
  });

  it('report places in documents named two ways, self answers, unknown columns and writers without value', async () => {
    const result = await check({
      'oecm.yaml': model(`systems: { shop: {} }
components: { api: { system: shop }, db: { system: shop } }
dataStores: { s: {} }
tables: { t: { store: s, columns: [{ name: id, type: int }] } }
documents: { d: {} }
interactions:
  i:
    source: api
    target: db
    correlatesWith: i
    dataAccess: [{ table: t, mode: read, columns: [id, gone] }]
    documentation: [{ document: d, operationId: x, pointer: /paths }, { document: d, message: m }]
logSources:
  l: { field: service.name, writers: [{ subject: api }, { subject: db, value: db }] }
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: an interaction does not answer itself',
      'unknown-name: table "t" has no column "gone"',
      'invalid-value: name the place in the document one way: "operationId" or "pointer"',
      'missing-member: "documentation[1]" needs the member "channel" when it has "message"',
      'missing-member: the log source tells its writers apart by "service.name", so each writer gives its "value"',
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
        colour: team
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
      'unknown-member: "colour" is not a member of "backstage"',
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

  it('takes nested fields, and checks their names and the paths that indexes give', async () => {
    const result = await check({
      'oecm.yaml': model(`dataStores: { s: { kind: document } }
tables:
  orders:
    store: s
    columns:
      - name: customer
        type: object
        fields:
          - { name: name, type: string }
          - { name: name, type: string }
          - name: address
            type: object
            fields: [{ name: city, type: string }]
      - name: lines
        type: array
        items:
          type: object
          fields: [{ name: sku, type: string }, { name: sku, type: string }]
      - { name: tags, type: array, items: { type: string, nullable: false } }
    indexes:
      - { columns: [customer.address.city, lines.sku, tags] }
      - { columns: [customer.zip, { column: lines.qty }] }
`),
    });
    expect(messages(result)).toEqual([
      'duplicate-name: another field of the value is named "name"',
      'duplicate-name: another field of the value is named "sku"',
      'unknown-name: the table has no column "customer.zip"',
      'unknown-name: the table has no column "lines.qty"',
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

  it('takes snapshots of the structure of a data store', async () => {
    const result = await check({
      'oecm.yaml': model(`environments: { production: {} }
dataStores: { s: {} }
tables:
  orders: { store: s, columns: [{ name: id, type: int }], primaryKey: { columns: [id] } }
  lines: { store: s }
dataSnapshots:
  expected: { store: s, origin: expected, revision: V12, tables: [{ table: orders }, { table: lines }] }
  production-2026-11:
    store: s
    origin: captured
    environment: production
    capturedAt: '2026-11-30T08:00:00Z'
    tables:
      - table: orders
        columns: [{ name: id, type: bigint }, { name: note, type: text }]
        primaryKey: { columns: [id] }
      - name: orders_archive
        schema: public
        columns: [{ name: id, type: bigint }, { name: order_id, type: bigint }]
        relations: [{ columns: [order_id], table: orders }]
      - table: lines
        indexes: [{ columns: [anything] }]
`),
    });
    expect(codes(result)).toEqual([]);
  });

  it('reports snapshots of tables of another store, twice, or with unknown columns', async () => {
    const result = await check({
      'oecm.yaml': model(`dataStores: { s: {}, t: {} }
tables:
  a: { store: s, columns: [{ name: id, type: int }], primaryKey: { columns: [id] } }
  b: { store: t, name: orders }
dataSnapshots:
  now:
    store: s
    origin: inferred
    tables:
      - { table: a, columns: [{ name: key, type: int }], primaryKey: { columns: [id] } }
      - { table: a }
      - { table: b }
      - name: orders
        columns: [{ name: a_id, type: int }]
        relations: [{ columns: [a_id], table: a, targetColumns: [id] }]
  nothing: { store: s, origin: documented, tables: [{}] }
`),
    });
    expect(messages(result)).toEqual([
      'unknown-name: the table has no column "id"',
      'duplicate-name: the snapshot describes table "a" already',
      'invalid-value: table "b" is in data store "t", not in "s"',
      'duplicate-name: the snapshot describes table "orders" already',
      'unknown-name: table "a" has no column "id"',
      'invalid-value: "tables[0]" must match a schema in anyOf',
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

describe('the contracts module', () => {
  const contracts = model(`components: { api: {} }
domains: { sales: {} }
environments: { production: {} }
interfaces:
  api-http:
    provider: api
    protocol: https
    version: v1
    package: shop.v1
    contact: { name: Shop team, url: 'https://example.com/team', email: shop@example.com }
    license: { name: Apache 2.0, identifier: Apache-2.0 }
    termsOfService: 'https://example.com/terms'
    security: [[{ scheme: oauth, scopes: [orders.read] }], []]
    tagDefinitions: [{ name: orders, description: Orders, links: [{ url: 'https://example.com/docs' }] }]
  api-events: { provider: api, protocol: kafka }
deployments:
  api-production:
    component: api
    environment: production
    endpoints:
      - url: 'https://{region}.api.example.com/v1'
        interface: api-http
        variables: { region: { default: eu, enum: [eu, us], description: Region } }
types:
  entity:
    fields: [{ name: id, scalar: uuid, required: true, readOnly: true }]
  order:
    domain: sales
    package: shop.v1
    title: Order
    description: An order.
    lifecycle: active
    extends: [entity]
    additionalFields: false
    fields:
      - { name: status, type: status, required: true, default: placed }
      - name: lines
        list: { type: line }
        minItems: 1
        maxItems: 100
        uniqueItems: true
      - { name: total, scalar: decimal, precision: 12, scale: 2, minimum: 0 }
      - { name: note, scalar: string, nullable: true, maxLength: 200, pattern: '^[^<>]*$', deprecated: Use notes. }
      - { name: notes, map: { scalar: string }, keys: { scalar: string, minLength: 1 } }
      - { name: point, tuple: [{ scalar: float64 }, { scalar: float64 }], rest: false }
      - { name: payment, type: payment, writeOnly: true }
      - { name: version, const: 1, examples: [1] }
      - { name: extra, additionalFields: { scalar: string }, fields: [] }
  line:
    fields:
      - { name: sku, scalar: string, required: true }
      - { name: quantity, scalar: int32, minimum: 1, exclusiveMaximum: 1000, multipleOf: 1 }
  status:
    enum:
      - { name: placed, description: New. }
      - { name: paid, value: PAID, deprecated: true }
  payment:
    discriminator: kind
    union:
      - { name: card, type: card }
      - { name: cash, fields: [{ name: kind, const: cash }] }
  card:
    fields: [{ name: kind, const: card }, { name: number, scalar: string, links: [{ url: 'https://example.com/cards' }] }]
  problem:
    fields: [{ name: title, scalar: string }, { name: retryAfter, scalar: int32 }]
operations:
  get-order:
    interface: api-http
    title: Get an order
    deprecated: false
    input:
      fields:
        - { name: id, scalar: uuid, required: true }
        - { name: expand, list: { scalar: string } }
        - { name: ifNoneMatch, scalar: string }
    output: { type: order }
    errors:
      - { name: not-found, type: problem }
      - { name: busy, type: problem }
    security: [[{ scheme: key }]]
    examples:
      - { name: found, summary: An order, input: { id: 1 }, output: { status: placed } }
      - { name: missing, input: { id: 2 }, error: not-found, output: { title: Not found } }
    bindings:
      http:
        method: get
        path: /orders/{id}
        parameters:
          id: { in: path, style: simple }
          expand: { in: query, style: form, explode: false, allowReserved: true, allowEmptyValue: true }
          ifNoneMatch: { in: header, name: If-None-Match }
        responses:
          - status: 200
            description: The order.
            links: { lines: { operation: list-lines, parameters: { id: $response.body#/id }, description: Lines } }
          - { status: 404, outcomes: [not-found], mediaTypes: [application/problem+json] }
          - { status: 5XX, outcomes: [busy], headers: { retryAfter: Retry-After } }
      grpc: {}
      graphql: { root: query }
      avro: {}
  list-lines:
    interface: api-http
    input: { fields: [{ name: id, scalar: uuid, required: true }] }
    output: { list: { type: line } }
    streaming: output
    bindings: { graphql: { parent: order } }
  upload:
    interface: api-http
    input:
      fields:
        - { name: file, scalar: bytes }
        - { name: meta, fields: [{ name: title, scalar: string }] }
    bindings:
      http:
        method: post
        path: /uploads
        mediaTypes: [multipart/form-data]
        encoding: { file: { contentType: image/png }, meta: { contentType: application/json, style: form, explode: true, allowReserved: false } }
  subscribe:
    interface: api-http
    input: { fields: [{ name: callbackUrl, scalar: string, format: uri }] }
    bindings: { http: { method: post, path: /subscriptions } }
  notify:
    interface: api-http
    action: send
    input: { type: order }
    bindings: { http: { method: post, path: '{$request.body#/callbackUrl}', callback: subscribe } }
  order-placed-hook:
    interface: api-http
    action: send
    input: { fields: [{ name: order, type: order }, { name: signature, scalar: string }] }
    bindings:
      http: { method: post, body: order, parameters: { signature: { in: header, name: X-Signature } } }
  publish:
    interface: api-events
    action: send
    channel: orders
    messages: [placed]
    reply:
      channel: orders
      address: { location: $message.header#/replyTo, description: Where to reply }
      messages: [placed]
  consume:
    interface: api-events
    channel: orders
messages:
  placed:
    title: Order placed
    payload: { type: order }
    headers: { fields: [{ name: traceId, scalar: string }] }
    key: { scalar: uuid }
    contentType: application/json
    correlationId: { location: $message.header#/traceId }
    examples: [{ name: first, summary: First, headers: { traceId: t }, key: k, payload: { status: placed } }]
channels:
  orders:
    title: Orders
    address: orders.{region}
    parameters: [{ name: region, enum: [eu, us], default: eu, examples: [eu], location: $message.payload#/region, description: Region }]
    messages: [placed]
securitySchemes:
  oauth:
    kind: oauth2
    flows:
      implicit: { authorizationUrl: 'https://example.com/auth', scopes: {} }
      password: { tokenUrl: 'https://example.com/token', scopes: {} }
      clientCredentials: { tokenUrl: 'https://example.com/token', scopes: { orders.read: Read } }
      authorizationCode: { authorizationUrl: 'https://example.com/auth', tokenUrl: 'https://example.com/token', refreshUrl: 'https://example.com/refresh', scopes: {} }
  key: { kind: api-key, in: header, parameter: X-Api-Key }
  basic: { kind: http, scheme: bearer, bearerFormat: JWT }
  oidc: { kind: openid-connect, openIdConnectUrl: 'https://example.com/.well-known/openid-configuration' }
`);

  it('accepts types, operations, messages, channels and security schemes', async () => {
    const result = await check({ 'oecm.yaml': contracts });
    expect(messages(result)).toEqual([]);
    expect(result.normalized?.['operations']).toHaveProperty(
      ['notify', 'bindings', 'http', 'callback'],
      'subscribe',
    );
    expect(result.normalized?.['types']).toHaveProperty(
      ['order', 'fields', 1, 'list', 'type'],
      'line',
    );
  });

  it('reports members that do not go together', async () => {
    const result = await check({
      'oecm.yaml': model(`components: { api: {} }
interfaces: { i: { provider: api } }
channels: { c: {} }
types:
  both: { scalar: string, list: { scalar: string } }
operations:
  mixed: { interface: i, input: { scalar: string }, channel: c }
  lonely: { interface: i, messages: [] }
  pathless: { interface: i, bindings: { http: { method: get } } }
  hook: { interface: i, action: send, bindings: { http: { method: post } } }
  rooted: { interface: i, bindings: { graphql: { root: query, parent: both } } }
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: type "both" cannot have both "scalar" and "list"',
      'invalid-value: operation "mixed" cannot have both "input" and "channel"',
      'missing-member: operation "lonely" needs the member "channel" when it has "messages"',
      'missing-member: "http" needs the member "path"',
      'invalid-value: "graphql" cannot have both "root" and "parent"',
    ]);
  });

  it('reports names that repeat', async () => {
    const result = await check({
      'oecm.yaml': model(`components: { api: {} }
interfaces: { i: { provider: api } }
types:
  base: { fields: [{ name: id, scalar: string }] }
  other: { fields: [{ name: id, scalar: string }] }
  child: { extends: [base, other], fields: [{ name: a, scalar: string }, { name: a, scalar: int32 }, { name: id, scalar: string }] }
  choice: { union: [{ name: x, scalar: string }, { name: x, scalar: int32 }, { type: base }, { type: base }] }
  status: { enum: [{ name: a }, { name: a, value: b }, { name: b }] }
  order: { package: shop, fields: [] }
  shop-order: { name: Order, package: shop, fields: [] }
operations:
  get: { interface: i, errors: [{ name: e }, { name: e }], bindings: { http: { method: get, path: /, responses: [{ status: 200 }, { status: 200 }] } } }
  get-it: { interface: i, name: get }
`),
    });
    expect(messages(result)).toEqual([
      'duplicate-name: type "other" gives the field "id" that type "base" gives already',
      'duplicate-name: another field of the object is named "a"',
      'duplicate-name: the object has the field "id" already, from type "base"',
      'duplicate-name: another variant of the union is named "x"',
      'duplicate-name: another variant of the union is named "Base"',
      'duplicate-name: another value of the enum is named "a"',
      'duplicate-name: another value of the enum has the value "b"',
      'duplicate-name: another type of package "shop" is named "Order"',
      'duplicate-name: another error of the operation is named "e"',
      'duplicate-name: another response of the operation has status 200',
      'duplicate-name: another operation of interface "i" is named "get"',
    ]);
  });

  it('reports names that name nothing', async () => {
    const result = await check({
      'oecm.yaml': model(`components: { api: {} }
interfaces: { i: { provider: api } }
deployments:
  d:
    component: api
    endpoints: [{ url: 'https://{zone}.example.com', interface: i, variables: { region: { default: eu } } }]
types:
  pay: { discriminator: kind, union: [{ name: a, fields: [{ name: kind, const: a }] }, { name: b, fields: [] }, { name: c, scalar: string }] }
operations:
  op:
    interface: i
    input: { fields: [{ name: id, scalar: string }, { name: doc, fields: [{ name: a, scalar: string }] }] }
    output: { fields: [{ name: id, scalar: string }] }
    errors: [{ name: gone, scalar: string }]
    bindings:
      http:
        method: post
        path: /things/{thing}
        parameters: { other: { in: query }, id: { in: path } }
        body: missing
        encoding: { z: {} }
        responses:
          - { status: 200, headers: { etag: ETag }, body: data }
          - { status: 410, outcomes: [gone, nothing], headers: { when: Date } }
  send: { interface: i, action: send, channel: c1, messages: [m2], reply: { channel: c1, messages: [m2] } }
messages: { m1: {}, m2: {} }
channels:
  c1: { address: 'a.{x}', parameters: [{ name: y }, { name: y }], messages: [m1] }
`),
    });
    expect(messages(result)).toEqual([
      'unknown-name: the endpoint has no variable "zone"',
      'unknown-name: the URL has no "{region}"',
      'unknown-name: variant "b" has no field "kind"',
      'invalid-value: variant "c" is the string scalar; the variants of a union with a discriminator are objects',
      'unknown-name: the input has no field "thing"',
      'unknown-name: the input has no field "other"',
      'invalid-value: "id" is a path parameter, but the path has no "{id}"',
      'unknown-name: the input has no field "missing"',
      'unknown-name: the output has no field "etag"',
      'unknown-name: the output has no field "data"',
      'unknown-name: the operation has no error or output variant "nothing"',
      'unknown-name: error "gone" has no field "when"',
      'unknown-name: channel "c1" has no message "m2"',
      'unknown-name: channel "c1" has no message "m2"',
      'unknown-name: the channel has no parameter "x"',
      'unknown-name: the address has no "{y}"',
      'duplicate-name: another parameter of the channel is named "y"',
    ]);
  });

  it('reports constraints of other kinds, also in JSON Schema blocks, bad extends and callbacks', async () => {
    const result = await check({
      'oecm.yaml': model(`components: { api: {} }
interfaces: { i: { provider: api } }
types:
  a: { extends: [b], fields: [] }
  b: { extends: [a], fields: [] }
  word: { scalar: int32, minLength: 1, pattern: x }
  items: { list: { scalar: string, minimum: 1 }, keys: { scalar: string } }
  any: { maxItems: 1 }
  ref: { type: word, discriminator: x }
  bad: { extends: [word], fields: [] }
  blocked:
    formats:
      json-schema:
        not: { scalar: int32, pattern: x }
        allOf: [{ list: {}, keys: { scalar: string } }]
        patternProperties: { '^a': { scalar: boolean, minimum: 1 } }
operations:
  hook: { interface: i, bindings: { http: { method: post, path: /x, callback: hook } } }
  sent: { interface: i, action: send, bindings: { http: { method: post, callback: sent } } }
  put:
    interface: i
    input: { fields: [{ name: id, scalar: string }, { name: doc, scalar: string }, { name: note, scalar: string }] }
    output: { fields: [{ name: data, scalar: string }, { name: etag, scalar: string }, { name: extra, scalar: string }] }
    bindings:
      http:
        method: put
        path: /things/{id}
        parameters: { id: { in: query } }
        body: doc
        responses: [{ status: 200, body: data, headers: { etag: ETag } }]
messages:
  scalar: { headers: { scalar: string } }
  named: { headers: { type: word } }
  either: { headers: { union: [{ fields: [] }, { map: {} }] } }
  map: { headers: { map: { scalar: string } } }
  object: { headers: { type: a } }
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: type "a" extends itself through "b"',
      'invalid-value: type "b" extends itself through "a"',
      'invalid-value: "minLength" applies only to the string and bytes scalars, not to the int32 scalar',
      'invalid-value: "pattern" applies only to the string scalar, not to the int32 scalar',
      'invalid-value: "minimum" applies only to numeric scalars, not to the string scalar',
      'invalid-value: "keys" applies only to maps, not to a list',
      'invalid-value: "maxItems" applies only to lists and tuples, not to an expression without a kind',
      'invalid-value: "discriminator" applies only to unions, not to a reference to a type',
      'invalid-value: type "word" is not an object type: "extends" names types whose kind is "fields"',
      'invalid-value: "pattern" applies only to the string scalar, not to the int32 scalar',
      'invalid-value: "keys" applies only to maps, not to a list',
      'invalid-value: "minimum" applies only to numeric scalars, not to the boolean scalar',
      'invalid-value: only a sent request is a callback: the operation needs "action: send"',
      'invalid-value: operation "sent" is not a received request with an HTTP binding',
      'invalid-value: "id" is in braces in the path, so it is a path parameter: "in" is "path"',
      'invalid-value: the body is field "doc", so field "note" is a parameter, which "parameters" does not have',
      'invalid-value: the body is field "data", so field "extra" of the output is a header, which "headers" does not have',
      'invalid-value: the headers of a message are an object or a map, not the string scalar',
      'invalid-value: the headers of a message are an object or a map, not the int32 scalar',
      'invalid-value: the headers of a message are an object or a map, not a union',
    ]);
  });

  it('allows each OAuth flow only the URLs that it uses', async () => {
    const result = await check({
      'oecm.yaml': model(`securitySchemes:
  oauth:
    kind: oauth2
    flows:
      implicit: { authorizationUrl: 'https://example.com/auth', tokenUrl: 'https://example.com/token', scopes: {} }
      password: { authorizationUrl: 'https://example.com/auth', tokenUrl: 'https://example.com/token', scopes: {} }
      clientCredentials: { authorizationUrl: 'https://example.com/auth', tokenUrl: 'https://example.com/token', scopes: {} }
`),
    });
    expect(messages(result)).toEqual([
      'unknown-member: "tokenUrl" is not a member of "implicit"',
      'unknown-member: "authorizationUrl" is not a member of "password"',
      'unknown-member: "authorizationUrl" is not a member of "clientCredentials"',
    ]);
  });

  it('checks the extensions of protobuf blocks as fields', async () => {
    const result = await check({
      'oecm.yaml': model(`formats:
  protobuf:
    files:
      acme.options.v1:
        extend:
          - extendee: google.protobuf.MessageOptions
            fields:
              - { name: size, scalar: int32, minLength: 1, formats: { protobuf: { number: 50000 } } }
types:
  item:
    package: acme.options.v1
    fields: [{ name: id, scalar: string }]
    formats:
      protobuf:
        extend:
          - extendee: google.protobuf.FieldOptions
            fields:
              - name: rule
                fields: [{ name: a, scalar: string }, { name: a, scalar: string, maximum: 3 }]
                formats: { protobuf: { number: 50001 } }
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: "minLength" applies only to the string and bytes scalars, not to the int32 scalar',
      'duplicate-name: another field of the object is named "a"',
      'invalid-value: "maximum" applies only to numeric scalars, not to the string scalar',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/formats/protobuf/files/acme.options.v1/extend/0/fields/0/minLength',
      '/types/item/formats/protobuf/extend/0/fields/0/fields/1/name',
      '/types/item/formats/protobuf/extend/0/fields/0/fields/1/maximum',
    ]);
  });

  it('checks the arguments of GraphQL directives as fields', async () => {
    const result = await check({
      'oecm.yaml': model(`formats:
  graphql:
    directiveDefinitions:
      cost:
        locations: [FIELD_DEFINITION]
        arguments:
          - { name: weight, scalar: int32, minLength: 1 }
          - name: scope
            fields: [{ name: a, scalar: string }, { name: a, scalar: string, maximum: 3 }]
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: "minLength" applies only to the string and bytes scalars, not to the int32 scalar',
      'duplicate-name: another field of the object is named "a"',
      'invalid-value: "maximum" applies only to numeric scalars, not to the string scalar',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/formats/graphql/directiveDefinitions/cost/arguments/0/minLength',
      '/formats/graphql/directiveDefinitions/cost/arguments/1/fields/1/name',
      '/formats/graphql/directiveDefinitions/cost/arguments/1/fields/1/maximum',
    ]);
  });

  it('skips names in types that a partial model does not have', async () => {
    const result = await check(
      {
        'oecm.yaml': model(`components: { api: {} }
interfaces: { i: { provider: api } }
types:
  t: { extends: [other/base], fields: [{ name: id, scalar: string }] }
operations:
  op:
    interface: i
    input: { type: other/input }
    bindings: { http: { method: get, path: '/{id}', parameters: { q: { in: query } } } }
`),
      },
      { partial: true },
    );
    expect(codes(result)).toEqual(['unknown-reference', 'unknown-reference']);
  });
});

describe('the glossary module', () => {
  it('accepts glossaries, topics and terms', async () => {
    const result = await check({
      'oecm.yaml': model(`groups: { finance: { name: Finance } }
people: { ada: { name: Ada Example } }
domains: { payments: { name: Payments } }
tables: { wallet-table: { store: s } }
dataStores: { s: {} }
glossaries:
  payments-terms: { name: Payments glossary, domain: payments, owner: finance, reviewers: [ada], exclusive: false }
topics:
  money: { name: Money, glossary: payments-terms }
  wallet-topic: { name: Wallets, glossary: payments-terms, parent: money }
terms:
  currency:
    name: Currency
    glossary: payments-terms
    definition: A system of money in use in a country.
    scope: common
    level: basic
    validValues: [huf]
    matches: [{ uri: 'https://example.com/ontology/Currency', kind: exact, vocabulary: Example ontology }]
  huf: { name: Hungarian forint, abbreviation: HUF, notation: '348', broader: [currency], glossary: payments-terms }
  wallet:
    name: Wallet
    glossary: payments-terms
    aliases: [Purse]
    hiddenLabels: [walet]
    definition: Where a customer keeps money with us.
    usage: Not a physical wallet.
    examples: [The customer topped up the wallet.]
    topics: [wallet-topic]
    scope: company
    level: intermediate
    status: approved
    parts: [balance]
    related: [currency]
    about: [wallet-table]
  balance: { name: Balance, glossary: payments-terms, antonyms: [debt] }
  debt: { name: Debt, status: deprecated, replacedBy: [balance] }
`),
    });
    expect(messages(result)).toEqual([]);
  });

  it('reports terms that name themselves, related broader terms and topics of other glossaries', async () => {
    const result = await check({
      'oecm.yaml': model(`glossaries: { g: {}, h: {} }
topics: { t: { glossary: h } }
terms:
  a: { glossary: g, related: [a, b], broader: [b], topics: [t], antonyms: [a] }
  b: { broader: [c] }
  c: { broader: [b] }
`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: a term is not in its own "related"',
      'invalid-value: "b" is broader than the term, so it is not related as well',
      'invalid-value: topic "t" is in glossary "h", not in "g"',
      'invalid-value: a term is not in its own "antonyms"',
      'containment-cycle: "b" leads back to itself: "b" → "c" → "b"',
    ]);
  });

  it('accepts notes, translations and ordered topics from version 1.1 on', async () => {
    const body = `glossaries:
  g: { name: Glossary, notes: [A note.], translations: [{ language: de, name: Glossar }] }
topics:
  t: { glossary: g, memberOrder: [b, a, u] }
  u: { glossary: g, parent: t }
terms:
  a: { name: Wallet, language: fr, title: Wallet, glossary: g, topics: [t], translations: [{ language: fr, definition: Texte. }, { language: en, aliases: [Purse] }, { language: de, name: Börse, definition: Text. }] }
  b: { glossary: g, topics: [t] }
`;
    expect(messages(await check({ 'oecm.yaml': `oecm: '1.1'\n${body}` }))).toEqual([]);
    expect(messages(await check({ 'oecm.yaml': model(body) }))).toEqual([
      'unknown-member: "notes" is not a member of glossary "g"',
      'unknown-member: "translations" is not a member of glossary "g"',
      'unknown-member: "memberOrder" is not a member of topic "t"',
      'unknown-member: "translations" is not a member of term "a"',
    ]);
  });

  it('reports translations that repeat a language and orders that are not the members', async () => {
    const result = await check({
      'oecm.yaml': `oecm: '1.1'
glossaries:
  g: { translations: [{ language: de, definition: Text. }] }
topics:
  t: { memberOrder: [a, c] }
  u: { parent: t }
terms:
  a: { topics: [t], translations: [{ language: en, name: Name, definition: Text. }] }
  b: { topics: [t], language: fr, title: B, translations: [{ language: fr, name: Nom }, { language: en, name: B }, { language: de }, { language: DE }] }
  c: {}
`,
    });
    expect(messages(result)).toEqual([
      'unknown-member: "definition" is not a member of "translations[0]"',
      'invalid-value: the order leaves out members of the topic: "u", "b"',
      'invalid-value: "c" is not in the topic: it does not name it in "topics" or as "parent"',
      'invalid-value: the names are in "en" already',
      'invalid-value: the texts of a model are in English already',
      'invalid-value: the names are in "fr" already',
      'invalid-value: the title is the English name',
      'invalid-value: another translation is into "DE"',
    ]);
  });
});

describe('the flows module', () => {
  const architecture = `actors: { shopper: { name: Shopper } }
components:
  api: { name: API }
  db: { name: Database }
interactions:
  shopper-calls-api: { source: shopper, target: api }
  api-uses-db: { source: api, target: db }
messages: { paid: { payload: { scalar: string } } }
environments: { prod: { name: Production } }
`;

  it('accepts flows with every kind of step', async () => {
    const result = await check({
      'oecm.yaml': model(`${architecture}domains: { shop: { name: Shop } }
flows:
  pay: { name: Pay, steps: [{ kind: action, performer: api }] }
  buy:
    name: Buy
    domain: shop
    trigger: A shopper submits the basket.
    startedBy: [shopper]
    phases:
      - { id: ordering, name: Ordering, start: submit }
      - { id: paying, name: Paying, start: pay-it }
    steps:
      - { kind: interaction, id: submit, interaction: shopper-calls-api, description: The shopper orders. }
      - kind: choice
        inclusive: false
        branches:
          - { condition: Valid, default: true }
          - { condition: Not valid, steps: [{ kind: end, outcome: cancelled }] }
      - kind: parallel
        branches:
          - { name: Store, steps: [{ kind: interaction, interaction: api-uses-db, asyncBoundary: true }] }
          - { steps: [{ kind: action, performer: api, x-note: logs }] }
      - kind: interaction
        interaction: api-uses-db
        retry: { maxAttempts: 3, backoff: exponential, description: Then gives up. }
        onFailure: { description: The database is down., steps: [{ kind: end, outcome: failure }] }
      - { kind: subflow, id: pay-it, flow: pay }
      - kind: wait
        message: paid
        timeout: 15 minutes
        onTimeout: { steps: [{ kind: end, outcome: cancelled }] }
      - { kind: interaction, interaction: shopper-calls-api, leg: response, environments: [prod], properties: { cached: true } }
      - { kind: end, outcome: success }
`),
    });
    expect(messages(result)).toEqual([]);
  });

  it('reports members of other kinds, repeated ids, misplaced ends, phases and defaults', async () => {
    const result = await check({
      'oecm.yaml': model(`${architecture}flows:
  buy:
    phases:
      - { id: p, name: P, start: b }
      - { id: p, name: Q, start: a }
      - { id: r, name: R, start: nowhere }
    steps:
      - { kind: wait, id: a, interaction: shopper-calls-api }
      - kind: choice
        id: b
        branches:
          - { condition: One, default: true, steps: [{ kind: end, id: a, outcome: success }, { kind: action, performer: api }] }
          - { condition: Two, default: true }
      - { kind: subflow, flow: buy }
`),
    });
    expect(messages(result)).toEqual([
      'duplicate-name: another phase of the flow has the id "p"',
      'invalid-value: phases start in the order of the steps: this one starts before the phase before it, or with the same step',
      'unknown-name: the flow has no step "nowhere"',
      'unknown-member: "interaction" is not a member of a wait step',
      'duplicate-name: another step of the flow has the id "a"',
      'invalid-value: the flow ends at the step before; no step follows it',
      'invalid-value: a choice has one default branch at most',
      'containment-cycle: "buy" leads back to itself: "buy" → "buy"',
    ]);
  });
});

describe('the views module', () => {
  const architecture = `actors: { user: { name: User } }
systems: { shop: { name: Shop } }
components:
  web: { name: Web, system: shop }
  db: { name: DB, system: shop }
interactions:
  user-orders: { source: user, target: web, tags: [http] }
environments: { prod: { name: Production } }
flows: { order: { steps: [{ kind: interaction, interaction: user-orders }] } }
`;

  it('accepts views of every kind and styles', async () => {
    const result = await check({
      'oecm.yaml': model(`${architecture}views:
  everything:
    kind: landscape
    name: Everything
    include: { all: true }
    exclude: { elementTags: [legacy], relationshipTags: [batch] }
    layout: { automatic: false }
    positions: [{ element: user, x: 0, y: 0 }, { element: shop, x: 300, y: 0, width: 450, height: 300 }]
    vertices: [{ relationship: user-orders, points: [{ x: 150, y: 50 }] }]
    animation: [[user], [shop]]
  shop-context: { kind: context, scope: shop, layout: { direction: left-right, rankSeparation: 300, nodeSeparation: 300 } }
  shop-inside: { kind: container, scope: shop, include: { elements: [user], relationships: [user-orders], around: [db] } }
  web-inside: { kind: component, scope: web }
  prod-view: { kind: deployment, environment: prod, scope: shop }
  ordering: { kind: dynamic, flow: order, scope: shop }
  no-http: { kind: filtered, base: everything, filter: { mode: exclude, tags: [http] } }
styles:
  databases: { target: element, tag: database, shape: cylinder, background: '#438dd5', color: '#ffffff', border: dashed, showMetadata: false }
  http: { target: relationship, tag: http, line: dotted, thickness: 2, routing: orthogonal, position: 50, opacity: 80 }
`),
    });
    expect(messages(result)).toEqual([]);
  });

  it('reports members of other kinds, missing members, scopes, bases and repeated positions', async () => {
    const result = await check({
      'oecm.yaml': model(`${architecture}views:
  a: { kind: landscape, flow: order }
  b: { kind: context, scope: web }
  c: { kind: dynamic }
  d: { kind: filtered, base: c, filter: { mode: include, tags: [x] } }
  e: { kind: container, scope: shop, positions: [{ element: user, x: 0, y: 0 }, { element: user, x: 1, y: 1 }] }
styles:
  s: { target: relationship, tag: http, shape: box }
`),
    });
    expect(messages(result)).toEqual([
      'unknown-member: "flow" is not a member of a landscape view',
      'wrong-reference-type: the scope of a context view is a system, not a component',
      'missing-member: a dynamic view needs the member "flow"',
      'invalid-value: a filtered view filters a static or deployment view, not a dynamic one',
      'duplicate-name: the view gives the position of "user" already',
      'unknown-member: "shape" is not a member of a style of relationships',
    ]);
  });

  const data = `dataStores: { shop-db: {}, other-db: {} }
domains: { sales: {} }
tables:
  orders: { store: shop-db, domain: sales, columns: [{ name: id, type: int }] }
  others: { store: other-db, columns: [{ name: id, type: int }] }
`;

  it('accepts data views with notes, what they include, and the styles of groups', async () => {
    const result = await check({
      'oecm.yaml': `oecm: '1.1'
${data}views:
  overview:
    kind: data
    scope: shop-db
    notes: [{ name: reminder, text: Check the indexes., tags: [sticky], properties: { by: docs } }]
  sales-view:
    kind: data
    scope: shop-db
    include: { tables: [orders], domains: [sales], notes: [reminder], schemas: [public] }
  everything: { kind: data, scope: shop-db, include: { tables: true, domains: true, notes: true, schemas: true } }
styles:
  sticky: { target: element, tag: sticky, background: none }
  group: { target: element, tag: cluster, labelPosition: bottom, stacked: true }
`,
    });
    expect(messages(result)).toEqual([]);
  });

  it('reports data views of other stores, unknown notes and members of other kinds', async () => {
    const result = await check({
      'oecm.yaml': `oecm: '1.1'
${data}systems: { shop: {} }
views:
  a: { kind: data, scope: shop-db, notes: [{ name: n, text: A. }, { name: n, text: B. }] }
  b: { kind: data, scope: shop-db, include: { tables: [others], notes: [missing], elements: [shop] } }
  c: { kind: data, scope: shop }
  d: { kind: landscape, notes: [{ name: n, text: C. }], include: { tables: true } }
  e: { kind: data }
`,
    });
    expect(messages(result)).toEqual([
      'duplicate-name: a data view of "shop-db" has a note "n" already',
      'invalid-value: table "others" is not a table of "shop-db"',
      'unknown-name: no data view of "shop-db" has a note "missing"',
      'unknown-member: "elements" is not a member of what a data view includes',
      'wrong-reference-type: the scope of a data view is a data store, not a system',
      'unknown-member: "notes" is not a member of a landscape view',
      'unknown-member: "tables" is not a member of what a landscape view includes',
      'missing-member: a data view needs the member "scope"',
    ]);
  });

  it('keeps data views out of version 1.0', async () => {
    const result = await check({
      'oecm.yaml': model(`${data}views: { a: { kind: data, scope: shop-db } }\n`),
    });
    expect(messages(result)).toEqual([
      'invalid-value: "kind" must be one of "landscape", "context", "container", "component", "deployment", "dynamic", "filtered"',
      'wrong-reference-type: "shop-db" names a data-store; "scope" must name a system or a component',
    ]);
  });
});
