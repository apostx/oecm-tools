// Layout of diagrams with boxes inside boxes, for formats whose diagrams have coordinates. The
// content of each box is laid out on its own, from the inside out: what is connected in layers,
// with dagre, and the rest in rows.

import { Graph, layout } from '@dagrejs/dagre';
import { compact } from './layout-compact.ts';

/** A box of a diagram, with the boxes inside it. */
export interface Box {
  id: string;
  children: Box[];
}

/** A line between two boxes, at any depth; `from` comes before `to` in the direction. */
export interface Line {
  id: string;
  from: string;
  to: string;
  /** Text on the line, which gets room in the middle of it. */
  label?: string;
}

export interface Point {
  x: number;
  y: number;
}

/** The place of a box, from the corner of the diagram. */
export interface Rectangle extends Point {
  width: number;
  height: number;
}

export interface LayoutOptions {
  direction?: 'TB' | 'BT' | 'LR' | 'RL';
  /** The space between the layers. */
  rankSeparation?: number;
  /** The space between the boxes of a layer. */
  nodeSeparation?: number;
}

export interface Layout {
  boxes: Map<string, Rectangle>;
  /**
   * The points where a line bends, from `from` to `to`; none for a straight line without text.
   * Programs write the text of a line between the two points in the middle, so a line with text has
   * as many points before its room as after it.
   */
  bends: Map<string, Point[]>;
}

/** The size of a box with nothing inside it. */
export const BOX = { width: 160, height: 60 };
/** The space around the diagram, and around what is inside a box: more at the top, for its name. */
const MARGIN = 20;
const PADDING = { top: 45, side: 20 };
/** The space between boxes that are not connected. */
const GAP = 30;
/** The height of a line of text, and the width of its characters. */
const TEXT = { height: 16, character: 7 };
/**
 * How much wider than high the rows of unconnected boxes are together. Inside a box of a diagram
 * with lines, they are side by side across the direction of the lines, so that a line to one
 * passes few others.
 */
const ASPECT = { rows: 1.6, across: 8, along: 0.4 };
/**
 * From how many connections, and from which area, connected boxes are put close together. Archi can
 * draw some hundred million pixels, and nobody finds their way in as many.
 */
const LARGE = { lines: 100, area: 20e6 };

/** A part of a level: what is connected, or one box, with places from its own corner. */
interface Part {
  width: number;
  height: number;
  boxes: Map<string, Point>;
}

export function arrange(
  roots: readonly Box[],
  lines: readonly Line[],
  options: LayoutOptions = {},
): Layout {
  const boxes = new Map<string, Rectangle>();
  const bends = new Map<string, Point[]>();
  /** The boxes that hold a box, from the outermost to itself. */
  const paths = new Map<string, string[]>();
  const walk = (box: Box, above: string[]): void => {
    const path = [...above, box.id];
    paths.set(box.id, path);
    for (const child of box.children) walk(child, path);
  };
  for (const root of roots) walk(root, []);

  /** The lines by the box they are inside: at each level, between the boxes that hold the ends. */
  const levels = new Map<string | undefined, Line[]>();
  for (const { id, from, to, label } of lines) {
    const [a, b] = [paths.get(from), paths.get(to)];
    if (a === undefined || b === undefined) continue;
    let depth = 0;
    while (a[depth] !== undefined && a[depth] === b[depth]) depth++;
    const [start, end] = [a[depth], b[depth]];
    // A line between a box and one inside it has no layers to go through.
    if (start === undefined || end === undefined) continue;
    const level = depth === 0 ? undefined : a[depth - 1];
    const line = { id, from: start, to: end, ...(label === undefined ? {} : { label }) };
    const others = levels.get(level);
    if (others === undefined) levels.set(level, [line]);
    else others.push(line);
  }

  /** Lays out the boxes of a level from the corner of the level; gives the size of the level. */
  const arrangeLevel = (level: string | undefined, content: readonly Box[]): Part => {
    const sizes = new Map(content.map((box) => [box.id, sizeOf(box)]));
    const connected = levels.get(level) ?? [];
    const parts = connectedParts(
      content.map((box) => box.id),
      connected,
    );
    const placed = parts.map((ids) => {
      const own = connected.filter((line) => ids.has(line.from));
      if (own.length === 0) return single([...ids][0]!, sizes);
      if (own.length > LARGE.lines) return compacted(ids, own, sizes, options, bends);
      const part = layered(ids, own, sizes, options, bends);
      return part.width * part.height > LARGE.area
        ? compacted(ids, own, sizes, options, bends)
        : part;
    });
    const across = options.direction === 'LR' || options.direction === 'RL' ? 'along' : 'across';
    const kind = level === undefined || lines.length === 0 ? 'rows' : across;
    return pack(placed, bends, connected, ASPECT[kind]);
  };

  const sizeOf = (box: Box): { width: number; height: number } => {
    if (box.children.length === 0) {
      boxes.set(box.id, { x: 0, y: 0, ...BOX });
      return BOX;
    }
    const inside = arrangeLevel(box.id, box.children);
    for (const [id, place] of inside.boxes) Object.assign(boxes.get(id)!, place);
    const size = {
      width: Math.max(inside.width + 2 * PADDING.side, BOX.width),
      height: inside.height + PADDING.top + PADDING.side,
    };
    boxes.set(box.id, { x: 0, y: 0, ...size });
    return size;
  };

  const whole = arrangeLevel(undefined, roots);
  for (const [id, place] of whole.boxes) Object.assign(boxes.get(id)!, place);

  // From places inside a level to places in the diagram.
  const settle = (level: string | undefined, content: readonly Box[], corner: Point): void => {
    for (const line of levels.get(level) ?? []) {
      const points = bends.get(line.id);
      if (points !== undefined) {
        bends.set(
          line.id,
          points.map((point) => shift(point, corner)),
        );
      }
    }
    for (const box of content) {
      const place = boxes.get(box.id)!;
      Object.assign(place, shift(place, corner));
      settle(box.id, box.children, { x: place.x + PADDING.side, y: place.y + PADDING.top });
    }
  };
  settle(undefined, roots, { x: MARGIN, y: MARGIN });
  return { boxes, bends };
}

const textSize = (label: string): { width: number; height: number } => ({
  width: label.length * TEXT.character,
  height: TEXT.height,
});

const shift = (point: Point, by: Point): Point => ({
  x: Math.round(point.x + by.x),
  y: Math.round(point.y + by.y),
});

/** The boxes of a level in groups that lines connect, in the order of their first boxes. */
function connectedParts(ids: readonly string[], lines: readonly Line[]): Array<Set<string>> {
  const next = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const line of lines) {
    next.get(line.from)!.push(line.to);
    next.get(line.to)!.push(line.from);
  }
  const seen = new Set<string>();
  const parts: Array<Set<string>> = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const part = new Set([id]);
    for (const member of part) for (const other of next.get(member)!) part.add(other);
    for (const member of part) seen.add(member);
    parts.push(part);
  }
  return parts;
}

function single(id: string, sizes: ReadonlyMap<string, { width: number; height: number }>): Part {
  return { ...sizes.get(id)!, boxes: new Map([[id, { x: 0, y: 0 }]]) };
}

/** Connected boxes in layers, along the direction of their lines. */
function layered(
  ids: ReadonlySet<string>,
  lines: readonly Line[],
  sizes: ReadonlyMap<string, { width: number; height: number }>,
  options: LayoutOptions,
  bends: Map<string, Point[]>,
): Part {
  const graph = new Graph({ multigraph: true });
  graph.setGraph({
    rankdir: options.direction ?? 'TB',
    ranksep: options.rankSeparation ?? 70,
    nodesep: options.nodeSeparation ?? 40,
    edgesep: 20,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const id of ids) graph.setNode(id, { ...sizes.get(id)! });
  for (const line of lines) {
    const room = line.label === undefined ? {} : { ...textSize(line.label), labelpos: 'c' };
    graph.setEdge(line.from, line.to, room, line.id);
  }
  layout(graph);
  const places = [...ids].map((id) => {
    const { x, y, width, height } = graph.node(id) as Rectangle;
    return { id, x: x - width / 2, y: y - height / 2, width, height };
  });
  const routes = lines.map((line) => {
    const { points = [] } = graph.edge(line.from, line.to, line.id) as { points?: Point[] };
    const room = points[(points.length - 1) / 2];
    if (line.label === undefined || room === undefined)
      return { id: line.id, points: inner(points), extent: inner(points) };
    const { width, height } = textSize(line.label);
    const upright = options.direction !== 'LR' && options.direction !== 'RL';
    const bends = around(points, (points.length - 1) / 2, upright);
    const corners = [-1, 1].map((side) => ({
      x: room.x + (side * width) / 2,
      y: room.y + (side * height) / 2,
    }));
    return { id: line.id, points: bends, extent: [...bends, ...corners] };
  });
  const xs = [
    ...places.map((place) => place.x),
    ...routes.flatMap((r) => r.extent.map((p) => p.x)),
  ];
  const ys = [
    ...places.map((place) => place.y),
    ...routes.flatMap((r) => r.extent.map((p) => p.y)),
  ];
  const corner = { x: -Math.min(...xs), y: -Math.min(...ys) };
  for (const { id, points } of routes) {
    if (points.length > 0) {
      bends.set(
        id,
        points.map((point) => shift(point, corner)),
      );
    }
  }
  const right = Math.max(...places.map((p) => p.x + p.width), ...xs);
  const bottom = Math.max(...places.map((p) => p.y + p.height), ...ys);
  return {
    width: Math.ceil(right + corner.x),
    height: Math.ceil(bottom + corner.y),
    boxes: new Map(places.map((place) => [place.id, shift(place, corner)])),
  };
}

/** The same for many boxes or lines, which take as little space as they can. */
function compacted(
  ids: ReadonlySet<string>,
  lines: readonly Line[],
  sizes: ReadonlyMap<string, { width: number; height: number }>,
  options: LayoutOptions,
  bends: Map<string, Point[]>,
): Part {
  const { direction = 'TB' } = options;
  const upright = direction === 'TB' || direction === 'BT';
  const back = direction === 'BT' || direction === 'RL';
  const turned = ({ width, height }: { width: number; height: number }) =>
    upright ? { width, height } : { width: height, height: width };
  const result = compact(
    new Map([...ids].map((id) => [id, turned(sizes.get(id)!)])),
    lines.map(({ id, from, to, label }) => ({
      id,
      from,
      to,
      ...(label === undefined ? {} : { text: turned(textSize(label)) }),
    })),
    { layers: options.rankSeparation ?? 70, boxes: options.nodeSeparation ?? 40 },
  );
  const place = ({ x, y }: Point): Point => {
    const along = back ? result.height - y : y;
    return upright ? { x, y: along } : { x: along, y: x };
  };
  const boxes = new Map<string, Point>();
  for (const [id, centre] of result.boxes) {
    const { width, height } = sizes.get(id)!;
    boxes.set(id, shift(place(centre), { x: -width / 2, y: -height / 2 }));
  }
  for (const { id } of lines) {
    const stops = result.routes.get(id)!;
    const text = stops.findIndex((stop) => stop.text);
    const route = stops.map(place);
    const points = text < 0 ? inner(route) : around(route, text, upright);
    if (points.length > 0)
      bends.set(
        id,
        points.map((point) => shift(point, { x: 0, y: 0 })),
      );
  }
  const { width, height } = turned(result);
  return { width: Math.ceil(width), height: Math.ceil(height), boxes };
}

/** The points of a route between its ends that it needs: those where it changes its direction. */
function inner(points: readonly Point[]): Point[] {
  const kept: Point[] = [];
  for (let n = 1; n < points.length - 1; n++) {
    const [before, point, after] = [kept.at(-1) ?? points[0]!, points[n]!, points[n + 1]!];
    const [dx, dy] = [after.x - before.x, after.y - before.y];
    const length = Math.hypot(dx, dy);
    const distance =
      length === 0 ? 0 : Math.abs(dx * (point.y - before.y) - dy * (point.x - before.x)) / length;
    if (distance > 4) kept.push(point);
  }
  return kept;
}

/**
 * The points of a route with text, whose room is at one of them: the line goes straight through the
 * room, and has as many points before it as after it.
 */
function around(points: readonly Point[], middle: number, upright: boolean): Point[] {
  const [first, room, last] = [points[0]!, points[middle]!, points.at(-1)!];
  const ahead = (Math.sign(upright ? last.y - first.y : last.x - first.x) * TEXT.height) / 2;
  const by = upright ? { x: 0, y: ahead } : { x: ahead, y: 0 };
  const enter = { x: room.x - by.x, y: room.y - by.y };
  const leave = { x: room.x + by.x, y: room.y + by.y };
  const before = inner([...points.slice(0, middle), enter]);
  const after = inner([leave, ...points.slice(middle + 1)]);
  const most = Math.max(before.length, after.length);
  return [
    ...extended([first, ...before, enter], most + 2).slice(1),
    ...extended([leave, ...after, last], most + 2).slice(0, -1),
  ];
}

/** A route with further points on it, which do not bend it, until it has as many as asked for. */
function extended(points: readonly Point[], count: number): Point[] {
  const route = [...points];
  while (route.length < count) {
    const lengths = route
      .slice(1)
      .map((to, n) => Math.hypot(to.x - route[n]!.x, to.y - route[n]!.y));
    const at = lengths.indexOf(Math.max(...lengths));
    const [from, to] = [route[at]!, route[at + 1]!];
    route.splice(at + 1, 0, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  }
  return route;
}

/** Parts in rows, the ones of several boxes first, as each is a picture of its own. */
function pack(
  parts: Part[],
  bends: Map<string, Point[]>,
  lines: readonly Line[],
  aspect: number,
): Part {
  const ordered = [
    ...parts.filter((part) => part.boxes.size > 1),
    ...parts.filter((part) => part.boxes.size === 1),
  ];
  const area = ordered.reduce((sum, part) => sum + (part.width + GAP) * (part.height + GAP), 0);
  const limit = Math.max(Math.sqrt(area * aspect), ...ordered.map((part) => part.width));
  const boxes = new Map<string, Point>();
  let [x, y, row, width] = [0, 0, 0, 0];
  for (const part of ordered) {
    if (x > 0 && x + part.width > limit) [x, y, row] = [0, y + row + GAP, 0];
    for (const [id, place] of part.boxes) boxes.set(id, shift(place, { x, y }));
    for (const line of lines) {
      const points = part.boxes.has(line.from) ? bends.get(line.id) : undefined;
      if (points !== undefined) {
        const by = { x, y };
        bends.set(
          line.id,
          points.map((point) => shift(point, by)),
        );
      }
    }
    row = Math.max(row, part.height);
    width = Math.max(width, x + part.width);
    x += part.width + GAP;
  }
  return { width, height: y + row, boxes };
}
