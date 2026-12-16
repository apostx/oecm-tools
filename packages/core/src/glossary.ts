// Rules of the glossary module that the schema cannot state (spec/modules/glossary.md).

import { isPlainObject } from './parse.ts';
import { parsePointer } from './pointer.ts';
import type { RuleContext } from './rules.ts';
import type { Entity } from './validate.ts';

/** The members of a translation that are names; the others are texts. */
const NAME_MEMBERS = new Set(['name', 'aliases', 'hiddenLabels', 'abbreviation']);

/** The members of a term that name other terms. */
const TERM_LINKS = ['broader', 'related', 'parts', 'validValues', 'antonyms', 'replacedBy'];

export function checkGlossary(context: RuleContext): void {
  for (const entity of context.entities.values()) {
    if (['glossary', 'topic', 'term'].includes(entity.type)) checkTranslations(context, entity);
    if (entity.type === 'topic') checkMemberOrder(context, entity);
  }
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

/**
 * One translation for each language. A translation into the language of the names holds texts
 * only, and one into English names only, as the texts of a model are in English; a title is the
 * English name.
 */
function checkTranslations(context: RuleContext, entity: Entity): void {
  if (!isPlainObject(entity.value) || !Array.isArray(entity.value['translations'])) return;
  const value = entity.value;
  const own = context.language(entity).toLowerCase();
  const seen = new Set<string>();
  (value['translations'] as unknown[]).forEach((translation, index) => {
    if (!isPlainObject(translation) || typeof translation['language'] !== 'string') return;
    const tokens = [...parsePointer(entity.path), 'translations', String(index)];
    const tag = translation['language'];
    const language = tag.toLowerCase();
    const report = (member: string, message: string): void =>
      context.report('invalid-value', message, [...tokens, member], 'key');
    if (seen.has(language)) report('language', `another translation is into "${tag}"`);
    seen.add(language);
    for (const member of Object.keys(translation)) {
      if (member === 'language' || member.startsWith('x-')) continue;
      const name = NAME_MEMBERS.has(member);
      if (name && language === own) {
        report(member, `the names are in "${tag}" already`);
      } else if (!name && language === 'en') {
        report(member, 'the texts of a model are in English already');
      } else if (member === 'name' && language === 'en' && value['title'] !== undefined) {
        report(member, 'the title is the English name');
      }
    }
  });
}

/** The order of a topic lists its members, the terms and topics in it, once each. */
function checkMemberOrder(context: RuleContext, topic: Entity): void {
  if (!isPlainObject(topic.value) || !Array.isArray(topic.value['memberOrder'])) return;
  const members = new Set<string>();
  for (const entity of context.entities.values()) {
    if (entity.type === 'topic') {
      if (context.referenced(`${entity.path}/parent`)?.id === topic.id) members.add(entity.id);
    } else if (entity.type === 'term' && isPlainObject(entity.value)) {
      const topics = entity.value['topics'];
      if (!Array.isArray(topics)) continue;
      topics.forEach((_, index) => {
        if (context.referenced(`${entity.path}/topics/${index}`)?.id === topic.id) {
          members.add(entity.id);
        }
      });
    }
  }
  const tokens = [...parsePointer(topic.path), 'memberOrder'];
  const listed = new Set<string>();
  let resolved = true;
  topic.value['memberOrder'].forEach((_, index) => {
    const target = context.referenced(`${topic.path}/memberOrder/${index}`);
    if (!target) {
      resolved = false; // reported as a reference
      return;
    }
    listed.add(target.id);
    if (!members.has(target.id)) {
      context.report(
        'invalid-value',
        `"${target.id}" is not in the topic: it does not name it in "topics" or as "parent"`,
        [...tokens, String(index)],
      );
    }
  });
  const missing = [...members].filter((id) => !listed.has(id));
  if (resolved && missing.length > 0) {
    context.report(
      'invalid-value',
      `the order leaves out members of the topic: ${missing.map((id) => `"${id}"`).join(', ')}`,
      tokens,
    );
  }
}
