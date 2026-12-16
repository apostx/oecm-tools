import { describe, expect, it } from 'vitest';
import { canonicalize, cloneJson, sortMembers } from '../src/index.ts';

describe('canonicalize (RFC 8785)', () => {
  it('sorts members by UTF-16 code units', () => {
    const value = {
      '\u20ac': 'Euro Sign',
      '\r': 'Carriage Return',
      '\ufb33': 'Hebrew Letter Dalet With Dagesh',
      '1': 'One',
      '\ud83d\ude00': 'Emoji: Grinning Face',
      '\u0080': 'Control',
      '\u00f6': 'Latin Small Letter O With Diaeresis',
    };
    const keys = Object.keys(JSON.parse(canonicalize(value)) as object);
    expect(keys).toEqual(['1', '\r', '\u0080', '\u00f6', '\u20ac', '\ud83d\ude00', '\ufb33']);
    expect(canonicalize(value).indexOf('"\\r"')).toBe(1);
  });

  it('writes numbers and strings as ECMAScript does', () => {
    expect(canonicalize([1e21, 1e-7, -0, 0.1, 333333333.3333333, 4.5])).toBe(
      '[1e+21,1e-7,0,0.1,333333333.3333333,4.5]',
    );
    expect(canonicalize({ s: '\u2028\n"\\' })).toBe('{"s":"\u2028\\n\\"\\\\"}');
    expect(canonicalize({ b: [], a: { d: null, c: true } })).toBe(
      '{"a":{"c":true,"d":null},"b":[]}',
    );
  });

  it('refuses what JSON cannot express', () => {
    expect(() => canonicalize(Number.NaN)).toThrow(TypeError);
    expect(() => canonicalize(Infinity)).toThrow(TypeError);
    expect(() => canonicalize(() => 1)).toThrow(TypeError);
  });

  it('copies values as trees and sorts members for output', () => {
    const shared = { x: 1 };
    const copy = cloneJson({ a: shared, b: shared });
    expect(copy.a).toEqual(copy.b);
    expect(copy.a).not.toBe(copy.b);
    expect(Object.keys(sortMembers({ b: 1, a: { d: 1, c: 2 } }))).toEqual(['a', 'b']);
  });
});
