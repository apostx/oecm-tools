import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { DefaultLoader, integrityOf, loadModel, migrateModel, SPEC_VERSION } from '../src/index.ts';

const directories: string[] = [];
afterAll(async () => {
  await Promise.all(directories.map((path) => rm(path, { recursive: true, force: true })));
});

async function write(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'oecm-migrate-'));
  directories.push(directory);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(directory, name), content);
  }
  return directory;
}

const ROOT = `# The central model.
oecm: '0.1'
name: Shop
models:
  - ./team.json
components:
  api: { name: API }
  db: { name: Database }
interactions:
  api-uses-db: # no data flow: in 0.1, to the target
    source: api
    target: db
  db-answers-api: { source: db, target: api, dataFlow: both }
  api-reads-db: { $include: ./interaction.yaml }
`;

const TEAM = `{
  "oecm": "0.1",
  "namespace": "team",
  "components": { "worker": { "name": "Worker" } },
  "interactions": { "worker-calls-api": { "source": "worker", "target": "/api" } }
}
`;

describe('oecm migrate', () => {
  it('replaces the versions and writes what 0.1 meant without dataFlow', async () => {
    const directory = await write({
      'oecm.yaml': ROOT,
      'team.json': TEAM,
      'interaction.yaml': 'source: api\ntarget: db\n',
    });
    const migration = await migrateModel(join(directory, 'oecm.yaml'));
    expect(migration.from).toBe('0.1');
    expect(migration.model.diagnostics).toEqual([]);
    expect(migration.diagnostics).toEqual([]);
    const changed = [...migration.documents.keys()].map((uri) => fileURLToPath(uri)).sort();
    expect(changed).toEqual(
      ['interaction.yaml', 'oecm.yaml', 'team.json'].map((name) => join(directory, name)),
    );
    for (const [uri, content] of migration.documents) await writeFile(new URL(uri), content);

    // Only the versions and the new members change in the text.
    expect(await readFile(join(directory, 'oecm.yaml'), 'utf8')).toBe(
      ROOT.replace("'0.1'", `'${SPEC_VERSION}'`).replace(
        '    target: db\n',
        '    target: db\n    dataFlow: to-target\n',
      ),
    );
    expect(await readFile(join(directory, 'interaction.yaml'), 'utf8')).toBe(
      'source: api\ntarget: db\ndataFlow: to-target\n',
    );
    expect(await readFile(join(directory, 'team.json'), 'utf8')).toBe(
      TEAM.replace('"0.1"', `"${SPEC_VERSION}"`).replace(
        '"target": "/api" }',
        '"target": "/api", "dataFlow": "to-target" }',
      ),
    );
    const model = await loadModel(join(directory, 'oecm.yaml'));
    expect(model.diagnostics).toEqual([]);
    expect(model.normalized?.['interactions']).toMatchObject({
      'api-uses-db': { dataFlow: 'to-target' },
      'db-answers-api': { dataFlow: 'both' },
      'api-reads-db': { dataFlow: 'to-target' },
      'team/worker-calls-api': { dataFlow: 'to-target' },
    });

    // A model of the current version needs nothing.
    const again = await migrateModel(join(directory, 'oecm.yaml'));
    expect(again.from).toBe(SPEC_VERSION);
    expect(again.documents.size).toBe(0);
  });

  it('reports remote documents that need changes, and changes them only in memory', async () => {
    const url = 'https://models.example.com/team.json';
    const lockfile = {
      lockfileVersion: 1 as const,
      resources: { [url]: { integrity: integrityOf(new TextEncoder().encode(TEAM)) } },
    };
    const fetch = (async () => new Response(TEAM)) as unknown as typeof globalThis.fetch;
    const directory = await write({
      'oecm.yaml': ROOT.replace('./team.json', url).replace(
        '{ $include: ./interaction.yaml }',
        '{ source: api, target: db, dataFlow: to-source }',
      ),
    });
    const loader = new DefaultLoader({ lockfile, fetch });
    const migration = await migrateModel(join(directory, 'oecm.yaml'), { loader });
    expect(migration.model.valid).toBe(true);
    expect(migration.diagnostics).toMatchObject([
      { code: 'migrate-remote', severity: 'warning', location: { uri: url } },
    ]);
    expect([...migration.documents.keys()]).toEqual([
      pathToFileURL(join(directory, 'oecm.yaml')).href,
    ]);
  });

  it('changes only the version of a model of 1.0', async () => {
    const root = ROOT.replace("'0.1'", '"1.0" # stable');
    const directory = await write({
      'oecm.yaml': root,
      'team.json': TEAM.replace('0.1', '1.0'),
      'interaction.yaml': 'source: api\ntarget: db\n',
    });
    const before = await loadModel(join(directory, 'oecm.yaml'));
    expect(before.diagnostics).toEqual([]);
    const migration = await migrateModel(join(directory, 'oecm.yaml'));
    expect(migration.from).toBe('1.0');
    expect(migration.model.diagnostics).toEqual([]);
    expect(
      Object.fromEntries(
        [...migration.documents].map(([uri, content]) => [basename(uri), content]),
      ),
    ).toEqual({
      'oecm.yaml': root.replace('"1.0"', `"${SPEC_VERSION}"`),
      'team.json': TEAM.replace('0.1', SPEC_VERSION),
    });
    // No data flow means unknown in 1.0, and still does.
    expect(migration.model.normalized?.['interactions']).toEqual(
      before.normalized?.['interactions'],
    );
  });

  it('does not hide a nested model of another version', async () => {
    const directory = await write({
      'oecm.yaml': "oecm: '1.0'\nmodels: [./team.json]\ncomponents: { api: { name: API } }\n",
      'team.json': TEAM,
    });
    const migration = await migrateModel(join(directory, 'oecm.yaml'));
    expect(migration.model.valid).toBe(false);
    expect(migration.documents.size).toBe(0);
  });

  it('migrates only from the versions it knows', async () => {
    const directory = await write({ 'oecm.yaml': "oecm: '0.2'\n" });
    const migration = await migrateModel(join(directory, 'oecm.yaml'));
    expect(migration.from).toBe('0.2');
    expect(migration.model.diagnostics.map((item) => item.code)).toEqual(['unsupported-version']);
    expect(migration.documents.size).toBe(0);
  });
});
