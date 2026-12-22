// Migration of models to the current version of the specification (spec/compatibility.md).

import { isMap, isNode, isScalar, isSeq, parseDocument, type Document, type YAMLMap } from 'yaml';
import { createDiagnostic, type Diagnostic } from './diagnostics.ts';
import { isPlainObject } from './parse.ts';
import { parsePointer } from './pointer.ts';
import { SPEC_VERSION } from './schema.ts';
import { loadModel, toUri, type LoadOptions, type ModelResult } from './validate.ts';

/**
 * The versions that `migrateModel` migrates from. A minor version only adds, so that a model of an
 * earlier one is read as it is; it is migrated to use what the later one adds.
 */
export const MIGRATES_FROM = ['0.1', '1.0'] as const;

export interface MigrationResult {
  /** The model as it is after the migration, or as it is when it cannot be migrated. */
  model: ModelResult;
  /** The version the root model stated. */
  from?: string;
  /** The new content of each local document that the migration changes, by URI. */
  documents: Map<string, string>;
  /** Remote documents that need changes, which are not made. */
  diagnostics: Diagnostic[];
}

interface Read {
  text: string;
  document: Document;
  json: boolean;
  /** Replacements of the text, made in the order of their places. */
  edits: Edit[];
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

/**
 * Migrates a model of an earlier version to the current one: the documents are read, each version
 * is replaced, and what the earlier version meant otherwise is written out. Nothing is written:
 * the result gives the new content of each local document that changes.
 */
export async function migrateModel(
  entry: string | URL,
  options: LoadOptions = {},
): Promise<MigrationResult> {
  const rootUri = toUri(entry);
  const read = new Map<string, Read>();
  let from: string | undefined;
  const transform = (url: URL, bytes: Uint8Array): Uint8Array => {
    const text = new TextDecoder().decode(bytes);
    const document = parseDocument(text);
    if (url.href === rootUri && isMap(document.contents)) {
      const version = document.contents.get('oecm');
      if (typeof version === 'string') from = version;
    }
    if (!isMigrated(from) || document.errors.length > 0 || !isMap(document.contents)) {
      return bytes;
    }
    const item: Read = { text, document, json: /^\s*[{[]/.test(text), edits: [] };
    setVersions(item, document.contents, from);
    read.set(url.href, item);
    return item.edits.length > 0 ? new TextEncoder().encode(serialize(item)) : bytes;
  };
  const model = await loadModel(entry, { ...options, transform });
  const result: MigrationResult = {
    model,
    ...(from === undefined ? {} : { from }),
    documents: new Map(),
    diagnostics: [],
  };
  if (!isMigrated(from) || !model.valid) return result;

  // In 0.1, an interaction without dataFlow sent its data to the target.
  for (const entity of from === '0.1' ? model.entities.values() : []) {
    if (entity.type !== 'interaction' || !isPlainObject(entity.value)) continue;
    if (entity.value['dataFlow'] !== undefined) continue;
    const origin = model.sourceMap.container(entity.value);
    const item = origin && read.get(origin.document.uri);
    const node = item?.document.getIn(parsePointer(origin!.pointer), true);
    if (!item || !isMap(node)) continue;
    addMember(item, node as YAMLMap, 'dataFlow', 'to-target');
  }
  for (const [uri, item] of read) {
    if (item.edits.length === 0) continue;
    if (uri.startsWith('file:')) {
      result.documents.set(uri, serialize(item));
    } else {
      result.diagnostics.push(
        createDiagnostic(
          'migrate-remote',
          'this document needs changes that are not made to remote content; migrate it where it ' +
            'is kept, then lock it again',
          { uri },
        ),
      );
    }
  }
  return result;
}

function isMigrated(version: string | undefined): version is string {
  return (MIGRATES_FROM as readonly string[]).includes(version ?? '');
}

/**
 * Replaces the version of a model and of the models it nests in its document. A nested model that
 * states another version than the root keeps it, and is reported as the mistake that it is.
 */
function setVersions(item: Read, model: YAMLMap, from: string): void {
  const version = model.get('oecm', true);
  if (isScalar(version) && version.range && version.value === from) {
    const [start, end] = version.range;
    const quote = /^['"]/.test(item.text[start] ?? '') ? item.text[start]! : "'";
    item.edits.push({ start, end, text: `${quote}${SPEC_VERSION}${quote}` });
  }
  const models = model.get('models', true);
  if (isSeq(models)) {
    for (const nested of models.items) if (isMap(nested)) setVersions(item, nested, from);
  }
}

/** Adds a member to a map, as the map is written: on a line of its own, or inside the braces. */
function addMember(item: Read, map: YAMLMap, key: string, value: string): void {
  const text = item.text;
  const member = item.json
    ? `${JSON.stringify(key)}: ${JSON.stringify(value)}`
    : `${key}: ${value}`;
  if (!map.range) return;
  if (map.flow) {
    const close = text.lastIndexOf('}', map.range[1] - 1);
    let last = close;
    while (last > 0 && /\s/.test(text[last - 1]!)) last--;
    const empty = text[last - 1] === '{';
    const separator = empty ? (last < close ? '' : ' ') : text[last - 1] === ',' ? ' ' : ', ';
    item.edits.push({ start: last, end: last, text: `${separator}${member}${empty ? ' ' : ''}` });
    return;
  }
  const first = map.items[0]?.key;
  const lastPair = map.items.at(-1);
  const valueEnd = (isNode(lastPair?.value) ? lastPair.value.range : undefined)?.[1];
  const keyStart = isNode(first) ? first.range?.[0] : undefined;
  if (keyStart === undefined || valueEnd === undefined) return;
  const indent = keyStart - (text.lastIndexOf('\n', keyStart - 1) + 1);
  const lineEnd = text.indexOf('\n', valueEnd);
  const at = lineEnd === -1 ? text.length : lineEnd + 1;
  const prefix = lineEnd === -1 ? '\n' : '';
  item.edits.push({ start: at, end: at, text: `${prefix}${' '.repeat(indent)}${member}\n` });
}

/** The text with the edits made. */
function serialize(item: Read): string {
  let text = item.text;
  for (const edit of [...item.edits].sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  }
  return text;
}
