/**
 * A model of 1.0 means the same in 1.1 (spec/compatibility.md): after `oecm migrate`, its normalized
 * form differs only in the version, and every format gets the same files with the same warnings.
 */
import { globSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadModel, migrateModel, SPEC_VERSION, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { EXPORTERS } from '../src/index.ts';
import { repository, specification } from './helpers.ts';

const MODELS = [
  ...globSync('examples/*/oecm.yaml', { cwd: specification }).map((path) =>
    join(specification, path),
  ),
  ...globSync('packages/export/test/fixtures/*/oecm.yaml', { cwd: repository }).map((path) =>
    join(repository, path),
  ),
]
  .filter((path) => /^oecm: ['"]1\.0['"]/m.test(readFileSync(path, 'utf8')))
  .sort();

function exports(model: ModelResult): unknown {
  return Object.values(EXPORTERS).map((exporter) => {
    const { files, diagnostics } = exporter.export(model);
    return {
      format: exporter.id,
      files,
      diagnostics: diagnostics.map(({ code, severity, message }) => ({ code, severity, message })),
    };
  });
}

/** Replaces the version that the normalized form states, for the root and each nested model. */
function atVersion(value: unknown, version: string): unknown {
  return JSON.parse(
    JSON.stringify(value).replaceAll(/(\\?"oecm\\?":\s*\\?")1\.\d/g, `$1${version}`),
  );
}

describe('a model of 1.0, migrated', () => {
  it('is tried with every model of 1.0', () => {
    expect(MODELS.length).toBeGreaterThan(15);
  });

  it.each(MODELS.map((path) => [relative(repository, path), path]))(
    'means and exports the same: %s',
    async (_, path) => {
      const before = await loadModel(path);
      const { from, model: after, diagnostics } = await migrateModel(path);
      expect(from).toBe('1.0');
      expect(diagnostics).toEqual([]);
      expect(after.valid).toBe(true);
      expect(after.normalized?.['oecm']).toBe(SPEC_VERSION);
      expect(atVersion(after.normalized, '1.0')).toEqual(before.normalized);
      expect(atVersion(exports(after), '1.0')).toEqual(exports(before));
    },
  );
});
