import { describe, expect, it } from 'vitest';
import { canonicalize, isSupportedVersion, SPEC_VERSION, validateSchema } from '../src/index.ts';
import { BASE, check, codes, model, where } from './helpers.ts';

describe('versions', () => {
  it('requires the version in the root model', async () => {
    expect(where(await check({ 'oecm.yaml': 'name: X\n' }))).toEqual([
      'oecm.yaml:1:1 missing-version',
    ]);
  });

  it('refuses other versions and unquoted ones', async () => {
    expect(codes(await check({ 'oecm.yaml': "oecm: '0.2'\n" }))).toEqual(['unsupported-version']);
    expect(codes(await check({ 'oecm.yaml': 'oecm: 0.1\n' }))).toEqual(['invalid-type']);
    const older = await check({ 'oecm.yaml': "oecm: '0.1'\n" });
    expect(older.diagnostics[0]?.message).toContain('"oecm migrate" rewrites it');
  });

  it('reads the earlier minor versions of its major version, and no later one', () => {
    expect(isSupportedVersion(SPEC_VERSION)).toBe(true);
    const [major, minor] = SPEC_VERSION.split('.').map(Number) as [number, number];
    expect(isSupportedVersion(`${major}.${minor + 1}`)).toBe(false);
    expect(isSupportedVersion(`${major + 1}.0`)).toBe(false);
    expect(isSupportedVersion(`${major - 1}.9`)).toBe(false);
    for (const version of ['1', '1.0.0', '01.0', 'v1.0', '']) {
      expect(isSupportedVersion(version), version).toBe(false);
    }
  });

  it('has a model schema that accepts the versions this tool reads, for editors', () => {
    const [major, minor] = SPEC_VERSION.split('.').map(Number) as [number, number];
    for (let earlier = 0; earlier <= minor; earlier++) {
      expect(validateSchema({ oecm: `${major}.${earlier}` }).valid, `${major}.${earlier}`).toBe(
        true,
      );
    }
    expect(validateSchema({ oecm: `${major}.${minor + 1}` }).valid).toBe(false);
  });

  it('requires nested models to state the same version, if any', async () => {
    const result = await check({
      'oecm.yaml': model(
        "models:\n  - { oecm: '0.2' }\n  - { oecm: 0.1 }\n  - { oecm: '1.0' }\n  - {}\n",
      ),
    });
    expect(where(result)).toEqual([
      'oecm.yaml:3:13 version-mismatch',
      'oecm.yaml:4:13 invalid-type',
    ]);
  });

  it('requires the root to be an object', async () => {
    expect(codes(await check({ 'oecm.yaml': '- a\n' }))).toEqual(['invalid-type']);
  });
});

describe('schema', () => {
  it('reports unknown and missing members, types and values', async () => {
    const result = await check({
      'oecm.yaml': model(`colour: blue
domains:
  payments:
    name: ''
    lifecycle: 3
    tags: [a, a]
    links: [{ title: Docs }, { url: not a uri }]
    formats: { unknown: {} }
groups:
  team: { email: nobody, picture: picture.png }
relationships:
  r: { type: Depends On, source: payments }
`),
    });
    expect(where(result)).toEqual([
      'oecm.yaml:2:1 unknown-member',
      'oecm.yaml:5:11 invalid-value',
      'oecm.yaml:6:16 invalid-type',
      'oecm.yaml:7:11 invalid-value',
      'oecm.yaml:8:13 missing-member',
      'oecm.yaml:8:37 invalid-value',
      'oecm.yaml:9:16 unknown-member',
      'oecm.yaml:11:18 invalid-value',
      'oecm.yaml:11:35 invalid-value',
      'oecm.yaml:13:3 missing-member',
      'oecm.yaml:13:14 invalid-value',
    ]);
  });

  it('names what is wrong', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  payments: { name: Payments, bogus: 1, owner: Not A Reference }
people:
  ada: { memberOf: [team, 1] }
`),
    });
    expect(result.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      '"bogus" is not a member of domain "payments"',
      '"owner" must be a reference: "local-id", "namespace/local-id" or "/local-id"',
      '"team" names no entity (there is no "team")',
      '"memberOf[1]" must be a string',
    ]);
  });

  it('reports invalid identifiers', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  Payments: { name: Payments }
  card_payments: { name: Card payments }
  -leading: { name: Leading }
  a: { properties: { '': 1 } }
`),
    });
    expect(where(result)).toEqual([
      'oecm.yaml:3:3 invalid-identifier',
      'oecm.yaml:5:3 invalid-identifier',
      'oecm.yaml:6:22 invalid-value',
    ]);
  });

  it('does not repeat an error as unknown members', async () => {
    const result = await check({
      'oecm.yaml': model(
        'domains:\n  payments: { name: 1, summary: S, owner: x, lifecycle: active }\n',
      ),
    });
    expect(codes(result)).toEqual(['invalid-type', 'unknown-reference']);
  });

  it('accepts extensions on models, entities and inner objects', async () => {
    const result = await check({
      'oecm.yaml': model(`x-example-model: { any: [thing] }
domains:
  payments:
    name: Payments
    x-example-score: 3
    links: [{ url: 'https://docs.example.com/', x-example-kind: wiki }]
`),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized).toMatchObject({
      'x-example-model': { any: ['thing'] },
      domains: {
        payments: {
          'x-example-score': 3,
          links: [{ url: 'https://docs.example.com/', 'x-example-kind': 'wiki' }],
        },
      },
    });
  });
});

describe('identifiers and references', () => {
  const twoNamespaces = {
    'oecm.yaml': model(`groups:
  platform: { name: Platform }
  team: { name: Root team }
domains:
  payments: { name: Payments, owner: platform }
models:
  - ./orders.yaml
  - { namespace: billing, domains: { invoicing: { name: Invoicing, parent: /payments } } }
`),
    'orders.yaml': model(`namespace: orders
groups:
  team: { name: Orders team, parent: /platform }
domains:
  ordering: { name: Ordering, owner: team, parent: payments }
  checkout: { name: Checkout, owner: /team, parent: billing/invoicing }
models:
  - { domains: { carts: { name: Carts, parent: ordering, owner: orders/team } } }
`),
  };

  it('resolves references in the namespace of their model', async () => {
    const result = await check(twoNamespaces);
    expect(where(result)).toEqual(['orders.yaml:6:38 ambiguous-reference']);
    expect([...result.entities.keys()]).toEqual([
      'platform',
      'team',
      'payments',
      'orders/team',
      'orders/ordering',
      'orders/checkout',
      'orders/carts',
      'billing/invoicing',
    ]);
    expect(result.normalized?.['domains']).toEqual({
      payments: { name: 'Payments', owner: 'platform' },
      'orders/ordering': { name: 'Ordering', owner: 'orders/team', parent: 'payments' },
      'orders/checkout': { name: 'Checkout', owner: 'team', parent: 'billing/invoicing' },
      'orders/carts': { name: 'Carts', parent: 'orders/ordering', owner: 'orders/team' },
      'billing/invoicing': { name: 'Invoicing', parent: 'payments' },
    });
    expect(
      result.references.find((reference) => reference.path === '/models/0/domains/ordering/owner'),
    ).toEqual({
      path: '/models/0/domains/ordering/owner',
      value: 'team',
      target: 'orders/team',
      owner: 'orders/ordering',
      containment: false,
    });
  });

  it('reports references to missing entities and to entities of other types', async () => {
    const result = await check({
      'oecm.yaml': model(`namespace: shop
groups:
  team: { name: Team }
domains:
  a: { owner: nobody }
  b: { owner: a }
  c: { parent: team }
  d: { parent: other/d }
relationships:
  r: { type: related-to, source: team, target: a }
`),
    });
    expect(
      result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`),
    ).toEqual([
      'unknown-reference: "nobody" names no entity (there is no "shop/nobody" or "nobody")',
      'wrong-reference-type: "a" names a domain; "owner" must name a group or a person',
      'wrong-reference-type: "team" names a group; "parent" must name a domain',
      'unknown-reference: "other/d" names no entity (there is no "other/d")',
    ]);
    expect(result.normalized).toBeUndefined();
  });

  it('reports identifiers defined twice', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  shared: { name: Domain }
groups:
  shared: { name: Group }
models:
  - ./a.yaml
  - { namespace: other, domains: { shared: { name: Fine } } }
`),
      'a.yaml': 'domains:\n  shared: { name: Again }\n',
    });
    expect(where(result)).toEqual(['a.yaml:2:3 duplicate-id', 'oecm.yaml:5:3 duplicate-id']);
    expect(result.diagnostics[0]?.related?.[0]?.location).toMatchObject({ line: 3, column: 3 });
  });

  it('reports containment cycles', async () => {
    const result = await check({
      'oecm.yaml': model(`domains:
  a: { parent: b }
  b: { parent: c }
  c: { parent: a }
  d: { parent: a }
groups:
  self: { parent: self }
`),
    });
    expect(
      result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`),
    ).toEqual([
      'containment-cycle: "a" leads back to itself: "a" → "b" → "c" → "a"',
      'containment-cycle: "self" leads back to itself: "self" → "self"',
    ]);
  });

  it('allows cycles of other relationships', async () => {
    const result = await check({
      'oecm.yaml': model(`domains: { a: {}, b: {} }
relationships:
  ab: { type: depends-on, source: a, target: b }
  ba: { type: depends-on, source: b, target: a }
`),
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('reports references to entities defined elsewhere as warnings in partial checks', async () => {
    const files = {
      'oecm.yaml': model('namespace: orders\ndomains:\n  a: { owner: /platform }\n'),
    };
    const partial = await check(files, { partial: true });
    expect(partial.valid).toBe(true);
    expect(partial.diagnostics.map((diagnostic) => diagnostic.severity)).toEqual(['warning']);
    expect(partial.normalized).toBeUndefined();
    expect((await check(files)).valid).toBe(false);
  });
});

describe('aggregated models', () => {
  it('aggregates a model reached twice once', async () => {
    const result = await check({
      'oecm.yaml': model('models: [./a.yaml, ./b.yaml]\n'),
      'a.yaml': 'models: [./shared.yaml]\n',
      'b.yaml': 'models: [./shared.yaml]\n',
      'shared.yaml': 'domains: { shared: { name: Shared } }\n',
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.models.map((info) => info.path)).toEqual([
      '',
      '/models/0',
      '/models/0/models/0',
      '/models/1',
    ]);
  });

  it('reports a model aggregated under different namespaces', async () => {
    const result = await check({
      'oecm.yaml': model('models: [./a.yaml, ./shared.yaml]\n'),
      'a.yaml': 'namespace: a\nmodels: [./shared.yaml]\n',
      'shared.yaml': 'domains: { shared: { name: Shared, bogus: 1 } }\n',
    });
    expect(where(result)).toEqual([
      'oecm.yaml:2:20 model-namespace-conflict',
      'shared.yaml:1:36 unknown-member',
    ]);
  });

  it('merges the format blocks of the models', async () => {
    const both = 'shop: { path: shop.proto }, stock: { path: stock.proto }';
    const split = await check({
      'oecm.yaml': model(
        'formats: { protobuf: { files: { shop: { path: shop.proto } } } }\nmodels: [./a.yaml]\n',
      ),
      'a.yaml': `namespace: stock\nformats: { protobuf: { files: { ${both} } } }\n`,
    });
    expect(split.diagnostics).toEqual([]);
    expect(split.normalized?.['formats']).toEqual({
      protobuf: { files: { shop: { path: 'shop.proto' }, stock: { path: 'stock.proto' } } },
    });
    const single = await check({
      'oecm.yaml': model(`formats: { protobuf: { files: { ${both} } } }\n`),
    });
    expect(canonicalize(split.normalized)).toBe(canonicalize(single.normalized));
  });

  it('writes the references of the format blocks in qualified form', async () => {
    const result = await check({
      'oecm.yaml': model(
        'formats: { graphql: { scalars: { date-time: stock/stamp } } }\nmodels: [./a.yaml]\n',
      ),
      'a.yaml': `namespace: stock
formats: { graphql: { scalars: { date-time: stamp, date: day } } }
types:
  stamp: { fields: [{ name: at, scalar: string }] }
  day: { fields: [{ name: on, scalar: string }] }
`,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized?.['formats']).toEqual({
      graphql: { scalars: { 'date-time': 'stock/stamp', date: 'stock/day' } },
    });
  });

  it('reports members of the format blocks that models give different values', async () => {
    const result = await check({
      'oecm.yaml': model(
        'formats: { protobuf: { files: { shop: { path: a.proto } } } }\nmodels: [./a.yaml]\n',
      ),
      'a.yaml': 'formats: { protobuf: { files: { shop: { path: b.proto } } } }\n',
    });
    expect(where(result)).toEqual(['a.yaml:1:47 format-block-conflict']);
    expect(result.diagnostics[0]?.related?.[0]?.location).toMatchObject({
      uri: `${BASE}oecm.yaml`,
      line: 2,
      column: 47,
    });
    expect(result.normalized).toBeUndefined();
  });
});

describe('names and languages', () => {
  it('accepts titles and languages on models, entities and named inner objects', async () => {
    const result = await check({
      'oecm.yaml': model(`title: Platform
language: fr
dataStores:
  base:
    title: Database
    enums: [{ name: etat, title: State, values: [{ name: ouvert, title: Open, language: en }] }]
tables:
  client:
    store: base
    name: CLIENT
    title: Customers
    columns: [{ name: NOM, title: Name, type: text, language: fr-CA }]
    indexes: [{ name: IDX_NOM, title: Name index, columns: [NOM] }]
types:
  commande:
    title: Order
    fields: [{ name: montant, title: Amount, scalar: int32, language: fr }]
    language: fr
`),
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('reports languages that are not language tags', async () => {
    const result = await check({
      'oecm.yaml': model('domains: { a: { language: French!, title: "" } }\n'),
    });
    expect(codes(result)).toEqual(['invalid-value', 'invalid-value']);
  });

  it('gives the language of models to their entities in the normalized form', async () => {
    const split = await check({
      'oecm.yaml': model('language: fr\ndomains: { a: {} }\nmodels: [./b.yaml, ./c.yaml]\n'),
      'b.yaml': 'namespace: b\nlanguage: de\ndomains: { d: {}, e: { language: en } }\n',
      'c.yaml': 'namespace: c\ndomains: { f: {} }\n',
    });
    expect(split.diagnostics).toEqual([]);
    expect(split.normalized).toEqual({
      oecm: '1.0',
      domains: {
        a: { language: 'fr' },
        'b/d': { language: 'de' },
        'b/e': { language: 'en' },
        'c/f': { language: 'fr' },
      },
    });
    const single = await check({
      'oecm.yaml': model(`domains:
  a: { language: fr }
models:
  - namespace: b
    domains: { d: { language: de }, e: { language: en } }
  - namespace: c
    domains: { f: { language: fr } }
`),
    });
    expect(canonicalize(single.normalized)).toBe(canonicalize(split.normalized));
  });
});

describe('nested models', () => {
  it('keeps what nested models say about themselves in the normalized form', async () => {
    const split = await check({
      'oecm.yaml': model(
        'name: Plateforme\nlanguage: fr\nmodels: [./b.yaml, ./c.yaml, ./shared.yaml]\n',
      ),
      'b.yaml': `namespace: b
name: Facturation
description: Invoices and payments.
x-team-sla: gold
domains: { d: {} }
`,
      'c.yaml': 'namespace: c\nlanguage: de\ndomains: { f: {} }\n',
      'shared.yaml': 'name: Commun\nrevision: r7\n',
    });
    expect(split.diagnostics).toEqual([]);
    expect(split.normalized?.['language']).toBe('fr');
    expect(split.normalized?.['nestedModels']).toEqual([
      {
        namespace: 'b',
        name: 'Facturation',
        language: 'fr',
        description: 'Invoices and payments.',
        'x-team-sla': 'gold',
      },
      { name: 'Commun', language: 'fr', revision: 'r7' },
    ]);
    const single = await check({
      'oecm.yaml': model(`name: Plateforme
language: fr
models:
  - { name: Commun, revision: r7 }
  - { namespace: c, language: de, domains: { f: {} } }
  - namespace: b
    name: Facturation
    description: Invoices and payments.
    x-team-sla: gold
    domains: { d: {} }
`),
    });
    expect(canonicalize(single.normalized)).toBe(canonicalize(split.normalized));
  });
});

describe('former identifiers', () => {
  it('resolves references to former identifiers, with a warning', async () => {
    const result = await check({
      'oecm.yaml': model(`revision: '42'
generatedAt: '2026-06-01T00:00:00Z'
generator: { name: example-scanner, version: '1.0' }
domains: { a: { owner: squad }, b: { owner: billing/old-team } }
models:
  - namespace: billing
    groups: { team: { formerIds: [old-team, /squad] } }
`),
    });
    expect(where(result)).toEqual([
      'oecm.yaml:5:24 former-identifier',
      'oecm.yaml:5:45 former-identifier',
    ]);
    expect(result.valid).toBe(true);
    expect(result.normalized).toMatchObject({
      revision: '42',
      generator: { name: 'example-scanner', version: '1.0' },
      domains: { a: { owner: 'billing/team' }, b: { owner: 'billing/team' } },
      groups: { 'billing/team': { formerIds: ['billing/old-team', 'squad'] } },
    });
  });

  it('reports former identifiers that name another entity, or two entities', async () => {
    const result = await check({
      'oecm.yaml': model(`groups:
  a: { formerIds: [b] }
  b: {}
  c: { formerIds: [x] }
  d: { formerIds: [x] }
`),
    });
    expect(codes(result)).toEqual(['duplicate-id', 'duplicate-id']);
    expect(result.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      '"b" is the identifier of "b" already',
      '"x" is a former identifier of "c" already',
    ]);
  });
});

describe('presence in environments', () => {
  it('accepts the environments of entities and inner objects, in qualified form', async () => {
    const result = await check({
      'oecm.yaml': model(`environments: { dev: {}, prod: {} }
models:
  - namespace: billing
    dataStores: { base: { environments: [/dev, /prod] } }
    tables:
      invoice:
        store: base
        exceptEnvironments: [/prod]
        columns: [{ name: total, type: int, environments: [/dev] }]
`),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized).toMatchObject({
      tables: {
        'billing/invoice': {
          exceptEnvironments: ['prod'],
          columns: [{ name: 'total', environments: ['dev'] }],
        },
      },
    });
  });

  it('reports both lists on one object, and references to other entities', async () => {
    const result = await check({
      'oecm.yaml': model(`environments: { dev: {} }
groups: { team: {} }
domains: { a: { environments: [dev], exceptEnvironments: [dev] }, b: { environments: [team] } }
`),
    });
    expect(codes(result)).toEqual(['invalid-value', 'wrong-reference-type']);
  });
});

describe('members for knowledge tools', () => {
  it('accepts the identifier and generator of a model, and what tools know of elements', async () => {
    const result = await check({
      'oecm.yaml': model(`id: shop-map
generator: { name: example-scanner, version: '2.1' }
domains: { sales: {} }
repositories: { api-repo: { url: 'https://git.example.com/api' }, infra: {} }
systems: { shop: { domain: sales, repositories: [api-repo] } }
components:
  api:
    system: shop
    domain: sales
    codenames: [Falcon]
    repositories: [api-repo, infra]
    technologies:
      - Docker
      - { name: Kotlin, kind: language }
      - { name: JVM, kind: runtime, version: '21' }
    coverage: { level: covered }
environments: { prod: {} }
resources:
  cluster: { kind: kubernetes-cluster, environment: prod, provider: aws, infrastructureNames: [eks-prod] }
dataStores: { db: { engine: MySQL, engineVersion: '8.4', provider: api } }
tables:
  orders:
    store: db
    columns: [{ name: id, type: int }, { name: number, type: varchar }, { name: parent, type: int }]
    primaryKey: { columns: [id] }
    uniqueKeys: [{ columns: [number], name: orders_number_key }]
    relations: [{ columns: [parent], table: orders, enforced: false }]
sources:
  scan: { kind: repository, repository: api-repo, revision: 3f2a9c1, version: 2.4.0, document: spec }
documents: { spec: { format: openapi, content: 'openapi: 3.1.0' } }
`),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.normalized).toMatchObject({
      id: 'shop-map',
      generator: { name: 'example-scanner', version: '2.1' },
    });
  });

  it('reports what does not fit', async () => {
    const result = await check({
      'oecm.yaml': model(`generator: example-scanner 2.1
domains: { sales: {} }
systems: { shop: { repositories: [sales] } }
components:
  api: { system: shop, domain: shop, technologies: [{ kind: language }] }
dataStores: { db: { engine: MySQL } }
tables:
  orders:
    store: db
    columns: [{ name: id, type: int }]
    uniqueKeys: [{ columns: [number] }]
`),
    });
    expect(where(result)).toEqual([
      'oecm.yaml:2:12 invalid-type',
      'oecm.yaml:4:35 wrong-reference-type',
      'oecm.yaml:6:32 wrong-reference-type',
      'oecm.yaml:6:53 invalid-type',
      'oecm.yaml:6:53 invalid-value',
      'oecm.yaml:12:30 unknown-name',
    ]);
  });
});

describe('identifiers and dates', () => {
  const long = (length: number): string => `a${'-b'.repeat((length - 1) / 2)}`;

  it('accepts identifiers of up to 100 characters and dates without a time', async () => {
    const result = await check({
      'oecm.yaml': model(`generatedAt: 2026-05-04
domains: { ${long(99)}: {}, sales: { parent: ${long(99)} } }
sources:
  wiki: { capturedAt: '2026-05-04T10:00Z' }
  scan: { capturedAt: '2026-05-04T10:00:00.5+02:00' }
`),
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('reports longer identifiers and other dates', async () => {
    const result = await check({
      'oecm.yaml': model(`generatedAt: 4 May 2026
domains: { ${long(101)}: {} }
sources: { a: { capturedAt: '2026-05-04T10Z' } }
`),
    });
    expect(where(result)).toEqual([
      'oecm.yaml:2:14 invalid-value',
      'oecm.yaml:3:12 invalid-identifier',
      'oecm.yaml:4:29 invalid-value',
    ]);
  });
});
