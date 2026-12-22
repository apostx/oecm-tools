// The published schemas, read by a JSON Schema validator on its own, without the tools: each
// version's model schema accepts a minimal model of its version, and names that version.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../specification/schemas', import.meta.url));
const versions = readdirSync(root).filter((name) => /^\d+\.\d+$/.test(name));

function files(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : name.endsWith('.json') ? [path] : [];
  });
}

/** The model schema of a version, with every schema of the version registered. */
function modelSchema(version: string): ReturnType<Ajv2020['compile']> {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats.default(ajv);
  for (const path of files(join(root, version)))
    ajv.addSchema(JSON.parse(readFileSync(path, 'utf8')));
  const id = JSON.parse(readFileSync(join(root, version, 'model.schema.json'), 'utf8'))['$id'];
  return ajv.getSchema(id)!;
}

describe('the published schemas', () => {
  it('has the versions of the specification', () => {
    expect(versions).toEqual(expect.arrayContaining(['0.1', '1.0', '1.1']));
  });

  it.each(versions)('of %s accept a minimal model of their version', (version) => {
    const validate = modelSchema(version);
    expect(validate({ oecm: version }), JSON.stringify(validate.errors)).toBe(true);
    const [major, minor] = version.split('.').map(Number) as [number, number];
    expect(validate({ oecm: `${major}.${minor + 1}` })).toBe(false);
    expect(validate({ oecm: `${major + 1}.0` })).toBe(false);
  });

  it.each(versions)('of %s name their version', (version) => {
    for (const name of ['model', 'index']) {
      const schema = JSON.parse(readFileSync(join(root, version, `${name}.schema.json`), 'utf8'));
      expect(schema['title'], `${name} of ${version}`).toMatch(
        new RegExp(` ${version.replace('.', '\\.')}$`),
      );
    }
    for (const path of files(join(root, version))) {
      const schema = JSON.parse(readFileSync(path, 'utf8'));
      expect(schema['$id'], path).toContain(`/schemas/${version}/`);
    }
  });
});
