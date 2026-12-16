// Rules of the knowledge module that the schema cannot state, and the reliability of entities
// (spec/modules/knowledge.md).

import { canonicalize } from './canonical.ts';
import { isContainer, isPlainObject } from './parse.ts';
import { parsePointer, PointerSyntaxError } from './pointer.ts';
import type { RuleContext } from './rules.ts';
import type { ModelResult } from './validate.ts';

/** Members that hold knowledge about an entity rather than the entity itself. */
export const KNOWLEDGE_MEMBERS: readonly string[] = [
  'citations',
  'alternatives',
  'reliability',
  'coverage',
];

/**
 * Members of entities that are about the model rather than the described system: knowledge, and
 * the identifiers the entities had before. Only the PROV-O exporter writes them.
 */
export const MODEL_RECORD_MEMBERS: readonly string[] = [...KNOWLEDGE_MEMBERS, 'formerIds'];

export function checkKnowledge(context: RuleContext): void {
  for (const entity of context.entities.values()) {
    const value = entity.value;
    if (!isPlainObject(value)) continue;
    const tokens = parsePointer(entity.path);
    checkCitations(context, value, value['citations'], [...tokens, 'citations']);
    const alternatives = value['alternatives'];
    if (!Array.isArray(alternatives)) continue;
    alternatives.forEach((alternative, index) => {
      if (!isPlainObject(alternative)) return;
      const at = [...tokens, 'alternatives', String(index)];
      const member = alternative['member'];
      const first = typeof member === 'string' ? tokensOf(member)?.[0] : undefined;
      if (first !== undefined && KNOWLEDGE_MEMBERS.includes(first)) {
        context.report(
          'invalid-value',
          `"${member}" is knowledge about the entity; an alternative gives a value of the entity`,
          [...at, 'member'],
          'value',
        );
      }
      checkCitations(context, value, alternative['citations'], [...at, 'citations']);
    });
  }
  checkNestedRules(context, context.root, []);
}

/** The members that citations are about must be members of the entity. */
function checkCitations(
  context: RuleContext,
  entity: Record<string, unknown>,
  citations: unknown,
  tokens: readonly string[],
): void {
  if (!Array.isArray(citations)) return;
  citations.forEach((citation, index) => {
    if (!isPlainObject(citation) || !Array.isArray(citation['about'])) return;
    citation['about'].forEach((pointer, item) => {
      if (typeof pointer !== 'string' || !tokensOf(pointer)) return; // reported by the schema
      if (valueAt(entity, pointer) !== undefined) return;
      context.report(
        'unknown-name',
        `"${pointer}" names no member of the entity`,
        [...tokens, String(index), 'about', String(item)],
        'value',
      );
    });
  });
}

/** Only the root model gives the rules of reliability, which hold for the whole logical model. */
function checkNestedRules(context: RuleContext, model: unknown, tokens: readonly string[]): void {
  if (!isPlainObject(model) || !Array.isArray(model['models'])) return;
  model['models'].forEach((nested, index) => {
    const at = [...tokens, 'models', String(index)];
    if (isPlainObject(nested) && nested['reliabilityRules'] !== undefined) {
      context.report(
        'invalid-value',
        'only the root model gives "reliabilityRules", which hold for the whole logical model',
        [...at, 'reliabilityRules'],
        'key',
      );
    }
    checkNestedRules(context, nested, at);
  });
}

/** The tokens of a JSON Pointer; undefined when it is not one. */
function tokensOf(pointer: string): string[] | undefined {
  try {
    return parsePointer(pointer);
  } catch (error) {
    if (error instanceof PointerSyntaxError) return undefined;
    throw error;
  }
}

function valueAt(value: unknown, pointer: string): unknown {
  let current = value;
  for (const token of tokensOf(pointer) ?? []) {
    if (!isContainer(current)) return undefined;
    current = Array.isArray(current)
      ? current[Number(token)]
      : (current as Record<string, unknown>)[token];
  }
  return current;
}

export type Basis = 'documented' | 'declared' | 'observed' | 'inferred' | 'asserted' | 'unknown';

export interface ReliabilityRules {
  basis: Record<Basis, number>;
  halfLifeDays?: number;
  contradiction: number;
}

export const DEFAULT_RELIABILITY_RULES: ReliabilityRules = {
  basis: {
    observed: 0.9,
    declared: 0.8,
    documented: 0.7,
    asserted: 0.6,
    inferred: 0.5,
    unknown: 0.5,
  },
  contradiction: 0.5,
};

export interface Contradiction {
  /** JSON Pointer of the member, from the entity. */
  member: string;
  /** The entity's own value; undefined when it has none. */
  value: unknown;
  /** The other values that sources give, without the deprecated ones. */
  claimed: unknown[];
}

export interface EntityReliability {
  id: string;
  /** From 0 to 1; undefined when nothing says how far the entity can be relied on. */
  reliability?: number;
  /** Whether the model gives the reliability rather than the tool computing it. */
  given: boolean;
  citations: number;
  /** The underlying sources of the citations, each counted once. */
  sources: number;
  contradictions: Contradiction[];
}

export interface ReliabilityOptions {
  /** The time that ages count to; the model's generatedAt, or else now, when left out. */
  at?: Date;
}

/**
 * The reliability of the entities of a valid model that have knowledge about them: citations,
 * alternatives or a given reliability, in document order.
 */
export function assessReliability(
  result: ModelResult,
  options: ReliabilityOptions = {},
): EntityReliability[] {
  const normalized = result.normalized;
  if (!normalized) throw new Error('only valid models are assessed');
  const rules = rulesOf(normalized['reliabilityRules']);
  const sources = isPlainObject(normalized['sources']) ? normalized['sources'] : {};
  const generated =
    typeof normalized['generatedAt'] === 'string' ? new Date(normalized['generatedAt']) : undefined;
  const at = (options.at ?? generated ?? new Date()).getTime();
  const assessed: EntityReliability[] = [];
  for (const entity of result.entities.values()) {
    const collection = normalized[entity.collection];
    const value = isPlainObject(collection) ? collection[entity.id] : undefined;
    if (!isPlainObject(value)) continue;
    const citations = Array.isArray(value['citations']) ? value['citations'] : [];
    const alternatives = Array.isArray(value['alternatives']) ? value['alternatives'] : [];
    const given = typeof value['reliability'] === 'number' ? value['reliability'] : undefined;
    if (citations.length === 0 && alternatives.length === 0 && given === undefined) continue;
    const contradictions = contradictionsOf(value, alternatives);
    // The strongest weight of the citations of each underlying source: a source counts once,
    // however often it is cited and whatever was taken from it.
    const strongest = new Map<string, number>();
    for (const citation of citations) {
      const underlying = underlyingSource(citation, sources);
      const weight = weightOf(citation, sources, rules, at);
      strongest.set(underlying, Math.max(weight, strongest.get(underlying) ?? 0));
    }
    let reliability = given;
    if (reliability === undefined && citations.length > 0) {
      const doubt = [...strongest.values()].reduce((product, weight) => product * (1 - weight), 1);
      const count = contradictions.reduce((sum, item) => sum + item.claimed.length, 0);
      reliability = round((1 - doubt) * rules.contradiction ** count);
    }
    assessed.push({
      id: entity.id,
      ...(reliability === undefined ? {} : { reliability }),
      given: given !== undefined,
      citations: citations.length,
      sources: strongest.size,
      contradictions,
    });
  }
  return assessed;
}

function rulesOf(value: unknown): ReliabilityRules {
  const rules: ReliabilityRules = {
    basis: { ...DEFAULT_RELIABILITY_RULES.basis },
    contradiction: DEFAULT_RELIABILITY_RULES.contradiction,
  };
  if (!isPlainObject(value)) return rules;
  if (isPlainObject(value['basis'])) {
    for (const [basis, weight] of Object.entries(value['basis'])) {
      if (typeof weight === 'number') rules.basis[basis as Basis] = weight;
    }
  }
  if (typeof value['halfLifeDays'] === 'number') rules.halfLifeDays = value['halfLifeDays'];
  if (typeof value['contradiction'] === 'number') rules.contradiction = value['contradiction'];
  return rules;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * The end of the derivedFrom chain of the source of a citation, which the rules keep acyclic; ""
 * for citations without a source, which count as one source of their own.
 */
function underlyingSource(citation: unknown, sources: Record<string, unknown>): string {
  let id =
    isPlainObject(citation) && typeof citation['source'] === 'string' ? citation['source'] : '';
  const seen = new Set<string>();
  for (;;) {
    seen.add(id);
    const source = sources[id];
    const next = isPlainObject(source) ? source['derivedFrom'] : undefined;
    if (typeof next !== 'string' || seen.has(next)) return id;
    id = next;
  }
}

/** The weight of a citation: that of its basis, halved for every half-life of its age. */
function weightOf(
  citation: unknown,
  sources: Record<string, unknown>,
  rules: ReliabilityRules,
  at: number,
): number {
  if (!isPlainObject(citation)) return 0;
  const basis = typeof citation['basis'] === 'string' ? (citation['basis'] as Basis) : 'unknown';
  const weight = rules.basis[basis] ?? rules.basis.unknown;
  const source = sources[String(citation['source'])];
  const captured =
    typeof citation['capturedAt'] === 'string'
      ? citation['capturedAt']
      : isPlainObject(source) && typeof source['capturedAt'] === 'string'
        ? source['capturedAt']
        : undefined;
  if (rules.halfLifeDays === undefined || captured === undefined) return weight;
  const age = Math.max(0, (at - Date.parse(captured)) / DAY);
  return weight * 0.5 ** (age / rules.halfLifeDays);
}

/** The members that sources give other values than the entity's, by member in order. */
function contradictionsOf(
  entity: Record<string, unknown>,
  alternatives: readonly unknown[],
): Contradiction[] {
  const byMember = new Map<string, Contradiction>();
  for (const alternative of alternatives) {
    if (!isPlainObject(alternative) || alternative['rank'] === 'deprecated') continue;
    const member = String(alternative['member']);
    const value = valueAt(entity, member);
    const claimed = alternative['value'];
    if (same(value, claimed)) continue;
    const contradiction = byMember.get(member) ?? { member, value, claimed: [] };
    contradiction.claimed.push(claimed);
    byMember.set(member, contradiction);
  }
  return [...byMember.values()];
}

function same(a: unknown, b: unknown): boolean {
  if (a === undefined || b === undefined) return a === b;
  return canonicalize(a) === canonicalize(b);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
