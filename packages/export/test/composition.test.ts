// The same knowledge gives the same files, however the model is written
// (spec/composition.md): split over files with includes and nested models, or bundled into one
// document, which is written to a file and loaded again. Both have the same normalized form, and
// every exporter writes the same files and reports the same problems for both.

import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleModel, canonicalize, loadModel, serialize, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { EXPORTERS, type ExportResult } from '../src/index.ts';
import { repository } from './helpers.ts';

/** The files of an export, and its problems without where they are, which differs by form. */
function written(result: ExportResult): { files: string[]; problems: string[] } {
  return {
    files: result.files.map((file) => `${file.path}\n${file.content}`),
    problems: result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`),
  };
}

/** The model of a file, and its bundle, loaded again from a file of its own. */
async function forms(file: string): Promise<{ split: ModelResult; bundled: ModelResult }> {
  const split = await loadModel(file);
  expect(split.valid, `${file}: ${JSON.stringify(split.diagnostics)}`).toBe(true);
  const bundledFile = join(mkdtempSync(join(tmpdir(), 'oecm-forms-')), 'bundled.yaml');
  writeFileSync(
    bundledFile,
    serialize(bundleModel(split.resolved as Record<string, unknown>), 'yaml'),
  );
  const bundled = await loadModel(bundledFile);
  expect(bundled.valid, `bundled: ${JSON.stringify(bundled.diagnostics)}`).toBe(true);
  return { split, bundled };
}

const MODELS = [
  'packages/specification/examples/platform/oecm.yaml',
  ...Object.keys(EXPORTERS)
    .map((format) => `packages/export/test/fixtures/${format}/oecm.yaml`)
    .filter((path) => existsSync(join(repository, path))),
];

describe.each(MODELS)('%s', (path) => {
  it('gives every format the same files split and bundled', async () => {
    const { split, bundled } = await forms(join(repository, path));
    expect(canonicalize(bundled.normalized), 'the normalized form').toBe(
      canonicalize(split.normalized),
    );
    for (const [format, exporter] of Object.entries(EXPORTERS)) {
      expect(written(exporter.export(bundled)), format).toEqual(written(exporter.export(split)));
    }
  });
});
