// The copy of the specification is the one that origin.json records: it is changed in its own
// repository and taken over with "npm run spec:sync", never edited here.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COPY, gitObject, PARTS, readOrigin } from '../src/copy.ts';

describe('the copy of the specification', () => {
  const origin = readOrigin();

  it('names the commit and every part', () => {
    expect(origin.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(Object.keys(origin.parts)).toEqual([...PARTS]);
  });

  it.each(PARTS)('holds %s unmodified', (part) => {
    expect(gitObject(join(COPY, part))).toBe(origin.parts[part]);
  });
});
