// DBML: one file for each data store, with its enums, tables, the relations and lineage between
// its tables, table groups for the domains of the tables, and the sticky notes and diagram views of
// its data views; one file for each data snapshot, with the structure it gives; and an architecture
// file with the actors, systems, components and data stores, and the links between them.
// spec/formats/dbml.md has the coverage matrix.

import { MODEL_RECORD_MEMBERS } from '@oecm/core';
import type { Exporter } from './index.ts';
import { compare, list, record, splitId, text, texts, View, type Json } from './view.ts';

const INDENT = '  ';

/** Words that DBML reads as part of its syntax; names that are one of them are quoted. */
const KEYWORDS = new Set([
  'as',
  'checks',
  'dep',
  'enum',
  'false',
  'indexes',
  'metadata',
  'note',
  'null',
  'pk',
  'project',
  'records',
  'ref',
  'table',
  'tablegroup',
  'tablepartial',
  'true',
]);

/** Settings of each kind of element: custom properties cannot have these names. */
const SETTINGS = {
  table: ['note', 'headercolor'],
  column: ['note', 'pk', 'null', 'unique', 'default', 'increment', 'check', 'ref'],
  ref: ['delete', 'update', 'color', 'note', 'inactive'],
  dep: ['note', 'color'],
  group: ['note', 'color'],
  sticky: ['color'],
  element: ['type', 'icon', 'color', 'style', 'note', 'link'],
  archGroup: ['color', 'style', 'note', 'label', 'stacked'],
  link: ['label', 'proto', 'host', 'color', 'style'],
} as const;

const ACTIONS: Record<string, string> = {
  cascade: 'cascade',
  restrict: 'restrict',
  'set-null': 'set null',
  'set-default': 'set default',
  'no-action': 'no action',
};

/** Members that the exporter writes in their own place. */
const STORE_MEMBERS = ['name', 'engine', 'enums'];
const SNAPSHOT_MEMBERS = ['name', 'enums', 'tables'];
/** Members of a table that a snapshot file takes from the model, beside the snapshot's structure. */
const DESCRIBING_MEMBERS = ['description', 'summary', 'domain', 'kind'];
const TABLE_MEMBERS = [
  'name',
  'store',
  'schema',
  'domain',
  'columns',
  'primaryKey',
  'uniqueKeys',
  'indexes',
  'checks',
  'relations',
  'lineage',
  'records',
];
const COLUMN_MEMBERS = [
  'name',
  'type',
  'description',
  'nullable',
  'unique',
  'autoIncrement',
  'default',
  'defaultExpression',
  'checks',
];
const RELATION_MEMBERS = [
  'name',
  'description',
  'columns',
  'table',
  'targetColumns',
  'cardinality',
  'optional',
  'onDelete',
  'onUpdate',
  'enforced',
];
const DERIVATION_MEMBERS = ['name', 'description', 'from'];

/** The entity types that can be elements of an architecture file, and so have a format block. */
const ELEMENT_TYPES = ['actor', 'system', 'component', 'data-store'];

export const dbml: Exporter = {
  id: 'dbml',
  name: 'DBML',
  target: 'DBML, as @dbml/core 13 parses it',
  export(result) {
    const view = new View(result);
    view.checkBlocks('dbml', 'DBML', (type) =>
      ELEMENT_TYPES.includes(type ?? '') ? ['role', 'type'] : [],
    );
    const views = new Map<string, Array<[string, Json]>>();
    for (const [id, item] of view.all('views')) {
      if (item['kind'] !== 'data') continue;
      const store = String(item['scope']);
      views.set(store, [...(views.get(store) ?? []), [id, item]]);
    }
    const byStore = new Map<string, Array<[string, Json]>>();
    for (const [id, table] of view.all('tables')) {
      const store = String(table['store']);
      byStore.set(store, [...(byStore.get(store) ?? []), [id, table]]);
    }
    const files = view.all('dataStores').map(([id, store]) => {
      const tables = (byStore.get(id) ?? []).map(([key, table]) => ({ key, table }));
      const file = {
        id,
        entity: store,
        used: STORE_MEMBERS,
        store: id,
        engine: store['engine'],
        views: views.get(id) ?? [],
      };
      return { path: pathOf(id), content: new DbmlWriter(view, file, tables).write() };
    });
    for (const [id, snapshot] of view.all('dataSnapshots')) {
      const store = String(snapshot['store']);
      const tables = list(snapshot['tables']).map((structure, index) =>
        tableOfStructure(view, id, structure, index),
      );
      const file = {
        id,
        entity: snapshot,
        used: SNAPSHOT_MEMBERS,
        store,
        engine: view.get(store)?.['engine'],
        snapshot: true,
      };
      files.push({ path: pathOf(id), content: new DbmlWriter(view, file, tables).write() });
    }
    const architecture = new ArchitectureWriter(view).write();
    if (architecture !== undefined) {
      const taken = files.some((file) => file.path === 'architecture.dbml');
      files.push({
        path: taken ? '_architecture.dbml' : 'architecture.dbml',
        content: architecture,
      });
    }
    files.sort((a, b) => compare(a.path, b.path));
    return { files, diagnostics: view.diagnostics };
  },
};

function pathOf(id: string): string {
  const { namespace, localId } = splitId(id);
  return namespace === undefined ? `${localId}.dbml` : `${namespace}/${localId}.dbml`;
}

/** What a file writes: a data store, or a data snapshot of one. */
interface FileSource {
  id: string;
  entity: Json;
  /** Members of the entity written in their own place. */
  used: readonly string[];
  store: string;
  engine: unknown;
  snapshot?: boolean;
  /** The data views of the store, whose notes and views a store file writes. */
  views?: Array<[string, Json]>;
}

/** A table that a file writes, by the key that relations name it by. */
export interface TableSource {
  key: string;
  table: Json;
  /** Where its members are in the model, when not in the table entity of the key. */
  entity?: string;
  at?: Array<string | number>;
}

/**
 * A table as a snapshot gives it: the snapshot's structure, with the name, schema and describing
 * members of the model's table. A structure of a table that the model does not have is keyed by
 * the snapshot and its position, which no relation names.
 */
export function tableOfStructure(
  view: View,
  snapshot: string,
  structure: Json,
  index: number,
): TableSource {
  const id = text(structure['table']);
  const model = id === undefined ? {} : (view.get(id) ?? {});
  const table: Json = {};
  for (const member of ['name', 'schema']) {
    const value = structure[member] ?? model[member];
    if (value !== undefined) table[member] = value;
  }
  for (const member of DESCRIBING_MEMBERS) {
    if (model[member] !== undefined) table[member] = model[member];
  }
  for (const [member, value] of Object.entries(structure)) {
    if (member !== 'table') table[member] = value;
  }
  return { key: id ?? `${snapshot}#${index}`, table, entity: snapshot, at: ['tables', index] };
}

interface Edge {
  upstream: string;
  downstream: string;
}

class DbmlWriter {
  readonly #view: View;
  readonly #id: string;
  readonly #store: Json;
  readonly #file: FileSource;
  readonly #tables: Array<[string, Json]>;
  readonly #sources = new Map<string, TableSource>();
  /** How the file names each written table, by identifier. */
  readonly #names = new Map<string, string>();
  /** The written tables by the schema and name that DBML reads. */
  readonly #keys = new Map<string, string>();
  readonly #sections: string[][] = [];
  /** The name of the table group of each grouped domain. */
  readonly #groupNames = new Map<string, string>();

  constructor(view: View, file: FileSource, tables: TableSource[]) {
    this.#view = view;
    this.#id = file.id;
    this.#store = file.entity;
    this.#file = file;
    this.#tables = tables.map((source) => [source.key, source.table]);
    for (const source of tables) this.#sources.set(source.key, source);
  }

  /** Reports a problem at a member of a written table, or of another entity. */
  #report(
    code: 'export-left-out' | 'export-invalid-name',
    message: string,
    id: string,
    at: Array<string | number>,
  ): void {
    const source = this.#sources.get(id);
    if (source?.entity === undefined) {
      if (at.length <= 1) this.#view.report(code, message, id, at[0] as string | undefined);
      else this.#view.reportIn(code, message, id, at);
      return;
    }
    const inner = at.length === 1 && !Object.hasOwn(source.table, at[0]!) ? [] : at;
    this.#view.reportIn(code, message, source.entity, [...source.at!, ...inner]);
  }

  write(): string {
    this.#frontMatter();
    this.#project();
    this.#enums();
    const tables = this.#tables.filter(([id, table]) => this.#claim(id, table));
    for (const [id, table] of tables) this.#table(id, table);
    this.#refs(tables);
    this.#groups(tables);
    this.#deps(tables);
    this.#stickyNotes();
    this.#diagramViews(tables);
    return `${this.#sections.map((lines) => lines.join('\n')).join('\n\n')}\n`;
  }

  // The data store

  /** The members of the store that DBML has no field for, and its properties. */
  #frontMatter(): void {
    const used = new Set([...this.#file.used, ...this.#note(this.#store, new Set()).used]);
    const lines: string[] = [];
    for (const [key, value] of extras(this.#store, used)) {
      const problem = frontMatterProblem(key, value);
      if (problem !== undefined) {
        this.#view.reportIn('export-left-out', problem, this.#id, memberOf(this.#store, key));
        continue;
      }
      lines.push(`${key}: ${frontMatterValue(value)}`);
    }
    if (lines.length > 0) this.#sections.push(['---', ...lines, '---']);
  }

  #project(): void {
    const lines = [`Project ${name(this.#view.name(this.#id))} {`];
    const engine = text(this.#file.engine);
    if (engine !== undefined) lines.push(`${INDENT}database_type: ${quote(engine)}`);
    const note = this.#note(this.#store, new Set()).note;
    if (note !== undefined) lines.push(`${INDENT}Note: ${quote(note)}`);
    this.#sections.push([...lines, '}']);
  }

  #enums(): void {
    const seen = new Set<string>();
    list(this.#store['enums']).forEach((item, index) => {
      const enumName = String(item['name']);
      const schema = text(item['schema']);
      const key = `${schema ?? 'public'}.${enumName}`;
      if (seen.has(key)) {
        const message = `DBML reads enum "${enumName}" as "${key}", which another enum of the data store also is`;
        this.#view.reportIn('export-invalid-name', message, this.#id, ['enums', index, 'name']);
        return;
      }
      seen.add(key);
      const lines = [`enum ${qualified(schema, enumName)} {`];
      for (const value of list(item['values'])) {
        const description = text(value['description']);
        const settings = description === undefined ? '' : ` [note: ${quote(description)}]`;
        lines.push(`${INDENT}${name(String(value['name']))}${settings}`);
      }
      this.#sections.push([...lines, '}']);
    });
  }

  // Tables

  /** Whether the table can be written; records how the file names it. */
  #claim(id: string, table: Json): boolean {
    if (list(table['columns']).length === 0) {
      this.#report('export-left-out', 'DBML needs at least one column in a table', id, []);
      return false;
    }
    const tableName = text(table['name']) ?? splitId(id).localId;
    const schema = text(table['schema']);
    const key = this.#key(id);
    const other = this.#keys.get(key);
    if (other !== undefined) {
      const message = `DBML reads table "${tableName}" as "${key}", which table "${other}" also is`;
      this.#report('export-invalid-name', message, id, ['name']);
      return false;
    }
    this.#keys.set(key, id);
    this.#names.set(id, qualified(schema, tableName));
    return true;
  }

  /** The schema and name that DBML reads for a written table. */
  #key(id: string): string {
    const table = this.#sources.get(id)?.table ?? this.#view.get(id) ?? {};
    return `${text(table['schema']) ?? 'public'}.${text(table['name']) ?? splitId(id).localId}`;
  }

  /**
   * The background of the element styles of the tags or the kind of an entity, as a DBML colour;
   * DBML has no "none" there but for sticky notes.
   */
  #background(id: string, at: Array<string | number>, entity: Json, what: string): string[] {
    const background = text(styleOf(this.#view, 'element', elementTags(entity))['background']);
    if (background === undefined) return [];
    if (background === 'none') {
      const message = `DBML has no background "none" for ${what}; the style is left out`;
      this.#report('export-left-out', message, id, at);
      return [];
    }
    return [`${what === 'a table' ? 'headercolor' : 'color'}: ${background}`];
  }

  #table(id: string, table: Json): void {
    const described = this.#note(table, new Set());
    const used = new Set([...TABLE_MEMBERS, ...described.used]);
    const settings = [
      ...(described.note === undefined ? [] : [`note: ${quote(described.note)}`]),
      ...this.#background(id, [], table, 'a table'),
      ...this.#custom(id, [], table, used, SETTINGS.table),
    ];
    const lines = [`Table ${this.#names.get(id)!}${bracket(settings)} {`];
    const key = record(table['primaryKey']);
    const keyColumns = texts(key?.['columns']);
    const columnKey =
      key !== undefined &&
      keyColumns.length === 1 &&
      Object.keys(key).every((member) => member === 'columns' || member.startsWith('x-'));
    const checks: string[] = [];
    list(table['columns']).forEach((column, index) => {
      const pk = columnKey && column['name'] === keyColumns[0];
      lines.push(INDENT + this.#column(id, index, column, pk, checks));
    });
    const indexes = this.#indexes(id, table, columnKey ? undefined : key);
    if (indexes.length > 0) lines.push('', `${INDENT}indexes {`, ...indexes, `${INDENT}}`);
    list(table['checks']).forEach((check, index) => {
      const line = this.#check(id, ['checks', index], check);
      if (line !== undefined) checks.push(line);
    });
    if (checks.length > 0) lines.push('', `${INDENT}checks {`, ...checks, `${INDENT}}`);
    const records = this.#records(id, table);
    if (records.length > 0) lines.push('', ...records);
    this.#sections.push([...lines, '}']);
  }

  /** A column line; named checks of the column go to `checks`, as DBML names only table checks. */
  #column(id: string, index: number, column: Json, pk: boolean, checks: string[]): string {
    const at = ['columns', index];
    const settings: string[] = [];
    if (pk) settings.push('pk');
    if (column['autoIncrement'] === true) settings.push('increment');
    if (column['nullable'] === false) settings.push('not null');
    if (column['nullable'] === true) settings.push('null');
    if (column['unique'] === true) settings.push('unique');
    if (Object.hasOwn(column, 'default')) settings.push(`default: ${literal(column['default'])}`);
    const expression = text(column['defaultExpression']);
    if (expression !== undefined) {
      const written = this.#expression(id, [...at, 'defaultExpression'], expression);
      if (written !== undefined) settings.push(`default: ${written}`);
    }
    list(column['checks']).forEach((check, position) => {
      const checkAt = [...at, 'checks', position];
      if (text(check['name']) !== undefined) {
        const line = this.#check(id, checkAt, check);
        if (line !== undefined) checks.push(line);
        return;
      }
      const written = this.#expression(id, [...checkAt, 'expression'], String(check['expression']));
      if (written !== undefined) settings.push(`check: ${written}`);
    });
    const description = text(column['description']);
    if (description !== undefined) settings.push(`note: ${quote(description)}`);
    settings.push(...this.#custom(id, at, column, new Set(COLUMN_MEMBERS), SETTINGS.column));
    return `${name(String(column['name']))} ${type(String(column['type']))}${bracket(settings)}`;
  }

  #check(id: string, at: Array<string | number>, check: Json): string | undefined {
    const expression = this.#expression(id, [...at, 'expression'], String(check['expression']));
    if (expression === undefined) return undefined;
    const checkName = text(check['name']);
    return `${INDENT}${INDENT}${expression}${checkName === undefined ? '' : ` [name: ${quote(checkName)}]`}`;
  }

  /** The primary key, when it is not written on its column, the unique keys and the indexes. */
  #indexes(id: string, table: Json, key: Json | undefined): string[] {
    const lines: string[] = [];
    if (key !== undefined) {
      const columns = texts(key['columns']).map(name);
      const settings = ['pk', ...this.#indexSettings(key)];
      lines.push(`${INDENT}${INDENT}(${columns.join(', ')})${bracket(settings)}`);
    }
    // DBML writes a unique constraint as a unique index.
    for (const unique of list(table['uniqueKeys'])) {
      const columns = texts(unique['columns']).map(name);
      const settings = ['unique', ...this.#indexSettings(unique)];
      lines.push(`${INDENT}${INDENT}(${columns.join(', ')})${bracket(settings)}`);
    }
    list(table['indexes']).forEach((index, position) => {
      const items: unknown[] = Array.isArray(index['columns']) ? index['columns'] : [];
      const parts = items.map((part, at) =>
        this.#indexPart(id, ['indexes', position, 'columns', at], part),
      );
      // An index with a part that DBML cannot write is left out; the part is reported.
      if (parts.some((part) => part === undefined)) return;
      const unique = index['unique'] === true ? ['unique'] : [];
      const settings = [...unique, ...this.#indexSettings(index)];
      lines.push(`${INDENT}${INDENT}(${parts.join(', ')})${bracket(settings)}`);
    });
    return lines;
  }

  #indexSettings(index: Json): string[] {
    const settings: string[] = [];
    const indexName = text(index['name']);
    if (indexName !== undefined) settings.push(`name: ${quote(indexName)}`);
    const indexType = text(index['type']);
    // DBML takes any index type as a name, but only btree and hash as a string.
    if (indexType !== undefined) settings.push(`type: ${name(indexType)}`);
    const description = text(index['description']);
    if (description !== undefined) settings.push(`note: ${quote(description)}`);
    return settings;
  }

  #indexPart(id: string, at: Array<string | number>, part: unknown): string | undefined {
    if (typeof part === 'string') return name(part);
    const value = record(part) ?? {};
    const order = text(value['order']);
    const suffix = order === undefined ? '' : ` [${order}]`;
    const column = text(value['column']);
    if (column !== undefined) return `${name(column)}${suffix}`;
    const expression = this.#expression(id, [...at, 'expression'], String(value['expression']));
    return expression === undefined ? undefined : `${expression}${suffix}`;
  }

  /**
   * The rows, with the columns that any row gives; a row that does not give one of them has an
   * empty value there, which DBML reads as null.
   */
  #records(id: string, table: Json): string[] {
    const records = record(table['records']);
    const rows = list(records?.['rows']);
    if (rows.length === 0) return [];
    const columns = list(table['columns'])
      .map((column) => String(column['name']))
      .filter((column) => rows.some((row) => Object.hasOwn(row, column)));
    const example = records?.['example'] === true ? ' [example]' : '';
    const lines = [`${INDENT}records (${columns.map(name).join(', ')})${example} {`];
    rows.forEach((row, index) => {
      const values = columns.map((column) => {
        if (!Object.hasOwn(row, column)) return '';
        const value = row[column];
        const expression = text(record(value)?.['expression']);
        if (expression === undefined) return literal(value);
        const at = ['records', 'rows', index, column, 'expression'];
        return this.#expression(id, at, expression) ?? '';
      });
      // An empty line is no row, so a row of one empty value is written as null.
      const line = values.join(', ').trimEnd();
      lines.push(`${INDENT}${INDENT}${line === '' ? 'null' : line}`);
    });
    return [...lines, `${INDENT}}`];
  }

  // Between tables

  #refs(tables: Array<[string, Json]>): void {
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const [id, table] of tables) {
      list(table['relations']).forEach((relation, index) => {
        const at = ['relations', index];
        const target = String(relation['table']);
        const targetName = this.#names.get(target);
        if (targetName === undefined) {
          this.#report('export-left-out', this.#absent(target), id, at);
          return;
        }
        const columns = texts(relation['columns']);
        const targetColumns =
          relation['targetColumns'] !== undefined
            ? texts(relation['targetColumns'])
            : texts(record(this.#tableOf(target)?.['primaryKey'])?.['columns']);
        const source = endpoint(this.#names.get(id)!, columns);
        const destination = endpoint(targetName, targetColumns);
        const ends = [
          `${this.#key(id)}(${[...columns].sort().join(',')})`,
          `${this.#key(target)}(${[...targetColumns].sort().join(',')})`,
        ].sort();
        const key = JSON.stringify(ends);
        if (seen.has(key)) {
          const message = 'DBML allows one relation between the same columns';
          this.#report('export-left-out', message, id, at);
          return;
        }
        seen.add(key);
        const optional = text(relation['optional']);
        const left = optional === 'both' || optional === 'source' ? '?' : '';
        const right = optional === 'both' || optional === 'target' ? '?' : '';
        let line: string;
        switch (relation['cardinality']) {
          case 'one-to-one':
            // DBML takes the second end of a one-to-one relation as the referring one.
            line = `${destination} ${right}-${left} ${source}`;
            break;
          case 'many-to-many':
            line = `${source} ${left}<>${right} ${destination}`;
            break;
          case 'one-to-many':
            line = `${source} ${left}<${right} ${destination}`;
            break;
          default:
            line = `${source} ${left}>${right} ${destination}`;
        }
        const settings: string[] = [];
        for (const [member, setting] of [
          ['onDelete', 'delete'],
          ['onUpdate', 'update'],
        ] as const) {
          const action = text(relation[member]);
          if (action !== undefined) settings.push(`${setting}: ${ACTIONS[action] ?? action}`);
        }
        // A relation that the database does not enforce is an inactive reference.
        if (relation['enforced'] === false) settings.push('inactive');
        const description = text(relation['description']);
        if (description !== undefined) settings.push(`note: ${quote(description)}`);
        settings.push(...lineColor(this.#view, relation));
        settings.push(...this.#custom(id, at, relation, new Set(RELATION_MEMBERS), SETTINGS.ref));
        const refName = text(relation['name']);
        lines.push(
          `Ref${refName === undefined ? '' : ` ${name(refName)}`}: ${line}${bracket(settings)}`,
        );
      });
    }
    if (lines.length > 0) this.#sections.push(lines);
  }

  /** Table groups: the tables of each domain. */
  #groups(tables: Array<[string, Json]>): void {
    const members = new Map<string, string[]>();
    for (const [id, table] of tables) {
      const domain = text(table['domain']);
      if (domain !== undefined) members.set(domain, [...(members.get(domain) ?? []), id]);
    }
    const seen = new Map<string, string>();
    for (const domain of [...members.keys()].sort(compare)) {
      const entity = this.#view.get(domain) ?? {};
      const groupName = this.#view.name(domain);
      const other = seen.get(groupName);
      if (other !== undefined) {
        const message = `DBML names a table group by the name of its domain, and domain "${other}" also has the name "${groupName}"; the tables are left ungrouped`;
        this.#view.report('export-left-out', message, domain, 'name');
        continue;
      }
      seen.set(groupName, domain);
      this.#groupNames.set(domain, groupName);
      const described = this.#note(entity, new Set());
      const used = new Set(['name', ...described.used]);
      const settings = [
        ...(described.note === undefined ? [] : [`note: ${quote(described.note)}`]),
        ...this.#background(domain, [], entity, 'a table group'),
        ...this.#custom(domain, [], entity, used, SETTINGS.group),
      ];
      const lines = [`TableGroup ${name(groupName)}${bracket(settings)} {`];
      for (const id of members.get(domain)!) lines.push(`${INDENT}${this.#names.get(id)!}`);
      this.#sections.push([...lines, '}']);
    }
  }

  /** Lineage: a Dep block for each derivation, split where DBML needs one level of downstream. */
  #deps(tables: Array<[string, Json]>): void {
    const seen = new Set<string>();
    for (const [id, table] of tables) {
      list(table['lineage']).forEach((derivation, index) => {
        const at = ['lineage', index];
        const levels: Record<'table' | 'column', Edge[]> = { table: [], column: [] };
        let dropped = false;
        list(derivation['from']).forEach((source, position) => {
          const from = String(source['table']);
          const upstreamName = this.#names.get(from);
          if (upstreamName === undefined) {
            this.#report('export-left-out', this.#absent(from), id, [...at, 'from', position]);
            return;
          }
          const upstreams =
            source['sourceColumns'] === undefined
              ? [upstreamName]
              : texts(source['sourceColumns']).map((column) => `${upstreamName}.${name(column)}`);
          const level = source['columns'] === undefined ? 'table' : 'column';
          const own = this.#names.get(id)!;
          const downstreams =
            level === 'table'
              ? [own]
              : texts(source['columns']).map((column) => `${own}.${name(column)}`);
          for (const upstream of upstreams) {
            for (const downstream of downstreams) {
              const key = `${upstream} -> ${downstream}`;
              if (seen.has(key)) {
                dropped = true;
                continue;
              }
              seen.add(key);
              levels[level].push({ upstream, downstream });
            }
          }
        });
        if (dropped) {
          const message =
            'DBML allows one lineage edge between the same ends; edges that an earlier step has are left out';
          this.#report('export-left-out', message, id, at);
        }
        const described = this.#note(derivation, new Set());
        const used = new Set([...DERIVATION_MEMBERS, ...described.used]);
        const settings = [
          ...(described.note === undefined ? [] : [`note: ${quote(described.note)}`]),
          ...lineColor(this.#view, derivation),
          ...this.#custom(id, at, derivation, used, SETTINGS.dep),
        ];
        const depName = text(derivation['name']);
        for (const edges of [levels.table, levels.column]) {
          if (edges.length === 0) continue;
          const lines = [
            `Dep${depName === undefined ? '' : ` ${name(depName)}`}${bracket(settings)} {`,
          ];
          for (const edge of edges) lines.push(`${INDENT}${edge.upstream} -> ${edge.downstream}`);
          this.#sections.push([...lines, '}']);
        }
      });
    }
  }

  // Data views

  /** The notes of the data views of the store, as sticky notes. */
  #stickyNotes(): void {
    for (const [viewId, item] of this.#file.views ?? []) {
      list(item['notes']).forEach((note, index) => {
        const at = ['notes', index];
        const background = text(styleOf(this.#view, 'element', texts(note['tags']))['background']);
        const settings = [
          ...(background === undefined ? [] : [`color: ${background}`]),
          ...this.#custom(viewId, at, note, new Set(['name', 'text']), SETTINGS.sticky),
        ];
        const lines = [`Note ${name(String(note['name']))}${bracket(settings)} {`];
        lines.push(`${INDENT}${quote(String(note['text']))}`);
        this.#sections.push([...lines, '}']);
      });
    }
  }

  /** Each data view of the store, as a diagram view. */
  #diagramViews(tables: Array<[string, Json]>): void {
    const seen = new Map<string, string>();
    const written = new Set(tables.map(([id]) => id));
    for (const [viewId, item] of this.#file.views ?? []) {
      for (const member of Object.keys(item)) {
        if (VIEW_MEMBERS.includes(member) || MODEL_RECORD_MEMBERS.includes(member)) continue;
        const message = `DBML has no place for "${member}" of a diagram view; it is left out`;
        this.#view.report('export-left-out', message, viewId, member);
      }
      const viewName = this.#view.name(viewId);
      const other = seen.get(viewName);
      if (other !== undefined) {
        const message = `DBML names a diagram view by the name of its view, and view "${other}" also has the name "${viewName}"; it is left out`;
        this.#view.report('export-invalid-name', message, viewId, 'name');
        continue;
      }
      seen.set(viewName, viewId);
      const include = record(item['include']);
      const lines = [`DiagramView ${name(viewName)} {`];
      for (const [member, block] of DIAGRAM_CATEGORIES) {
        const value = include === undefined ? true : include[member];
        if (value === undefined) continue;
        if (value === true) {
          lines.push(`${INDENT}${block} { * }`);
          continue;
        }
        const names = texts(value).flatMap((entry, position) => {
          const found = this.#categoryName(member, entry, written);
          if (found === undefined) {
            const message = `the DBML file has no ${CATEGORY_WORDS[member]} "${entry}", so the diagram view leaves it out`;
            this.#view.reportIn('export-left-out', message, viewId, ['include', member, position]);
            return [];
          }
          return [found];
        });
        if (names.length === 0) continue;
        lines.push(`${INDENT}${block} {`, ...names.map((entry) => `${INDENT}${INDENT}${entry}`));
        lines.push(`${INDENT}}`);
      }
      this.#sections.push([...lines, '}']);
    }
  }

  /** How the file names a table, table group, note or schema of a diagram view, if it has it. */
  #categoryName(member: string, entry: string, written: ReadonlySet<string>): string | undefined {
    switch (member) {
      case 'tables':
        return written.has(entry) ? this.#names.get(entry) : undefined;
      case 'domains': {
        const groupName = this.#groupNames.get(entry);
        return groupName === undefined ? undefined : name(groupName);
      }
      case 'notes': {
        const notes = (this.#file.views ?? []).flatMap(([, item]) => list(item['notes']));
        return notes.some((note) => note['name'] === entry) ? name(entry) : undefined;
      }
      default:
        return name(entry);
    }
  }

  /** A table as the file has it: as written, else as the model has it. */
  #tableOf(id: string): Json | undefined {
    return this.#sources.get(id)?.table ?? this.#view.get(id);
  }

  /** Why a table the file needs is not in it. */
  #absent(table: string): string {
    const store = this.#view.get(table)?.['store'];
    if (store !== this.#file.store) {
      return `a DBML file holds one data store, and table "${table}" is in another one`;
    }
    return this.#file.snapshot === true && !this.#sources.has(table)
      ? `the snapshot does not give table "${table}", so the DBML file leaves this out`
      : `the DBML file leaves out table "${table}", so it leaves this out too`;
  }

  // Values

  /** The note of an entity: its description, else its summary; `used` gets the member. */
  #note(entity: Json, used: Set<string>): { note?: string; used: Set<string> } {
    for (const member of ['description', 'summary']) {
      const value = text(entity[member]);
      if (value !== undefined) {
        used.add(member);
        return { note: value, used };
      }
    }
    return { used };
  }

  /** The members without a DBML place, then the entries of "properties", as custom properties. */
  #custom(
    id: string,
    at: Array<string | number>,
    entity: Json,
    used: ReadonlySet<string>,
    settings: readonly string[],
  ): string[] {
    return custom(entity, used, settings, (message, member) =>
      this.#report('export-left-out', message, id, [...at, ...member]),
    );
  }

  /** An expression in backticks; DBML has no way to write a backtick in one. */
  #expression(id: string, at: Array<string | number>, expression: string): string | undefined {
    if (!expression.includes('`')) return `\`${expression}\``;
    const message = 'DBML cannot write an expression with a backtick; it is left out';
    this.#report('export-left-out', message, id, at);
    return undefined;
  }
}

/**
 * The members of an entity without a DBML place, then the entries of "properties", as custom
 * properties; `report` gets those that DBML would read as a setting, or as another property.
 */
function custom(
  entity: Json,
  used: ReadonlySet<string>,
  settings: readonly string[],
  report: (message: string, member: string[]) => void,
): string[] {
  const result: string[] = [];
  const written = new Map<string, string>();
  for (const [key, value] of extras(entity, used)) {
    const property = propertyKey(key);
    const lower = property.toLowerCase();
    const other = written.get(lower);
    if (settings.includes(lower) || other !== undefined) {
      const message = settings.includes(lower)
        ? `DBML reads the property "${property}" as its setting "${lower}"; "${key}" is left out`
        : `"${key}" and "${other}" become the same DBML property "${lower}"; "${key}" is left out`;
      report(message, memberOf(entity, key));
      continue;
    }
    written.set(lower, key);
    result.push(`${property}: ${propertyValue(value)}`);
  }
  return result;
}

// The architecture file

/** The built-in roles of DBML architecture elements. */
const ROLES = [
  'Server',
  'Function',
  'Container',
  'Service',
  'Registry',
  'Database',
  'Cache',
  'Queue',
  'Topic',
  'Storage',
  'Bucket',
  'Warehouse',
  'Search',
  'LoadBalancer',
  'Proxy',
  'VPN',
  'Gateway',
  'Firewall',
  'Router',
  'Secret',
  'DNS',
  'CDN',
  'Internet',
  'User',
  'Browser',
  'Mobile',
  'Team',
  'CLI',
  'Monitoring',
  'Logging',
  'Alerting',
  'Scheduler',
  'Pipeline',
  'Model',
  'Agent',
  'VectorStore',
  'MCP',
  'Connector',
  'Skill',
];
const ROLE_BY_WORD = new Map(ROLES.map((role) => [role.toLowerCase(), role]));

/** Kinds of the model whose role is not the kind written without separators. */
const KIND_ROLES: Record<string, string> = {
  person: 'User',
  role: 'User',
  organisation: 'Team',
  organization: 'Team',
  department: 'Team',
  website: 'Browser',
  'web-app': 'Browser',
  webapp: 'Browser',
  frontend: 'Browser',
  spa: 'Browser',
  'mobile-app': 'Mobile',
  'mcp-server': 'MCP',
  'api-gateway': 'Gateway',
  broker: 'Queue',
  'message-broker': 'Queue',
  'object-storage': 'Bucket',
  'data-warehouse': 'Warehouse',
  'search-engine': 'Search',
  vault: 'Secret',
  'secret-store': 'Secret',
  job: 'Scheduler',
  cron: 'Scheduler',
  'ai-agent': 'Agent',
  llm: 'Model',
  'vector-database': 'VectorStore',
};

/** The role of an element: of its kind, else the default of its type. */
function roleOfKind(kind: string | undefined, fallback: string): string {
  if (kind === undefined) return fallback;
  const word = kind.toLowerCase();
  return KIND_ROLES[word] ?? ROLE_BY_WORD.get(word.replace(/[-_. ]/g, '')) ?? fallback;
}

/** Words that the architecture syntax reads as its own; aliases that are one of them get "_". */
const ARCH_WORDS = new Set([...KEYWORDS, 'link', 'group', ...ROLE_BY_WORD.keys()]);

/** The collections of elements, with the default role of each. */
const ELEMENT_COLLECTIONS: ReadonlyArray<[string, string]> = [
  ['actors', 'User'],
  ['systems', 'Service'],
  ['components', 'Service'],
  ['dataStores', 'Database'],
];

/** What one link writes: the interactions and relationships between the same two ends. */
interface Link {
  from: string;
  to: string;
  forward: boolean;
  backward: boolean;
  items: Array<{ id: string; entity: Json; relationship: boolean }>;
}

class ArchitectureWriter {
  readonly #view: View;
  /** The alias of each element and group, by identifier. */
  readonly #aliases = new Map<string, string>();
  /** The systems that are groups: with components or systems in them. */
  readonly #groups = new Set<string>();
  /** The styles that a report has been given for, so that each gets one. */
  readonly #reported = new Set<string>();

  constructor(view: View) {
    this.#view = view;
  }

  write(): string | undefined {
    const view = this.#view;
    const elements = ELEMENT_COLLECTIONS.flatMap(([collection, role]) =>
      view.all(collection).map(([id, entity]) => ({ id, entity, role })),
    );
    if (elements.every(({ id }) => view.type(id) === 'data-store')) return undefined;
    for (const [, component] of view.all('components')) {
      const system = text(component['system']);
      if (system !== undefined) this.#groups.add(system);
    }
    for (const [, system] of view.all('systems')) {
      const parent = text(system['parent']);
      if (parent !== undefined) this.#groups.add(parent);
    }
    const taken = new Set<string>();
    for (const { id } of elements) {
      let alias = id.replace(/[^A-Za-z0-9_]/g, '_');
      if (/^[0-9]/.test(alias)) alias = `_${alias}`;
      while (ARCH_WORDS.has(alias.toLowerCase()) || taken.has(alias)) alias = `${alias}_`;
      taken.add(alias);
      this.#aliases.set(id, alias);
    }
    const sections: string[][] = [['---', 'diagram_type: arch', '---']];
    const lines: string[] = [];
    for (const { id, entity, role } of elements) {
      if (!this.#groups.has(id)) lines.push(this.#element(id, entity, role));
    }
    sections.push(lines);
    const groups = view.all('systems').filter(([id]) => this.#groups.has(id));
    const written = new Set<string>();
    const writeGroup = (id: string, entity: Json): void => {
      if (written.has(id)) return;
      written.add(id);
      for (const [child, system] of groups) {
        if (system['parent'] === id) writeGroup(child, system);
      }
      sections.push(this.#group(id, entity));
    };
    for (const [id, entity] of groups) writeGroup(id, entity);
    const links = this.#links();
    if (links.length > 0) sections.push(links);
    return `${sections
      .filter((section) => section.length > 0)
      .map((section) => section.join('\n'))
      .join('\n\n')}\n`;
  }

  #element(id: string, entity: Json, fallback: string): string {
    const block = this.#view.block(id, 'dbml');
    const used = new Set(['name']);
    const explicit = text(block['role']);
    let role = roleOfKind(text(entity['kind']), fallback);
    if (explicit !== undefined) {
      const known = ROLE_BY_WORD.get(explicit.toLowerCase());
      if (known === undefined) {
        const message = `DBML has no role "${explicit}"; the element is a ${role}`;
        this.#view.reportIn('export-left-out', message, id, ['formats', 'dbml', 'role']);
      } else role = known;
    }
    const settings: string[] = [];
    const type = text(block['type']);
    if (type !== undefined) settings.push(`type: ${quote(type)}`);
    const style = this.#style('element', elementTags(entity));
    const icon = text(style['icon']);
    if (icon !== undefined) settings.push(`icon: ${quote(icon)}`);
    const color = text(style['color']);
    if (color !== undefined) settings.push(`color: ${color}`);
    settings.push(...this.#dashed(style, 'border'));
    // The file of a data store has its description and other members.
    if (this.#view.type(id) !== 'data-store') {
      if (text(entity['system']) !== undefined) used.add('system');
      if (this.#view.type(id) === 'system' && text(entity['parent']) !== undefined) {
        used.add('parent');
      }
      settings.push(...this.#described(entity, used));
      settings.push(...this.#custom(id, entity, used, SETTINGS.element));
    }
    return `${role} ${this.#named(id)}${bracket(settings)}`;
  }

  #group(id: string, entity: Json): string[] {
    const block = this.#view.block(id, 'dbml');
    for (const member of Object.keys(block)) {
      const message = `a system with components or systems in it is a DBML group, which has no ${member}; it is left out`;
      this.#view.reportIn('export-left-out', message, id, ['formats', 'dbml', member]);
    }
    const used = new Set(['name', 'parent']);
    const style = this.#style('element', elementTags(entity));
    const settings: string[] = [];
    const background = text(style['background']);
    if (background === 'none') {
      this.#once(style, 'background', 'DBML has no background "none" for groups; it is left out');
    } else if (background !== undefined) settings.push(`color: ${background}`);
    settings.push(...this.#dashed(style, 'border'));
    const label = text(style['labelPosition']);
    if (label !== undefined) settings.push(`label: ${label}`);
    if (style['stacked'] === true) settings.push('stacked');
    settings.push(...this.#described(entity, used));
    settings.push(...this.#custom(id, entity, used, SETTINGS.archGroup));
    const lines = [`Group ${this.#named(id)}${bracket(settings)} {`];
    const members = [
      ...this.#view
        .all('components')
        .filter(([, component]) => component['system'] === id)
        .map(([child]) => child),
      ...this.#view
        .all('systems')
        .filter(([, system]) => system['parent'] === id)
        .map(([child]) => child),
    ];
    for (const member of members) lines.push(`${INDENT}${this.#aliases.get(member)!}`);
    return [...lines, '}'];
  }

  /** The name of an element or group, and its alias when the name is not the alias. */
  #named(id: string): string {
    const elementName = this.#view.name(id);
    const alias = this.#aliases.get(id)!;
    return elementName === alias ? alias : `${name(elementName)} as ${alias}`;
  }

  /** A link for each pair of elements that interactions or relationships join. */
  #links(): string[] {
    const links = new Map<string, Link>();
    const add = (id: string, entity: Json, relationship: boolean): void => {
      const from = this.#end(String(entity['source']));
      const to = this.#end(String(entity['target']));
      if (from === undefined || to === undefined) {
        if (relationship) return;
        const message =
          'the DBML architecture file has no element for an end of the interaction; it is left out';
        this.#view.report('export-left-out', message, id);
        return;
      }
      if (from === to) {
        const message = 'a DBML link joins two different elements or groups; it is left out';
        this.#view.report('export-left-out', message, id);
        return;
      }
      const key = [from, to].sort().join(' ');
      const link = links.get(key) ?? { from, to, forward: false, backward: false, items: [] };
      if (!relationship) {
        if (from === link.from) link.forward = true;
        else link.backward = true;
      }
      link.items.push({ id, entity, relationship });
      links.set(key, link);
    };
    for (const [id, entity] of this.#view.all('interactions')) add(id, entity, false);
    for (const [id, entity] of this.#view.all('relationships')) add(id, entity, true);
    return [...links.values()].map((link) => this.#link(link));
  }

  /** The alias of the element or group an end names; an interface is its provider. */
  #end(id: string): string | undefined {
    const target = this.#view.type(id) === 'interface' ? this.#view.get(id)?.['provider'] : id;
    return this.#aliases.get(String(target));
  }

  #link(link: Link): string {
    const op =
      link.forward && link.backward ? '<>' : link.forward ? '>' : link.backward ? '<' : '-';
    const distinct = (values: Array<string | undefined>): string | undefined => {
      const found = [...new Set(values.filter((value) => value !== undefined))];
      return found.length === 0 ? undefined : found.join('; ');
    };
    const label = distinct(
      link.items.map(
        ({ entity, relationship }) =>
          text(entity['name']) ?? (relationship ? text(entity['type']) : text(entity['summary'])),
      ),
    );
    const proto = distinct(link.items.map(({ entity }) => text(entity['protocol'])));
    const host = distinct(link.items.flatMap(({ entity }) => this.#hosts(entity)));
    const settings: string[] = [];
    if (label !== undefined) settings.push(`label: ${quote(label)}`);
    if (proto !== undefined) settings.push(`proto: ${quote(proto)}`);
    if (host !== undefined) settings.push(`host: ${quote(host)}`);
    const style = this.#style(
      'relationship',
      link.items.flatMap(({ entity, relationship }) => [
        ...texts(entity['tags']),
        ...(relationship ? texts([entity['type']]) : []),
      ]),
    );
    const color = text(style['color']);
    if (color !== undefined) settings.push(`color: ${color}`);
    settings.push(...this.#dashed(style, 'line'));
    if (link.items.length === 1) {
      const { id, entity, relationship } = link.items[0]!;
      const used = new Set(['source', 'target', 'protocol']);
      if (text(entity['name']) !== undefined) used.add('name');
      else used.add(relationship ? 'type' : 'summary');
      // The setting "style" of a link is its line, so the style of an interaction is renamed.
      const { style: interactionStyle, ...rest } = entity;
      const written =
        interactionStyle === undefined ? entity : { ...rest, interaction_style: interactionStyle };
      settings.push(...this.#custom(id, written, used, SETTINGS.link));
    } else {
      for (const { id, entity, relationship } of link.items) {
        const used = new Set(['name', 'summary', 'source', 'target', 'protocol', 'type', 'tags']);
        if (!relationship) used.delete('type');
        if (extras(entity, used).length === 0) continue;
        const message =
          'DBML links the same two ends once; the link has the label and protocol of this one, and leaves out its other members';
        this.#view.report('export-left-out', message, id);
      }
    }
    return `Link: ${link.from} ${op} ${link.to}${bracket(settings)}`;
  }

  /** The hosts of the endpoints of the interface that an interaction targets. */
  #hosts(entity: Json): string[] {
    const target = String(entity['target']);
    if (this.#view.type(target) !== 'interface') return [];
    const hosts: string[] = [];
    for (const [, deployment] of this.#view.all('deployments')) {
      for (const endpoint of list(deployment['endpoints'])) {
        const url = text(endpoint['url']);
        // A template of a URL, such as https://{region}.example.com, has no single host.
        if (endpoint['interface'] !== target || url === undefined || url.includes('{')) continue;
        hosts.push(new URL(url).hostname);
      }
    }
    return hosts.sort(compare);
  }

  /** The note of an entity, from its description, else its summary; `used` gets the member. */
  #described(entity: Json, used: Set<string>): string[] {
    for (const member of ['description', 'summary']) {
      const value = text(entity[member]);
      if (value === undefined) continue;
      used.add(member);
      return [`note: ${quote(value)}`];
    }
    return [];
  }

  #custom(id: string, entity: Json, used: ReadonlySet<string>, settings: readonly string[]) {
    return custom(entity, used, settings, (message, member) =>
      this.#view.reportIn('export-left-out', message, id, member),
    );
  }

  /** The merged styles of a target with one of the tags, with the identifier of each member. */
  #style(target: string, tags: readonly string[]): Json {
    const merged: Json = {};
    const owners: Record<string, string> = {};
    for (const [styleId, style] of this.#view.all('styles')) {
      if (style['target'] !== target || !tags.includes(String(style['tag']))) continue;
      Object.assign(merged, style);
      for (const member of Object.keys(style)) owners[member] = styleId;
    }
    Object.defineProperty(merged, OWNERS, { value: owners });
    return merged;
  }

  /** `style: dashed` for a dashed border or line; DBML has no dotted one. */
  #dashed(style: Json, member: 'border' | 'line'): string[] {
    const value = text(style[member]);
    if (value === 'dashed') return ['style: dashed'];
    if (value === 'dotted') {
      this.#once(
        style,
        member,
        `DBML draws a dashed ${member} or a solid one; "dotted" is left out`,
      );
    }
    return [];
  }

  /** Reports a member of a style once, at the style that gives it. */
  #once(style: Json, member: string, message: string): void {
    const owner = (style as Record<symbol, Record<string, string>>)[OWNERS]?.[member];
    if (owner === undefined || this.#reported.has(`${owner} ${member}`)) return;
    this.#reported.add(`${owner} ${member}`);
    this.#view.report('export-left-out', message, owner, member);
  }
}

/** Where the merged style of the architecture file keeps the style of each member. */
const OWNERS = Symbol('owners');

/** Members of a data view that a diagram view writes, or that the store file writes elsewhere. */
const VIEW_MEMBERS = ['name', 'kind', 'scope', 'include', 'notes'];

/** The categories of a diagram view, by the member of "include" that gives each. */
const DIAGRAM_CATEGORIES: ReadonlyArray<[string, string]> = [
  ['tables', 'Tables'],
  ['notes', 'Notes'],
  ['domains', 'TableGroups'],
  ['schemas', 'Schemas'],
];
const CATEGORY_WORDS: Record<string, string> = {
  tables: 'table',
  notes: 'sticky note',
  domains: 'table group for domain',
};

/** The tags of an entity and its kind, which element styles name. */
function elementTags(entity: Json): string[] {
  return [...texts(entity['tags']), ...texts([entity['kind']])];
}

/**
 * The members of the styles of a target with one of the tags, in the order of their identifiers;
 * later styles add to earlier ones.
 */
function styleOf(view: View, target: string, tags: readonly string[]): Json {
  const merged: Json = {};
  for (const [, style] of view.all('styles')) {
    if (style['target'] !== target || !tags.includes(String(style['tag']))) continue;
    Object.assign(merged, style);
  }
  return merged;
}

/** The line colour of the relationship styles of the tags of a relation or derivation. */
function lineColor(view: View, entity: Json): string[] {
  const color = text(styleOf(view, 'relationship', texts(entity['tags']))['color']);
  return color === undefined ? [] : [`color: ${color}`];
}

/** The members without a place of their own, then the entries of "properties", sorted by key. */
function extras(entity: Json, used: ReadonlySet<string>): Array<[string, unknown]> {
  const result = new Map<string, unknown>();
  for (const [key, value] of Object.entries(entity)) {
    if (used.has(key) || key === 'properties' || key === 'formats') continue;
    if (MODEL_RECORD_MEMBERS.includes(key)) continue;
    result.set(key, value);
  }
  for (const [key, value] of Object.entries(record(entity['properties']) ?? {})) {
    result.set(key, value);
  }
  return [...result].sort(([a], [b]) => compare(a, b));
}

/** Where a key of `extras` comes from: a member, or an entry of "properties". */
function memberOf(entity: Json, key: string): string[] {
  return Object.hasOwn(record(entity['properties']) ?? {}, key) ? ['properties', key] : [key];
}

/** A name as DBML writes it: bare when it is a plain identifier, else in double quotes. */
function name(value: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) && !KEYWORDS.has(value.toLowerCase())
    ? value
    : `"${escape(value, '"')}"`;
}

function qualified(schema: string | undefined, value: string): string {
  return schema === undefined ? name(value) : `${name(schema)}.${name(value)}`;
}

/** A column type: bare when DBML reads it unchanged, else in double quotes. */
function type(value: string): string {
  const match =
    /^([A-Za-z_][A-Za-z0-9_]*)(\.[A-Za-z_][A-Za-z0-9_]*)?(\([A-Za-z0-9_,]*\))?(\[\])*$/.exec(value);
  return match && !KEYWORDS.has(match[1]!.toLowerCase()) ? value : `"${escape(value, '"')}"`;
}

function endpoint(table: string, columns: readonly string[]): string {
  return columns.length === 1
    ? `${table}.${name(columns[0]!)}`
    : `${table}.(${columns.map(name).join(', ')})`;
}

/** A single-quoted string, with the escapes that DBML reads. */
function quote(value: string): string {
  return `'${escape(value, "'")}'`;
}

function escape(value: string, quoteMark: string): string {
  let result = '';
  for (const char of value) {
    if (char === '\\') result += '\\\\';
    else if (char === quoteMark) result += `\\${quoteMark}`;
    else if (char === '\n') result += '\\n';
    else if (char === '\r') result += '\\r';
    else if (char === '\t') result += '\\t';
    else if (char < ' ' || char === '\u007f') {
      result += `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
    } else result += char;
  }
  return result;
}

/** A default or record value: a string, number, boolean or null. */
function literal(value: unknown): string {
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return 'null';
}

function bracket(settings: readonly string[]): string {
  return settings.length === 0 ? '' : ` [${settings.join(', ')}]`;
}

/** A key that DBML reads as a custom property: other characters become "_". */
function propertyKey(key: string): string {
  const replaced = key.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[0-9]/.test(replaced) ? `_${replaced}` : replaced;
}

function propertyValue(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return quote(stringOf(value));
}

function stringOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return value.join(', ');
  }
  return JSON.stringify(value);
}

/** Why a front matter entry cannot be written, if it cannot. */
function frontMatterProblem(key: string, value: unknown): string | undefined {
  if (/[:\r\n]/.test(key) || key.trim() !== key || key.startsWith('---')) {
    return `DBML front matter cannot have the key "${key}"; it is left out`;
  }
  if (key.toLowerCase() === 'diagram_type') {
    return 'DBML reads the front matter key "diagram_type" as the kind of the file; it is left out';
  }
  if (/[\r\n]/.test(stringOf(value))) {
    return `DBML front matter values are single lines; "${key}" is left out`;
  }
  return undefined;
}

/** A front matter value; quotes keep surrounding spaces and quotes of the value. */
function frontMatterValue(value: unknown): string {
  const written = stringOf(value);
  return written === '' || written.trim() !== written || /^['"]/.test(written)
    ? `"${written}"`
    : written;
}
