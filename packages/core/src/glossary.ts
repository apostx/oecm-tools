// Rules of the glossary module that the schema cannot state (spec/modules/glossary.md).

import { isPlainObject } from './parse.ts';
import { parsePointer } from './pointer.ts';
import type { RuleContext } from './rules.ts';

/** The members of a term that name other terms. */
const TERM_LINKS = ['broader', 'related', 'parts', 'validValues', 'antonyms', 'replacedBy'];

export function checkGlossary(context: RuleContext): void {
  for (const entity of context.entities.values()) {
    if (entity.type !== 'term' || !isPlainObject(entity.value)) continue;
    const value = entity.value;
    const base = parsePointer(entity.path);
    const named = (member: string): Map<string, string[]> => {
      const found = new Map<string, string[]>();
      const list = value[member];
      if (!Array.isArray(list)) return found;
      list.forEach((_, index) => {
        const tokens = [...base, member, String(index)];
        const target = context.referenced(`${entity.path}/${member}/${index}`);
        if (target && !found.has(target.id)) found.set(target.id, tokens);
      });
      return found;
    };
    for (const member of TERM_LINKS) {
      const tokens = named(member).get(entity.id);
      if (tokens && member !== 'broader') {
        context.report('invalid-value', `a term is not in its own "${member}"`, tokens);
      }
    }
    const broader = named('broader');
    for (const [id, tokens] of named('related')) {
      if (broader.has(id)) {
        context.report(
          'invalid-value',
          `"${id}" is broader than the term, so it is not related as well`,
          tokens,
        );
      }
    }
    const glossary = context.referenced(`${entity.path}/glossary`);
    if (!glossary) continue;
    for (const [id, tokens] of named('topics')) {
      const topic = context.entities.get(id);
      const owner = topic ? context.referenced(`${topic.path}/glossary`) : undefined;
      if (owner && owner.id !== glossary.id) {
        context.report(
          'invalid-value',
          `topic "${id}" is in glossary "${owner.id}", not in "${glossary.id}"`,
          tokens,
        );
      }
    }
  }
}
