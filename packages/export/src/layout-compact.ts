// Layers for many connected boxes. dagre gives each line that goes through a layer, and each text of
// a line, a column of its own, and spreads them so that lines are straight. With hundreds of lines
// that takes a hundred thousand pixels. Here, only the layers and the order in them are those of
// dagre: layers that are too wide are broken into rows, the rows are as close as they can be, and
// the texts are in rows of their own between them.
//
// Everything is worked out for lines that go down, and turned into their direction at the end.

import { Graph, layout } from '@dagrejs/dagre';

export interface Size {
  width: number;
  height: number;
}

export interface CompactLine {
  id: string;
  from: string;
  to: string;
  /** The size of its text, if it has one. */
  text?: Size;
}

/** A place of a line on the way from the upper to the lower end, or the room of its text. */
export interface Stop {
  x: number;
  y: number;
  text?: true;
}

export interface CompactLayout extends Size {
  /** The centres of the boxes. */
  boxes: Map<string, { x: number; y: number }>;
  /** The places that a line goes through, from the edge of `from` to that of `to`. */
  routes: Map<string, Stop[]>;
}

/**
 * The space between two lines, which is less where so many go through one row that they would take
 * more than the width given here together; and the space between a line and a box.
 */
const APART = { lines: 8, least: 3, together: 1500, box: 16 };
/** The space between two texts, across the lines and along them, and between texts and boxes. */
const TEXT = { across: 16, along: 6, box: 22 };
/** How much of a row of texts they fill, so that they can be near their lines. */
const FILL = 0.6;
/** How often the rows are gone through to bring what is connected above each other. */
const SWEEPS = 10;

export function compact(
  sizes: ReadonlyMap<string, Size>,
  lines: readonly CompactLine[],
  separation: { layers: number; boxes: number },
): CompactLayout {
  const layers = layersOf(sizes, lines);
  const widthOf = (layer: Layer): number =>
    sum(layer.map(({ box }) => (box === undefined ? 0 : sizes.get(box)!.width)));
  const widest = Math.max(...[...sizes.values()].map(({ width }) => width));
  let best: { plan: Plan; cost: number } | undefined;
  for (let limit = Math.max(...layers.map(widthOf)); ; limit = Math.max(limit / 1.4, widest)) {
    const plan = planOf(layers, sizes, lines, separation, limit);
    const height = sum(plan.rows.map((row) => row.height)) + sum(plan.gaps);
    const cost =
      plan.width * height * Math.max(1, plan.width / height / 3, height / plan.width / 2);
    if (best === undefined || cost < best.cost) best = { plan, cost };
    if (limit <= widest) break;
  }
  return placesOf(best!.plan, sizes, lines);
}

const sum = (values: readonly number[]): number => values.reduce((all, value) => all + value, 0);

/** The boxes of a layer and the lines that go through it, in their order. */
type Layer = Array<{ box?: string; line?: string }>;

function layersOf(sizes: ReadonlyMap<string, Size>, lines: readonly CompactLine[]): Layer[] {
  const graph = new Graph({ multigraph: true });
  // Without the greedy way to break circles, lines that go in circles make many more layers.
  graph.setGraph({ rankdir: 'TB', ranksep: 10, nodesep: 10, edgesep: 1, acyclicer: 'greedy' });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const [id, size] of sizes) graph.setNode(id, { width: size.width, height: 10 });
  for (const { id, from, to } of lines) graph.setEdge(from, to, {}, id);
  layout(graph);
  const layers = new Map<number, Array<{ box?: string; line?: string; x: number }>>();
  for (const id of sizes.keys()) {
    const { x, y } = graph.node(id) as { x: number; y: number };
    const layer = layers.get(Math.round(y)) ?? [];
    if (layer.length === 0) layers.set(Math.round(y), layer);
    layer.push({ box: id, x });
  }
  for (const { id, from, to } of lines) {
    const { points = [] } = graph.edge(from, to, id) as {
      points?: Array<{ x: number; y: number }>;
    };
    // The ends are at the boxes; between layers there are points too.
    for (const { x, y } of points.slice(1, -1)) layers.get(Math.round(y))?.push({ line: id, x });
  }
  return [...layers.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, layer]) => layer.sort((a, b) => a.x - b.x).map(({ x: _, ...item }) => item));
}

/** A box in a row, or a line that goes through the row. */
interface Item {
  box?: string;
  size: number;
  /** The middle of it, across the lines. */
  at: number;
  /** What lines connect it with in the rows next to it. */
  above: Item[];
  below: Item[];
}

interface Row {
  items: Item[];
  height: number;
}

interface Plan {
  rows: Row[];
  /** The height of the space below each row; none below the last one. */
  gaps: number[];
  /** The lines whose text is in each of these spaces. */
  texts: CompactLine[][];
  /** The items of each line from its upper to its lower end, and the row of the upper one. */
  ways: Map<string, { first: number; items: Item[] }>;
  width: number;
  apart: Apart;
}

/** Breaks the layers whose boxes are wider than the limit into rows. */
function planOf(
  layers: readonly Layer[],
  sizes: ReadonlyMap<string, Size>,
  lines: readonly CompactLine[],
  separation: { layers: number; boxes: number },
  limit: number,
): Plan {
  // The row of each box: of the rows of its layer, the one with the most space left.
  const rowOf = new Map<string, number>();
  const starts: number[] = [];
  let count = 0;
  for (const layer of layers) {
    const boxes = layer.flatMap(({ box }) => box ?? []);
    const width = sum(boxes.map((id) => sizes.get(id)!.width));
    const taken = Array<number>(Math.min(Math.ceil(width / limit), boxes.length)).fill(0);
    for (const id of boxes) {
      const row = taken.indexOf(Math.min(...taken));
      taken[row]! += sizes.get(id)!.width;
      rowOf.set(id, count + row);
    }
    starts.push(count);
    count += taken.length;
  }

  const ends = new Map<string, string[]>([...sizes.keys()].map((id) => [id, []]));
  const span = new Map<string, { upper: number; lower: number }>();
  for (const { id, from, to } of lines) {
    const [a, b] = [rowOf.get(from)!, rowOf.get(to)!];
    ends.get(from)!.push(id);
    ends.get(to)!.push(id);
    span.set(id, { upper: Math.min(a, b), lower: Math.max(a, b) });
  }

  const ways: Plan['ways'] = new Map(
    lines.map(({ id }) => [id, { first: span.get(id)!.upper, items: [] }]),
  );
  const add = (row: Row, item: Item, of: readonly string[]): void => {
    row.items.push(item);
    for (const line of of) ways.get(line)!.items.push(item);
  };
  const rows: Row[] = [];
  for (const [index, layer] of layers.entries()) {
    for (let at = starts[index]!; at < (starts[index + 1] ?? count); at++) {
      const row: Row = { items: [], height: 0 };
      const through = (line: string): void => {
        const { upper, lower } = span.get(line)!;
        if (upper < at && at < lower) add(row, { size: 0, at: 0, above: [], below: [] }, [line]);
      };
      for (const { box, line } of layer) {
        if (box === undefined) through(line!);
        else if (rowOf.get(box) === at) {
          const { width, height } = sizes.get(box)!;
          add(row, { box, size: width, at: 0, above: [], below: [] }, ends.get(box)!);
          row.height = Math.max(row.height, height);
        } else ends.get(box)!.forEach(through);
      }
      rows.push(row);
    }
  }
  for (const { items } of ways.values()) {
    for (const [n, item] of items.slice(1).entries()) {
      item.above.push(items[n]!);
      items[n]!.below.push(item);
    }
  }

  const through = Math.max(
    ...rows.map(({ items }) => items.filter(({ box }) => box === undefined).length),
  );
  const between = Math.max(APART.least, Math.min(APART.lines, APART.together / through));
  const apart = apartOf(separation.boxes, between);
  const width = Math.max(
    ...rows.map(({ items }) => extentOf(items, apart)),
    ...lines.map(({ text }) => text?.width ?? 0),
  );

  // Each text goes to the space that its line crosses with the fewest texts.
  const texts = rows.slice(1).map((): CompactLine[] => []);
  const filled = texts.map(() => 0);
  for (const line of lines) {
    if (line.text === undefined) continue;
    const { upper, lower } = span.get(line.id)!;
    const crossed = filled.slice(upper, lower);
    const at = upper + crossed.indexOf(Math.min(...crossed));
    texts[at]!.push(line);
    filled[at]! += line.text.width + TEXT.across;
  }
  const gaps = texts.map((own, at) =>
    gapOf(own, Math.ceil(filled[at]! / (width * FILL)), separation.layers),
  );
  return { rows, gaps, texts, ways, width, apart };
}

const heightOf = (texts: readonly CompactLine[]): number =>
  Math.max(0, ...texts.map(({ text }) => text!.height));

const gapOf = (texts: readonly CompactLine[], rows: number, least: number): number =>
  Math.max(least, rows * (heightOf(texts) + TEXT.along) - TEXT.along + 2 * TEXT.box);

type Apart = (a: Item, b: Item) => number;

/** The space between two items of a row. */
const apartOf =
  (boxes: number, lines: number): Apart =>
  (a, b) =>
    a.box !== undefined && b.box !== undefined
      ? boxes
      : a.box === undefined && b.box === undefined
        ? lines
        : APART.box;

const extentOf = (items: readonly Item[], apart: Apart): number =>
  sum(items.map(({ size }, n) => size + (n === 0 ? 0 : apart(items[n - 1]!, items[n]!))));

function placesOf(
  { rows, gaps, texts, ways, width, apart }: Plan,
  sizes: ReadonlyMap<string, Size>,
  lines: readonly CompactLine[],
): CompactLayout {
  for (const { items } of rows) spread(items, apart, width, () => width / 2);
  const middle = (items: readonly Item[], item: Item): number =>
    items.length === 0 ? item.at : sum(items.map(({ at }) => at)) / items.length;
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    for (const { items } of rows) spread(items, apart, width, (item) => middle(item.above, item));
    for (const { items } of rows.toReversed())
      spread(items, apart, width, (item) => middle(item.below, item));
  }
  for (const { items } of rows)
    spread(items, apart, width, (item) => middle([...item.above, ...item.below], item));

  const tops: number[] = [];
  const rooms = new Map<string, Stop>();
  let y = 0;
  for (const [at, row] of rows.entries()) {
    tops.push(y);
    y += row.height;
    const own = texts[at] ?? [];
    const placed = textRows(own, width, gaps[at] ?? 0, (line) => {
      // A text is best where a straight line between the rows would be.
      const { first, items } = ways.get(line)!;
      return (items[at - first]!.at + items[at - first + 1]!.at) / 2;
    });
    const gap = own.length === 0 ? (gaps[at] ?? 0) : gapOf(own, placed.length, gaps[at]!);
    const size = heightOf(own) + TEXT.along;
    const top = y + (gap - placed.length * size + TEXT.along) / 2;
    for (const [n, places] of placed.entries()) {
      for (const [line, x] of places)
        rooms.set(line, { x, y: top + n * size + (size - TEXT.along) / 2, text: true });
    }
    y += gap;
  }

  const boxes: CompactLayout['boxes'] = new Map();
  for (const [at, { items, height }] of rows.entries()) {
    for (const { box, at: x } of items)
      if (box !== undefined) boxes.set(box, { x, y: tops[at]! + height / 2 });
  }
  const routes: CompactLayout['routes'] = new Map();
  for (const { id, from } of lines) {
    const { first, items } = ways.get(id)!;
    const room = rooms.get(id);
    const stops: Stop[] = [];
    for (const [n, { at: x }] of items.entries()) {
      const top = tops[first + n]!;
      const bottom = top + rows[first + n]!.height;
      if (n > 0 && n < items.length - 1) stops.push({ x, y: top }, { x, y: bottom });
      if (room !== undefined && room.y > bottom && room.y < (tops[first + n + 1] ?? 0))
        stops.push(room);
    }
    const [upper, lower] = [items[0]!, items.at(-1)!];
    const leave = nearest(upper, stops[0]?.x ?? lower.at);
    const enter = nearest(lower, stops.at(-1)?.x ?? leave);
    // A box that is lower than its row has free space above and below it, up to the next row.
    const ends = [upper, lower].map(({ box }) => sizes.get(box!)!.height / 2);
    const [start, end] = [boxes.get(upper.box!)!, boxes.get(lower.box!)!];
    const route = [
      { x: leave, y: start.y + ends[0]! },
      { x: leave, y: tops[first]! + rows[first]!.height },
      ...stops,
      { x: enter, y: tops[first + items.length - 1]! },
      { x: enter, y: end.y - ends[1]! },
    ];
    routes.set(id, upper.box === from ? route : route.reverse());
  }
  return { width, height: y, boxes, routes };
}

/** Puts texts in as many rows as fit in a space, or as they need, each near where it is wanted. */
function textRows(
  texts: readonly CompactLine[],
  width: number,
  gap: number,
  wanted: (line: string) => number,
): Array<Array<[line: string, x: number]>> {
  if (texts.length === 0) return [];
  const ordered = texts
    .map(({ id, text }) => ({ id, size: text!.width, at: wanted(id), above: [], below: [] }))
    .sort((a, b) => a.at - b.at);
  const size = heightOf(texts) + TEXT.along;
  for (let count = Math.max(1, Math.floor((gap - 2 * TEXT.box + TEXT.along) / size)); ; count++) {
    const rows = Array.from({ length: count }, (): typeof ordered => []);
    const taken = rows.map(() => 0);
    for (const item of ordered) {
      const row = taken.indexOf(Math.min(...taken));
      rows[row]!.push(item);
      taken[row]! += item.size + TEXT.across;
    }
    if (Math.max(...taken) - TEXT.across > width) continue;
    return rows.map((items) => {
      spread(
        items,
        () => TEXT.across,
        width,
        ({ at }) => at,
      );
      return items.map(({ id, at }) => [id, at]);
    });
  }
}

/** The place of a box that is the nearest to another one, across the lines. */
const nearest = ({ at, size }: Item, x: number): number =>
  Math.max(at - size / 2, Math.min(x, at + size / 2));

/**
 * Places the items of a row as near to where they want to be as their order and the space between
 * them allow, from 0 to the width: neighbours that want to be closer than that share the difference.
 */
function spread(
  items: readonly Item[],
  apart: Apart,
  width: number,
  wanted: (item: Item) => number,
): void {
  // Without the sizes and spaces before each item, what is left is a sequence that does not fall.
  const offsets: number[] = [];
  let taken = 0;
  for (const [n, item] of items.entries()) {
    if (n > 0) taken += apart(items[n - 1]!, item);
    offsets.push(taken + item.size / 2);
    taken += item.size;
  }
  const blocks: Array<{ mean: number; count: number }> = [];
  for (const [n, item] of items.entries()) {
    let block = { mean: wanted(item) - offsets[n]!, count: 1 };
    for (let last = blocks.at(-1); last !== undefined && last.mean > block.mean;) {
      const count = last.count + block.count;
      block = { mean: (last.mean * last.count + block.mean * block.count) / count, count };
      blocks.pop();
      last = blocks.at(-1);
    }
    blocks.push(block);
  }
  let n = 0;
  for (const { mean, count } of blocks) {
    const start = Math.max(0, Math.min(mean, width - taken));
    for (let k = 0; k < count; k++, n++) items[n]!.at = start + offsets[n]!;
  }
}
