import { describe, expect, it } from 'vitest';
import { arrange, type Box, type Layout, type Line, type Rectangle } from '../src/layout.ts';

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

  it('has the text of each line in the middle of it, apart from the others', () => {
    // Several lines between two boxes, one that goes back, and one past the box between its ends.
    const lines = [
      ...['Sign in', 'Start a transfer', 'Read the balances'].map((label, n) => ({
        ...line('a', 'b', label),
        id: `${n}`,
      })),
      line('b', 'c', 'Check the token'),
      line('c', 'b', 'Tell the result'),
      line('a', 'c', 'Book the payment'),
    ];
    for (const direction of ['TB', 'BT', 'LR', 'RL'] as const) {
      const { boxes, bends } = arrange([box('a'), box('b'), box('c')], lines, { direction });
      const texts = lines.map(({ id, label }) => {
        const points = bends.get(id)!;
        // The text is between the two points in the middle.
        expect(points.length % 2, id).toBe(0);
        const [before, after] = points.slice(points.length / 2 - 1, points.length / 2 + 1);
        const [width, height] = [label!.length * 7, 16];
        return {
          x: (before!.x + after!.x) / 2 - width / 2,
          y: (before!.y + after!.y) / 2 - height / 2,
          width,
          height,
        };
      });
      for (const { x, y } of texts) expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      const all = [...texts, ...boxes.values()];
      texts.forEach((text, index) => {
        for (const other of all.slice(index + 1)) {
          const apart =
            text.x + text.width <= other.x + 1 ||
            other.x + other.width <= text.x + 1 ||
            text.y + text.height <= other.y + 1 ||
            other.y + other.height <= text.y + 1;
          expect(apart, `${direction}: "${lines[index]!.label}"`).toBe(true);
        }
      });
    }
  });

  it('goes through the text of a line in the direction of the line', () => {
    const lines = [line('a', 'b', 'There'), line('b', 'a', 'And back')];
    const { boxes, bends } = arrange([box('a'), box('b')], lines);
    expect(boxes.get('a')!.y).toBeLessThan(boxes.get('b')!.y);
    const [there, back] = lines.map(({ id }) => bends.get(id)!);
    expect(there!.map(({ y }) => y)).toEqual(there!.map(({ y }) => y).sort((a, b) => a - b));
    expect(back!.map(({ y }) => y)).toEqual(back!.map(({ y }) => y).sort((a, b) => b - a));
  });

  it('ignores a line to a box that is not there, or between a box and one inside it', () => {
    const { bends } = arrange([box('a', box('b'))], [line('a', 'missing'), line('a', 'b')]);
    expect(bends.size).toBe(0);
  });
});

describe('layout of many connected boxes', () => {
  const DIRECTIONS = ['TB', 'BT', 'LR', 'RL'] as const;
  const ids = (count: number): string[] => Array.from({ length: count }, (_, n) => `box-${n}`);

  /** The size of the diagram, after checking that no box or text is on another one. */
  function sizeOf({ boxes, bends }: Layout, lines: readonly Line[]): [number, number] {
    const texts = lines
      .filter(({ label }) => label !== undefined)
      .map(({ id, label }): Rectangle => {
        const points = bends.get(id)!;
        expect(points.length % 2, id).toBe(0);
        const [a, b] = points.slice(points.length / 2 - 1, points.length / 2 + 1);
        const [width, height] = [label!.length * 7, 16];
        const [x, y] = [(a!.x + b!.x - width) / 2, (a!.y + b!.y - height) / 2];
        return { x, y, width, height };
      });
    const all = [...boxes.values(), ...texts];
    const over = all.flatMap((a, n) =>
      all
        .slice(n + 1)
        .filter(
          (b) =>
            a.x + a.width > b.x + 1 &&
            b.x + b.width > a.x + 1 &&
            a.y + a.height > b.y + 1 &&
            b.y + b.height > a.y + 1,
        )
        .map((b) => [a, b]),
    );
    expect(over).toEqual([]);
    const points = [...bends.values()].flat();
    const inside = points.filter(({ x, y }) =>
      [...boxes.values()].some(
        (place) =>
          x > place.x && x < place.x + place.width && y > place.y && y < place.y + place.height,
      ),
    );
    expect(inside).toEqual([]);
    expect(Math.min(...[...all, ...points].flatMap(({ x, y }) => [x, y]))).toBeGreaterThanOrEqual(
      0,
    );
    return [
      Math.max(...all.map(({ x, width }) => x + width), ...points.map(({ x }) => x)),
      Math.max(...all.map(({ y, height }) => y + height), ...points.map(({ y }) => y)),
    ];
  }

  it('keeps the diagram small enough to be drawn, in each direction', () => {
    // Lines in circles, over long ways and with long names, as between the parts of a large system.
    const nodes = ids(60);
    const lines = Array.from({ length: 240 }, (_, n): Line => {
      const from = (n * 37) % 60;
      const to = (from + 1 + ((n * n) % 53)) % 60;
      return { ...line(nodes[from]!, nodes[to]!, `Sends the orders of number ${n}`), id: `${n}` };
    });
    for (const direction of DIRECTIONS) {
      const arranged = arrange(
        nodes.map((id) => box(id)),
        lines,
        { direction },
      );
      expect(arranged.boxes.size).toBe(60);
      const [width, height] = sizeOf(arranged, lines);
      expect(width * height, direction).toBeLessThan(15e6);
      expect(Math.max(width, height), direction).toBeLessThan(12_000);
    }
  });

  it('breaks a layer that is too wide into rows', () => {
    const clients = ids(200);
    const lines = clients.map((id) => line(id, 'hub'));
    const arranged = arrange(
      [...clients, 'hub'].map((id) => box(id)),
      lines,
    );
    const [width, height] = sizeOf(arranged, lines);
    expect(Math.max(width, height)).toBeLessThan(6000);
    const { y } = arranged.boxes.get('hub')!;
    expect(clients.every((id) => arranged.boxes.get(id)!.y < y)).toBe(true);
  });

  it('leads each line from its start to its end', () => {
    const chain = ids(130);
    const lines = chain.slice(1).map((id, n) => line(chain[n]!, id, 'Next'));
    const long = line(chain[0]!, chain.at(-1)!, 'All the way');
    const { boxes, bends } = arrange(
      chain.map((id) => box(id)),
      [...lines, long],
    );
    for (const { id, from, to } of [...lines, long]) {
      const down = bends.get(id)!.map(({ y }) => y);
      expect(down).toEqual([...down].sort((a, b) => a - b));
      expect(down[0]).toBeGreaterThan(boxes.get(from)!.y);
      expect(down.at(-1)).toBeLessThan(boxes.get(to)!.y + 60);
    }
  });
});
