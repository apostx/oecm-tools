import { describe, expect, it } from 'vitest';
import { parseSource, SourceMap } from '../src/index.ts';

function parse(text: string, uri = 'file:///doc.yaml') {
  const sourceMap = new SourceMap();
  const result = parseSource(uri, text, sourceMap);
  return { ...result, sourceMap };
}

function problems(text: string, uri?: string): string[] {
  return parse(text, uri).diagnostics.map(
    (diagnostic) =>
      `${diagnostic.location?.line}:${diagnostic.location?.column} ${diagnostic.code}`,
  );
}

describe('parseSource', () => {
  it('reads YAML into plain JSON values', () => {
    const { value, diagnostics } = parse('a: 1\nb: [true, null, "x"]\nc: { d: 2.5 }\n');
    expect(diagnostics).toEqual([]);
    expect(value).toEqual({ a: 1, b: [true, null, 'x'], c: { d: 2.5 } });
  });

  it('reads JSON documents', () => {
    const { value } = parse('{"a": [1, {"b": "c"}]}', 'file:///doc.json');
    expect(value).toEqual({ a: [1, { b: 'c' }] });
  });

  it('turns plain scalar keys into the strings written', () => {
    const { value } = parse('1.0: a\n123: b\ntrue: c\nnull: d\n');
    expect(value).toEqual({ '1.0': 'a', '123': 'b', true: 'c', null: 'd' });
  });

  it('keeps "__proto__" as an ordinary member', () => {
    const { value } = parse('__proto__: { polluted: true }\n');
    expect(Object.hasOwn(value as object, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('reports duplicate keys', () => {
    expect(problems('a: 1\nb: 2\na: 3\n')).toEqual(['3:1 duplicate-key']);
  });

  it('refuses several documents', () => {
    expect(problems('a: 1\n---\nb: 2\n')).toEqual(['2:1 unsupported-yaml']);
  });

  it('refuses tags, anchors and aliases', () => {
    expect(problems('a: !!str 1\n')).toEqual(['1:10 unsupported-yaml']);
    expect(problems('a: !custom 1\n')).toEqual(['1:4 unsupported-yaml']);
    expect(problems('a: &x 1\nb: *x\n')).toEqual(['1:7 unsupported-yaml', '2:4 unsupported-yaml']);
  });

  it('refuses values JSON cannot express', () => {
    expect(problems('a: .inf\n')).toEqual(['1:4 unsupported-yaml']);
    expect(problems('a: .nan\n')).toEqual(['1:4 unsupported-yaml']);
    expect(problems('? [a, b]\n: c\n')).toEqual(['1:3 unsupported-yaml']);
  });

  it('reports syntax errors with their position', () => {
    expect(problems('a: [1, 2\nb: 3\n')[0]).toMatch(/ parse-error$/);
    expect(problems('')).toEqual(['1:1 parse-error']);
  });

  it('requires .json files to be strict JSON', () => {
    expect(problems('{"a": 1,}', 'file:///doc.json')).toEqual(['1:9 parse-error']);
    expect(problems('{"a": 1,}', 'file:///doc.yaml')).toEqual([]);
  });

  it('locates members and values', () => {
    const { value, sourceMap } = parse('a:\n  b: [x, y]\n  c: 1\n');
    expect(sourceMap.locate(value, ['a', 'b', '1'])).toMatchObject({ line: 2, column: 10 });
    expect(sourceMap.locate(value, ['a', 'c'], 'key')).toMatchObject({ line: 3, column: 3 });
    expect(sourceMap.locate(value, ['a', 'c'])).toMatchObject({ line: 3, column: 6 });
    expect(sourceMap.locate(value, ['a', 'missing'])).toMatchObject({ line: 2, column: 3 });
  });
});
