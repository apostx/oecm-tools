import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { calm } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// The schemas of CALM 1.3, from the @finos/calm-schema package.
const require = createRequire(import.meta.url);
const schemas = require.resolve('@finos/calm-schema/schema/core.json').replace(/core\.json$/, '');
const ajv = new Ajv2020({ strict: false, allErrors: true });
for (const file of ['core', 'interface', 'control', 'flow', 'units']) {
  ajv.addSchema(JSON.parse(readFileSync(`${schemas}${file}.json`, 'utf8')) as object);
}
const validateCore = ajv.getSchema('https://calm.finos.org/release/1.3/meta/core.json')!;

/**
 * Checks an architecture with the CALM 1.3 schema, and the rules of the CALM validator about
 * references: unique identifiers, relationships that name existing nodes and interfaces, and
 * nodes that some relationship names.
 */
function check(architecture: Json): string[] {
  const problems: string[] = [];
  if (!validateCore(architecture)) {
    for (const error of validateCore.errors ?? []) {
      problems.push(`${error.instancePath} ${error.message ?? ''}`);
    }
  }
  const ids = new Set<string>();
  const unique = (id: string): void => {
    if (ids.has(id)) problems.push(`"${id}" is not unique`);
    ids.add(id);
  };
  const interfaces = new Map<string, Set<string>>();
  for (const node of architecture['nodes'] as Json[]) {
    unique(node['unique-id']);
    const own = (node['interfaces'] ?? []).map((item: Json) => item['unique-id'] as string);
    own.forEach(unique);
    interfaces.set(node['unique-id'], new Set(own));
  }
  const referenced = new Set<string>();
  const node = (id: string): void => {
    referenced.add(id);
    if (!interfaces.has(id)) problems.push(`"${id}" names no node`);
  };
  const end = (value: Json): void => {
    node(value['node']);
    for (const id of value['interfaces'] ?? []) {
      if (!interfaces.get(value['node'])?.has(id)) problems.push(`"${id}" names no interface`);
    }
  };
  for (const relationship of architecture['relationships'] as Json[]) {
    unique(relationship['unique-id']);
    const type = relationship['relationship-type'];
    if (type['interacts'])
      [type['interacts']['actor'], ...type['interacts']['nodes']].forEach(node);
    if (type['connects'])
      [type['connects']['source'], type['connects']['destination']].forEach(end);
    for (const kind of ['deployed-in', 'composed-of']) {
      if (type[kind]) [type[kind]['container'], ...type[kind]['nodes']].forEach(node);
    }
  }
  for (const id of interfaces.keys()) {
    if (!referenced.has(id)) problems.push(`no relationship names the node "${id}"`);
  }
  return problems;
}

function architectureOf(content: string): Json {
  return JSON.parse(content) as Json;
}

/** The calm command of @finos/calm-cli. */
const CALM = process.env['OECM_CALM'];

const bank = `name: Bank
links:
  - { url: 'https://docs.example.com/adr/0001', title: Use CALM, type: adr }
  - { url: 'https://docs.example.com/bank', title: Handbook }
formats:
  calm:
    metadata: { owner: architecture-board }
    controls:
      security:
        description: Reviewed by security
        requirements:
          - requirement-url: 'https://controls.example.com/security.json'
            config-url: 'https://controls.example.com/bank-security.json'
groups: { team: { kind: team } }
actors:
  clerk: { name: Clerk, kind: role }
systems:
  bank:
    name: Bank
    owner: team
    formats:
      calm:
        nodeType: ecosystem
        detailedArchitecture: 'https://arch.example.com/bank.json'
        requiredPattern: 'https://arch.example.com/bank-pattern.json'
  core: { name: Core banking, summary: Keeps the accounts., description: Long text., parent: bank }
components:
  web: { name: Web, kind: website, system: core }
  ledger:
    name: Ledger
    kind: service
    system: core
    formats:
      calm:
        metadata: { tier: 1 }
        controls:
          audit:
            description: Every change is audited
            requirements: [{ requirement-url: 'https://controls.example.com/audit.json', config: { days: 90 } }]
interfaces:
  ledger-api: { name: Ledger API, provider: ledger, protocol: grpc, version: v2 }
  ledger-events:
    provider: ledger
    formats:
      calm:
        definitionUrl: 'https://interfaces.example.com/topic.json'
        config: { topic: ledger-events }
interactions:
  clerk-uses-web: { source: clerk, target: web, protocol: https }
  web-calls-ledger: { name: Books payments, source: web, target: ledger-api, protocol: grpc, style: synchronous }
  core-notifies-clerk: { source: core, target: clerk, protocol: AMQP }
relationships:
  web-needs-ledger: { type: depends-on, source: web, target: ledger }
  core-replaces-bank: { type: replaces, source: core, target: bank }
environments:
  prod: { name: Production }
resources:
  cluster: { kind: kubernetes-cluster, environment: prod }
  ns-a: { kind: namespace, parent: cluster }
  ns-b: { kind: namespace, parent: cluster }
deployments:
  ledger-prod: { component: ledger, resources: [ns-a, ns-b], instances: 2 }
  web-prod: { component: web, environment: prod, version: 1.0.0 }
  core-anywhere: { system: core }
`;

describe('CALM exporter', () => {
  it('exports the example as expected', async () => {
    const result = calm.export(await loadExample());
    expect(result.diagnostics).toEqual([]);
    await expectGolden('platform/calm', result);
  });

  it('writes architectures that CALM accepts', async () => {
    const example = calm.export(await loadExample());
    expect(example.diagnostics).toEqual([]);
    expect(check(architectureOf(example.files[0]!.content))).toEqual([]);
    const constructs = calm.export(await modelOf(bank));
    // The deployment "core-anywhere" has no place in CALM.
    expect(messages(constructs)).toEqual([
      'export-left-out: CALM places deployments in nodes: set "resources" or "environment"',
    ]);
    expect(check(architectureOf(constructs.files[0]!.content))).toEqual([]);
  });

  // The CALM command line of @finos/calm-cli: its strict validation, and the documentation site of
  // docify, which has a page for each node, relationship and flow.
  it.skipIf(CALM === undefined)(
    'passes calm validate --strict, and docify shows it all',
    async () => {
      // The other test models name requirement schemas and interface definitions at example.com,
      // which calm loads and cannot find.
      for (const model of [await loadExample()]) {
        const content = calm.export(model).files[0]!.content;
        const directory = mkdtempSync(join(tmpdir(), 'oecm-calm-'));
        try {
          const file = join(directory, 'architecture.json');
          writeFileSync(file, content);
          execFileSync(CALM!, ['validate', '--strict', '-a', file], { stdio: 'pipe' });
          const site = join(directory, 'site');
          const log = execFileSync(CALM!, ['docify', '-a', file, '-o', site], { encoding: 'utf8' });
          expect(log).not.toMatch(/warn|error/i);
          const pages = (kind: string): number =>
            readdirSync(join(site, 'docs', kind), { recursive: true }).filter((name) =>
              String(name).endsWith('.md'),
            ).length;
          const architecture = architectureOf(content) as Record<string, unknown[] | undefined>;
          expect(pages('nodes')).toBe(architecture['nodes']!.length);
          expect(pages('relationships')).toBe(architecture['relationships']!.length);
          if (architecture['flows'] !== undefined) {
            expect(pages('flows')).toBe(architecture['flows'].length);
          }
        } finally {
          rmSync(directory, { recursive: true, force: true });
        }
      }
    },
  );

  it('writes the same bytes for the same model', async () => {
    const model = await loadExample();
    expect(calm.export(model).files).toEqual(calm.export(model).files);
  });

  it('maps every construct', async () => {
    const architecture = architectureOf(calm.export(await modelOf(bank)).files[0]!.content);
    const nodes = Object.fromEntries(
      (architecture['nodes'] as Json[]).map((node) => [node['unique-id'], node]),
    );
    const relationships = Object.fromEntries(
      (architecture['relationships'] as Json[]).map((item) => [item['unique-id'], item]),
    );
    expect(Object.keys(nodes)).toEqual([
      'clerk',
      'bank',
      'core',
      'ledger',
      'web',
      'prod',
      'cluster',
      'ns-a',
      'ns-b',
    ]);
    expect(architecture['metadata']).toEqual({
      links: [{ url: 'https://docs.example.com/bank', title: 'Handbook' }],
      name: 'Bank',
      owner: 'architecture-board',
    });
    expect(architecture['adrs']).toEqual(['https://docs.example.com/adr/0001']);
    expect(Object.keys(architecture['controls'] as Json)).toEqual(['security']);
    expect(nodes['clerk']).toMatchObject({ 'node-type': 'actor', metadata: { kind: 'role' } });
    expect(nodes['bank']).toMatchObject({
      'node-type': 'ecosystem',
      details: {
        'detailed-architecture': 'https://arch.example.com/bank.json',
        'required-pattern': 'https://arch.example.com/bank-pattern.json',
      },
      metadata: { owner: 'team' },
    });
    expect(nodes['core']).toEqual({
      'unique-id': 'core',
      'node-type': 'system',
      name: 'Core banking',
      description: 'Keeps the accounts.',
      metadata: { description: 'Long text.' },
    });
    expect(nodes['web']).toMatchObject({ 'node-type': 'webclient', metadata: { kind: 'website' } });
    expect(nodes['ledger']).toMatchObject({
      'node-type': 'service',
      interfaces: [
        {
          'unique-id': 'ledger-api',
          name: 'Ledger API',
          protocol: 'grpc',
          version: 'v2',
        },
        {
          'unique-id': 'ledger-events',
          'definition-url': 'https://interfaces.example.com/topic.json',
          config: { topic: 'ledger-events' },
        },
      ],
      controls: { audit: { description: 'Every change is audited' } },
      metadata: { tier: 1 },
    });
    expect(nodes['prod']).toMatchObject({ 'node-type': 'environment' });
    expect(nodes['ns-a']).toMatchObject({ 'node-type': 'namespace' });
    expect(Object.keys(relationships)).toEqual([
      'clerk-uses-web',
      'core-notifies-clerk',
      'web-calls-ledger',
      'web-needs-ledger',
      'bank:composed-of',
      'core:composed-of',
      'cluster:deployed-in',
      'prod:deployed-in',
      'ledger-prod:ns-a',
      'ledger-prod:ns-b',
      'web-prod',
    ]);
    expect(relationships['clerk-uses-web']).toMatchObject({
      'relationship-type': { interacts: { actor: 'clerk', nodes: ['web'] } },
      protocol: 'HTTPS',
    });
    expect(relationships['core-notifies-clerk']).toMatchObject({
      'relationship-type': {
        connects: { source: { node: 'core' }, destination: { node: 'clerk' } },
      },
      protocol: 'AMQP',
    });
    expect(relationships['web-calls-ledger']).toEqual({
      'unique-id': 'web-calls-ledger',
      description: 'Books payments',
      'relationship-type': {
        connects: {
          source: { node: 'web' },
          destination: { node: 'ledger', interfaces: ['ledger-api'] },
        },
      },
      metadata: { protocol: 'grpc', style: 'synchronous' },
    });
    expect(relationships['web-needs-ledger']).toMatchObject({
      'relationship-type': {
        connects: { source: { node: 'web' }, destination: { node: 'ledger' } },
      },
      metadata: { type: 'depends-on' },
    });
    expect(relationships['bank:composed-of']).toEqual({
      'unique-id': 'bank:composed-of',
      'relationship-type': { 'composed-of': { container: 'bank', nodes: ['core'] } },
    });
    expect(relationships['cluster:deployed-in']).toMatchObject({
      'relationship-type': { 'deployed-in': { container: 'cluster', nodes: ['ns-a', 'ns-b'] } },
    });
    expect(relationships['ledger-prod:ns-b']).toMatchObject({
      'relationship-type': { 'deployed-in': { container: 'ns-b', nodes: ['ledger'] } },
      metadata: { instances: 2 },
    });
    expect(relationships['web-prod']).toMatchObject({
      'relationship-type': { 'deployed-in': { container: 'prod', nodes: ['web'] } },
      metadata: { version: '1.0.0' },
    });
  });

  it('writes the kind of a component or resource as its node type', async () => {
    const kinds = ['service', 'database', 'network', 'ldap', 'data-asset'];
    const model = await modelOf(`components:
${kinds.map((kind) => `  ${kind}-part: { kind: ${kind} }`).join('\n')}
resources:
${kinds.map((kind) => `  ${kind}-host: { kind: ${kind} }`).join('\n')}
`);
    const architecture = architectureOf(calm.export(model).files[0]!.content);
    const types = Object.fromEntries(
      architecture['nodes'].map((node: Json) => [node['unique-id'], node['node-type']]),
    );
    for (const kind of kinds) {
      expect(types[`${kind}-part`]).toBe(kind);
      expect(types[`${kind}-host`]).toBe(kind);
    }
  });

  it('writes every protocol of CALM in its own spelling, and keeps others in the metadata', async () => {
    const protocols = ['HTTP', 'HTTPS', 'FTP', 'SFTP', 'JDBC', 'WebSocket', 'SocketIO', 'LDAP'];
    protocols.push('AMQP', 'TLS', 'mTLS', 'TCP');
    const model = await modelOf(`systems: { a: {}, b: {} }
interactions:
${protocols.map((protocol) => `  ${protocol.toLowerCase()}: { source: a, target: b, protocol: ${protocol.toLowerCase()} }`).join('\n')}
  other: { source: a, target: b, protocol: grpc }
`);
    const result = calm.export(model);
    const architecture = architectureOf(result.files[0]!.content);
    expect(check(architecture)).toEqual([]);
    const byId = Object.fromEntries(
      architecture['relationships'].map((relationship: Json) => [
        relationship['unique-id'],
        relationship,
      ]),
    );
    for (const protocol of protocols)
      expect(byId[protocol.toLowerCase()]['protocol']).toBe(protocol);
    expect(byId['other']['protocol']).toBeUndefined();
    expect(byId['other']['metadata']).toEqual(expect.objectContaining({ protocol: 'grpc' }));
  });

  it('writes flows with a transition for each interaction step', async () => {
    const model = await modelOf(`${bank}flows:
  pay:
    name: Pay
    trigger: A clerk books a payment.
    links:
      - { url: 'https://docs.example.com/req/pay', type: requirement }
      - { url: 'https://docs.example.com/pay', title: Notes }
    formats: { calm: { controls: { four-eyes: { description: Two clerks approve, requirements: [] } } } }
    steps:
      - { kind: interaction, interaction: clerk-uses-web }
      - kind: parallel
        branches:
          - { steps: [{ kind: interaction, interaction: web-calls-ledger, leg: response }] }
          - { steps: [{ kind: subflow, flow: notify }] }
      - kind: wait
        timeout: 1 day
        onTimeout: { steps: [{ kind: interaction, interaction: core-notifies-clerk, description: Reminds. }] }
  notify:
    summary: Tells the clerk.
    steps:
      - { kind: interaction, interaction: core-notifies-clerk }
  think: { name: Think, steps: [{ kind: action, performer: clerk }] }
`);
    const result = calm.export(model);
    expect(messages(result)).toEqual([
      'export-left-out: CALM places deployments in nodes: set "resources" or "environment"',
      'export-left-out: a CALM flow needs transitions: the flow has no interaction steps, so it is left out',
    ]);
    const architecture = architectureOf(result.files[0]!.content);
    expect(check(architecture)).toEqual([]);
    const flows = architecture['flows'] as Json[];
    expect(flows.map((flow) => flow['unique-id'])).toEqual(['notify', 'pay']);
    const [notify, pay] = flows as [Json, Json];
    expect(pay['description']).toBe('Pay');
    expect(pay['requirement-url']).toBe('https://docs.example.com/req/pay');
    expect(pay['controls']).toEqual({
      'four-eyes': { description: 'Two clerks approve', requirements: [] },
    });
    expect(pay['metadata']['links']).toEqual([
      { url: 'https://docs.example.com/pay', title: 'Notes' },
    ]);
    expect(pay['metadata']['trigger']).toBe('A clerk books a payment.');
    expect(pay['metadata']['steps']).toHaveLength(3);
    expect(pay['transitions']).toEqual([
      {
        'relationship-unique-id': 'clerk-uses-web',
        'sequence-number': 1,
        description: 'clerk-uses-web',
      },
      {
        'relationship-unique-id': 'web-calls-ledger',
        'sequence-number': 2,
        description: 'Books payments',
        direction: 'destination-to-source',
      },
      {
        'relationship-unique-id': 'core-notifies-clerk',
        'sequence-number': 3,
        description: 'core-notifies-clerk',
      },
      {
        'relationship-unique-id': 'core-notifies-clerk',
        'sequence-number': 4,
        description: 'Reminds.',
      },
    ]);
    expect(notify['description']).toBe('Tells the clerk.');
    expect(notify['transitions']).toHaveLength(1);
  });

  it('reports what CALM needs and what it has no place for', async () => {
    const model = await modelOf(`formats: { calm: { nodeType: system } }
domains: { sales: { formats: { calm: { metadata: { a: 1 } } } } }
components: { api: { name: API } }
interfaces:
  api-http:
    provider: api
    formats: { calm: { definitionUrl: 'https://example.com/i.json', config: {}, metadata: { a: 1 } } }
interactions:
  x: { source: api, target: api, formats: { calm: { nodeType: service } } }
deployments:
  nowhere: { component: api }
`);
    const result = calm.export(model);
    expect(messages(result)).toEqual([
      'export-ignored-member: CALM has no place for "nodeType" of the model; it is left out',
      'export-ignored-member: CALM has no place for "metadata" of a domain; it is left out',
      'export-ignored-member: CALM has no place for "nodeType" of an interaction; it is left out',
      'export-missing-member: CALM needs a node type: set "kind"',
      'export-ignored-member: CALM has no place for "metadata" of an interface with "definitionUrl"; it is left out',
      'export-left-out: CALM places deployments in nodes: set "resources" or "environment"',
    ]);
    expect(result.diagnostics.at(-1)?.path).toBe('/deployments/nowhere');
  });
});
