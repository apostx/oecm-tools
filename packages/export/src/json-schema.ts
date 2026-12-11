// JSON Schema 2020-12: one file for each type, with the types it refers to in $defs.
// spec/formats/json-schema.md has the coverage matrix.

import type { Diagnostic } from '@oecm/core';
import type { ExportFile, Exporter } from './index.ts';
import {
  BLOCK,
  DIALECT,
  fragmentToken,
  ordered,
  put,
  SchemaWriter,
  TYPE_BLOCK_MEMBERS,
  type Report,
} from './schema-writer.ts';
import { compare, splitId, View, type Json } from './view.ts';

export const jsonSchema: Exporter = {
  id: 'json-schema',
  name: 'JSON Schema',
  target: 'JSON Schema 2020-12',
  export(result) {
    const view = new View(result);
    view.checkBlocks(BLOCK, 'JSON Schema', (type) => (type === 'type' ? TYPE_BLOCK_MEMBERS : []));
    const report: Report = (code, message, place) =>
      view.reportIn(code, message, place.id, place.tokens);
    const files = view.all('types').map(([id]) => typeFile(view, id, report));
    return { files, diagnostics: unique(view.diagnostics) };
  },
};

/** The file of a type: its schema, with the types it refers to, directly or not, in $defs. */
function typeFile(view: View, id: string, report: Report): ExportFile {
  const keys = definitionKeys(view, referencedTypes(view, id));
  const writer = new SchemaWriter(
    view,
    (target) => (target === id ? '#' : `#/$defs/${fragmentToken(keys.get(target) ?? target)}`),
    report,
  );
  const block = view.block(id, BLOCK);
  const schema: Json = { $schema: DIALECT };
  if (block['id'] !== undefined) schema['$id'] = block['id'];
  if (block['vocabulary'] !== undefined) schema['$vocabulary'] = block['vocabulary'];
  Object.assign(schema, writer.type(id));
  const definitions: Json = {};
  const sorted = [...keys].sort(([, a], [, b]) => compare(a, b));
  for (const [target, key] of sorted) put(definitions, key, writer.type(target));
  const root = ordered(schema);
  if (sorted.length > 0) root['$defs'] = definitions;
  const { namespace, localId } = splitId(id);
  const path = `${namespace === undefined ? '' : `${namespace}/`}${localId}.schema.json`;
  return { path, content: `${JSON.stringify(root, null, 2)}\n` };
}

/** The types that the schema of a type refers to, directly or through others, except itself. */
function referencedTypes(view: View, id: string): string[] {
  const found = new Set<string>();
  const queue = [id];
  const quiet: Report = () => undefined;
  const collect = (target: string): string => {
    if (target !== id && !found.has(target) && view.get(target) !== undefined) {
      found.add(target);
      queue.push(target);
    }
    return '#';
  };
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    new SchemaWriter(view, collect, quiet).type(next);
  }
  return [...found];
}

/**
 * The keys of types in $defs: their contract names, qualified by their packages where types of
 * different packages have the same name.
 */
function definitionKeys(view: View, ids: string[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const id of ids) {
    const name = view.contractName(id);
    byName.set(name, [...(byName.get(name) ?? []), id]);
  }
  const keys = new Map<string, string>();
  for (const [name, targets] of byName) {
    for (const target of targets) {
      const pkg = view.contractPackage(target);
      keys.set(target, targets.length === 1 || pkg === undefined ? name : `${pkg}.${name}`);
    }
  }
  return keys;
}

/** The diagnostics without repeats: a type in the $defs of several files is written each time. */
function unique(diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((diagnostic) => {
    const key = JSON.stringify([diagnostic.code, diagnostic.message, diagnostic.path]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
