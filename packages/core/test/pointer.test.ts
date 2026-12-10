import { describe, expect, it } from 'vitest';
import {
  escapeToken,
  formatPointer,
  fragmentToPointer,
  parsePointer,
  PointerSyntaxError,
} from '../src/index.ts';
import { isWithin } from '../src/pointer.ts';

describe('JSON Pointer', () => {
  it('parses and formats pointers (RFC 6901)', () => {
    expect(parsePointer('')).toEqual([]);
    expect(parsePointer('/')).toEqual(['']);
    expect(parsePointer('/a~1b/m~0n/0')).toEqual(['a/b', 'm~n', '0']);
    expect(formatPointer(['a/b', 'm~n', 0])).toBe('/a~1b/m~0n/0');
    expect(escapeToken('~/')).toBe('~0~1');
  });

  it('rejects malformed pointers', () => {
    expect(() => parsePointer('a')).toThrow(PointerSyntaxError);
    expect(() => parsePointer('/a~2')).toThrow(PointerSyntaxError);
    expect(() => parsePointer('/a~')).toThrow(PointerSyntaxError);
  });

  it('decodes URI fragments', () => {
    expect(fragmentToPointer('/a%20b/%7E0')).toBe('/a b/~0');
    expect(() => fragmentToPointer('/%E0%A4%A')).toThrow(PointerSyntaxError);
  });

  it('tells whether a pointer lies within another', () => {
    expect(isWithin('/a/b', '/a')).toBe(true);
    expect(isWithin('/a', '/a')).toBe(true);
    expect(isWithin('/ab', '/a')).toBe(false);
    expect(isWithin('/a', '')).toBe(true);
  });
});
