// JSON Schema 2020-12: one file for each type, with the types it refers to in $defs.
// spec/formats/json-schema.md has the coverage matrix.

import type { ExportFile, Exporter } from './index.ts';
import {
  BLOCK,
  definitionKeys,
  DIALECT,
  fragmentToken,
  ordered,
  put,
  referencedTypes,
  SchemaWriter,
  TYPE_BLOCK_MEMBERS,
  type Report,
} from './schema-writer.ts';
import { compare, splitId, uniqueDiagnostics, View, type Json } from './view.ts';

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
    return { files, diagnostics: uniqueDiagnostics(view.diagnostics) };
  },
};

/** The file of a type: its schema, with the types it refers to, directly or not, in $defs. */
function typeFile(view: View, id: string, report: Report): ExportFile {
  const referenced = referencedTypes(view, (writer) => writer.type(id));
  referenced.delete(id);
  const keys = definitionKeys(view, referenced);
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
