// OECM: the normalized form of the model in one JSON file, for viewers that read the model as it
// is. A query in the style of a GraphQL selection set keeps only the members that a viewer needs,
// so that it reads a smaller file of the same structure. spec/formats/oecm.md has the details.

import { collectionNames, modelMemberNames, sortMembers } from '@oecm/core';
import type { Exporter } from './index.ts';

/** The members to keep of a value: each by name, with what to keep of it, or all of it. */
export type Selection = Map<string, Selection | undefined>;

/** The members of the root model that its normalized form leaves out. */
const NOT_NORMALIZED = new Set(['$schema', 'namespace', 'models']);

export const oecm: Exporter = {
  id: 'oecm',
  name: 'OECM',
  target: 'The normalized form of an OECM model, in one JSON file',
  options: ['query'],
  export(result, options = {}) {
    const normalized = result.normalized ?? {};
    let value: Record<string, unknown> = normalized;
    if (options.query !== undefined) {
      const version = String(normalized['oecm']);
      const parsed = parseQuery(options.query, version);
      if (parsed.problems.length > 0) throw new Error(parsed.problems.join('; '));
      value = selectModel(normalized, parsed.selection!, new Set(collectionNames(version)));
    }
    return {
      files: [{ path: 'oecm.json', content: `${JSON.stringify(sortMembers(value))}\n` }],
      diagnostics: [],
    };
  },
};

/**
 * Parses a query: a selection set in braces of member names, each with a selection set of its
 * own or none, separated by spaces, line breaks or commas, with `#` comments; a name that is not
 * a plain name is written in double quotes. The members of the root are the collections and the
 * members of the model of the version, and extensions.
 */
export function parseQuery(
  query: string,
  version: string,
): { selection?: Selection; problems: string[] } {
  const tokens: Array<{ text: string; quoted: boolean; at: number }> = [];
  const problems: string[] = [];
  const pattern = /\s+|,|#[^\n]*|([{}])|"((?:[^"\\]|\\.)*)"|([A-Za-z_$][\w$.-]*)|(.)/gy;
  for (let match = pattern.exec(query); match !== null; match = pattern.exec(query)) {
    const [, brace, quoted, name, other] = match;
    if (other !== undefined) {
      problems.push(`the query cannot have "${other}" at ${match.index + 1}`);
      return { problems };
    }
    if (brace !== undefined) tokens.push({ text: brace, quoted: false, at: match.index });
    else if (quoted !== undefined) {
      let text: string;
      try {
        text = JSON.parse(`"${quoted}"`) as string;
      } catch {
        problems.push(
          `the query has a name in quotes that JSON does not allow, at ${match.index + 1}`,
        );
        return { problems };
      }
      tokens.push({ text, quoted: true, at: match.index });
    } else if (name !== undefined) tokens.push({ text: name, quoted: false, at: match.index });
  }
  let position = 0;
  const isBrace = (token: (typeof tokens)[number] | undefined, brace: string): boolean =>
    token !== undefined && !token.quoted && token.text === brace;
  const selectionSet = (): Selection | undefined => {
    const open = tokens[position];
    if (!isBrace(open, '{')) {
      problems.push(`the query needs "{" at ${open === undefined ? 'its end' : open.at + 1}`);
      return undefined;
    }
    position++;
    const selection: Selection = new Map();
    while (!isBrace(tokens[position], '}')) {
      const field = tokens[position];
      if (field === undefined) {
        problems.push('the query needs "}" at its end');
        return undefined;
      }
      if (isBrace(field, '{')) {
        problems.push(`the query needs a member name before "{" at ${field.at + 1}`);
        return undefined;
      }
      position++;
      let inner: Selection | undefined;
      if (isBrace(tokens[position], '{')) {
        inner = selectionSet();
        if (inner === undefined) return undefined;
      }
      if (selection.has(field.text)) {
        problems.push(`the query selects "${field.text}" twice in a selection set`);
        return undefined;
      }
      selection.set(field.text, inner);
    }
    position++;
    return selection;
  };
  const selection = selectionSet();
  if (selection === undefined) return { problems };
  const rest = tokens[position];
  if (rest !== undefined) {
    problems.push(`the query has more after its selection set, at ${rest.at + 1}`);
    return { problems };
  }
  const known = new Set([
    ...collectionNames(version),
    ...modelMemberNames(version).filter((member) => !NOT_NORMALIZED.has(member)),
    'nestedModels',
  ]);
  for (const member of selection.keys()) {
    if (!known.has(member) && !member.startsWith('x-')) {
      problems.push(`OECM ${version} has no collection or model member "${member}"`);
    }
  }
  return problems.length > 0 ? { problems } : { selection, problems };
}

/** The selected members of the normalized form, with `oecm`; a collection keeps all entities. */
function selectModel(
  normalized: Record<string, unknown>,
  selection: Selection,
  collections: ReadonlySet<string>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { oecm: normalized['oecm'] };
  for (const [member, inner] of selection) {
    if (!Object.hasOwn(normalized, member)) continue;
    const value = normalized[member];
    if (collections.has(member) && inner !== undefined) {
      const entities: Record<string, unknown> = {};
      for (const [id, entity] of Object.entries(value as Record<string, unknown>)) {
        entities[id] = select(entity, inner);
      }
      result[member] = entities;
    } else result[member] = select(value, inner);
  }
  return result;
}

/**
 * What a selection keeps of a value: all of it without a selection; of an object, the selected
 * members that it has; of a list, what it keeps of each item; a value of another kind, as it is.
 */
function select(value: unknown, selection: Selection | undefined): unknown {
  if (selection === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => select(item, selection));
  if (value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [member, inner] of selection) {
    if (Object.hasOwn(record, member)) result[member] = select(record[member], inner);
  }
  return result;
}
