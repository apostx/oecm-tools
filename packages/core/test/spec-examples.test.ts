import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SPEC_VERSION } from '../src/index.ts';
import { check } from './helpers.ts';

const specification = fileURLToPath(new URL('../../specification/', import.meta.url));

/** The Markdown files of the specification and the documentation. */
function pages(directory: string): string[] {
  return readdirSync(join(specification, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return pages(path);
    return entry.name.endsWith('.md') ? [path] : [];
  });
}

/** The members of a model: an example that starts with one of them is a model, or a part of one. */
const MODEL_MEMBERS = Object.keys(
  (
    JSON.parse(
      readFileSync(join(specification, `schemas/${SPEC_VERSION}/model.schema.json`), 'utf8'),
    ) as {
      $defs: { model: { properties: Record<string, unknown> } };
    }
  ).$defs.model.properties,
);

/** YAML blocks that are models, or the members of one: they get the `oecm` member if they lack it. */
function examples(page: string): Array<{ line: number; text: string }> {
  const found: Array<{ line: number; text: string }> = [];
  const lines = readFileSync(join(specification, page), 'utf8').split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const first = /^([A-Za-z$][\w-]*):/.exec(lines[index + 1] ?? '')?.[1];
    if (lines[index] !== '```yaml' || first === undefined || !MODEL_MEMBERS.includes(first)) {
      continue;
    }
    const end = lines.indexOf('```', index + 1);
    const text = lines.slice(index + 1, end).join('\n');
    found.push({
      line: index + 2,
      text: first === 'oecm' ? text : `oecm: '${SPEC_VERSION}'\n${text}`,
    });
    index = end;
  }
  return found;
}

const cases = [...pages('spec'), ...pages('docs'), 'README.md'].flatMap((page) =>
  examples(page).map((example) => ({ name: `${relative('.', page)}:${example.line}`, ...example })),
);

describe('the examples of the specification', () => {
  it('has examples to check', () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
  });

  // An example shows a part of a model: what it names elsewhere, and the documents it includes,
  // may be missing, but nothing else may be wrong with it.
  it.each(cases)('$name is a valid part of a model', async ({ text }) => {
    const result = await check({ 'oecm.yaml': text }, { partial: true });
    const problems = result.diagnostics
      .filter((diagnostic) => diagnostic.severity === 'error')
      .filter((diagnostic) => diagnostic.code !== 'include-not-found')
      .map(
        (diagnostic) =>
          `${diagnostic.location?.line ?? '?'}: ${diagnostic.code}: ${diagnostic.message}`,
      );
    expect(problems).toEqual([]);
  });
});
