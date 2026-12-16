import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { structurizr, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A model with every construct of the export, and the cases it leaves out. */
async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/structurizr/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

/** Flows over elements at every level, for dynamic views. */
const flows = `actors: { user: { name: User } }
systems: { shop: { name: Shop }, pay: { name: Pay } }
components:
  web: { name: Web, system: shop }
  ctl: { name: Controller, parent: web }
  db: { name: DB, system: shop }
interactions:
  user-orders: { name: Orders, source: user, target: web }
  ctl-stores: { name: Stores, source: ctl, target: db }
  web-charges: { name: Charges, source: web, target: pay }
  user-pays: { name: Pays, source: user, target: pay }
  web-checks: { name: Checks, source: web, target: ctl }
flows:
  order:
    name: Order
    summary: A user orders.
    steps:
      - { kind: interaction, interaction: user-orders, description: Sends the order. }
      - { kind: interaction, interaction: ctl-stores }
      - kind: parallel
        branches:
          - { steps: [{ kind: interaction, interaction: web-charges }] }
          - { steps: [{ kind: interaction, interaction: user-orders, leg: response, description: Confirms. }] }
          - { steps: [{ kind: action, performer: web }] }
      - kind: choice
        branches:
          - { condition: Paid, steps: [{ kind: subflow, flow: settle }] }
  settle:
    name: Settle
    steps:
      - kind: parallel
        branches:
          - { steps: [{ kind: interaction, interaction: user-pays }] }
          - { steps: [{ kind: interaction, interaction: web-charges }] }
  inside: { steps: [{ kind: interaction, interaction: web-checks }] }
`;

/** Views and styles of every kind, over the flows model. */
const views = `${flows}environments: { prod: { name: Production } }
resources: { node: { kind: kubernetes-cluster, environment: prod } }
deployments: { web-prod: { component: web, resources: [node] } }
views:
  all:
    kind: landscape
    name: Everything
    description: All of it.
    owner: team
    include: { all: true }
    exclude: { elementTags: [legacy], relationshipTags: [batch] }
    animation: [[user], [shop, pay]]
    positions: [{ element: user, x: 0, y: 0 }]
    layout: { automatic: false }
  all-automatic: { kind: landscape }
  shop-context: { kind: context, scope: shop, layout: { direction: left-right } }
  shop-inside:
    kind: container
    scope: shop
    include: { elements: [user], relationships: [user-orders], around: [db] }
    layout: { direction: top-bottom, rankSeparation: 200, nodeSeparation: 100 }
  web-inside: { kind: component, scope: web, layout: { automatic: false } }
  prod-view: { kind: deployment, environment: prod, scope: shop }
  ordering: { kind: dynamic, flow: order, scope: web }
  no-batch: { kind: filtered, base: all, filter: { mode: exclude, tags: [batch, legacy] }, tags: [x] }
  not-filtered: { kind: filtered, base: all-automatic, filter: { mode: include, tags: [x] } }
  wrong: { kind: component, scope: ctl }
groups: { team: {} }
styles:
  databases: { target: element, tag: database, shape: rounded-box, background: '#438dd5', showMetadata: false, icon: 'https://example.com/db.png' }
  http: { target: relationship, tag: Synchronous, line: dotted, routing: orthogonal, thickness: 2 }
  services: { target: element, tag: service, width: 300, height: 200, color: '#ffffff', stroke: '#1168bd', strokeWidth: 3, border: dashed, opacity: 90, fontSize: 20, showDescription: false }
  calls: { target: relationship, tag: Asynchronous, color: '#707070', position: 40, opacity: 50, fontSize: 18 }
`;

function dsl(result: ExportResult): string {
  expect(result.files.map((file) => file.path)).toEqual(['workspace.dsl']);
  return result.files[0]!.content;
}

describe('Structurizr export', () => {
  it('exports the example as expected', async () => {
    const result = structurizr.export(await loadExample());
    expect(messages(result)).toEqual([]);
    await expectGolden('platform/structurizr', result);
  });

  it('exports every construct, and reports what Structurizr cannot hold', async () => {
    const result = structurizr.export(await loadConstructs());
    await expectGolden('structurizr', result);
    expect(messages(result)).toEqual([
      'export-left-out: Structurizr places deployment nodes in deployment environments: set "environment"',
      'export-left-out: Structurizr has no relationships between an element and an element inside it',
      'export-left-out: Structurizr allows one relationship with the same description between two elements',
      'export-left-out: Structurizr deploys containers and software systems only, not inner components',
      'export-left-out: Structurizr places instances in deployment nodes: set "resources"',
      'export-ignored-member: Structurizr has no place for "infrastructureNode" of a resource that is not inside another one, or that holds resources or deployments; it is left out',
      'export-left-out: Structurizr has no relationships between an element and an element inside it',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/resources/orphan',
      '/interactions/core-to-web',
      '/interactions/web-calls-ledger-again',
      '/deployments/posting-prod/component',
      '/deployments/web-prod',
      '/resources/vm/formats',
      '/relationships/ns-in-cluster',
    ]);
  });

  it('writes the same bytes for the same model', async () => {
    expect(dsl(structurizr.export(await loadExample()))).toBe(
      dsl(structurizr.export(await loadExample())),
    );
    expect(dsl(structurizr.export(await loadConstructs()))).toBe(
      dsl(structurizr.export(await loadConstructs())),
    );
  });

  it('escapes quotes and line breaks, and keeps a closing backslash off the quote', async () => {
    const model = await modelOf(`name: 'Say "hi"'
systems:
  s: { name: 'C:\\', summary: "One\\r\\nTwo" }
`);
    const lines = dsl(structurizr.export(model)).split('\n');
    expect(lines[0]).toBe('workspace "Say \\"hi\\"" {');
    expect(lines).toContain('        s = softwareSystem "C:\\ " {');
    expect(lines).toContain('            description "One\\nTwo"');
  });

  it('reports names that Structurizr refuses, and format block members it has no place for', async () => {
    const model =
      await modelOf(`formats: { structurizr: { perspectives: [{ name: A, description: B }] } }
domains:
  top: { name: Top }
  sub:
    name: A/B
    parent: top
    formats: { structurizr: { perspectives: [{ name: A, description: B }] } }
systems:
  a.b: { domain: sub, tags: ['x,y'] }
  a_b: { formats: { structurizr: { infrastructureNode: true } } }
`);
    expect(messages(structurizr.export(model))).toEqual([
      'export-ignored-member: Structurizr has no place for "perspectives" of the model; it is left out',
      'export-ignored-member: Structurizr has no place for "infrastructureNode" of a system; it is left out',
      'export-ignored-member: Structurizr has no place for "perspectives" of a domain; it is left out',
      'export-invalid-name: the identifier "a_b" becomes the Structurizr identifier "a_b", which "a.b" also becomes',
      'export-invalid-name: the domain name "A/B" cannot be a Structurizr group name, as "/" separates nested groups',
      'export-left-out: the tag "x,y" cannot be a Structurizr tag, as "," separates tags; it is left out',
    ]);
  });

  it('writes a dynamic view for each flow', async () => {
    const result = structurizr.export(await modelOf(flows));
    expect(messages(result)).toEqual([
      'export-left-out: Structurizr has no relationships between an element and an element inside it',
      'export-left-out: a Structurizr dynamic view needs interactions between elements: the flow has none, so it has no view',
    ]);
    const content = dsl(result);
    expect(content).toContain(`        dynamic shop "order" "A user orders." {
            user -> web "Sends the order."
            web -> db "Stores"
            {
                {
                    web -> pay "Charges"
                }
                {
                    web -> user "Confirms."
                }
            }
            {
                {
                    user -> pay "Pays"
                }
                {
                    web -> pay "Charges"
                }
            }
            title "Order"
            autoLayout
        }
        dynamic shop "settle" {
            {
                {
                    user -> pay "Pays"
                }
                {
                    web -> pay "Charges"
                }
            }
            title "Settle"
            autoLayout
        }
        styles {
`);
  });

  it('writes the views and styles of the model instead of generated ones', async () => {
    const result = structurizr.export(await modelOf(views));
    expect(messages(result)).toEqual([
      'export-left-out: Structurizr has no relationships between an element and an element inside it',
      'export-ignored-member: the Structurizr DSL has no place for "positions" of views; it is left out',
      'export-left-out: Structurizr shows no interactions in a dynamic view with its scope, or inside one element of it; they are left out',
      'export-left-out: the scope is not a container in Structurizr: a component with a "system", so the view is left out',
      'export-ignored-member: the Structurizr DSL has no place for "tags" of filtered views; it is left out',
      'export-left-out: Structurizr filters only views without automatic layout, so the view is left out',
    ]);
    const content = dsl(result);
    expect(content.slice(content.indexOf('    views {'))).toBe(`    views {
        systemLandscape "all" "All of it." {
            include *
            exclude "element.tag==legacy" "relationship.tag==batch"
            title "Everything"
            animation {
                user
                shop pay
            }
            properties {
                "owner" "team"
            }
        }
        systemLandscape "all-automatic" {
            include *
            autoLayout
        }
        dynamic web "ordering" "A user orders." {
            ctl -> db "Stores"
            user -> pay "Pays"
            autoLayout
        }
        deployment shop prod "prod-view" {
            include *
            autoLayout
        }
        systemContext shop "shop-context" {
            include *
            autoLayout lr
        }
        container shop "shop-inside" {
            include user user-orders ->db->
            autoLayout tb 200 100
        }
        component web "web-inside" {
            include *
        }
        filtered "all" exclude "batch,legacy" "no-batch"
        styles {
            element "Person" {
                shape person
            }
            element "queue" {
                shape pipe
            }
            element "website" {
                shape webbrowser
            }
            relationship "Asynchronous" {
                color #707070
                position 40
                opacity 50
                fontSize 18
            }
            element "database" {
                shape roundedbox
                icon "https://example.com/db.png"
                background #438dd5
                metadata false
            }
            relationship "Synchronous" {
                thickness 2
                style dotted
                routing orthogonal
            }
            element "service" {
                width 300
                height 200
                color #ffffff
                stroke #1168bd
                strokeWidth 3
                border dashed
                opacity 90
                fontSize 20
                description false
            }
        }
    }
}
`);
  });

  it('leaves data views to DBML, and generates the views when there are no others', async () => {
    const result = structurizr.export(
      await modelOf(
        `systems: { shop: {} }
dataStores: { db: {} }
views: { tables: { kind: data, scope: db } }
styles: { notes: { target: element, tag: note, background: none, color: '#000000' } }
`,
        '1.1',
      ),
    );
    expect(messages(result)).toEqual([
      'export-left-out: Structurizr has no background "none"; it is left out',
    ]);
    const content = result.files[0]!.content;
    expect(content).toContain('systemLandscape');
    expect(content).not.toContain('background none');
  });

  it('writes groups without a separator when domains do not nest', async () => {
    const model = await modelOf(`domains: { sales: { name: Sales/EU } }
systems: { shop: { domain: sales } }
`);
    const content = dsl(structurizr.export(model));
    expect(content).not.toContain('structurizr.groupSeparator');
    expect(content).toContain('        group "Sales/EU" {');
  });
});

// The official parser runs when OECM_STRUCTURIZR_CLASSPATH names its classes: see CONTRIBUTING.md.
const classpath = process.env['OECM_STRUCTURIZR_CLASSPATH'];

/** The workspace that the official parser reads from the DSL, as JSON. */
function parse(content: string): Json {
  const file = join(mkdtempSync(join(tmpdir(), 'oecm-structurizr-')), 'workspace.dsl');
  writeFileSync(file, content);
  const parser = join(repository, 'packages/export/test/parsers/structurizr/ParseDsl.java');
  const output = execFileSync('java', ['-cp', classpath ?? '', parser, file], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(output) as Json;
}

const CHILDREN: Record<string, string> = {
  containers: 'container',
  components: 'component',
  children: 'deploymentNode',
  infrastructureNodes: 'infrastructureNode',
  containerInstances: 'containerInstance',
  softwareSystemInstances: 'softwareSystemInstance',
};

/** The elements and written relationships of a parsed workspace, by their DSL identifiers. */
function contents(workspace: Json) {
  const elements = new Map<string, Json>();
  const identifiers = new Map<string, string>();
  const relationships = new Map<string, Json>();
  const instances: Json[] = [];
  const visit = (element: Json, kind: string, parent?: string): void => {
    const identifier = element['properties']?.['structurizr.dsl.identifier'] as string | undefined;
    if (kind.endsWith('Instance')) instances.push({ ...element, kind, parent });
    else if (identifier !== undefined) {
      elements.set(identifier, { ...element, kind });
      identifiers.set(element['id'], identifier);
    }
    for (const relationship of element['relationships'] ?? []) {
      // Implied and replicated relationships link to the written one.
      if (relationship['linkedRelationshipId'] !== undefined) continue;
      relationships.set(relationship['properties']['structurizr.dsl.identifier'], relationship);
    }
    for (const [member, child] of Object.entries(CHILDREN)) {
      for (const value of element[member] ?? []) visit(value, child, identifier);
    }
  };
  for (const person of workspace['model']['people'] ?? []) visit(person, 'person');
  for (const system of workspace['model']['softwareSystems'] ?? []) visit(system, 'softwareSystem');
  for (const node of workspace['model']['deploymentNodes'] ?? []) visit(node, 'deploymentNode');
  return { elements, identifiers, relationships, instances };
}

const KINDS: Record<string, string[]> = {
  actor: ['person'],
  system: ['softwareSystem'],
  component: ['softwareSystem', 'container', 'component'],
  resource: ['deploymentNode', 'infrastructureNode'],
};

/**
 * Reads the parsed workspace back: every actor, system, component, resource, interaction,
 * relationship and deployment that the export does not report as left out is there, with its
 * name, description and ends. `count` is how many were found, so that the check cannot pass
 * empty.
 */
function expectReadBack(
  model: ModelResult,
  result: ExportResult,
  workspace: Json,
  count: number,
): void {
  const { elements, identifiers, relationships, instances } = contents(workspace);
  const leftOut = result.diagnostics
    .filter((diagnostic) => diagnostic.code === 'export-left-out')
    .map((diagnostic) => diagnostic.path ?? '');
  const identifier = (id: string): string => id.replace('/', '__').replace(/\./g, '_');
  // Entities of the normalized form, whose references are qualified identifiers.
  const valueOf = (id: string): Json => {
    const collection = model.entities.get(id)?.collection ?? '';
    return (model.normalized as Json)[collection][id] as Json;
  };
  const endOf = (ref: string): string =>
    model.entities.get(ref)?.type === 'interface' ? String(valueOf(ref)['provider']) : ref;
  let checked = 0;
  for (const [id, entity] of model.entities) {
    if (leftOut.some((path) => path === entity.path || path.startsWith(`${entity.path}/`))) {
      continue;
    }
    const value = valueOf(id);
    const name = (value['name'] as string | undefined) ?? id.split('/').pop();
    const description = (value['summary'] ?? value['description']) as string | undefined;
    const kinds = KINDS[entity.type];
    if (kinds !== undefined) {
      const element = elements.get(identifier(id));
      expect(element, id).toBeDefined();
      expect(kinds, id).toContain(element!['kind']);
      expect([name, `${name} (${id})`], id).toContain(element!['name']);
      expect(element!['description'], id).toBe(description?.trimEnd());
      checked += 1;
    } else if (entity.type === 'interaction' || entity.type === 'relationship') {
      const source = identifier(endOf(String(value['source'])));
      const target = identifier(endOf(String(value['target'])));
      const ends = [elements.get(source), elements.get(target)];
      const deployment = ends.map(
        (end) => end !== undefined && KINDS['resource']!.includes(end['kind']),
      );
      // Structurizr has no relationships between deployment nodes and the static model.
      if (ends.includes(undefined) || deployment[0] !== deployment[1]) continue;
      const relationship = relationships.get(identifier(id));
      expect(relationship, id).toBeDefined();
      expect(identifiers.get(relationship!['sourceId']), id).toBe(source);
      expect(identifiers.get(relationship!['destinationId']), id).toBe(target);
      const type = value['type'] as string | undefined;
      expect(relationship!['description'], id).toBe(
        value['name'] ?? description ?? type?.replace(/-/g, ' '),
      );
      checked += 1;
    } else if (entity.type === 'deployment') {
      const element = identifier(String(value['component'] ?? value['system']));
      for (const resource of (value['resources'] ?? []) as string[]) {
        if (!elements.has(identifier(resource))) continue;
        const instance = instances.find(
          (candidate) =>
            candidate['parent'] === identifier(resource) &&
            identifiers.get(candidate['containerId'] ?? candidate['softwareSystemId']) === element,
        );
        expect(instance, `${id} on ${resource}`).toBeDefined();
        expect(instance!['healthChecks']?.length ?? 0, id).toBe(value['healthChecks']?.length ?? 0);
        checked += 1;
      }
    }
  }
  expect(checked).toBe(count);
}

describe.skipIf(classpath === undefined)('Structurizr export, read by the official parser', () => {
  it('writes the example as a valid workspace that holds the model', async () => {
    const model = await loadExample();
    const result = structurizr.export(model);
    expectReadBack(model, result, parse(dsl(result)), 15);
  });

  it('writes every construct as a valid workspace that holds the model', async () => {
    const model = await loadConstructs();
    const result = structurizr.export(model);
    const workspace = parse(dsl(result));
    expectReadBack(model, result, workspace, 27);
    // Values as the parser reads them, after quoting.
    expect(workspace['name']).toBe('Bank "core"');
    const { elements, instances } = contents(workspace);
    expect(elements.get('core')!['properties']['description']).toBe('Long\ntext.');
    expect(elements.get('bank')!['group']).toBe('Banking/Retail');
    expect(elements.get('cards-system')!['group']).toBe('Banking/Retail/Cards');
    expect(elements.get('clerk')!['perspectives']).toEqual([
      { name: 'Security', description: 'Uses SSO' },
    ]);
    expect(String(elements.get('cluster')!['instances'])).toBe('3');
    expect(elements.get('lb')!['properties']['instances']).toBe('2');
    expect(instances.map((instance) => instance['healthChecks'])).toEqual([
      [{ name: 'Health', url: 'https://ledger.example.com/health', interval: 30, timeout: 5000 }],
      [{ name: 'Ping', url: 'https://cards.example.com/ping', interval: 60, timeout: 2000 }],
    ]);
  });

  it('writes dynamic views that the parser reads', async () => {
    const workspace = parse(dsl(structurizr.export(await modelOf(flows))));
    const views = workspace['views']['dynamicViews'] as Json[];
    expect(views.map((view) => view['key'])).toEqual(['order', 'settle']);
    const [order] = views as [Json];
    expect(
      (order['relationships'] as Json[])
        .map((relationship) => [
          relationship['order'],
          relationship['description'],
          relationship['response'] ?? false,
        ])
        .sort(([a, x], [b, y]) => Number(a) - Number(b) || String(x).localeCompare(String(y))),
    ).toEqual([
      ['1', 'Sends the order.', false],
      ['2', 'Stores', false],
      ['3', 'Charges', false],
      ['3', 'Confirms.', true],
      ['4', 'Charges', false],
      ['4', 'Pays', false],
    ]);
  });

  it('writes views and styles that the parser reads', async () => {
    const workspace = parse(dsl(structurizr.export(await modelOf(views))));
    const all = workspace['views'];
    expect(all['systemLandscapeViews'][0]['title']).toBe('Everything');
    expect(all['systemLandscapeViews'][0]['animations']).toHaveLength(2);
    expect(all['containerViews'][0]['automaticLayout']['rankSeparation']).toBe(200);
    expect(all['componentViews'][0]['automaticLayout']).toBeUndefined();
    expect(all['filteredViews'][0]).toMatchObject({
      baseViewKey: 'all',
      mode: 'Exclude',
      tags: ['batch', 'legacy'],
    });
    expect(all['dynamicViews'].map((view: Json) => view['key'])).toEqual(['ordering']);
    expect(all['configuration']['styles']['elements']).toContainEqual(
      expect.objectContaining({ tag: 'database', shape: 'RoundedBox', metadata: false }),
    );
    expect(all['configuration']['styles']['elements']).toContainEqual(
      expect.objectContaining({
        tag: 'service',
        width: 300,
        height: 200,
        color: '#ffffff',
        stroke: '#1168bd',
        strokeWidth: 3,
        border: 'Dashed',
        opacity: 90,
        fontSize: 20,
        description: false,
      }),
    );
    expect(all['configuration']['styles']['relationships']).toEqual([
      { tag: 'Asynchronous', color: '#707070', position: 40, opacity: 50, fontSize: 18 },
      { tag: 'Synchronous', thickness: 2, style: 'Dotted', routing: 'Orthogonal' },
    ]);
  });
});
