// Online Boutique, the microservices demo of Google Cloud, as a model kept in pieces: one next to
// the code of each service and one for the shared protos. The pieces are aggregated from local
// files and from pinned remote repositories, and the Protocol Buffers export is compared with the
// demo's own protos/demo.proto.

import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import {
  createFileRegistry,
  fromBinary,
  ScalarType,
  type DescField,
  type DescFile,
  type DescMessage,
  type FileRegistry,
} from '@bufbuild/protobuf';
import { FileDescriptorSetSchema } from '@bufbuild/protobuf/wkt';
import { canonicalize, DefaultLoader, loadModel, type ModelResult } from '@oecm/core';
import { afterAll, describe, expect, it } from 'vitest';
import { EXPORTERS, protobuf, type ExportResult } from '../src/index.ts';
import { repository, specification } from './helpers.ts';

const EXAMPLE = join(specification, 'examples/online-boutique');
const ROOT = join(EXAMPLE, 'oecm.yaml');
const BUF = join(repository, 'node_modules/.bin/buf');
/** Where the test serves each piece, as if each were in a repository of its own. */
const REMOTE = 'https://git.example.com/boutique';

const directories: string[] = [];
afterAll(async () => {
  await Promise.all(directories.map((path) => rm(path, { recursive: true, force: true })));
});

async function temporary(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'oecm-boutique-'));
  directories.push(path);
  return path;
}

/** The pieces of the model: the paths of the models that the root model aggregates. */
async function pieces(): Promise<string[]> {
  const services = await readdir(join(EXAMPLE, 'src'));
  return ['protos/oecm.yaml', ...services.sort().map((name) => `src/${name}/oecm.yaml`)];
}

/** The root model with every piece read from its repository at a pinned revision. */
function remoteRoot(root: string, paths: readonly string[]): string {
  let text = root;
  for (const path of paths) {
    const repo = path.split('/').at(-2)!;
    text = text.replace(`./${path}`, `${REMOTE}/${repo}/raw/v0.10.7/oecm.yaml`);
  }
  return text;
}

/** A fetch that serves the pieces from the example, at their remote URLs. */
function server(paths: readonly string[], change: (text: string) => string = (text) => text) {
  const asked: string[] = [];
  const fetch = (async (input: URL | string) => {
    const url = String(input);
    asked.push(url);
    const path = paths.find((item) => url.includes(`/${item.split('/').at(-2)}/raw/`));
    if (!path) return new Response('', { status: 404 });
    return new Response(change(await readFile(join(EXAMPLE, path), 'utf8')));
  }) as unknown as typeof globalThis.fetch;
  return { fetch, asked };
}

/** Builds proto files with buf; the result has source info, and so the comments. */
async function build(files: { path: string; content: string }[]): Promise<FileRegistry> {
  const directory = await temporary();
  for (const file of files) {
    await mkdir(dirname(join(directory, file.path)), { recursive: true });
    await writeFile(join(directory, file.path), file.content);
  }
  const image = join(await temporary(), 'image.binpb');
  const { status, stderr } = spawnSync(BUF, ['build', '.', '--output', image], {
    cwd: directory,
    encoding: 'utf8',
  });
  expect(stderr).toBe('');
  expect(status).toBe(0);
  return createFileRegistry(fromBinary(FileDescriptorSetSchema, await readFile(image)));
}

/** The leading comment of a message or a field, with its lines joined. */
function comment(file: DescFile, path: number[]): string {
  const location = file.proto.sourceCodeInfo?.location.find(
    (item) => item.path.join(',') === path.join(','),
  );
  return (location?.leadingComments ?? '').split(/\s+/).filter(Boolean).join(' ');
}

function typeOf(field: DescField): string {
  const label =
    field.fieldKind === 'list' ? 'repeated ' : field.proto.proto3Optional ? 'optional ' : '';
  if (field.fieldKind === 'map') return 'map';
  const type =
    field.fieldKind === 'scalar' || (field.fieldKind === 'list' && field.listKind === 'scalar')
      ? ScalarType[field.scalar!].toLowerCase()
      : field.message!.typeName;
  return label + type;
}

/** What the descriptor of a file says, with the methods of each service in order of name. */
function described(file: DescFile) {
  const messages = file.messages.map((message: DescMessage, index) => ({
    name: message.name,
    comment: comment(file, [4, index]),
    fields: message.fields.map((field, position) => ({
      name: field.name,
      number: field.number,
      type: typeOf(field),
      jsonName: field.jsonName,
      comment: comment(file, [4, index, 2, position]),
    })),
  }));
  const services = file.services.map((service) => ({
    name: service.name,
    methods: service.methods
      .map((method) => ({
        name: method.name,
        input: method.input.typeName,
        output: method.output.typeName,
        kind: method.methodKind,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
  return {
    name: file.proto.name,
    package: file.proto.package,
    goPackage: file.proto.options?.goPackage,
    messages: messages.sort((a, b) => a.name.localeCompare(b.name)),
    services: services.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function errors(result: ExportResult | ModelResult): string[] {
  return result.diagnostics
    .filter((item) => item.severity === 'error')
    .map((item) => `${item.code}: ${item.message}`);
}

describe('Online Boutique', () => {
  it('is valid as a whole, and each piece is valid on its own', async () => {
    const whole = await loadModel(ROOT);
    expect(whole.diagnostics).toEqual([]);
    expect(whole.documents).toHaveLength(1 + (await pieces()).length);
    for (const path of await pieces()) {
      const piece = await loadModel(join(EXAMPLE, path), { partial: true });
      expect(errors(piece), path).toEqual([]);
      // What a piece cannot resolve alone is what the root model or the shared protos define.
      for (const item of piece.diagnostics) {
        expect(item.code, path).toBe('unknown-reference');
      }
    }
  });

  it('aggregates the same model from pinned repositories', async () => {
    const paths = await pieces();
    const directory = await temporary();
    const root = join(directory, 'oecm.yaml');
    await writeFile(root, remoteRoot(await readFile(ROOT, 'utf8'), paths));
    const local = await loadModel(ROOT);

    // Lock the pieces, as `oecm lock` does, then read them through the lock file.
    const { fetch } = server(paths);
    const locking = new DefaultLoader({ fetch, pinNew: true, roots: [directory] });
    expect((await loadModel(root, { loader: locking })).valid).toBe(true);
    expect(Object.keys(locking.lockfile.resources)).toHaveLength(paths.length);
    const pinned = new DefaultLoader({ fetch, lockfile: locking.lockfile, roots: [directory] });
    const remote = await loadModel(root, { loader: pinned });
    expect(remote.diagnostics).toEqual([]);
    expect(canonicalize(remote.normalized)).toBe(canonicalize(local.normalized));
    expect(protobuf.export(remote).files).toEqual(protobuf.export(local).files);

    // A repository whose content changed after it was pinned is refused.
    const changed = server(paths, (text) => text.replace('version: 0.10.7', 'version: 0.10.8'));
    const stale = new DefaultLoader({
      fetch: changed.fetch,
      lockfile: locking.lockfile,
      roots: [directory],
    });
    const refused = await loadModel(root, { loader: stale });
    expect(refused.valid).toBe(false);
    expect(refused.diagnostics.map((item) => item.code)).toContain('include-integrity-mismatch');
  });

  it('exports the protos of the demo', async () => {
    const model = await loadModel(ROOT);
    const result = protobuf.export(model);
    expect(result.diagnostics).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['demo.proto']);
    const fixture = join(repository, 'packages/export/test/fixtures/online-boutique/demo.proto');
    const theirs = await build([{ path: 'demo.proto', content: await readFile(fixture, 'utf8') }]);
    const ours = await build(result.files);
    expect(described(ours.getFile('demo.proto')!)).toEqual(
      described(theirs.getFile('demo.proto')!),
    );
  });

  it('exports in every format without errors', async () => {
    const model = await loadModel(ROOT);
    for (const [id, exporter] of Object.entries(EXPORTERS)) {
      const result = exporter.export(model);
      expect(errors(result), id).toEqual([]);
    }
  });

  it('names every document of the example', async () => {
    const model = await loadModel(ROOT);
    const written = model.documents.map((uri) => relative(EXAMPLE, new URL(uri).pathname));
    expect(written.sort()).toEqual(['oecm.yaml', ...(await pieces())].sort());
  });
});
