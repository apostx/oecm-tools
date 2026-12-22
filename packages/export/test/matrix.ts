/** Reading the coverage matrix of a format page (spec/formats/README.md#page-of-a-format). */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { specification } from './helpers.ts';

export interface Row {
  construct: string;
  model: string;
}

/** The text of a format page. */
export function page(format: string): string {
  return readFileSync(join(specification, `spec/formats/${format}.md`), 'utf8');
}

/** The rows of the coverage matrix of a format page. */
export function rows(text: string): Row[] {
  const start = text.indexOf('\n## Coverage matrix');
  const end = text.indexOf('\n## ', start + 1);
  return text
    .slice(start, end)
    .split('\n')
    .filter((line) => line.startsWith('|') && !/^\|\s*-/.test(line))
    .map((line) => {
      const cells = line
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim());
      return { construct: cells[0]!, model: cells[1] ?? '' };
    })
    .filter((row) => row.model !== 'Model');
}

/** The names that a construct cell gives in backticks, such as `spec.owner` or `headercolor`. */
export function names(construct: string): string[] {
  return [...construct.matchAll(/`([^`]+)`/g)]
    .flatMap((match) => match[1]!.split(/[\s,()]+|: /))
    .map((name) => name.replace(/^[:"<]+|[":>.]+$/g, '').replace(/\[\]/g, ''))
    .filter((name) => name.length > 0);
}
