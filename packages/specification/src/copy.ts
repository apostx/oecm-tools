// The copy of the specification in this package: what it holds, where it came from, and whether it
// is still what was copied.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The directory of the copy. */
export const COPY = join(import.meta.dirname, '..');

/** The parts of the specification's repository that are copied. */
export const PARTS = ['README.md', 'docs', 'examples', 'schemas', 'spec'] as const;

export interface Origin {
  about: string;
  repository: string;
  commit: string;
  /** The Git object of each part at that commit: a blob for a file, a tree for a directory. */
  parts: Record<string, string>;
}

export function readOrigin(): Origin {
  return JSON.parse(readFileSync(join(COPY, 'origin.json'), 'utf8')) as Origin;
}

/** The Git object that a file or directory would be, from its content alone. */
export function gitObject(path: string): string {
  return digest(path).toString('hex');
}

function digest(path: string): Buffer {
  if (!statSync(path).isDirectory()) return object('blob', readFileSync(path));
  const entries = readdirSync(path, { withFileTypes: true }).map((entry) => {
    const directory = entry.isDirectory();
    return {
      // Git orders a directory as if its name ended with a slash.
      order: Buffer.from(directory ? `${entry.name}/` : entry.name),
      header: Buffer.from(`${directory ? '40000' : '100644'} ${entry.name}\0`),
      digest: digest(join(path, entry.name)),
    };
  });
  entries.sort((a, b) => Buffer.compare(a.order, b.order));
  return object('tree', Buffer.concat(entries.flatMap((entry) => [entry.header, entry.digest])));
}

function object(type: 'blob' | 'tree', content: Buffer): Buffer {
  return createHash('sha1').update(`${type} ${content.length}\0`).update(content).digest();
}
