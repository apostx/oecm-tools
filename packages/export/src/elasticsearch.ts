// Elasticsearch: requests for the Console of Kibana Dev Tools, one file for each search store of
// Elasticsearch or OpenSearch and each data snapshot of one: an index for each table, with the
// mapping of its fields and its texts in `_meta`, and its documents in a bulk request.
// spec/formats/elasticsearch.md has the coverage matrix.

import type { Exporter } from './index.ts';
import { tableOfStructure, type TableSource } from './dbml.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

/** The field types of Elasticsearch 8 that a mapping can give without parameters. */
export const FIELD_TYPES = new Set([
  'binary',
  'boolean',
  'keyword',
  'constant_keyword',
  'wildcard',
  'long',
  'integer',
  'short',
  'byte',
  'double',
  'float',
  'half_float',
  'unsigned_long',
  'date',
  'date_nanos',
  'object',
  'flattened',
  'nested',
  'integer_range',
  'float_range',
  'long_range',
  'double_range',
  'date_range',
  'ip_range',
  'ip',
  'version',
  'histogram',
  'text',
  'match_only_text',
  'completion',
  'search_as_you_type',
  'dense_vector',
  'sparse_vector',
  'rank_feature',
  'rank_features',
  'geo_point',
  'geo_shape',
  'point',
  'shape',
  'percolator',
]);

/** Field types that a mapping cannot give without parameters that the model does not have. */
const PARAMETER_TYPES: Record<string, string> = {
  scaled_float: 'scaling_factor',
  alias: 'path',
  join: 'relations',
  token_count: 'analyzer',
  aggregate_metric_double: 'metrics',
  semantic_text: 'inference_id',
};

/** The metadata fields of a document, which a mapping cannot have as fields. */
const METADATA_FIELDS = new Set([
  '_index',
  '_id',
  '_source',
  '_size',
  '_doc_count',
  '_field_names',
  '_ignored',
  '_routing',
  '_meta',
  '_tier',
  '_data_stream_timestamp',
  '_seq_no',
  '_primary_term',
  '_version',
  '_nested_path',
]);

/** Whether a store is one of Elasticsearch, or of OpenSearch, which takes the same requests. */
export function isElasticsearch(store: Json): boolean {
  const engine = text(store['engine']);
  if (engine !== undefined) return /elasticsearch|opensearch/i.test(engine);
  return store['kind'] === 'search';
}

export const elasticsearch: Exporter = {
  id: 'elasticsearch',
  name: 'Elasticsearch',
  target: 'Elasticsearch 8 index mappings and documents, for the Console of Kibana Dev Tools',
  export(result) {
    const view = new View(result);
    const stores = new Set<string>();
    for (const [id, store] of view.all('dataStores')) {
      if (isElasticsearch(store)) stores.add(id);
      else if (store['kind'] === 'search') {
        const message = `A search store of ${String(store['engine'])} is not one of Elasticsearch`;
        view.report('export-left-out', message, id, 'engine');
      }
    }
    const byStore = new Map<string, TableSource[]>();
    for (const [key, table] of view.all('tables')) {
      const store = String(table['store']);
      byStore.set(store, [...(byStore.get(store) ?? []), { key, table }]);
    }
    const files: Array<{ path: string; content: string }> = [];
    for (const id of stores) {
      const source = { id, entity: view.get(id)!, store: id, enums: view.get(id)!['enums'] };
      files.push({
        path: pathOf(id),
        content: new ConsoleWriter(view, source, byStore.get(id) ?? []).write(),
      });
    }
    for (const [id, snapshot] of view.all('dataSnapshots')) {
      const store = String(snapshot['store']);
      if (!stores.has(store)) continue;
      const tables = list(snapshot['tables']).map((structure, index) =>
        tableOfStructure(view, id, structure, index),
      );
      const source = { id, entity: snapshot, store, enums: snapshot['enums'], snapshot: true };
      files.push({ path: pathOf(id), content: new ConsoleWriter(view, source, tables).write() });
    }
    files.sort((a, b) => compare(a.path, b.path));
    return { files, diagnostics: view.diagnostics };
  },
};

function pathOf(id: string): string {
  const { namespace, localId } = splitId(id);
  const file = `${localId}.elasticsearch.txt`;
  return namespace === undefined ? file : `${namespace}/${file}`;
}

interface FileSource {
  id: string;
  entity: Json;
  store: string;
  enums: unknown;
  snapshot?: boolean;
}

type At = Array<string | number>;

/** What `_meta` of an index holds: the texts that a mapping has no place for. */
interface Meta {
  title?: string;
  description?: string;
  fields: Json;
  enums: Json;
}

/**
 * JSON with the line separators escaped too, and without `\n` inside a request body that the
 * Console could read as its end: JSON.stringify escapes every control character in strings.
 */
function json(value: unknown, indent?: number): string {
  return JSON.stringify(value, null, indent)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

class ConsoleWriter {
  readonly #view: View;
  readonly #file: FileSource;
  readonly #tables: TableSource[];
  readonly #sources = new Map<string, TableSource>();
  readonly #enums = new Map<string, { item: Json; index: number }>();
  readonly #usedEnums = new Set<number>();
  readonly #written = new Map<string, string>();
  readonly #sections: string[][] = [];

  constructor(view: View, file: FileSource, tables: TableSource[]) {
    this.#view = view;
    this.#file = file;
    this.#tables = tables;
    for (const source of tables) this.#sources.set(source.key, source);
    list(file.enums).forEach((item, index) => {
      const enumName = String(item['name']);
      this.#enums.set(enumName, { item, index });
      const schema = text(item['schema']);
      if (schema !== undefined) this.#enums.set(`${schema}.${enumName}`, { item, index });
    });
  }

  write(): string {
    this.#header();
    const tables = this.#tables.filter((source) => this.#claim(source));
    for (const source of tables) this.#index(source);
    for (const source of tables) this.#documents(source);
    this.#unusedEnums();
    return `${this.#sections.map((lines) => lines.join('\n')).join('\n\n')}\n`;
  }

  #report(
    code: 'export-left-out' | 'export-invalid-name' | 'export-changed',
    message: string,
    id: string,
    at: At,
  ): void {
    const source = this.#sources.get(id);
    if (source?.entity === undefined) {
      this.#view.reportIn(code, message, id, at);
      return;
    }
    const inner = at.length === 1 && !Object.hasOwn(source.table, at[0]!) ? [] : at;
    this.#view.reportIn(code, message, source.entity, [...source.at!, ...inner]);
  }

  /** A comment with the name, summary and description of the store or snapshot. */
  #header(): void {
    const entity = this.#file.entity;
    const paragraphs = [this.#view.name(this.#file.id)];
    if (this.#file.snapshot === true) {
      const facts = ['origin', 'environment', 'capturedAt', 'revision']
        .filter((member) => entity[member] !== undefined)
        .map((member) => `${member}: ${String(entity[member])}`);
      paragraphs.push([`A snapshot of ${this.#view.name(this.#file.store)}`, ...facts].join('; '));
    }
    for (const member of ['summary', 'description']) {
      const value = text(entity[member]);
      if (value !== undefined) paragraphs.push(value);
    }
    paragraphs.push(
      'For the Console of Kibana Dev Tools, or of OpenSearch Dashboards: run the requests in order.',
    );
    this.#sections.push(
      paragraphs
        .join('\n\n')
        .split(/\r\n|[\n\r\u2028\u2029]/)
        .map((line) => (line === '' ? '#' : `# ${line}`)),
    );
  }

  #nameOf(source: TableSource): string {
    return text(source.table['name']) ?? splitId(source.key).localId;
  }

  /** Whether the index can be written; Elasticsearch has rules for the names of indexes. */
  #claim(source: TableSource): boolean {
    const { key, table } = source;
    const name = this.#nameOf(source);
    const problem = indexProblem(name);
    if (problem !== undefined) {
      this.#report(
        'export-invalid-name',
        `Elasticsearch cannot name an index "${name}": ${problem}`,
        key,
        [Object.hasOwn(table, 'name') ? 'name' : 'store'],
      );
      return false;
    }
    const other = this.#written.get(name);
    if (other !== undefined) {
      this.#report('export-invalid-name', `Table "${other}" is index "${name}" too`, key, ['name']);
      return false;
    }
    this.#written.set(name, key);
    if (table['schema'] !== undefined) {
      const message = 'Elasticsearch has no schemas of indexes; the index is named without one';
      this.#report('export-changed', message, key, ['schema']);
    }
    return true;
  }

  #index(source: TableSource): void {
    const { key, table } = source;
    const name = this.#nameOf(source);
    const kind = text(table['kind']);
    if (kind !== undefined && !['table', 'collection', 'index'].includes(kind)) {
      const message = `Elasticsearch has no ${kind} without its query, which the model does not give; it is written as an index`;
      this.#report('export-changed', message, key, ['kind']);
    }
    const meta: Meta = { fields: {}, enums: {} };
    const title = text(table['title']);
    if (title !== undefined) meta.title = title;
    const description = text(table['description']) ?? text(table['summary']);
    if (description !== undefined) meta.description = description;
    const properties = this.#properties(key, ['columns'], list(table['columns']), meta, '');
    this.#notHeld(key, table);
    const metaJson: Json = {};
    if (meta.title !== undefined) metaJson['title'] = meta.title;
    if (meta.description !== undefined) metaJson['description'] = meta.description;
    if (Object.keys(meta.fields).length > 0) metaJson['fields'] = meta.fields;
    if (Object.keys(meta.enums).length > 0) metaJson['enums'] = meta.enums;
    const mappings: Json = {};
    if (Object.keys(metaJson).length > 0) mappings['_meta'] = metaJson;
    if (Array.isArray(table['columns'])) mappings['properties'] = properties;
    this.#sections.push([`PUT /${encodeURIComponent(name)}`, json({ mappings }, 2)]);
  }

  /** What Elasticsearch has no place for: keys, constraints, indexes and relations. */
  #notHeld(key: string, table: Json): void {
    const noKeys = 'Elasticsearch has no keys or constraints; every document has its own _id';
    if (table['primaryKey'] !== undefined) {
      const columns = texts(record(table['primaryKey'])?.['columns']);
      const id = columns.length === 1 && columns[0] === '_id';
      if (!id) this.#report('export-left-out', noKeys, key, ['primaryKey']);
    }
    list(table['uniqueKeys']).forEach((_, index) =>
      this.#report('export-left-out', noKeys, key, ['uniqueKeys', index]),
    );
    list(table['checks']).forEach((_, index) =>
      this.#report('export-left-out', noKeys, key, ['checks', index]),
    );
    const indexed = 'Elasticsearch indexes every field, and has no indexes of its own';
    list(table['indexes']).forEach((_, index) =>
      this.#report('export-left-out', indexed, key, ['indexes', index]),
    );
    const related = 'Elasticsearch has no relations between indexes';
    list(table['relations']).forEach((_, index) =>
      this.#report('export-left-out', related, key, ['relations', index]),
    );
  }

  /**
   * The properties of a mapping, from columns or fields. `path` is where `_meta` describes the
   * parent: its dotted path, with `[]` for the items of an array.
   */
  #properties(key: string, at: At, columns: Json[], meta: Meta, path: string): Json {
    const properties: Json = {};
    columns.forEach((column, index) => {
      const name = String(column['name']);
      const where = [...at, index];
      if (path === '' && name === '_id') {
        // The identifier of each document, which is not a field of its mapping.
        this.#describe(column, meta, name);
        this.#columnNotHeld(key, where, column);
        return;
      }
      const problem = fieldProblem(name, path === '');
      if (problem !== undefined) {
        const message = `Elasticsearch cannot name a field "${name}": ${problem}`;
        this.#report('export-invalid-name', message, key, [...where, 'name']);
        return;
      }
      const fieldPath = path === '' ? name : `${path}.${name}`;
      this.#columnNotHeld(key, where, column);
      const mapping = this.#mapping(key, where, column, meta, fieldPath);
      if (mapping !== undefined) properties[name] = mapping;
    });
    return properties;
  }

  /** The title and description of a field, in `_meta` of the index. */
  #describe(value: Json, meta: Meta, fieldPath: string): void {
    const described: Json = {};
    for (const member of ['title', 'description']) {
      const found = text(value[member]);
      if (found !== undefined) described[member] = found;
    }
    if (Object.keys(described).length > 0) {
      meta.fields[fieldPath] = { ...record(meta.fields[fieldPath]), ...described };
    }
  }

  #columnNotHeld(key: string, at: At, column: Json): void {
    const noKeys = 'Elasticsearch has no keys or constraints; every document has its own _id';
    if (column['unique'] === true) this.#report('export-left-out', noKeys, key, [...at, 'unique']);
    if (column['nullable'] === false) {
      const message = 'Elasticsearch has no fields that a document must have';
      this.#report('export-left-out', message, key, [...at, 'nullable']);
    }
    list(column['checks']).forEach((_, index) =>
      this.#report('export-left-out', noKeys, key, [...at, 'checks', index]),
    );
    for (const member of ['default', 'defaultExpression', 'autoIncrement']) {
      if (column[member] !== undefined) {
        const message = 'Elasticsearch stores the documents as they are sent, with no defaults';
        this.#report('export-left-out', message, key, [...at, member]);
      }
    }
  }

  /** The mapping of a column, a field or an item, or nothing when its type has none; `fieldPath` is where `_meta` describes it. */
  #mapping(key: string, at: At, value: Json, meta: Meta, fieldPath: string): Json | undefined {
    this.#describe(value, meta, fieldPath);
    const type = String(value['type']);
    const fields = Array.isArray(value['fields']) ? list(value['fields']) : undefined;
    if (type === 'array') {
      // Any field of Elasticsearch holds one value or an array of them.
      const items = record(value['items']);
      if (items === undefined) {
        const message = 'Elasticsearch has no arrays of their own, and the items have no type';
        this.#report('export-left-out', message, key, at);
        return undefined;
      }
      return this.#mapping(key, [...at, 'items'], items, meta, `${fieldPath}[]`);
    }
    if (value['items'] !== undefined) {
      const message = 'Elasticsearch has items only of arrays';
      this.#report('export-left-out', message, key, [...at, 'items']);
    }
    const found = this.#enums.get(type);
    if (found !== undefined) {
      this.#usedEnums.add(found.index);
      const values = list(found.item['values']).map((entry) => {
        const described: Json = { name: String(entry['name']) };
        const description = text(entry['description']);
        if (description !== undefined) described['description'] = description;
        return described;
      });
      const described: Json = {};
      const description = text(found.item['description']);
      if (description !== undefined) described['description'] = description;
      meta.enums[String(found.item['name'])] = { ...described, values };
      meta.fields[fieldPath] = { ...record(meta.fields[fieldPath]), enum: found.item['name'] };
      return { type: 'keyword' };
    }
    if (fields !== undefined && (type === 'object' || type === 'nested')) {
      const properties = this.#properties(key, [...at, 'fields'], fields, meta, fieldPath);
      return type === 'object' ? { properties } : { type, properties };
    }
    if (fields !== undefined) {
      const message = `Elasticsearch has fields only of objects and nested fields, not of "${type}"`;
      this.#report('export-left-out', message, key, [...at, 'fields']);
    }
    if (FIELD_TYPES.has(type)) return { type };
    const parameter = PARAMETER_TYPES[type];
    const message =
      parameter === undefined
        ? `Elasticsearch has no field type "${type}"; it maps the field from the documents`
        : `Elasticsearch needs the ${parameter} of a field of type "${type}", which the model does not give; it maps the field from the documents`;
    this.#report('export-left-out', message, key, at);
    return undefined;
  }

  /** The documents of the index; example rows are not data that the store holds. */
  #documents(source: TableSource): void {
    const { key, table } = source;
    const records = record(table['records']);
    if (records === undefined || records['example'] === true) return;
    const lines: string[] = [`POST /${encodeURIComponent(this.#nameOf(source))}/_bulk`];
    list(records['rows']).forEach((row, index) => {
      const document: Json = {};
      const action: Json = {};
      for (const [name, value] of Object.entries(row)) {
        if (record(value)?.['expression'] !== undefined) {
          const message = 'Elasticsearch documents hold values, not the expressions of the model';
          this.#report('export-left-out', message, key, [
            'records',
            'rows',
            index,
            name,
            'expression',
          ]);
          continue;
        }
        if (name === '_id') {
          if (value === null) {
            const message = 'A document of Elasticsearch has an _id';
            this.#report('export-left-out', message, key, ['records', 'rows', index, name]);
          } else action['_id'] = String(value);
          continue;
        }
        document[name] = value;
      }
      lines.push(json({ index: action }), json(document));
    });
    if (lines.length > 1) this.#sections.push(lines);
  }

  /** Elasticsearch has no enums: one that no field uses has no place. */
  #unusedEnums(): void {
    list(this.#file.enums).forEach((item, index) => {
      if (this.#usedEnums.has(index)) return;
      const message = `Elasticsearch has enums only as the values of fields, and no field has enum "${String(item['name'])}"`;
      this.#view.reportIn('export-left-out', message, this.#file.id, ['enums', index]);
    });
  }
}

/** Why Elasticsearch cannot name an index so, if it cannot. */
function indexProblem(name: string): string | undefined {
  if (name !== name.toLowerCase()) return 'it has capital letters';
  if (/[\\/*?"<>| ,#:\u0000]/.test(name)) return 'it has one of \\/*?"<>| ,#: or NUL';
  if (/^[-_+]/.test(name)) return 'it starts with "-", "_" or "+"';
  if (name === '.' || name === '..') return 'it is "." or ".."';
  if (name.startsWith('.')) return 'it starts with ".", as hidden and system indexes do';
  if (Buffer.byteLength(name, 'utf8') > 255) return 'it is longer than 255 bytes';
  return undefined;
}

/** Why Elasticsearch cannot name a field so, if it cannot. */
function fieldProblem(name: string, topLevel: boolean): string | undefined {
  if (name.includes('.')) return 'a "." makes it a field of an object';
  if (name.trim() === '') return 'it is blank';
  if (topLevel && METADATA_FIELDS.has(name)) return 'it is a metadata field of each document';
  return undefined;
}
