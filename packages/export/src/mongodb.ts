// MongoDB: one script for mongosh, the MongoDB Shell, for each document store of MongoDB and each
// data snapshot of one: its collections, each with a $jsonSchema validator for the structure of
// its documents, their indexes and their documents. spec/formats/mongodb.md has the coverage matrix.

import type { Exporter } from './index.ts';
import { tableOfStructure, type TableSource } from './dbml.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

/** The BSON types that $jsonSchema names with `bsonType`. */
export const BSON_TYPES = new Set([
  'double',
  'string',
  'object',
  'array',
  'binData',
  'objectId',
  'bool',
  'date',
  'null',
  'regex',
  'javascript',
  'int',
  'timestamp',
  'long',
  'decimal',
  'minKey',
  'maxKey',
]);

/** Index types that MongoDB writes as the value of a key, instead of 1 or -1. */
const KEY_TYPES = new Set(['text', '2dsphere', '2d', 'hashed']);

/** Whether a store is one of MongoDB, or of a database that speaks its protocol. */
export function isMongo(store: Json): boolean {
  const engine = text(store['engine']);
  if (engine !== undefined) return /mongo|documentdb/i.test(engine);
  return store['kind'] === 'document';
}

export const mongodb: Exporter = {
  id: 'mongodb',
  name: 'MongoDB',
  target: 'MongoDB 8.0 collections with $jsonSchema validators, for mongosh',
  export(result) {
    const view = new View(result);
    const stores = new Set<string>();
    for (const [id, store] of view.all('dataStores')) {
      if (isMongo(store)) stores.add(id);
      else if (store['kind'] === 'document') {
        const message = `A document store of ${String(store['engine'])} is not one of MongoDB`;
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
        content: new MongoWriter(view, source, byStore.get(id) ?? []).write(),
      });
    }
    for (const [id, snapshot] of view.all('dataSnapshots')) {
      const store = String(snapshot['store']);
      if (!stores.has(store)) continue;
      const tables = list(snapshot['tables']).map((structure, index) =>
        tableOfStructure(view, id, structure, index),
      );
      const source = { id, entity: snapshot, store, enums: snapshot['enums'], snapshot: true };
      files.push({ path: pathOf(id), content: new MongoWriter(view, source, tables).write() });
    }
    files.sort((a, b) => compare(a.path, b.path));
    return { files, diagnostics: view.diagnostics };
  },
};

function pathOf(id: string): string {
  const { namespace, localId } = splitId(id);
  const file = `${localId}.mongodb.js`;
  return namespace === undefined ? file : `${namespace}/${file}`;
}

interface ScriptSource {
  id: string;
  entity: Json;
  store: string;
  enums: unknown;
  snapshot?: boolean;
}

type At = Array<string | number>;

/**
 * JSON, which is JavaScript too, indented for reading; with the line separators that older
 * JavaScript does not take in strings escaped.
 */
function js(value: unknown): string {
  return separators(JSON.stringify(value, null, 2));
}

/** JSON on one line. */
function inline(value: unknown): string {
  return separators(JSON.stringify(value));
}

function separators(json: string): string {
  return json.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

class MongoWriter {
  readonly #view: View;
  readonly #file: ScriptSource;
  readonly #tables: TableSource[];
  readonly #sources = new Map<string, TableSource>();
  readonly #enums = new Map<string, { item: Json; index: number }>();
  readonly #usedEnums = new Set<number>();
  /** The collections written, by database and name. */
  readonly #written = new Map<string, string>();
  readonly #sections: string[][] = [];

  constructor(view: View, file: ScriptSource, tables: TableSource[]) {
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
    for (const source of tables) this.#collection(source);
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
    paragraphs.push('For mongosh, the MongoDB Shell: mongosh <connection string> <this file>.');
    // JavaScript ends a comment at any line terminator.
    this.#sections.push(
      paragraphs
        .join('\n\n')
        .split(/\r\n|[\n\r\u2028\u2029]/)
        .map((line) => (line === '' ? '//' : `// ${line}`)),
    );
  }

  /** Whether the collection can be written; MongoDB has rules for the names of databases and collections. */
  #claim(source: TableSource): boolean {
    const { key, table } = source;
    const name = this.#nameOf(source);
    const problem = collectionProblem(name);
    if (problem !== undefined) {
      this.#report(
        'export-invalid-name',
        `MongoDB cannot name a collection "${name}": ${problem}`,
        key,
        [Object.hasOwn(table, 'name') ? 'name' : 'store'],
      );
      return false;
    }
    const database = text(table['schema']);
    const databaseProblem = database === undefined ? undefined : databaseNameProblem(database);
    if (databaseProblem !== undefined) {
      this.#report(
        'export-invalid-name',
        `MongoDB cannot name a database "${database}": ${databaseProblem}`,
        key,
        ['schema'],
      );
      return false;
    }
    const read = `${database ?? ''}.${name}`;
    const other = this.#written.get(read);
    if (other !== undefined) {
      this.#report(
        'export-invalid-name',
        `Table "${other}" is collection "${name}" of the same database too`,
        key,
        ['name'],
      );
      return false;
    }
    this.#written.set(read, key);
    return true;
  }

  #nameOf(source: TableSource): string {
    return text(source.table['name']) ?? splitId(source.key).localId;
  }

  /** `db`, or the database of the table's schema. */
  #database(table: Json): string {
    const schema = text(table['schema']);
    return schema === undefined ? 'db' : `db.getSiblingDB(${inline(schema)})`;
  }

  #collection(source: TableSource): void {
    const { key, table } = source;
    const name = this.#nameOf(source);
    const kind = text(table['kind']);
    if (kind !== undefined && !['table', 'collection'].includes(kind)) {
      const message = `MongoDB has no ${kind} without its pipeline, which the model does not give; it is written as a collection`;
      this.#report('export-changed', message, key, ['kind']);
    }
    const database = this.#database(table);
    const lines: string[] = [];
    const titled: Json = {};
    const title = text(table['title']);
    if (title !== undefined) titled['title'] = title;
    const description = text(table['description']) ?? text(table['summary']);
    if (description !== undefined) titled['description'] = description;
    // A table without columns does not say what its documents hold: its validator, if it has
    // a title or description, takes any document.
    const schema = Array.isArray(table['columns'])
      ? { bsonType: 'object', ...titled, ...this.#object(key, ['columns'], list(table['columns'])) }
      : Object.keys(titled).length === 0
        ? undefined
        : titled;
    lines.push(
      schema === undefined
        ? `${database}.createCollection(${inline(name)});`
        : `${database}.createCollection(${inline(name)}, ${js({ validator: { $jsonSchema: schema } })});`,
    );
    list(table['checks']).forEach((_, index) => this.#noCheck(key, ['checks', index]));
    const collection = `${database}.getCollection(${inline(name)})`;
    const patterns = new Set<string>();
    for (const index of this.#indexes(key, table)) {
      const pattern = JSON.stringify(index.keys);
      if (patterns.has(pattern)) {
        const message = 'MongoDB has one index for the same keys, and an earlier one has them';
        this.#report('export-left-out', message, key, index.at);
        continue;
      }
      patterns.add(pattern);
      lines.push(
        `${collection}.createIndex(${inline(index.keys)}${index.options === undefined ? '' : `, ${inline(index.options)}`});`,
      );
    }
    this.#sections.push(lines);
  }

  #noCheck(key: string, at: At): void {
    const message =
      'MongoDB checks documents with query operators, not with the expressions of the model';
    this.#report('export-left-out', message, key, [...at, 'expression']);
  }

  /** The `required` and `properties` of a document, or of a value with fields. */
  #object(key: string, at: At, columns: Json[]): Json {
    const required: string[] = [];
    const properties: Json = {};
    columns.forEach((column, index) => {
      const name = String(column['name']);
      if (column['nullable'] === false) required.push(name);
      properties[name] = this.#value(key, [...at, index], column);
      list(column['checks']).forEach((_, position) =>
        this.#noCheck(key, [...at, index, 'checks', position]),
      );
    });
    return { ...(required.length === 0 ? {} : { required }), properties };
  }

  /** The schema of a column, a field or an item. */
  #value(key: string, at: At, value: Json): Json {
    const schema: Json = {};
    const type = String(value['type']);
    const nullable = value['nullable'] === true;
    const found = this.#enums.get(type);
    if (found !== undefined) {
      this.#usedEnums.add(found.index);
      const values = list(found.item['values']).map((entry) => String(entry['name']));
      schema['enum'] = nullable ? [...values, null] : values;
    } else if (BSON_TYPES.has(type)) {
      schema['bsonType'] = nullable && type !== 'null' ? [type, 'null'] : type;
    } else {
      const message = `MongoDB has no type "${type}"; the value can have any type`;
      this.#report('export-left-out', message, key, [...at, 'type']);
    }
    const title = text(value['title']);
    if (title !== undefined) schema['title'] = title;
    const description = text(value['description']);
    if (description !== undefined) schema['description'] = description;
    if (Array.isArray(value['fields']))
      Object.assign(schema, this.#object(key, [...at, 'fields'], list(value['fields'])));
    const items = record(value['items']);
    if (items !== undefined) schema['items'] = this.#value(key, [...at, 'items'], items);
    return schema;
  }

  /** The keys and options of the indexes: unique columns, the primary key, unique keys, indexes. */
  #indexes(key: string, table: Json): Array<{ keys: Json; options?: Json; at: At }> {
    const result: Array<{ keys: Json; options?: Json; at: At }> = [];
    const ascending = (columns: string[]): Json =>
      Object.fromEntries(columns.map((column) => [column, 1]));
    for (const [position, column] of list(table['columns']).entries()) {
      if (column['unique'] === true)
        result.push({
          keys: ascending([String(column['name'])]),
          options: { unique: true },
          at: ['columns', position, 'unique'],
        });
    }
    const primaryKey = record(table['primaryKey']);
    const keyColumns = texts(primaryKey?.['columns']);
    // Every collection has the unique key _id.
    if (primaryKey !== undefined && !(keyColumns.length === 1 && keyColumns[0] === '_id')) {
      const name = text(primaryKey['name']);
      result.push({
        keys: ascending(keyColumns),
        options: { ...(name === undefined ? {} : { name }), unique: true },
        at: ['primaryKey'],
      });
    }
    if (primaryKey?.['type'] !== undefined) {
      this.#report('export-left-out', 'MongoDB has no types of keys', key, ['primaryKey', 'type']);
    }
    list(table['uniqueKeys']).forEach((unique, position) => {
      const name = text(unique['name']);
      result.push({
        keys: ascending(texts(unique['columns'])),
        options: { ...(name === undefined ? {} : { name }), unique: true },
        at: ['uniqueKeys', position],
      });
    });
    list(table['indexes']).forEach((index, position) => {
      const at = ['indexes', position];
      const type = text(index['type']);
      let value: string | undefined;
      if (type !== undefined) {
        if (KEY_TYPES.has(type)) value = type;
        else if (type !== 'btree') {
          this.#report('export-left-out', `MongoDB has no index of type "${type}"`, key, [
            ...at,
            'type',
          ]);
        }
      }
      const keys: Json = {};
      const items: unknown[] = Array.isArray(index['columns']) ? index['columns'] : [];
      for (const [place, part] of items.entries()) {
        const item = typeof part === 'string' ? { column: part } : (record(part) ?? {});
        if (item['column'] === undefined) {
          const message = 'MongoDB indexes fields, not expressions';
          this.#report('export-left-out', message, key, [...at, 'columns', place, 'expression']);
          return;
        }
        keys[String(item['column'])] = value ?? (item['order'] === 'desc' ? -1 : 1);
      }
      const options: Json = {};
      const name = text(index['name']);
      if (name !== undefined) options['name'] = name;
      if (index['unique'] === true) options['unique'] = true;
      result.push({ keys, ...(Object.keys(options).length === 0 ? {} : { options }), at });
    });
    return result;
  }

  /** The documents of the collection's data; example rows are not data that the database holds. */
  #documents(source: TableSource): void {
    const { key, table } = source;
    const records = record(table['records']);
    if (records === undefined || records['example'] === true) return;
    const types = new Map(
      list(table['columns']).map((column) => [String(column['name']), String(column['type'])]),
    );
    const rows = list(records['rows']).map((row, index) => {
      const document: Json = {};
      for (const [name, value] of Object.entries(row)) {
        if (record(value)?.['expression'] !== undefined) {
          const message = 'MongoDB documents hold values, not the expressions of the model';
          this.#report('export-left-out', message, key, [
            'records',
            'rows',
            index,
            name,
            'expression',
          ]);
          continue;
        }
        document[name] = typed(value, types.get(name));
      }
      return document;
    });
    if (rows.length === 0) return;
    const collection = `${this.#database(table)}.getCollection(${inline(this.#nameOf(source))})`;
    // Extended JSON keeps the BSON type of each value, such as a decimal or a date.
    this.#sections.push([
      `${collection}.insertMany(EJSON.deserialize(${js(rows)}, { relaxed: false }));`,
    ]);
  }

  /** MongoDB has no enums of its own: one that no field uses has no place. */
  #unusedEnums(): void {
    list(this.#file.enums).forEach((item, index) => {
      if (this.#usedEnums.has(index)) return;
      const message = `MongoDB has enums only as the values of fields, and no field has enum "${String(item['name'])}"`;
      this.#view.reportIn('export-left-out', message, this.#file.id, ['enums', index]);
    });
  }
}

/**
 * A value of a row in the Extended JSON of its column's BSON type: numbers as the number type,
 * strings of dates as dates and strings of 24 hexadecimal digits as object identifiers. Other
 * values are as JSON reads them.
 */
export function typed(value: unknown, type: string | undefined): unknown {
  if (typeof value === 'number') {
    if (type === 'decimal') return { $numberDecimal: String(value) };
    if (type === 'double') return { $numberDouble: String(value) };
    if (Number.isInteger(value) && type === 'long') return { $numberLong: String(value) };
    if (Number.isInteger(value) && type === 'int') return { $numberInt: String(value) };
  }
  if (typeof value === 'string') {
    if (type === 'decimal' && value.trim() !== '' && !Number.isNaN(Number(value))) {
      return { $numberDecimal: value };
    }
    if (type === 'date' && !Number.isNaN(Date.parse(value))) {
      return { $date: new Date(value).toISOString() };
    }
    if (type === 'objectId' && /^[0-9a-f]{24}$/i.test(value)) return { $oid: value };
  }
  return value;
}

/** Why MongoDB cannot name a collection so, if it cannot. */
function collectionProblem(name: string): string | undefined {
  if (name.includes('$')) return 'it has "$"';
  if (name.includes('\u0000')) return 'it has a NUL character';
  if (name.startsWith('system.')) return 'it starts with "system."';
  if (Buffer.byteLength(name, 'utf8') > 200) return 'it is longer than 200 bytes';
  return undefined;
}

/** Why MongoDB cannot name a database so, if it cannot. */
function databaseNameProblem(name: string): string | undefined {
  if (/[/\\. "$*<>:|?\u0000]/.test(name)) return 'it has one of /\\. "$*<>:|? or NUL';
  if (Buffer.byteLength(name, 'utf8') > 63) return 'it is longer than 63 bytes';
  return undefined;
}
