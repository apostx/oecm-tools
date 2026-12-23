import { describe, expect, it } from 'vitest';
import { arrange, type Box, type Line } from '../src/layout.ts';

const box = (id: string, ...children: Box[]): Box => ({ id, children });
const line = (from: string, to: string, label?: string): Line => ({
  id: `${from}-${to}`,
  from,
  to,
  ...(label === undefined ? {} : { label }),
});

describe('layout of nested boxes', () => {
  it('puts what a line comes from before what it goes to, in each direction', () => {
    const at = (direction?: 'TB' | 'BT' | 'LR' | 'RL') => {
      const { boxes } = arrange([box('a'), box('b')], [line('a', 'b')], { direction });
      return [boxes.get('a')!, boxes.get('b')!] as const;
    };
    const [down, up, right, left] = [at(), at('BT'), at('LR'), at('RL')];
    expect(down[0].y).toBeLessThan(down[1].y);
    expect(up[0].y).toBeGreaterThan(up[1].y);
    expect(right[0].x).toBeLessThan(right[1].x);
    expect(left[0].x).toBeGreaterThan(left[1].x);
  });

  it('puts boxes without lines in rows, and side by side across the lines inside a box', () => {
    const ids = [...'abcdefgh'];
    const { boxes } = arrange(
      ids.map((id) => box(id)),
      [],
    );
    const places = [...boxes.values()];
    expect(new Set(places.map(({ x, y }) => `${x} ${y}`)).size).toBe(8);
    expect(Math.max(...places.map(({ x, width }) => x + width))).toBeGreaterThan(
      Math.max(...places.map(({ y, height }) => y + height)),
    );
    const beside = (direction: 'TB' | 'LR') => {
      const roots = [box('all', box('a'), box('b'), box('c')), box('d')];
      return arrange(roots, [line('a', 'd')], { direction }).boxes;
    };
    const [across, along] = [beside('TB'), beside('LR')];
    expect(new Set(['a', 'b', 'c'].map((id) => across.get(id)!.y)).size).toBe(1);
    expect(new Set(['a', 'b', 'c'].map((id) => along.get(id)!.x)).size).toBe(1);
    expect(across.get('all')).toEqual({ x: 20, y: 20, width: 580, height: 125 });
  });

  it('orders the boxes around the ends of a line that are inside them', () => {
    const { boxes } = arrange(
      [box('below', box('end')), box('above', box('start'))],
      [line('start', 'end')],
    );
    expect(boxes.get('above')!.y).toBeLessThan(boxes.get('below')!.y);
  });

  it('leads a line around a box that is in its way', () => {
    const { boxes, bends } = arrange(
      [box('a'), box('b'), box('c')],
      [line('a', 'b'), line('b', 'c'), line('a', 'c')],
    );
    const b = boxes.get('b')!;
    const beside = bends.get('a-c')!.filter(({ y }) => y >= b.y && y <= b.y + b.height);
    expect(bends.get('a-c')!.length).toBeGreaterThan(0);
    for (const { x } of beside) expect(x < b.x || x > b.x + b.width).toBe(true);
  });

  it('gives the text of a line room', () => {
    const width = (label?: string): number => {
      const lines = [line('a', 'b', label), { ...line('a', 'b', label), id: 'again' }];
      const xs = [...arrange([box('a'), box('b')], lines).bends.values()].flat().map(({ x }) => x);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(width('3: Reserves the amount')).toBeGreaterThan(width());
  });

  it('ignores a line to a box that is not there, or between a box and one inside it', () => {
    const { bends } = arrange([box('a', box('b'))], [line('a', 'missing'), line('a', 'b')]);
    expect(bends.size).toBe(0);
  });
});
