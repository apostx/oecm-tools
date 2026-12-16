// Bundling: one self-contained document with every include replaced.

import { stringify } from 'yaml';
import { cloneJson } from './canonical.ts';
import { defineMember, isPlainObject } from './parse.ts';

export type OutputFormat = 'json' | 'yaml';

/**
 * A copy of a resolved root model as one tree. Content included in several places is copied to
 * each place, except nested models: a model reached more than once is aggregated once, so only its
 * first place is kept.
 */
export function bundleModel(root: Record<string, unknown>): Record<string, unknown> {
  const seen = new Set<object>();
  const copyModel = (model: Record<string, unknown>): Record<string, unknown> => {
    seen.add(model);
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(model)) {
      const value = model[key];
      if (key !== 'models' || !Array.isArray(value)) {
        defineMember(copy, key, cloneJson(value));
        continue;
      }
      const models: unknown[] = [];
      for (const item of value) {
        if (!isPlainObject(item)) models.push(cloneJson(item));
        else if (!seen.has(item)) models.push(copyModel(item));
      }
      defineMember(copy, key, models);
    }
    return copy;
  };
  return copyModel(root);
}

/** Serializes a JSON value as a JSON or YAML document. */
export function serialize(value: unknown, format: OutputFormat): string {
  if (format === 'json') return `${JSON.stringify(value, null, 2)}\n`;
  return stringify(value, { aliasDuplicateObjects: false, lineWidth: 0, version: '1.2' });
}
