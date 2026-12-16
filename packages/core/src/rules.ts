// Rules of the modules that the schema cannot state: names that must differ, names that must name
// something, and the ends of relationship types that modules define. spec/modules has the rules.

import { checkContracts } from './contracts.ts';
import { checkFlows } from './flows.ts';
import { checkGlossary } from './glossary.ts';
import { checkViews } from './views.ts';
import { checkKnowledge } from './knowledge.ts';
import type { DiagnosticCode } from './diagnostics.ts';
import { isPlainObject } from './parse.ts';
import { formatPointer, parsePointer } from './pointer.ts';
import type { Entity } from './validate.ts';

export interface RuleContext {
  /** The resolved root model. */
  root: unknown;
  /** Entities by qualified identifier, in document order. */
  entities: ReadonlyMap<string, Entity>;
  /** The entity that the reference at a JSON Pointer names; undefined when it names none. */
  referenced(path: string): Entity | undefined;
  /** The language of the names of an entity: its own, inherited, or English. */
  language(entity: Entity): string;
  report(
    code: DiagnosticCode,
    message: string,
    tokens: readonly string[],
    prefer?: 'key' | 'value',
  ): void;
}

/** The ends of the relationship types that modules define: allowed entity types. */
const RELATIONSHIP_ENDS: Readonly<Record<string, { source: string[]; target: string[] }>> = {
  reads: { source: ['system', 'component'], target: ['data-store', 'table'] },
  writes: { source: ['system', 'component'], target: ['data-store', 'table'] },
};

export function checkRules(context: RuleContext): void {
  const tablesByStore = new Map<string, Entity[]>();
  for (const entity of context.entities.values()) {
    if (entity.type === 'data-store') checkDataStore(context, entity);
    if (entity.type === 'table') {
      if (isPlainObject(entity.value)) checkTable(context, entity.value, parsePointer(entity.path));
      const store = context.referenced(`${entity.path}/store`);
      if (store) {
        const list = tablesByStore.get(store.id) ?? [];
        list.push(entity);
        tablesByStore.set(store.id, list);
      }
    }
    if (entity.type === 'relationship') checkRelationship(context, entity);
    if (entity.type === 'data-snapshot') checkSnapshot(context, entity);
    if (entity.type === 'interaction') checkInteraction(context, entity);
    if (entity.type === 'log-source') checkLogSource(context, entity);
    checkDocumentation(context, entity);
    checkPresence(context, entity.value, parsePointer(entity.path));
  }
  for (const tables of tablesByStore.values()) {
    const named = tables.flatMap((table) => {
      const name = tableName(table);
      return name === undefined ? [] : [{ name, tokens: [...parsePointer(table.path), 'name'] }];
    });
    checkUnique(context, named, (name) => `another table of the data store is named "${name}"`);
  }
  checkContracts(context);
  checkKnowledge(context);
  checkGlossary(context);
  checkFlows(context);
  checkViews(context);
}

/** The places in documents that are named one way only. */
const LOCATORS: ReadonlyArray<readonly string[]> = [
  ['operationId'],
  ['method', 'path'],
  ['channel', 'message'],
  ['pointer'],
];

function checkDocumentation(context: RuleContext, entity: Entity): void {
  if (!isPlainObject(entity.value)) return;
  each(entity.value['documentation'], (locator, at) => {
    const given = LOCATORS.filter((members) => members.some((member) => member in locator));
    if (given.length < 2) return;
    context.report(
      'invalid-value',
      `name the place in the document one way: ${given.map((members) => members.map((member) => `"${member}"`).join(' with ')).join(' or ')}`,
      [...parsePointer(entity.path), 'documentation', at],
    );
  });
}

/** An interaction answers another one, and reads and writes columns of the tables it names. */
function checkInteraction(context: RuleContext, interaction: Entity): void {
  if (!isPlainObject(interaction.value)) return;
  const base = parsePointer(interaction.path);
  if (context.referenced(`${interaction.path}/correlatesWith`)?.id === interaction.id) {
    context.report('invalid-value', 'an interaction does not answer itself', [
      ...base,
      'correlatesWith',
    ]);
  }
  each(interaction.value['dataAccess'], (access, at) => {
    const table = context.referenced(`${interaction.path}/dataAccess/${at}/table`);
    const columns = table && isPlainObject(table.value) ? columnNames(table.value) : undefined;
    if (!table || columns === undefined || !Array.isArray(access['columns'])) return;
    access['columns'].forEach((name, index) => {
      if (typeof name !== 'string' || columns.has(name)) return;
      context.report('unknown-name', `table "${table.id}" has no column "${name}"`, [
        ...base,
        'dataAccess',
        at,
        'columns',
        String(index),
      ]);
    });
  });
}

/** When writers share a log source, each gives the value of the field that tells them apart. */
function checkLogSource(context: RuleContext, source: Entity): void {
  if (!isPlainObject(source.value) || source.value['field'] === undefined) return;
  const field = String(source.value['field']);
  each(source.value['writers'], (writer, at) => {
    if (writer['value'] !== undefined) return;
    context.report(
      'missing-member',
      `the log source tells its writers apart by "${field}", so each writer gives its "value"`,
      [...parsePointer(source.path), 'writers', at],
      'key',
    );
  });
}

/** Something is present only in some environments, or in all but some: not both. */
function checkPresence(context: RuleContext, value: unknown, tokens: readonly string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => checkPresence(context, item, [...tokens, String(index)]));
    return;
  }
  if (!isPlainObject(value)) return;
  if (value['environments'] !== undefined && value['exceptEnvironments'] !== undefined) {
    context.report(
      'invalid-value',
      'give "environments" or "exceptEnvironments", not both',
      [...tokens, 'exceptEnvironments'],
      'key',
    );
  }
  for (const [key, child] of Object.entries(value)) {
    if (key !== 'formats' && key !== 'properties') checkPresence(context, child, [...tokens, key]);
  }
}

function checkDataStore(context: RuleContext, store: Entity): void {
  if (!isPlainObject(store.value) || !Array.isArray(store.value['enums'])) return;
  const tokens = [...parsePointer(store.path), 'enums'];
  const named: Named[] = [];
  store.value['enums'].forEach((item, index) => {
    if (!isPlainObject(item)) return;
    const name = qualifiedName(item['schema'], item['name']);
    if (name !== undefined) named.push({ name, tokens: [...tokens, String(index), 'name'] });
    if (!Array.isArray(item['values'])) return;
    const values = item['values'].flatMap((value, valueIndex) =>
      isPlainObject(value) && typeof value['name'] === 'string'
        ? [
            {
              name: value['name'],
              tokens: [...tokens, String(index), 'values', String(valueIndex), 'name'],
            },
          ]
        : [],
    );
    checkUnique(context, values, (name) => `another value of the enum is named "${name}"`);
  });
  checkUnique(context, named, (name) => `another enum of the data store is named "${name}"`);
}

/**
 * Checks the names in the structure of a table: of a table entity, or of a table in a snapshot.
 * `structureOf` gives the structure to check the columns of a related table against.
 */
function checkTable(
  context: RuleContext,
  value: Record<string, unknown>,
  base: string[],
  structureOf: (table: Entity) => unknown = (table) => table.value,
): void {
  const columns = columnNames(value);
  const paths = fieldPaths(value);
  checkFieldNames(context, value['columns'], [...base, 'columns'], 'column of the table');
  const own = 'the table';
  /** Reports a column name that `has` lacks; `has` is undefined when the columns are unknown. */
  const known = (
    name: unknown,
    tokens: string[],
    where: string,
    has: Set<string> | undefined,
  ): void => {
    if (typeof name === 'string' && has !== undefined && !has.has(name)) {
      context.report('unknown-name', `${where} has no column "${name}"`, tokens);
    }
  };
  const allKnown = (
    names: unknown,
    tokens: string[],
    where: string,
    has: Set<string> | undefined,
  ): void => {
    if (!Array.isArray(names)) return;
    names.forEach((name, index) => known(name, [...tokens, String(index)], where, has));
  };
  const primaryKey = value['primaryKey'];
  if (isPlainObject(primaryKey))
    allKnown(primaryKey['columns'], [...base, 'primaryKey', 'columns'], own, columns);
  each(value['uniqueKeys'], (key, at) =>
    allKnown(key['columns'], [...base, 'uniqueKeys', at, 'columns'], own, columns),
  );
  each(value['indexes'], (index, at) => {
    if (!Array.isArray(index['columns'])) return;
    index['columns'].forEach((part, position) => {
      const tokens = [...base, 'indexes', at, 'columns', String(position)];
      if (typeof part === 'string') known(part, tokens, own, paths);
      else if (isPlainObject(part)) known(part['column'], [...tokens, 'column'], own, paths);
    });
  });
  each(value['relations'], (relation, at) => {
    const tokens = [...base, 'relations', at];
    allKnown(relation['columns'], [...tokens, 'columns'], own, columns);
    const target = context.referenced(formatPointer([...tokens, 'table']));
    const structure = target ? structureOf(target) : undefined;
    if (!target || !isPlainObject(structure)) return;
    const targetColumns = columnNames(structure);
    const where = `table "${target.id}"`;
    allKnown(relation['targetColumns'], [...tokens, 'targetColumns'], where, targetColumns);
    const count = Array.isArray(relation['columns']) ? relation['columns'].length : undefined;
    if (Array.isArray(relation['targetColumns'])) {
      if (count !== undefined && relation['targetColumns'].length !== count) {
        context.report(
          'invalid-value',
          `"targetColumns" names ${columnCount(relation['targetColumns'].length)} and "columns" ${columnCount(count)}; they pair up`,
          [...tokens, 'targetColumns'],
        );
      }
      return;
    }
    const key = structure['primaryKey'];
    const keyColumns =
      isPlainObject(key) && Array.isArray(key['columns']) ? key['columns'] : undefined;
    if (keyColumns === undefined) {
      context.report(
        'missing-member',
        `${where} has no primary key, so the relation needs "targetColumns"`,
        tokens,
        'key',
      );
    } else if (count !== undefined && keyColumns.length !== count) {
      context.report(
        'invalid-value',
        `"columns" names ${columnCount(count)} and the primary key of ${where} ${columnCount(keyColumns.length)}; they pair up`,
        [...tokens, 'columns'],
      );
    }
  });
  each(value['lineage'], (derivation, at) => {
    each(derivation['from'], (source, position) => {
      const tokens = [...base, 'lineage', at, 'from', position];
      allKnown(source['columns'], [...tokens, 'columns'], own, columns);
      const from = context.referenced(formatPointer([...tokens, 'table']));
      if (!from || !isPlainObject(from.value)) return;
      const where = `table "${from.id}"`;
      allKnown(
        source['sourceColumns'],
        [...tokens, 'sourceColumns'],
        where,
        columnNames(from.value),
      );
    });
  });
  const records = value['records'];
  if (isPlainObject(records)) {
    each(records['rows'], (row, at) => {
      for (const key of Object.keys(row)) {
        if (columns === undefined || columns.has(key)) continue;
        const tokens = [...base, 'records', 'rows', at, key];
        context.report('unknown-name', `the table has no column "${key}"`, tokens, 'key');
      }
    });
  }
}

/**
 * A snapshot describes tables of its own data store, each once, and its structures follow the rules
 * of tables; relations are checked against the structure the snapshot gives, if any.
 */
function checkSnapshot(context: RuleContext, snapshot: Entity): void {
  if (!isPlainObject(snapshot.value) || !Array.isArray(snapshot.value['tables'])) return;
  const base = [...parsePointer(snapshot.path), 'tables'];
  const store = context.referenced(`${snapshot.path}/store`);
  const structures = new Map<string, Record<string, unknown>>();
  const named: Named[] = [];
  each(snapshot.value['tables'], (structure, at) => {
    const tokens = [...base, at];
    const table = context.referenced(formatPointer([...tokens, 'table']));
    if (table) {
      const owner = context.referenced(`${table.path}/store`);
      if (store && owner && owner.id !== store.id) {
        context.report(
          'invalid-value',
          `table "${table.id}" is in data store "${owner.id}", not in "${store.id}"`,
          [...tokens, 'table'],
        );
      }
      if (!structures.has(table.id)) structures.set(table.id, structure);
    }
    const name = structureName(structure, table);
    if (name !== undefined) named.push({ name, tokens: [...tokens, table ? 'table' : 'name'] });
  });
  checkUnique(context, named, (name) => `the snapshot describes table "${name}" already`);
  each(snapshot.value['tables'], (structure, at) => {
    checkTable(
      context,
      structure,
      [...base, at],
      (table) => structures.get(table.id) ?? table.value,
    );
  });
}

/** The name of a table in a snapshot: its own, or else that of the table it describes. */
function structureName(
  structure: Record<string, unknown>,
  table: Entity | undefined,
): string | undefined {
  if (structure['name'] !== undefined) return qualifiedName(structure['schema'], structure['name']);
  return table ? tableName(table) : undefined;
}

function checkRelationship(context: RuleContext, relationship: Entity): void {
  if (!isPlainObject(relationship.value)) return;
  const type = relationship.value['type'];
  const ends = typeof type === 'string' ? RELATIONSHIP_ENDS[type] : undefined;
  if (!ends) return;
  for (const end of ['source', 'target'] as const) {
    const entity = context.referenced(`${relationship.path}/${end}`);
    if (!entity || ends[end].includes(entity.type)) continue;
    context.report(
      'wrong-reference-type',
      `"${String(relationship.value[end])}" names ${article(entity.type)}; "${end}" of a ` +
        `"${type}" relationship must name ${ends[end].map(article).join(' or ')}`,
      [...parsePointer(relationship.path), end],
    );
  }
}

interface Named {
  name: string;
  tokens: string[];
}

/** Reports each name that an earlier item already has. */
function checkUnique(
  context: RuleContext,
  items: readonly Named[],
  message: (name: string) => string,
): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.name)) context.report('duplicate-name', message(item.name), item.tokens);
    seen.add(item.name);
  }
}

/** Calls `visit` with each object of a list and its index. */
function each(value: unknown, visit: (item: Record<string, unknown>, index: string) => void): void {
  if (!Array.isArray(value)) return;
  value.forEach((item, index) => {
    if (isPlainObject(item)) visit(item, String(index));
  });
}

/** Reports names that another column, or another field of the same value, has already. */
function checkFieldNames(
  context: RuleContext,
  columns: unknown,
  tokens: string[],
  what: string,
): void {
  if (!Array.isArray(columns)) return;
  const named: Named[] = [];
  columns.forEach((column, index) => {
    if (!isPlainObject(column)) return;
    const at = [...tokens, String(index)];
    if (typeof column['name'] === 'string')
      named.push({ name: column['name'], tokens: [...at, 'name'] });
    checkNested(context, column, at);
  });
  checkUnique(context, named, (name) => `another ${what} is named "${name}"`);
}

/** Checks the fields of a column or item, and those of its items, at any depth. */
function checkNested(context: RuleContext, value: Record<string, unknown>, tokens: string[]): void {
  checkFieldNames(context, value['fields'], [...tokens, 'fields'], 'field of the value');
  if (isPlainObject(value['items'])) checkNested(context, value['items'], [...tokens, 'items']);
}

/**
 * The names of the columns of a table, and the paths of their fields at any depth, such as
 * `address.city`, through items too; undefined when the table does not list its columns.
 */
function fieldPaths(table: Record<string, unknown>): Set<string> | undefined {
  if (!Array.isArray(table['columns'])) return undefined;
  const paths = new Set<string>();
  const add = (columns: unknown, prefix: string): void =>
    each(columns, (column) => {
      if (typeof column['name'] !== 'string') return;
      const path = prefix + column['name'];
      paths.add(path);
      let value: unknown = column;
      while (isPlainObject(value)) {
        add(value['fields'], `${path}.`);
        value = value['items'];
      }
    });
  add(table['columns'], '');
  return paths;
}

/** The names of the columns of a table; undefined when it does not list them, so they are unknown. */
function columnNames(table: Record<string, unknown>): Set<string> | undefined {
  if (!Array.isArray(table['columns'])) return undefined;
  const names = new Set<string>();
  each(table['columns'], (column) => {
    if (typeof column['name'] === 'string') names.add(column['name']);
  });
  return names;
}

/** The name of a table in its database: its schema and name, or its local identifier. */
function tableName(table: Entity): string | undefined {
  if (!isPlainObject(table.value)) return undefined;
  const name = table.value['name'];
  return qualifiedName(table.value['schema'], typeof name === 'string' ? name : table.localId);
}

function qualifiedName(schema: unknown, name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  return typeof schema === 'string' ? `${schema}.${name}` : name;
}

function columnCount(count: number): string {
  return count === 1 ? '1 column' : `${count} columns`;
}

function article(noun: string): string {
  return /^[aeiou]/.test(noun) ? `an ${noun}` : `a ${noun}`;
}
