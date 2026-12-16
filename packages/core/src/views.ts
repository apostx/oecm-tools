// Rules of the views module that the schema cannot state (spec/modules/views.md).

import { isPlainObject } from './parse.ts';
import { parsePointer } from './pointer.ts';
import type { RuleContext } from './rules.ts';
import type { Entity } from './validate.ts';

const STATIC = ['include', 'exclude', 'layout', 'positions', 'vertices', 'animation'];

/** The members of each kind of view that depend on the kind, the required ones first. */
const KIND_MEMBERS: Readonly<Record<string, { required: string[]; optional: string[] }>> = {
  landscape: { required: [], optional: STATIC },
  context: { required: ['scope'], optional: STATIC },
  container: { required: ['scope'], optional: STATIC },
  component: { required: ['scope'], optional: STATIC },
  deployment: { required: ['environment'], optional: ['scope', ...STATIC] },
  dynamic: { required: ['flow'], optional: ['scope', 'layout', 'positions', 'vertices'] },
  filtered: { required: ['base', 'filter'], optional: [] },
  data: { required: ['scope'], optional: ['include', 'notes'] },
};

/** The members of `include` of data views; the other kinds have the others. */
const DATA_INCLUDE = ['tables', 'domains', 'schemas', 'notes'];
const KIND_DEPENDENT = [
  ...new Set(
    Object.values(KIND_MEMBERS).flatMap(({ required, optional }) => [...required, ...optional]),
  ),
];

/** The entity type that the scope of each kind of view names. */
const SCOPE_TYPES: Readonly<Record<string, string>> = {
  context: 'system',
  container: 'system',
  component: 'component',
  deployment: 'system',
  data: 'data-store',
};

const ELEMENT_STYLE = [
  'shape',
  'icon',
  'width',
  'height',
  'background',
  'stroke',
  'strokeWidth',
  'border',
  'labelPosition',
  'stacked',
  'showMetadata',
  'showDescription',
];
const RELATIONSHIP_STYLE = ['line', 'thickness', 'routing', 'position'];

export function checkViews(context: RuleContext): void {
  /** The notes of the data views of each data store, by name. */
  const notes = new Map<string, Set<string>>();
  for (const entity of context.entities.values()) {
    if (!isPlainObject(entity.value)) continue;
    if (entity.type === 'view') checkView(context, entity, entity.value);
    if (entity.type === 'style') checkStyle(context, entity, entity.value);
    if (entity.type === 'view' && entity.value['kind'] === 'data') {
      checkNotes(context, entity, entity.value, notes);
    }
  }
  for (const entity of context.entities.values()) {
    if (entity.type !== 'view' || !isPlainObject(entity.value)) continue;
    if (entity.value['kind'] === 'data') checkDataInclude(context, entity, entity.value, notes);
  }
}

/** The names of the notes of the data views of a store differ. */
function checkNotes(
  context: RuleContext,
  entity: Entity,
  view: Record<string, unknown>,
  notes: Map<string, Set<string>>,
): void {
  const store = context.referenced(`${entity.path}/scope`)?.id;
  if (store === undefined || !Array.isArray(view['notes'])) return;
  const names = notes.get(store) ?? new Set<string>();
  notes.set(store, names);
  view['notes'].forEach((note, index) => {
    if (!isPlainObject(note) || typeof note['name'] !== 'string') return;
    if (names.has(note['name'])) {
      context.report(
        'duplicate-name',
        `a data view of "${store}" has a note "${note['name']}" already`,
        [...parsePointer(entity.path), 'notes', String(index), 'name'],
      );
    }
    names.add(note['name']);
  });
}

/** A data view includes tables of its store, and notes of the data views of its store. */
function checkDataInclude(
  context: RuleContext,
  entity: Entity,
  view: Record<string, unknown>,
  notes: Map<string, Set<string>>,
): void {
  const include = view['include'];
  if (!isPlainObject(include)) return;
  const base = [...parsePointer(entity.path), 'include'];
  for (const member of Object.keys(include)) {
    if (DATA_INCLUDE.includes(member) || member.startsWith('x-')) continue;
    context.report('unknown-member', `"${member}" is not a member of what a data view includes`, [
      ...base,
      member,
    ]);
  }
  const store = context.referenced(`${entity.path}/scope`)?.id;
  if (store === undefined) return;
  if (Array.isArray(include['tables'])) {
    include['tables'].forEach((_, index) => {
      const table = context.referenced(`${entity.path}/include/tables/${index}`);
      if (table === undefined) return;
      if (context.referenced(`${table.path}/store`)?.id !== store) {
        context.report('invalid-value', `table "${table.id}" is not a table of "${store}"`, [
          ...base,
          'tables',
          String(index),
        ]);
      }
    });
  }
  if (Array.isArray(include['notes'])) {
    const names = notes.get(store) ?? new Set<string>();
    include['notes'].forEach((name, index) => {
      if (typeof name !== 'string' || names.has(name)) return;
      context.report('unknown-name', `no data view of "${store}" has a note "${name}"`, [
        ...base,
        'notes',
        String(index),
      ]);
    });
  }
}

function checkView(context: RuleContext, entity: Entity, view: Record<string, unknown>): void {
  const kind = typeof view['kind'] === 'string' ? view['kind'] : undefined;
  const members = kind === undefined ? undefined : KIND_MEMBERS[kind];
  if (kind === undefined || members === undefined) return;
  const base = parsePointer(entity.path);
  if (kind !== 'data' && isPlainObject(view['include'])) {
    for (const member of DATA_INCLUDE) {
      if (view['include'][member] === undefined) continue;
      context.report(
        'unknown-member',
        `"${member}" is not a member of what a ${kind} view includes`,
        [...base, 'include', member],
        'key',
      );
    }
  }
  for (const member of Object.keys(view)) {
    if (!KIND_DEPENDENT.includes(member)) continue;
    if (members.required.includes(member) || members.optional.includes(member)) continue;
    context.report(
      'unknown-member',
      `"${member}" is not a member of a ${kind} view`,
      [...base, member],
      'key',
    );
  }
  for (const member of members.required) {
    if (view[member] !== undefined) continue;
    context.report('missing-member', `a ${kind} view needs the member "${member}"`, base, 'key');
  }
  const scopeType = SCOPE_TYPES[kind];
  const scope = context.referenced(`${entity.path}/scope`);
  if (scope !== undefined && scopeType !== undefined && scope.type !== scopeType) {
    context.report(
      'wrong-reference-type',
      `the scope of a ${kind} view is a ${scopeType.replace('-', ' ')}, not a ${scope.type.replace('-', ' ')}`,
      [...base, 'scope'],
    );
  }
  const filtered = context.referenced(`${entity.path}/base`);
  if (filtered !== undefined && isPlainObject(filtered.value)) {
    if (filtered.value['kind'] === 'filtered' || filtered.value['kind'] === 'dynamic') {
      context.report(
        'invalid-value',
        `a filtered view filters a static or deployment view, not a ${String(filtered.value['kind'])} one`,
        [...base, 'base'],
      );
    }
  }
  const seen = new Set<string>();
  const positions = Array.isArray(view['positions']) ? view['positions'] : [];
  positions.forEach((position, index) => {
    if (!isPlainObject(position)) return;
    const element = context.referenced(`${entity.path}/positions/${index}/element`);
    if (element === undefined) return;
    if (seen.has(element.id)) {
      context.report('duplicate-name', `the view gives the position of "${element.id}" already`, [
        ...base,
        'positions',
        String(index),
        'element',
      ]);
    }
    seen.add(element.id);
  });
}

function checkStyle(context: RuleContext, entity: Entity, style: Record<string, unknown>): void {
  const target = style['target'];
  const other =
    target === 'element' ? RELATIONSHIP_STYLE : target === 'relationship' ? ELEMENT_STYLE : [];
  for (const member of Object.keys(style)) {
    if (!other.includes(member)) continue;
    context.report(
      'unknown-member',
      `"${member}" is not a member of a style of ${String(target)}s`,
      [...parsePointer(entity.path), member],
      'key',
    );
  }
}
