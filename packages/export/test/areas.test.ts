/**
 * Each area of the model has a format that holds all of its data (docs/coverage-report.md, "Where
 * each area is kept whole"). This test keeps that true on fixtures/areas/oecm.yaml, a model that
 * has every member that the schemas allow in the entities of the areas:
 *
 * - The fixture has each member: a member added to a schema fails the test until the fixture has
 *   it.
 * - Each value of those members is kept by the format of its area: the value is in the files, or
 *   the files change when the value does. A value that no valid change can replace is given by
 *   the rest of the model, so there is nothing more to keep.
 *
 * The knowledge about the data (citations, alternatives, reliability, coverage, former
 * identifiers) is in PROV-O, which prov.test.ts reads back in full; format blocks belong to their
 * formats, and the contracts of interfaces to the contract formats, whose own tests cover them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadModel, MemoryLoader, resolveRoot, validateResolved, type Entity } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { EXPORTERS } from '../src/index.ts';
import { allowed, lacking, named, present } from './areas-schema.ts';
import { repository } from './helpers.ts';

const FIXTURE = join(repository, 'packages/export/test/fixtures/areas/oecm.yaml');

/** The members of interfaces that only the contract formats hold. */
const CONTRACT = ['package', 'contact', 'license', 'termsOfService', 'security', 'tagDefinitions'];

/** An area: the collection, the format that holds it, and the members that are left to others. */
interface Area {
  readonly collection: string;
  readonly format: string;
  /** Top-level members that this area leaves to another format or test. */
  readonly without?: readonly string[];
  /** The only top-level members of the area, when the format holds just these. */
  readonly only?: readonly string[];
}

const AREAS: readonly Area[] = [
  ...['domains', 'groups', 'people', 'actors', 'systems', 'components', 'interactions']
    .concat(['relationships', 'environments', 'resources', 'deployments', 'logSources'])
    .concat(['repositories', 'aiResources'])
    .map((collection) => ({ collection, format: 'archimate' })),
  { collection: 'interfaces', format: 'archimate', without: CONTRACT },
  { collection: 'documents', format: 'archimate', without: ['content'] },
  { collection: 'documents', format: 'documents', only: ['content'] },
  ...['dataStores', 'tables', 'dataSnapshots'].map((collection) => ({
    collection,
    format: 'archimate',
  })),
  { collection: 'flows', format: 'bpmn' },
  { collection: 'sources', format: 'prov' },
  ...['glossaries', 'topics', 'terms'].map((collection) => ({ collection, format: 'skos' })),
];

const source = parse(readFileSync(FIXTURE, 'utf8')) as Record<string, unknown>;
const model = await loadModel(FIXTURE);

/** All the text of what a format writes for a model. */
function written(format: string, result: typeof model): string {
  const out = EXPORTERS[format]!.export(result);
  return out.files.map((file) => `${file.path}\n${file.content}`).join('\n');
}

/** The text of the files, with escapes undone and spaces collapsed, for searching values. */
function searchable(text: string): string {
  const unescaped = text
    .replace(/\\n/g, '\n')
    .replace(/\\(["'\\/])/g, '$1')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&');
  return `${text}\n${unescaped}`.replace(/\s+/g, ' ');
}

const pointer = (tokens: readonly string[]): string =>
  tokens.map((token) => '/' + token.replaceAll('~', '~0').replaceAll('/', '~1')).join('');

/** A change that takes the value out. */
const REMOVED = Symbol('removed');

/** The fixture with one value replaced, loaded; undefined when it is not a valid model. */
async function changed(
  tokens: readonly string[],
  value: unknown,
): Promise<typeof model | undefined> {
  const copy = structuredClone(source);
  let node: Record<string, unknown> = copy;
  for (const token of tokens.slice(0, -1)) node = node[token] as Record<string, unknown>;
  const last = tokens.at(-1)!;
  if (value !== REMOVED) node[last] = value;
  else if (Array.isArray(node)) node.splice(Number(last), 1);
  else delete node[last];
  const uri = 'file:///models/oecm.json';
  const result = validateResolved(
    await resolveRoot(uri, { loader: new MemoryLoader({ [uri]: JSON.stringify(copy) }) }),
  );
  return result.valid ? result : undefined;
}

/** A leaf of an entity: its tokens from the root of the fixture, its path and its value. */
interface Leaf {
  readonly collection: string;
  readonly tokens: readonly string[];
  /** The path of the member, as the schema paths write it, such as `columns[].name`. */
  readonly path: string;
  readonly value: string | number | boolean;
}

function leaves(entity: Entity, area: Area): Leaf[] {
  const out: Leaf[] = [];
  const paths = allowed(area.collection);
  const base = entity.path.split('/').slice(1);
  const visit = (value: unknown, tokens: string[], path: string): void => {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out.push({ collection: area.collection, tokens: [...base, ...tokens], path, value });
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, [...tokens, String(index)], `${path}[]`));
    } else if (value !== null && typeof value === 'object') {
      const map = paths.has(`${path}{}`);
      for (const [key, member] of Object.entries(value)) {
        if (!map && (key.startsWith('x-') || key === 'formats')) continue;
        visit(member, [...tokens, key], map ? `${path}{}` : `${path}.${key}`);
      }
    }
  };
  for (const [key, member] of Object.entries(entity.value as Record<string, unknown>)) {
    if (!paths.has(key)) continue;
    if (area.without?.includes(key) === true) continue;
    if (area.only !== undefined && !area.only.includes(key)) continue;
    visit(member, [key], key);
  }
  return out;
}

const entities = (collection: string): Entity[] =>
  [...model.entities.values()].filter((entity) => entity.collection === collection);

/**
 * The values that the schema names for a leaf. A member nested in a definition that contains
 * itself, such as the steps of a branch, is found by the end of its path.
 */
function listing(leaf: Leaf): unknown[] | undefined {
  const paths = named(leaf.collection);
  const exact = paths.get(leaf.path);
  if (exact !== undefined) return exact;
  const ends = [...paths.keys()].filter((path) => leaf.path.endsWith(`.${path}`));
  const longest = ends.sort((a, b) => b.length - a.length)[0];
  return longest === undefined ? undefined : paths.get(longest);
}

/** Values to change a leaf to, most likely valid first. */
function replacements(leaf: Leaf, all: readonly Leaf[]): unknown[] {
  const same = all
    .filter((other) => other.path === leaf.path && other.value !== leaf.value)
    .map((other) => other.value);
  const listed = (listing(leaf) ?? []).filter((v) => v !== leaf.value);
  const target = model.entities.get(String(leaf.value));
  const ids =
    target === undefined
      ? []
      : entities(target.collection)
          .map((entity) => entity.id)
          .filter((id) => id !== leaf.value);
  const own =
    typeof leaf.value === 'boolean'
      ? [!leaf.value]
      : typeof leaf.value === 'number'
        ? [leaf.value + 1]
        : [`${leaf.value}-changed`];
  return [...new Set([...listed, ...same, ...own, ...ids]), REMOVED];
}

/** Whether the format keeps a leaf: its value is in the files, or the files change with it. */
async function keeps(format: string, leaf: Leaf, all: readonly Leaf[]): Promise<string | true> {
  const isReference = typeof leaf.value === 'string' && model.entities.has(leaf.value);
  if (typeof leaf.value !== 'boolean' && !isReference) {
    const text = searchable(written(format, model));
    const lines = String(leaf.value)
      .split('\n')
      .map((line) => line.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    if (lines.every((line) => text.includes(line))) return true;
  }
  const before = written(format, model);
  for (const value of replacements(leaf, all)) {
    const result = await changed(leaf.tokens, value);
    if (result === undefined) continue;
    return written(format, result) === before ? 'unchanged when changed' : true;
  }
  // When every value that the schema allows, or every entity it may name, makes the model
  // invalid, the rest of the model determines the value: there is nothing more to keep.
  const exhaustive = isReference || listing(leaf) !== undefined;
  return exhaustive || 'no valid change to try';
}

describe('the areas fixture', () => {
  it.each([...new Set(AREAS.map((area) => area.collection))])('has every member of %s', (name) => {
    const paths = allowed(name);
    const seen = new Set<string>();
    for (const entity of entities(name)) for (const path of present(entity, paths)) seen.add(path);
    const left = new Set(
      AREAS.filter((a) => a.collection === name).flatMap((a) => a.without ?? []),
    );
    const kept = AREAS.filter((a) => a.collection === name).some((a) => a.without === undefined);
    expect(
      lacking(paths, seen).filter(
        (path) => kept || ![...left].some((member) => path === member || path.startsWith(member)),
      ),
    ).toEqual([]);
  });
});

describe.each(AREAS)('$collection in $format', (area) => {
  it('keeps every value', async () => {
    const all = entities(area.collection).flatMap((entity) => leaves(entity, area));
    const lost: string[] = [];
    for (const leaf of all) {
      const kept = await keeps(area.format, leaf, all);
      if (kept !== true)
        lost.push(`${pointer(leaf.tokens)} = ${JSON.stringify(leaf.value)}: ${kept}`);
    }
    expect(lost).toEqual([]);
  });
});
