/**
 * The members that the schemas of version 1.0 allow in the entities of a collection, as paths such
 * as `columns[].name`, and the members that the entities of a model have, in the same form. A
 * path ending in `*` stands for a member whose definition contains itself, such as the fields of a
 * column; one level of it is enough.
 */
import { loadSchemas, type Entity } from '@oecm/core';

type Schema = Record<string, unknown>;

/** Members that this test leaves to others: format blocks and the knowledge about the data. */
export const KNOWLEDGE = ['citations', 'alternatives', 'reliability', 'coverage', 'formerIds'];
const SKIPPED = new Set(['formats', ...KNOWLEDGE]);

const schemas = loadSchemas();

/** The schema that a reference names, and the file it is in. */
function resolve(reference: string, file: string): [Schema, string, string] {
  const [path = '', fragment = ''] = reference.split('#');
  let target = file;
  if (path !== '') {
    const parts = [...file.split('/').slice(0, -1), ...path.split('/')];
    const out: string[] = [];
    for (const part of parts) {
      if (part === '..') out.pop();
      else if (part !== '.') out.push(part);
    }
    target = out.join('/');
  }
  let node: unknown = schemas[target];
  for (const token of fragment.split('/').slice(1)) node = (node as Schema)[token];
  return [node as Schema, target, `${target}#${fragment}`];
}

/** The values that the schemas allow at a path, where they name them with enum or const. */
const ENUMS = new Map<string, Map<string, unknown[]>>();
let enums: Map<string, unknown[]> = new Map();

function walk(
  node: unknown,
  file: string,
  prefix: string,
  out: Set<string>,
  seen: ReadonlySet<string>,
): void {
  if (node === null || typeof node !== 'object') return;
  const schema = node as Schema;
  const values = Array.isArray(schema['enum'])
    ? (schema['enum'] as unknown[])
    : 'const' in schema
      ? [schema['const']]
      : [];
  if (values.length > 0) enums.set(prefix, [...(enums.get(prefix) ?? []), ...values]);
  if (typeof schema['$ref'] === 'string') {
    const [target, targetFile, key] = resolve(schema['$ref'], file);
    if (seen.has(key)) out.add(`${prefix}*`);
    else walk(target, targetFile, prefix, out, new Set([...seen, key]));
  }
  for (const keyword of ['allOf', 'oneOf', 'anyOf']) {
    for (const part of (schema[keyword] as unknown[] | undefined) ?? []) {
      walk(part, file, prefix, out, seen);
    }
  }
  for (const keyword of ['then', 'else']) walk(schema[keyword], file, prefix, out, seen);
  const properties = (schema['properties'] as Record<string, unknown> | undefined) ?? {};
  for (const [name, member] of Object.entries(properties)) {
    if (SKIPPED.has(name)) continue;
    const path = prefix === '' ? name : `${prefix}.${name}`;
    out.add(path);
    walk(member, file, path, out, seen);
  }
  if (typeof schema['items'] === 'object') walk(schema['items'], file, `${prefix}[]`, out, seen);
  // Extensions, the members that start with "x-", are for other tools.
  const patterns = Object.entries(
    (schema['patternProperties'] as Record<string, unknown> | undefined) ?? {},
  )
    .filter(([pattern]) => !pattern.startsWith('^x-'))
    .map(([, member]) => member);
  if (typeof schema['additionalProperties'] === 'object')
    patterns.push(schema['additionalProperties']);
  for (const member of patterns) {
    out.add(`${prefix}{}`);
    walk(member, file, `${prefix}{}`, out, seen);
  }
}

/** The member paths that the schema allows in an entity of the collection. */
export function allowed(collection: string): Set<string> {
  const model = (schemas['model.schema.json']!['$defs'] as Record<string, Schema>)['model']!;
  const member = (model['properties'] as Record<string, unknown>)[collection];
  const out = new Set<string>();
  enums = new Map();
  walk(member, 'model.schema.json', '', out, new Set());
  ENUMS.set(
    collection,
    new Map([...enums].map(([path, values]) => [path.slice(3), [...new Set(values)]])),
  );
  // The collection is a map of entities: drop its "{}." prefix.
  return new Set([...out].filter((path) => path.startsWith('{}.')).map((path) => path.slice(3)));
}

/** The values that the schema names for each path of an entity of the collection. */
export function named(collection: string): ReadonlyMap<string, unknown[]> {
  if (!ENUMS.has(collection)) allowed(collection);
  return ENUMS.get(collection)!;
}

/** The member paths that an entity has; `known` tells which paths are a map rather than names. */
export function present(entity: Entity, known: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const visit = (value: unknown, prefix: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, `${prefix}[]`);
    } else if (value !== null && typeof value === 'object') {
      const map = known.has(`${prefix}{}`);
      for (const [key, member] of Object.entries(value)) {
        if ((prefix === '' && SKIPPED.has(key)) || (!map && key.startsWith('x-'))) continue;
        const path = map ? `${prefix}{}` : prefix === '' ? key : `${prefix}.${key}`;
        out.add(path);
        visit(member, path);
      }
    }
  };
  visit(entity.value, '');
  return out;
}

/** The allowed paths that none of the present ones covers. */
export function lacking(allowedPaths: ReadonlySet<string>, presentPaths: ReadonlySet<string>) {
  return [...allowedPaths].filter((path) =>
    path.endsWith('*')
      ? ![...presentPaths].some((p) => p.startsWith(path.slice(0, -1)))
      : !presentPaths.has(path),
  );
}
