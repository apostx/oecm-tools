// DBML: one file for each data store, with its enums, tables, the relations and lineage between
// its tables, and table groups for the domains of the tables; and one file for each data snapshot,
// with the structure it gives. spec/formats/dbml.md has the coverage matrix.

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

export const dbml: Exporter = {
  id: 'dbml',
  name: 'DBML',
  target: 'DBML, as @dbml/core 13 parses it',
  export(result) {
    const view = new View(result);
    const byStore = new Map<string, Array<[string, Json]>>();
    for (const [id, table] of view.all('tables')) {
      const store = String(table['store']);
      byStore.set(store, [...(byStore.get(store) ?? []), [id, table]]);
    }
    const files = view.all('dataStores').map(([id, store]) => {
      const tables = (byStore.get(id) ?? []).map(([key, table]) => ({ key, table }));
      const file = { id, entity: store, used: STORE_MEMBERS, store: id, engine: store['engine'] };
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

  /** The background of the last element style, by identifier, for a tag or the kind of the table. */
  #headerColor(table: Json): string | undefined {
    const tags = [...texts(table['tags']), ...texts([table['kind']])];
    let color: string | undefined;
    for (const [, style] of this.#view.all('styles')) {
      const background = text(style['background']);
      if (style['target'] !== 'element' || background === undefined) continue;
      if (tags.includes(String(style['tag']))) color = background;
    }
    return color;
  }

  #table(id: string, table: Json): void {
    const described = this.#note(table, new Set());
    const used = new Set([...TABLE_MEMBERS, ...described.used]);
    const color = this.#headerColor(table);
    const settings = [
      ...(described.note === undefined ? [] : [`note: ${quote(described.note)}`]),
      ...(color === undefined ? [] : [`headercolor: ${color}`]),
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
      const described = this.#note(entity, new Set());
      const used = new Set(['name', ...described.used]);
      const settings = [
        ...(described.note === undefined ? [] : [`note: ${quote(described.note)}`]),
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
    const result: string[] = [];
    const written = new Map<string, string>();
    for (const [key, value] of extras(entity, used)) {
      const property = propertyKey(key);
      const lower = property.toLowerCase();
      const member = memberOf(entity, key);
      const other = written.get(lower);
      if (settings.includes(lower) || other !== undefined) {
        const message = settings.includes(lower)
          ? `DBML reads the property "${property}" as its setting "${lower}"; "${key}" is left out`
          : `"${key}" and "${other}" become the same DBML property "${lower}"; "${key}" is left out`;
        this.#report('export-left-out', message, id, [...at, ...member]);
        continue;
      }
      written.set(lower, key);
      result.push(`${property}: ${propertyValue(value)}`);
    }
    return result;
  }

  /** An expression in backticks; DBML has no way to write a backtick in one. */
  #expression(id: string, at: Array<string | number>, expression: string): string | undefined {
    if (!expression.includes('`')) return `\`${expression}\``;
    const message = 'DBML cannot write an expression with a backtick; it is left out';
    this.#report('export-left-out', message, id, at);
    return undefined;
  }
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
