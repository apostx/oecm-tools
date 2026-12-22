import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import {
  loadModel,
  MemoryLoader,
  resolveRoot,
  validateResolved,
  type ModelResult,
} from '@oecm/core';
import type { ExportResult } from '../src/index.ts';

export const repository = fileURLToPath(new URL('../../../', import.meta.url));
/** The copy of the specification: its text, schemas and examples. */
export const specification = join(repository, 'packages/specification');

export function loadExample(): Promise<ModelResult> {
  return loadModel(join(specification, 'examples/platform/oecm.yaml'));
}

/** A valid model from one YAML document. */
/** A valid model from the members after `oecm`, which states `version`. */
export async function modelOf(yaml: string, version = '1.0'): Promise<ModelResult> {
  const uri = 'file:///models/oecm.yaml';
  const result = validateResolved(
    await resolveRoot(uri, {
      loader: new MemoryLoader({ [uri]: `oecm: '${version}'\n${yaml}` }),
    }),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

/**
 * Compares exported files with the expected ones in test/fixtures/<name>. Run the tests with
 * OECM_UPDATE_GOLDEN=1 to write the expected files after a deliberate change.
 */
export async function expectGolden(name: string, result: ExportResult): Promise<void> {
  const directory = join(repository, 'packages/export/test/fixtures', name);
  for (const file of result.files) {
    const path = join(directory, file.path);
    if (process.env['OECM_UPDATE_GOLDEN'] === '1') {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.content);
    }
    expect(file.content, file.path).toBe(await readFile(path, 'utf8'));
  }
}

export function messages(result: ExportResult): string[] {
  return result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`);
}
