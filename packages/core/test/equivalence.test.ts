// The same model in different layouts has the same normalized form.

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleModel, canonicalize, loadModel, serialize, type ModelResult } from '../src/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const fixture = (name: string): string => join(root, 'packages/core/test/fixtures', name);
const split = join(root, 'packages/specification/examples/platform/oecm.yaml');

describe('layouts of one model', () => {
  let splitResult: ModelResult;
  let single: ModelResult;
  let directory: string;

  beforeAll(async () => {
    splitResult = await loadModel(split);
    single = await loadModel(fixture('platform.single.yaml'));
    directory = await mkdtemp(join(tmpdir(), 'oecm-bundle-'));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('validates both layouts', () => {
    expect(splitResult.diagnostics).toEqual([]);
    expect(single.diagnostics).toEqual([]);
    expect(splitResult.documents).toHaveLength(12);
  });

  it('gives the same canonical normalized form', () => {
    expect(canonicalize(splitResult.normalized)).toBe(canonicalize(single.normalized));
  });

  it('gives the expected normalized form', async () => {
    const expected: unknown = JSON.parse(
      await readFile(fixture('platform.normalized.json'), 'utf8'),
    );
    expect(splitResult.normalized).toEqual(expected);
  });

  for (const format of ['yaml', 'json'] as const) {
    it(`bundles into one ${format} document with the same normalized form`, async () => {
      const path = join(directory, `bundle.${format}`);
      const text = serialize(bundleModel(splitResult.resolved as Record<string, unknown>), format);
      await writeFile(path, text);
      const bundled = await loadModel(path);
      expect(bundled.diagnostics).toEqual([]);
      expect(bundled.documents).toHaveLength(1);
      expect(canonicalize(bundled.normalized)).toBe(canonicalize(splitResult.normalized));
      expect(serialize(bundleModel(bundled.resolved as Record<string, unknown>), format)).toBe(
        text,
      );
    });
  }

  it('bundles a model reached twice once', async () => {
    const path = join(directory, 'twice.yaml');
    await writeFile(join(directory, 'shared.yaml'), 'domains: { shared: { name: Shared } }\n');
    await writeFile(join(directory, 'a.yaml'), "oecm: '1.0'\nmodels: [./shared.yaml]\n");
    await writeFile(path, "oecm: '1.0'\nmodels: [./a.yaml, ./shared.yaml]\n");
    const result = await loadModel(path);
    expect(result.diagnostics).toEqual([]);
    const bundled = bundleModel(result.resolved as Record<string, unknown>);
    expect(bundled).toEqual({
      oecm: '1.0',
      models: [{ oecm: '1.0', models: [{ domains: { shared: { name: 'Shared' } } }] }],
    });
  });
});
