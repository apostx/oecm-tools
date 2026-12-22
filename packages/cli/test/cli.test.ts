import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalize, integrityOf, SPEC_VERSION } from '@oecm/core';
import { EXIT_INVALID, EXIT_OK, EXIT_USAGE, run, type Io } from '../src/cli.ts';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const example = join(repository, 'packages/specification/examples/platform/oecm.yaml');

let cwd: string;
let out: string;
let err: string;

function io(extra: Partial<Io> = {}): Io {
  return {
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    cwd,
    ...extra,
  };
}

async function oecm(...argv: string[]): Promise<number> {
  return run(argv, io());
}

async function write(files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(cwd, name)), { recursive: true });
    await writeFile(join(cwd, name), content);
  }
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'oecm-cli-'));
  out = '';
  err = '';
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('oecm validate', () => {
  it('reports a valid model', async () => {
    expect(await oecm('validate', example)).toBe(EXIT_OK);
    expect(out).toMatch(/oecm\.yaml: valid, 50 entities in 12 documents\n$/);
  });

  it('reports problems as file:line:column and fails', async () => {
    await write({
      'oecm.yaml':
        "oecm: '1.0'\ndomains:\n  a: { owner: nobody }\n  b: { name: B }\n  b2: { parent: a, x-ok: 1, colour: red }\n",
    });
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_INVALID);
    expect(out).toBe(
      'oecm.yaml:3:15: error unknown-reference: "nobody" names no entity (there is no "nobody")\n' +
        'oecm.yaml:5:29: error unknown-member: "colour" is not a member of domain "b2"\n' +
        'oecm.yaml: invalid, 2 errors\n',
    );
  });

  it('prints related locations as notes', async () => {
    await write({ 'oecm.yaml': "oecm: '1.0'\ndomains: { a: {} }\ngroups: { a: {} }\n" });
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_INVALID);
    expect(out).toContain('  oecm.yaml:2:12: note: "a" is first defined here\n');
  });

  it('fails on warnings with --strict', async () => {
    await write({
      'oecm.yaml':
        "oecm: '1.0'\ngroups: { t: {} }\nmodels: [{ namespace: n, groups: { t: {} }, domains: { a: { owner: t } } }]\n",
    });
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_OK);
    expect(out).toMatch(/oecm\.yaml: valid, 1 warning\n$/);
    expect(await oecm('validate', '--strict', 'oecm.yaml')).toBe(EXIT_INVALID);
  });

  it('checks a model alone with --partial', async () => {
    const orders = join(repository, 'packages/specification/examples/platform/orders/oecm.yaml');
    expect(await oecm('validate', orders)).toBe(EXIT_INVALID);
    out = '';
    expect(await oecm('validate', '--partial', orders)).toBe(EXIT_INVALID);
    expect(out).toMatch(
      /error include-not-allowed: .*tags\.yaml is outside the allowed directories/,
    );
    out = '';
    const platform = join(repository, 'packages/specification/examples/platform');
    expect(await oecm('validate', '--partial', '--root', platform, orders)).toBe(EXIT_OK);
    expect(out).toMatch(/valid, 13 warnings\n$/);
  });

  it('writes JSON', async () => {
    await write({ 'a.yaml': "oecm: '1.0'\n", 'b.yaml': 'name: B\n' });
    expect(await oecm('validate', '--format', 'json', 'a.yaml', 'b.yaml')).toBe(EXIT_INVALID);
    const report = JSON.parse(out) as {
      valid: boolean;
      results: Array<{ file: string; valid: boolean; diagnostics: Array<{ code: string }> }>;
    };
    expect(report.valid).toBe(false);
    expect(report.results.map((result) => [result.file, result.valid])).toEqual([
      ['a.yaml', true],
      ['b.yaml', false],
    ]);
    expect(report.results[1]?.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'missing-version',
    ]);
  });
});

describe('oecm resolve', () => {
  it('writes the normalized form', async () => {
    expect(await oecm('resolve', example)).toBe(EXIT_OK);
    const expected = await readFile(
      join(repository, 'packages/core/test/fixtures/platform.normalized.json'),
      'utf8',
    );
    expect(out).toBe(expected);
  });

  it('writes the canonical form and YAML files', async () => {
    expect(await oecm('resolve', '--canonical', example)).toBe(EXIT_OK);
    const canonical = out.trimEnd();
    expect(canonicalize(JSON.parse(canonical))).toBe(canonical);
    expect(await oecm('resolve', example, '-o', 'out/model.yaml')).toBe(EXIT_OK);
    expect(await readFile(join(cwd, 'out/model.yaml'), 'utf8')).toMatch(/^description: \|/m);
  });

  it('fails on an invalid model', async () => {
    await write({ 'oecm.yaml': "oecm: '1.0'\ndomains: { a: { parent: b } }\n" });
    expect(await oecm('resolve', 'oecm.yaml')).toBe(EXIT_INVALID);
    expect(out).toBe('');
    expect(err).toContain('error unknown-reference');
  });
});

describe('oecm bundle', () => {
  it('writes one document with the same normalized form', async () => {
    expect(await oecm('bundle', example, '-o', 'bundle.yaml')).toBe(EXIT_OK);
    expect(await oecm('resolve', '--canonical', example)).toBe(EXIT_OK);
    const fromSplit = out;
    out = '';
    expect(await oecm('resolve', '--canonical', 'bundle.yaml')).toBe(EXIT_OK);
    expect(out).toBe(fromSplit);
  });

  it('writes JSON for JSON models', async () => {
    await write({ 'oecm.json': '{"oecm": "1.0", "name": "N"}' });
    expect(await oecm('bundle', 'oecm.json')).toBe(EXIT_OK);
    expect(JSON.parse(out)).toEqual({ oecm: '1.0', name: 'N' });
  });
});

describe('oecm lock', () => {
  const remote = 'https://models.example.com/v1/shared.yaml';
  const content = 'domains: { shared: { name: Shared } }\n';
  const fetch = (async () => new Response(content)) as unknown as typeof globalThis.fetch;

  it('pins remote content, which validate then reads', async () => {
    await write({ 'oecm.yaml': `oecm: '1.0'\nmodels: ['${remote}']\n` });
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_INVALID);
    expect(out).toContain('include-unpinned');
    out = '';
    expect(await run(['lock', 'oecm.yaml'], io({ fetch }))).toBe(EXIT_OK);
    expect(out).toBe('oecm.lock.json: pinned 1 resource\n');
    expect(JSON.parse(await readFile(join(cwd, 'oecm.lock.json'), 'utf8'))).toEqual({
      lockfileVersion: 1,
      resources: { [remote]: { integrity: integrityOf(new TextEncoder().encode(content)) } },
    });
    out = '';
    expect(await run(['validate', '--offline', 'oecm.yaml'], io())).toBe(EXIT_OK);
    out = '';
    expect(await run(['lock', 'oecm.yaml'], io({ fetch }))).toBe(EXIT_OK);
    expect(out).toBe('oecm.lock.json: nothing new to pin\n');
  });

  it('reads remote content only from the allowed hosts', async () => {
    await write({ 'oecm.yaml': `oecm: '1.0'\nmodels: ['${remote}']\n` });
    const args = ['lock', '--allow-host', 'other.example.com', 'oecm.yaml'];
    expect(await run(args, io({ fetch }))).toBe(EXIT_INVALID);
    expect(out).toContain('include-not-allowed');
    expect(out).toContain('models.example.com is not an allowed host (other.example.com)');
    out = '';
    expect(await run(['lock', '--allow-host', '*.example.com', 'oecm.yaml'], io({ fetch }))).toBe(
      EXIT_OK,
    );
    out = '';
    const validate = ['validate', '--offline', '--allow-host', 'other.example.com', 'oecm.yaml'];
    expect(await run(validate, io())).toBe(EXIT_INVALID);
    expect(out).toContain('include-not-allowed');
  });

  it('reports a broken lock file', async () => {
    await write({ 'oecm.yaml': "oecm: '1.0'\n", 'oecm.lock.json': '{"lockfileVersion": 2}' });
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_INVALID);
    expect(err).toMatch(/is not an OECM lock file of version 1/);
  });
});

describe('oecm migrate', () => {
  it('rewrites a model of 0.1 in place', async () => {
    await write({
      'oecm.yaml': "oecm: '0.1'\nmodels: [./team.yaml]\ncomponents: { api: { name: API } }\n",
      'team.yaml':
        "oecm: '0.1'\nnamespace: team\ncomponents: { worker: { name: Worker } }\n" +
        'interactions:\n  calls: { source: worker, target: /api }\n',
    });
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_INVALID);
    out = '';
    expect(await oecm('migrate', 'oecm.yaml')).toBe(EXIT_OK);
    expect(out).toBe(
      `oecm.yaml: migrated to version ${SPEC_VERSION}\nteam.yaml: migrated to version ${SPEC_VERSION}\n`,
    );
    expect(await readFile(join(cwd, 'team.yaml'), 'utf8')).toBe(
      `oecm: '${SPEC_VERSION}'\nnamespace: team\ncomponents: { worker: { name: Worker } }\n` +
        'interactions:\n  calls: { source: worker, target: /api, dataFlow: to-target }\n',
    );
    out = '';
    expect(await oecm('migrate', 'oecm.yaml')).toBe(EXIT_OK);
    expect(out).toBe(`oecm.yaml: version ${SPEC_VERSION} is read as it is, nothing to migrate\n`);
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_OK);
  });

  it('rewrites the version of a model of 1.0, which is valid before and after', async () => {
    await write({ 'oecm.yaml': "# Shop\noecm: '1.0'\ncomponents: { api: { name: API } }\n" });
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_OK);
    out = '';
    expect(await oecm('migrate', 'oecm.yaml')).toBe(EXIT_OK);
    expect(out).toBe(`oecm.yaml: migrated to version ${SPEC_VERSION}\n`);
    expect(await readFile(join(cwd, 'oecm.yaml'), 'utf8')).toBe(
      `# Shop\noecm: '${SPEC_VERSION}'\ncomponents: { api: { name: API } }\n`,
    );
    expect(await oecm('validate', 'oecm.yaml')).toBe(EXIT_OK);
  });

  it('writes nothing when the model is not valid', async () => {
    await write({ 'oecm.yaml': "oecm: '0.1'\ncomponents: { api: { system: missing } }\n" });
    expect(await oecm('migrate', 'oecm.yaml')).toBe(EXIT_INVALID);
    expect(out).toContain('unknown-reference');
    expect(out).toContain('nothing was migrated');
    expect(await readFile(join(cwd, 'oecm.yaml'), 'utf8')).toContain("oecm: '0.1'");
  });
});

describe('oecm export', () => {
  const catalog = join(
    repository,
    'packages/export/test/fixtures/platform/backstage/catalog-info.yaml',
  );

  it('writes a single file to the standard output', async () => {
    expect(await oecm('export', example, '--format', 'backstage')).toBe(EXIT_OK);
    expect(out).toBe(await readFile(catalog, 'utf8'));
    expect(err).toBe('');
  });

  it('writes the files into a directory', async () => {
    expect(await oecm('export', example, '--format', 'backstage', '-o', 'out')).toBe(EXIT_OK);
    expect(await readFile(join(cwd, 'out/catalog-info.yaml'), 'utf8')).toBe(
      await readFile(catalog, 'utf8'),
    );
  });

  it('reports what the format needs and writes nothing', async () => {
    await write({ 'oecm.yaml': "oecm: '1.0'\nsystems:\n  shop: {}\n" });
    expect(await oecm('export', 'oecm.yaml', '--format', 'backstage', '-o', 'out')).toBe(
      EXIT_INVALID,
    );
    expect(err).toBe(
      'oecm.yaml:3:3: error export-missing-member: Backstage needs an owner for this entity\n',
    );
    await expect(readFile(join(cwd, 'out/catalog-info.yaml'))).rejects.toThrow();
  });

  it('writes what it changes with warnings, and nothing with --strict', async () => {
    await write({
      'oecm.yaml': "oecm: '1.0'\ntypes:\n  item: { fields: [{ name: 1st, scalar: int32 }] }\n",
    });
    expect(await oecm('export', 'oecm.yaml', '--format', 'protobuf', '-o', 'out')).toBe(EXIT_OK);
    expect(err).toBe(
      'oecm.yaml:3:22: warning export-changed: protobuf needs names of letters, digits and "_" that do not start with a digit; the field "1st" is written as "_1st", and keeps "1st" as its JSON name\n',
    );
    expect(await readFile(join(cwd, 'out/oecm.proto'), 'utf8')).toContain(
      'int32 _1st = 1 [json_name = "1st"];',
    );
    err = '';
    expect(
      await oecm('export', 'oecm.yaml', '--format', 'protobuf', '--strict', '-o', 'strict'),
    ).toBe(EXIT_INVALID);
    expect(err).toMatch(
      /warning export-changed: .*\noecm: --strict: there are warnings, so nothing is written\n$/,
    );
    await expect(readFile(join(cwd, 'strict/oecm.proto'))).rejects.toThrow();
  });

  it('keeps what --query selects, given as text or as a file', async () => {
    const golden = await readFile(
      join(repository, 'packages/export/test/fixtures/oecm/query/oecm.json'),
      'utf8',
    );
    const query =
      '{ systems { name owner } components { name system } ' +
      'tables { name columns { name type } } nestedModels name }';
    expect(await oecm('export', example, '--format', 'oecm', '--query', query)).toBe(EXIT_OK);
    expect(out).toBe(golden);
    out = '';
    await write({ 'query.graphql': `# What the viewer reads.\n${query}\n` });
    expect(
      await oecm('export', example, '--format', 'oecm', '--query', 'query.graphql', '-o', 'out'),
    ).toBe(EXIT_OK);
    expect(await readFile(join(cwd, 'out/oecm.json'), 'utf8')).toBe(golden);
  });

  it('refuses a query with errors, and --query for other formats', async () => {
    expect(await oecm('export', example, '--format', 'oecm', '--query', '{ system }')).toBe(
      EXIT_USAGE,
    );
    expect(err).toContain('oecm: --query: OECM 1.0 has no collection or model member "system"');
    err = '';
    expect(await oecm('export', example, '--format', 'sql', '--query', '{ systems }')).toBe(
      EXIT_USAGE,
    );
    expect(err).toContain('oecm: SQL DDL does not take --query');
    err = '';
    expect(await oecm('resolve', example, '--query', '{ systems }')).toBe(EXIT_USAGE);
    expect(err).toContain('oecm: resolve does not take --query');
    expect(out).toBe('');
  });

  it('exports valid models only', async () => {
    await write({ 'oecm.yaml': "oecm: '1.0'\nsystems:\n  shop: { owner: nobody }\n" });
    expect(await oecm('export', 'oecm.yaml', '--format', 'backstage')).toBe(EXIT_INVALID);
    expect(err).toMatch(/^oecm\.yaml:3:18: error unknown-reference: /);
    expect(out).toBe('');
  });

  it('needs a known format', async () => {
    expect(await oecm('export', example)).toBe(EXIT_USAGE);
    expect(err).toContain(
      'oecm: export needs --format: archimate, asyncapi, avro, backstage, bpmn, calm, dbml, documents, dynamodb, elasticsearch, graphql, json-schema, mongodb, oecm, openapi, openlineage, protobuf, prov, skos, sql, structurizr',
    );
    expect(await oecm('export', example, '--format', 'visio')).toBe(EXIT_USAGE);
    expect(err).toContain(
      'oecm: there is no export format "visio"; the formats are archimate, asyncapi, avro, backstage, bpmn, calm, dbml, documents, dynamodb, elasticsearch, graphql, json-schema, mongodb, oecm, openapi, openlineage, protobuf, prov, skos, sql, structurizr',
    );
  });
});

describe('oecm reliability', () => {
  it('reports the reliability of entities and the claims that contradict them', async () => {
    await write({
      'oecm.yaml': `oecm: '1.0'
reliabilityRules: { halfLifeDays: 30 }
sources: { wiki: { kind: document, capturedAt: '2026-05-02T00:00:00Z' }, scan: { kind: tool } }
domains:
  a:
    name: Billing
    citations: [{ source: wiki, basis: documented }, { source: scan, basis: observed }]
    alternatives: [{ member: /name, value: Invoicing }]
  b: { reliability: 0.3 }
  c: {}
`,
    });
    expect(await oecm('reliability', 'oecm.yaml', '--at', '2026-06-01T00:00:00Z')).toBe(EXIT_OK);
    expect(out).toBe(
      'a: 0.468, from 2 citations of 2 sources\n' +
        '  /name: "Billing"; sources also say "Invoicing"\n' +
        'b: 0.3, given\n' +
        'oecm.yaml: 2 entities with knowledge, 1 with contradictions\n',
    );
    out = '';
    expect(await oecm('reliability', 'oecm.yaml', '--format', 'json')).toBe(EXIT_OK);
    expect(JSON.parse(out).entities.map((item: { id: string }) => item.id)).toEqual(['a', 'b']);
    expect(await oecm('reliability', 'oecm.yaml', '--at', 'yesterday')).toBe(EXIT_USAGE);
  });
});

describe('oecm index and get', () => {
  it('writes the index of a model, and reads entities through it', async () => {
    await write({
      'oecm.yaml': `oecm: '1.0'
groups: { team: { name: Team } }
domains: { $include: ./domains.yaml }
`,
      'domains.yaml': 'sales: { owner: team }\nother: {}\n',
    });
    expect(await oecm('index', 'oecm.yaml', '-o', 'oecm.index.json')).toBe(EXIT_OK);
    const index = JSON.parse(await readFile(join(cwd, 'oecm.index.json'), 'utf8'));
    expect(index.entities['sales']).toEqual({
      type: 'domain',
      collection: 'domains',
      at: 'domains.yaml#/sales',
      references: { '/owner': 'team' },
    });
    // Without --output, the index is written as if it were next to the model.
    expect(await oecm('index', 'oecm.yaml')).toBe(EXIT_OK);
    expect(JSON.parse(out)).toEqual(index);
    out = '';
    expect(await oecm('get', 'oecm.index.json', 'sales', '--depth', '1')).toBe(EXIT_OK);
    expect(JSON.parse(out)).toEqual({
      domains: { sales: { owner: 'team' } },
      groups: { team: { name: 'Team' } },
    });
    out = '';
    expect(await oecm('get', 'oecm.index.json', 'sales', '--format', 'yaml')).toBe(EXIT_OK);
    expect(out).toBe('domains:\n  sales:\n    owner: team\n');
    out = '';
    const parts = ['get', 'oecm.index.json', 'sales', '--select', '/owner', '--select', '/name'];
    expect(await oecm(...parts, '--depth', '1')).toBe(EXIT_OK);
    expect(JSON.parse(out)).toEqual({
      domains: { sales: { '/owner': 'team' } },
      groups: { team: { '/name': 'Team' } },
    });
    expect(await oecm('get', 'oecm.index.json', 'sales', '--select', 'owner')).toBe(EXIT_USAGE);
    await write({ 'domains.yaml': 'sales: { owner: team, name: Sales }\n' });
    expect(await oecm('get', 'oecm.index.json', 'sales')).toBe(EXIT_INVALID);
    expect(err).toMatch(/error index-stale: domains\.yaml changed since the index was made/);
    expect(await oecm('get', 'oecm.index.json')).toBe(EXIT_USAGE);
    expect(await oecm('get', 'oecm.index.json', 'sales', '--depth', 'all')).toBe(EXIT_USAGE);
    expect(await oecm('get', 'missing.json', 'sales')).toBe(EXIT_INVALID);
  });
});

describe('usage', () => {
  it('shows help and the version', async () => {
    expect(await oecm('--help')).toBe(EXIT_OK);
    expect(out).toMatch(/^Usage: oecm <command>/);
    out = '';
    expect(await oecm('--version')).toBe(EXIT_OK);
    expect(out).toMatch(/^oecm \d+\.\d+\.\d+ \(specification 1\.1\)\n$/);
    expect(await oecm()).toBe(EXIT_USAGE);
  });

  it('refuses unknown commands and options', async () => {
    expect(await oecm('render', 'oecm.yaml')).toBe(EXIT_USAGE);
    expect(await oecm('validate', '--colour', 'oecm.yaml')).toBe(EXIT_USAGE);
    expect(await oecm('lock', '--canonical', 'oecm.yaml')).toBe(EXIT_USAGE);
    expect(await oecm('validate')).toBe(EXIT_USAGE);
    expect(await oecm('resolve', 'a.yaml', 'b.yaml')).toBe(EXIT_USAGE);
    expect(await oecm('validate', '--format', 'xml', 'oecm.yaml')).toBe(EXIT_USAGE);
    expect(err).toContain('oecm: unknown command "render"');
  });
});
