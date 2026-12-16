// DynamoDB: an AWS CloudFormation template for each data store of DynamoDB and each data snapshot
// of one, with a table resource for each table, its keys, secondary indexes and, in its Metadata,
// its attributes and texts; and the items of the tables as requests of BatchWriteItem.
// spec/formats/dynamodb.md has the coverage matrix.

import { stringify } from 'yaml';
import type { Exporter } from './index.ts';
import { tableOfStructure, type TableSource } from './dbml.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

/** The types of DynamoDB attributes, by their descriptor and by the name that the docs give. */
const ATTRIBUTE_TYPES: Record<string, string> = {
  s: 'S',
  string: 'S',
  n: 'N',
  number: 'N',
  b: 'B',
  binary: 'B',
  bool: 'BOOL',
  boolean: 'BOOL',
  null: 'NULL',
  m: 'M',
  map: 'M',
  l: 'L',
  list: 'L',
  ss: 'SS',
  'string set': 'SS',
  ns: 'NS',
  'number set': 'NS',
  bs: 'BS',
  'binary set': 'BS',
};

/** The descriptor of a type of the model, if DynamoDB has the type. */
export function attributeType(type: unknown): string | undefined {
  return typeof type === 'string' ? ATTRIBUTE_TYPES[type.trim().toLowerCase()] : undefined;
}

/** The most items that one BatchWriteItem request takes. */
const BATCH = 25;

export function isDynamoDb(store: Json): boolean {
  return /dynamodb/i.test(text(store['engine']) ?? '');
}

export const dynamodb: Exporter = {
  id: 'dynamodb',
  name: 'DynamoDB',
  target: 'AWS CloudFormation templates of DynamoDB tables, and BatchWriteItem requests',
  export(result) {
    const view = new View(result);
    const stores = new Set<string>();
    for (const [id, store] of view.all('dataStores')) {
      if (isDynamoDb(store)) stores.add(id);
      else if (store['kind'] === 'key-value' && store['engine'] !== undefined) {
        const message = `A key-value store of ${String(store['engine'])} is not one of DynamoDB`;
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
      files.push(...new TemplateWriter(view, source, byStore.get(id) ?? []).write());
    }
    for (const [id, snapshot] of view.all('dataSnapshots')) {
      const store = String(snapshot['store']);
      if (!stores.has(store)) continue;
      const tables = list(snapshot['tables']).map((structure, index) =>
        tableOfStructure(view, id, structure, index),
      );
      const source = { id, entity: snapshot, store, enums: snapshot['enums'], snapshot: true };
      files.push(...new TemplateWriter(view, source, tables).write());
    }
    files.sort((a, b) => compare(a.path, b.path));
    return { files, diagnostics: view.diagnostics };
  },
};

interface FileSource {
  id: string;
  entity: Json;
  store: string;
  enums: unknown;
  snapshot?: boolean;
}

type At = Array<string | number>;

/** The texts of a member that the model gives, in the PascalCase of CloudFormation. */
function described(value: Json, members: string[]): Json {
  const result: Json = {};
  for (const member of members) {
    const found = text(value[member]);
    if (found !== undefined) result[member[0]!.toUpperCase() + member.slice(1)] = found;
  }
  return result;
}

class TemplateWriter {
  readonly #view: View;
  readonly #file: FileSource;
  readonly #tables: TableSource[];
  readonly #sources = new Map<string, TableSource>();
  readonly #enums = new Map<string, { item: Json; index: number }>();
  readonly #usedEnums = new Set<number>();
  readonly #names = new Map<string, string>();
  readonly #logicalIds = new Set<string>();
  /** The items to write, by table name. */
  readonly #items: Array<[string, Json]> = [];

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

  write(): Array<{ path: string; content: string }> {
    const resources: Json = {};
    for (const source of this.#tables) {
      const resource = this.#resource(source);
      if (resource !== undefined) resources[this.#logicalId(source.key)] = resource;
    }
    const template: Json = { AWSTemplateFormatVersion: '2010-09-09' };
    const entity = this.#file.entity;
    // The description of a template is at most 1024 bytes: its Metadata has the texts in full.
    template['Description'] = truncate(this.#view.name(this.#file.id), 1024);
    const metadata: Json = { Name: this.#view.name(this.#file.id) };
    if (this.#file.snapshot === true) {
      metadata['Snapshot'] = {
        Store: this.#view.name(this.#file.store),
        ...Object.fromEntries(
          ['origin', 'environment', 'capturedAt', 'revision']
            .filter((member) => entity[member] !== undefined)
            .map((member) => [member[0]!.toUpperCase() + member.slice(1), String(entity[member])]),
        ),
      };
    }
    Object.assign(metadata, described(entity, ['summary', 'description']));
    const enums = this.#enumMetadata();
    if (enums.length > 0) metadata['Enums'] = enums;
    template['Metadata'] = metadata;
    template['Resources'] = resources;
    const { namespace, localId } = splitId(this.#file.id);
    const base = namespace === undefined ? localId : `${namespace}/${localId}`;
    // YAML 1.1, which cfn-lint and CloudFormation read, quotes strings such as dates and "yes".
    const files = [
      {
        path: `${base}.cloudformation.yaml`,
        content: stringify(template, { lineWidth: 0, version: '1.1' }),
      },
    ];
    const batches: Array<Array<[string, Json]>> = [];
    for (let start = 0; start < this.#items.length; start += BATCH) {
      batches.push(this.#items.slice(start, start + BATCH));
    }
    batches.forEach((batch, index) => {
      const request: Json = {};
      for (const [table, item] of batch) {
        request[table] = [
          ...((request[table] as Json[] | undefined) ?? []),
          { PutRequest: { Item: item } },
        ];
      }
      const suffix = batches.length === 1 ? '' : `.${index + 1}`;
      files.push({
        path: `${base}.items${suffix}.json`,
        content: `${JSON.stringify(request, null, 2)}\n`,
      });
    });
    return files;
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

  /** A logical ID of the template: letters and digits, from the table's identifier. */
  #logicalId(key: string): string {
    const words = key.split(/[^A-Za-z0-9]+/).filter((word) => word !== '');
    const stem = `${words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join('')}Table`;
    let id = stem;
    for (let number = 2; this.#logicalIds.has(id); number++) id = `${stem}${number}`;
    this.#logicalIds.add(id);
    return id;
  }

  #resource(source: TableSource): Json | undefined {
    const { key, table } = source;
    const name = text(table['name']) ?? splitId(key).localId;
    const problem = nameProblem(name);
    if (problem !== undefined) {
      this.#report(
        'export-invalid-name',
        `DynamoDB cannot name a table "${name}": ${problem}`,
        key,
        [Object.hasOwn(table, 'name') ? 'name' : 'store'],
      );
      return undefined;
    }
    const other = this.#names.get(name);
    if (other !== undefined) {
      this.#report('export-invalid-name', `Table "${other}" is table "${name}" too`, key, ['name']);
      return undefined;
    }
    const columns = list(table['columns']);
    const byName = new Map(
      columns.map((column, index) => [String(column['name']), { column, index }]),
    );
    const primaryKey = record(table['primaryKey']);
    const keyColumns = texts(primaryKey?.['columns']);
    if (primaryKey === undefined || keyColumns.length === 0) {
      const message =
        'A table of DynamoDB has a key of one or two attributes, and the model gives none';
      this.#report('export-left-out', message, key, ['primaryKey']);
      return undefined;
    }
    if (keyColumns.length > 2) {
      const message = 'A key of DynamoDB has one or two attributes: a partition key and a sort key';
      this.#report('export-left-out', message, key, ['primaryKey', 'columns']);
      return undefined;
    }
    const definitions = new Map<string, string>();
    const keyTypes = (names: string[], at: (place: number) => At): boolean => {
      for (const [place, attribute] of names.entries()) {
        const columnType = byName.get(attribute)?.column['type'];
        // The values of an enum are strings.
        const type = this.#enums.has(String(columnType)) ? 'S' : attributeType(columnType);
        if (type === undefined || !['S', 'N', 'B'].includes(type)) {
          const message = `The key attribute "${attribute}" needs a type of S, N or B`;
          this.#report('export-left-out', message, key, at(place));
          return false;
        }
        definitions.set(attribute, type);
      }
      return true;
    };
    if (!keyTypes(keyColumns, (place) => ['primaryKey', 'columns', place])) return undefined;
    this.#names.set(name, key);
    const schema = (names: string[]): Json[] =>
      names.map((attribute, index) => ({
        AttributeName: attribute,
        KeyType: index === 0 ? 'HASH' : 'RANGE',
      }));

    const kind = text(table['kind']);
    if (kind !== undefined && kind !== 'table') {
      const message = `DynamoDB has no ${kind}; it is written as a table`;
      this.#report('export-changed', message, key, ['kind']);
    }
    if (table['schema'] !== undefined) {
      const message = 'DynamoDB has no schemas of tables; the table is named without one';
      this.#report('export-changed', message, key, ['schema']);
    }
    for (const member of ['name', 'type']) {
      if (primaryKey[member] !== undefined) {
        const message = `DynamoDB has no ${member} of a key`;
        this.#report('export-left-out', message, key, ['primaryKey', member]);
      }
    }
    this.#notHeld(key, table);

    const metadata: Json = described(table, ['title']);
    const description = text(table['description']) ?? text(table['summary']);
    if (description !== undefined) metadata['Description'] = description;
    const keyDescription = text(primaryKey['description']);
    if (keyDescription !== undefined) metadata['KeyDescription'] = keyDescription;
    if (Array.isArray(table['columns'])) {
      metadata['Attributes'] = columns.map((column, index) =>
        this.#attribute(key, ['columns', index], column, true),
      );
    }

    const globals: Json[] = [];
    const locals: Json[] = [];
    const indexTexts: Json[] = [];
    const indexNames = new Set<string>();
    list(table['indexes']).forEach((index, position) => {
      const at = ['indexes', position];
      const parts: unknown[] = Array.isArray(index['columns']) ? index['columns'] : [];
      const attributes: string[] = [];
      for (const [place, part] of parts.entries()) {
        const item = typeof part === 'string' ? { column: part } : (record(part) ?? {});
        if (item['column'] === undefined) {
          const message = 'DynamoDB indexes attributes, not expressions';
          this.#report('export-left-out', message, key, at);
          return;
        }
        if (item['order'] !== undefined) {
          const message =
            'DynamoDB keeps the items of an index in the order of its sort key, both ways';
          this.#report('export-left-out', message, key, [...at, 'columns', place, 'order']);
        }
        attributes.push(String(item['column']));
      }
      if (attributes.length === 0 || attributes.length > 2) {
        const message = 'An index of DynamoDB has a key of one or two attributes';
        this.#report('export-left-out', message, key, at);
        return;
      }
      // An index that is left out is reported as a whole.
      if (!keyTypes(attributes, () => at)) return;
      const type = text(index['type']);
      const local = type === 'local';
      if (type !== undefined && !['local', 'global'].includes(type)) {
        const message = `DynamoDB has no index of type "${type}"; it is written as a global secondary index`;
        this.#report('export-left-out', message, key, [...at, 'type']);
      }
      if (local && (attributes.length !== 2 || attributes[0] !== keyColumns[0])) {
        const message = 'A local secondary index has the partition key of its table and a sort key';
        this.#report('export-left-out', message, key, at);
        return;
      }
      if (index['unique'] === true) {
        const message = 'DynamoDB has no unique indexes';
        this.#report('export-left-out', message, key, [...at, 'unique']);
      }
      let indexName = text(index['name']) ?? `${attributes.join('-')}-index`;
      if (nameProblem(indexName) !== undefined) {
        const message = `DynamoDB cannot name an index "${indexName}": ${nameProblem(indexName)!}`;
        this.#report('export-invalid-name', message, key, [...at, 'name']);
        return;
      }
      if (indexNames.has(indexName)) {
        const message = `Another index of the table is named "${indexName}"`;
        this.#report('export-invalid-name', message, key, [...at, 'name']);
        return;
      }
      indexNames.add(indexName);
      const written: Json = {
        IndexName: indexName,
        KeySchema: schema(attributes),
        Projection: { ProjectionType: 'ALL' },
      };
      (local ? locals : globals).push(written);
      const indexDescription = text(index['description']);
      if (indexDescription !== undefined) {
        indexTexts.push({ IndexName: indexName, Description: indexDescription });
      }
    });
    if (indexTexts.length > 0) metadata['Indexes'] = indexTexts;

    const properties: Json = {
      TableName: name,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [...definitions].map(([attribute, type]) => ({
        AttributeName: attribute,
        AttributeType: type,
      })),
      KeySchema: schema(keyColumns),
    };
    if (globals.length > 0) properties['GlobalSecondaryIndexes'] = globals;
    if (locals.length > 0) properties['LocalSecondaryIndexes'] = locals;
    this.#rows(source, name, byName, keyColumns);
    return {
      Type: 'AWS::DynamoDB::Table',
      ...(Object.keys(metadata).length === 0 ? {} : { Metadata: metadata }),
      Properties: properties,
    };
  }

  /** What DynamoDB has no place for: constraints, defaults and relations. */
  #notHeld(key: string, table: Json): void {
    const constraints = 'DynamoDB has no constraints other than the key of a table';
    list(table['uniqueKeys']).forEach((_, index) =>
      this.#report('export-left-out', constraints, key, ['uniqueKeys', index]),
    );
    list(table['checks']).forEach((_, index) =>
      this.#report('export-left-out', constraints, key, ['checks', index]),
    );
    list(table['relations']).forEach((_, index) =>
      this.#report('export-left-out', 'DynamoDB has no relations between tables', key, [
        'relations',
        index,
      ]),
    );
  }

  /** An attribute in the Metadata of a table: its name, type and texts, with its fields and items. */
  #attribute(key: string, at: At, value: Json, named: boolean): Json {
    const attribute: Json = {};
    if (named) attribute['AttributeName'] = String(value['name']);
    const type = String(value['type']);
    const found = this.#enums.get(type);
    if (found !== undefined) {
      this.#usedEnums.add(found.index);
      attribute['Enum'] = String(found.item['name']);
    } else {
      const descriptor = attributeType(type);
      if (descriptor !== undefined) attribute['AttributeType'] = descriptor;
      else {
        const message = `DynamoDB has no type "${type}"`;
        this.#report('export-left-out', message, key, [...at, 'type']);
      }
    }
    if (typeof value['nullable'] === 'boolean') attribute['Nullable'] = value['nullable'];
    Object.assign(attribute, described(value, ['title', 'description']));
    if (Array.isArray(value['fields'])) {
      attribute['Fields'] = list(value['fields']).map((field, index) =>
        this.#attribute(key, [...at, 'fields', index], field, true),
      );
    }
    const items = record(value['items']);
    if (items !== undefined)
      attribute['Items'] = this.#attribute(key, [...at, 'items'], items, false);
    if (named) {
      const constraint = 'DynamoDB has no constraints other than the key of a table';
      if (value['unique'] === true)
        this.#report('export-left-out', constraint, key, [...at, 'unique']);
      list(value['checks']).forEach((_, index) =>
        this.#report('export-left-out', constraint, key, [...at, 'checks', index]),
      );
      for (const member of ['default', 'defaultExpression', 'autoIncrement']) {
        if (value[member] !== undefined) {
          const message = 'DynamoDB stores the items as they are written, with no defaults';
          this.#report('export-left-out', message, key, [...at, member]);
        }
      }
    }
    return attribute;
  }

  /** The items of the table, in the JSON of DynamoDB; example rows are not data that it holds. */
  #rows(
    source: TableSource,
    name: string,
    byName: Map<string, { column: Json; index: number }>,
    keyColumns: string[],
  ): void {
    const { key, table } = source;
    const records = record(table['records']);
    if (records === undefined || records['example'] === true) return;
    list(records['rows']).forEach((row, index) => {
      const item: Json = {};
      for (const [attribute, value] of Object.entries(row)) {
        const at = ['records', 'rows', index, attribute];
        if (record(value)?.['expression'] !== undefined) {
          const message = 'DynamoDB items hold values, not the expressions of the model';
          this.#report('export-left-out', message, key, [...at, 'expression']);
          continue;
        }
        const column = byName.get(attribute)?.column;
        const found = column === undefined ? undefined : this.#enums.get(String(column['type']));
        const typed = itemValue(value, found === undefined ? attributeType(column?.['type']) : 'S');
        if (typed === undefined) {
          const message = `The value is not one of type ${String(attributeType(column?.['type']))}`;
          this.#report('export-left-out', message, key, at);
          continue;
        }
        item[attribute] = typed;
      }
      const missing = keyColumns.filter(
        (attribute) =>
          record(item[attribute]) === undefined || record(item[attribute])!['NULL'] !== undefined,
      );
      if (missing.length > 0) {
        const message = `An item of DynamoDB has its key, and the row has no "${missing[0]!}"`;
        this.#report('export-left-out', message, key, ['records', 'rows', index]);
        return;
      }
      this.#items.push([name, item]);
    });
  }

  /** The enums that attributes use, with their texts; DynamoDB has the values as strings. */
  #enumMetadata(): Json[] {
    const result: Json[] = [];
    list(this.#file.enums).forEach((item, index) => {
      if (!this.#usedEnums.has(index)) {
        const message = `DynamoDB has enums only as the values of attributes, and no attribute has enum "${String(item['name'])}"`;
        this.#view.reportIn('export-left-out', message, this.#file.id, ['enums', index]);
        return;
      }
      result.push({
        Name: String(item['name']),
        ...described(item, ['description']),
        Values: list(item['values']).map((entry) => ({
          Name: String(entry['name']),
          ...described(entry, ['description']),
        })),
      });
    });
    return result;
  }
}

/** A value of a row in the JSON of DynamoDB, by the descriptor of its column, if it is one. */
export function itemValue(value: unknown, type: string | undefined): Json | undefined {
  if (value === null) return { NULL: true };
  switch (type) {
    case 'S':
      return typeof value === 'string' ? { S: value } : { S: String(value) };
    case 'N':
      return (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
        ? { N: String(value) }
        : undefined;
    case 'B':
      return typeof value === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(value)
        ? { B: value }
        : undefined;
    case 'BOOL':
      return typeof value === 'boolean' ? { BOOL: value } : undefined;
    case 'NULL':
      return undefined;
    case undefined:
      if (typeof value === 'string') return { S: value };
      if (typeof value === 'number') return { N: String(value) };
      if (typeof value === 'boolean') return { BOOL: value };
      return undefined;
    default:
      // Maps, lists and sets are not values of a row of the model.
      return undefined;
  }
}

function truncate(value: string, bytes: number): string {
  let result = value;
  while (Buffer.byteLength(result, 'utf8') > bytes) result = result.slice(0, -1);
  return result;
}

/** Why DynamoDB cannot name a table or an index so, if it cannot. */
function nameProblem(name: string): string | undefined {
  if (!/^[A-Za-z0-9_.-]+$/.test(name))
    return 'it has other characters than letters, digits, "_", "-" and "."';
  if (name.length < 3) return 'it is shorter than 3 characters';
  if (name.length > 255) return 'it is longer than 255 characters';
  return undefined;
}
