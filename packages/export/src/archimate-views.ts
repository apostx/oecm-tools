// The views of a model as ArchiMate diagrams: what each view shows, which parts of an element are
// drawn inside it, and where. spec/formats/archimate.md#views has the rules.

import {
  arrange,
  BOX,
  type Box,
  type LayoutOptions,
  type Point,
  type Rectangle,
} from './layout.ts';
import {
  compare,
  elementTags,
  list,
  record,
  styleOf,
  text,
  texts,
  type Json,
  type View,
} from './view.ts';

/** A relationship of the file between the elements of two entities. */
export interface Link {
  /** The identifier of the relationship in the file. */
  identifier: string;
  /** The interaction or relationship of the model; none for one derived from members. */
  entity?: string;
  /** What programs write on its line. */
  name?: string;
  type: string;
  source: string;
  target: string;
}

export interface DiagramNode {
  id: string;
  place: Rectangle;
  style: Json;
  children: DiagramNode[];
}

export interface DiagramConnection {
  link: Link;
  label?: string;
  style: Json;
  bends: Point[];
}

export interface Diagram {
  /** The identifier of the view: of its own, or `view-` and what a generated one is about. */
  identifier: string;
  /** The view of the model; none for a generated one. */
  view?: string;
  name: string;
  /** The entity whose text describes a generated view. */
  about?: string;
  nodes: DiagramNode[];
  connections: DiagramConnection[];
}

/** What a view shows, before the parts that are drawn inside its elements. */
interface Content {
  elements: Set<string>;
  /** Boxes around elements, which do not stand for what is inside them. */
  frames: Set<string>;
  /** The frame around what is in no other box. */
  outer?: string;
  /** Elements that are not drawn, nor what is inside them. */
  excluded: Set<string>;
  links: Link[];
  labels: Map<string, string>;
}

const DIRECTIONS: Record<string, LayoutOptions['direction']> = {
  'top-bottom': 'TB',
  'bottom-top': 'BT',
  'left-right': 'LR',
  'right-left': 'RL',
};

/** The space around what is inside a box with positions of its own. */
const FRAME = { top: 45, side: 20 };

export class DiagramWriter {
  readonly #view: View;
  /** The interactions and relationships of the model, which views show. */
  readonly #links: Link[];
  /** The relationships derived from members, of which views show some. */
  readonly #derived: Link[];

  constructor(view: View, links: readonly Link[]) {
    this.#view = view;
    this.#links = links.filter((link) => link.entity !== undefined);
    this.#derived = links.filter((link) => link.entity === undefined);
  }

  /** The views of the model but data views, which DBML writes; or generated ones without any. */
  diagrams(): Diagram[] {
    const own = this.#view.all('views').filter(([, entity]) => entity['kind'] !== 'data');
    return own.length === 0
      ? this.#generated()
      : own.flatMap(([id, entity]) => this.#own(id, entity) ?? []);
  }

  // The views of the model

  #own(id: string, entity: Json): Diagram | undefined {
    const view = this.#view;
    if (entity['animation'] !== undefined) {
      const message = 'ArchiMate has no place for "animation" of views; it is left out';
      view.report('export-ignored-member', message, id, 'animation');
    }
    const content = this.#contentOf(entity);
    let layout = entity;
    while (layout['kind'] === 'filtered') layout = view.get(String(layout['base'])) ?? {};
    const drawn = this.#draw(content, layout);
    if (drawn.nodes.length === 0) {
      const message = 'the view shows no element of ArchiMate, so it is left out';
      view.report('export-left-out', message, id);
      return undefined;
    }
    return { identifier: id, view: id, name: view.name(id), ...drawn };
  }

  #contentOf(entity: Json): Content {
    const kind = text(entity['kind']);
    if (kind === 'filtered') return this.#filtered(entity);
    if (kind === 'dynamic') return this.#flow(String(entity['flow']), text(entity['scope']));
    const scope = text(entity['scope']);
    const environment = text(entity['environment']);
    const everything = (): Content => {
      switch (kind) {
        case 'context':
          return this.#context(scope!);
        case 'container':
        case 'component':
          return this.#inside(scope!);
        case 'deployment':
          return this.#deployment(environment!, scope);
        default:
          return this.#landscape();
      }
    };
    const include = record(entity['include']);
    const all = everything();
    const content =
      include === undefined || include['all'] === true
        ? all
        : { ...all, elements: new Set(kind === 'context' ? [scope!] : []) };
    const links = kind === 'deployment' ? [...this.#links, ...this.#assignments()] : this.#links;
    if (include !== undefined) {
      const picked = this.#pick(include, kind === 'deployment', links);
      for (const element of picked.elements) content.elements.add(element);
      // What a relationship connects is shown with it.
      for (const link of picked.links) {
        for (const end of [link.source, link.target]) content.elements.add(this.#endOf(end));
      }
    }
    const exclude = record(entity['exclude']);
    if (exclude !== undefined) {
      const picked = this.#pick(exclude, kind === 'deployment', links);
      for (const element of picked.elements) content.excluded.add(element);
      const left = new Set(picked.links);
      content.links = content.links.filter((link) => !left.has(link));
    }
    return content;
  }

  /** The elements and relationships that a selection names. */
  #pick(
    selection: Json,
    deployment: boolean,
    links: Link[],
  ): { elements: string[]; links: Link[] } {
    const view = this.#view;
    const collections = deployment
      ? ['environments', 'resources', 'deployments']
      : ['actors', 'systems', 'components'];
    const tags = texts(selection['elementTags']);
    const lineTags = texts(selection['relationshipTags']);
    const names = new Set(texts(selection['relationships']));
    const around = texts(selection['around']).flatMap((id) => [
      id,
      ...links.flatMap(({ source, target }) => {
        const [a, b] = [this.#within(source, id), this.#within(target, id)];
        return a === b ? [] : [this.#endOf(a ? target : source)];
      }),
    ]);
    const tagged = collections.flatMap((collection) =>
      view
        .all(collection)
        .filter(([, entity]) => hasTag(elementTags(entity), tags))
        .map(([id]) => id),
    );
    return {
      elements: [...texts(selection['elements']), ...tagged, ...around],
      links: links.filter(
        ({ entity }) =>
          entity !== undefined &&
          (names.has(entity) || hasTag(linkTags(view.get(entity) ?? {}), lineTags)),
      ),
    };
  }

  /** What the base view shows, with or without what has one of the tags. */
  #filtered(entity: Json): Content {
    const view = this.#view;
    const filter = record(entity['filter']) ?? {};
    const tags = texts(filter['tags']);
    const keep = filter['mode'] !== 'exclude';
    const base = this.#contentOf(view.get(String(entity['base'])) ?? {});
    const { shown, links } = this.#shown(base);
    const elements = [...shown].filter(
      (id) => !base.frames.has(id) && hasTag(elementTags(view.get(id) ?? {}), tags) === keep,
    );
    return {
      ...base,
      elements: new Set(elements),
      excluded: new Set([...shown].filter((id) => !base.frames.has(id) && !elements.includes(id))),
      links: links.filter(
        (link) =>
          elements.includes(link.source) &&
          elements.includes(link.target) &&
          hasTag(linkTags(view.get(link.entity ?? '') ?? {}), tags) === keep,
      ),
    };
  }

  // What the kinds of views show

  #content(elements: Iterable<string>, frames: Iterable<string> = []): Content {
    return {
      elements: new Set(elements),
      frames: new Set(frames),
      excluded: new Set(),
      links: this.#links,
      labels: new Map(),
    };
  }

  /** Every actor and system, and the components that are in no system. */
  #landscape(): Content {
    const view = this.#view;
    return this.#content([
      ...view.all('actors').map(([id]) => id),
      ...view.all('systems').map(([id]) => id),
      ...view
        .all('components')
        .map(([id]) => id)
        .filter((id) => this.#containerOf(id) === undefined),
    ]);
  }

  /** A system with what it interacts with. */
  #context(scope: string): Content {
    return this.#content([scope, ...this.#neighbours([scope])]);
  }

  /** What is directly inside a system or a component, with what the scope interacts with. */
  #inside(scope: string): Content {
    const view = this.#view;
    const inside = [...view.all('systems'), ...view.all('components')]
      .map(([id]) => id)
      .filter((id) => this.#containerOf(id) === scope);
    return this.#content([...inside, ...this.#neighbours([scope])], [scope]);
  }

  /**
   * What a flow involves: the ends of its interactions, with the interactions numbered in the
   * order of the steps; and the process, with who starts it and who takes part in it. Of what
   * serves the process, only the element that the first interaction starts at is connected with
   * it: the interactions lead from there to the others.
   */
  #flow(flow: string, scope?: string): Content {
    const view = this.#view;
    const numbers = new Map<string, number[]>();
    let count = 0;
    for (const step of flowSteps(view, flow)) {
      const interaction = text(step['interaction']);
      if (step['kind'] !== 'interaction' || interaction === undefined) continue;
      numbers.set(interaction, [...(numbers.get(interaction) ?? []), ++count]);
    }
    const links = this.#links.filter((link) => numbers.has(link.entity!));
    const ends = links.flatMap((link) => [this.#endOf(link.source), this.#endOf(link.target)]);
    const [first] = numbers.keys();
    const start = links.find((link) => link.entity === first);
    const process = this.#derived.filter(
      ({ type, source, target }) =>
        target === flow &&
        (type === 'Assignment' ||
          type === 'Triggering' ||
          (type === 'Serving' && start !== undefined && source === this.#callerOf(start))),
    );
    const content = this.#content(
      [
        flow,
        ...ends.map((end) =>
          scope === undefined || this.#within(end, scope) ? end : this.#outside(end, [scope]),
        ),
        ...process.map((link) => link.source),
      ],
      scope === undefined ? [] : [scope],
    );
    content.links = [...links, ...process];
    for (const link of links) {
      const name = this.#label(link.entity!);
      const steps = numbers.get(link.entity!)!.join(', ');
      content.labels.set(link.identifier, name === undefined ? steps : `${steps}: ${name}`);
    }
    return content;
  }

  /**
   * The resources of an environment and the deployments on them, or those of a system, inside the
   * resources that these are part of.
   */
  #deployment(environment: string, scope?: string): Content {
    const view = this.#view;
    const deployments = view
      .all('deployments')
      .filter(
        ([id, deployment]) =>
          (text(deployment['environment']) ?? this.#environmentOf(id)) === environment &&
          (scope === undefined ||
            [deployment['component'], deployment['system']].some(
              (part) => typeof part === 'string' && this.#within(part, scope),
            )),
      );
    const used = deployments.flatMap(([, deployment]) => texts(deployment['resources']));
    const resources = view
      .all('resources')
      .filter(
        ([id, resource]) =>
          this.#environmentOf(id) === environment &&
          (scope === undefined || resource['system'] === scope),
      )
      .map(([id]) => id);
    const elements = new Set([...resources, ...used, ...deployments.map(([id]) => id)]);
    const around = [...elements].flatMap((id) => this.#path(id)).filter((id) => !elements.has(id));
    const content = this.#content(elements, [environment, ...around]);
    content.outer = environment;
    content.links = [...this.#links, ...this.#assignments()];
    return content;
  }

  /** The environment that a resource or deployment names, else the one of what it is inside of. */
  #environmentOf(id: string): string | undefined {
    return this.#path(id)
      .map((at) => text(this.#view.get(at)?.['environment']))
      .find((environment) => environment !== undefined);
  }

  /** The resources of deployments, but those that each is drawn in. */
  #assignments(): Link[] {
    return this.#derived.filter(
      (link) =>
        link.type === 'Assignment' &&
        this.#view.type(link.source) === 'resource' &&
        !this.#within(link.target, link.source),
    );
  }

  // Generated views

  /**
   * The landscape; for each domain, system and component with parts, what is inside it and what
   * that interacts with; the deployment of each environment; and each flow.
   */
  #generated(): Diagram[] {
    const view = this.#view;
    const diagrams: Diagram[] = [];
    const add = (kind: string, id: string | undefined, name: string, content: Content): void => {
      const drawn = this.#draw(content, {});
      if (drawn.nodes.length === 0) return;
      const identifier = id === undefined ? `view-${kind}` : `view-${kind}..${id}`;
      diagrams.push({ identifier, name, ...(id === undefined ? {} : { about: id }), ...drawn });
    };
    const landscape = this.#landscape();
    for (const id of landscape.elements) {
      for (const domain of this.#domains(id)) landscape.frames.add(domain);
    }
    add('landscape', undefined, 'Landscape', landscape);
    const parts = [...view.all('systems'), ...view.all('components')].map(([id]) => id);
    for (const [id] of view.all('domains')) {
      const inDomain = (element: string): boolean => this.#domains(element).includes(id);
      const members = parts.filter(
        (element) => inDomain(element) && !this.#path(element).slice(1).some(inDomain),
      );
      if (members.length === 0) continue;
      const frames = members.flatMap((member) => {
        const domains = this.#domains(member);
        return domains.slice(0, domains.indexOf(id) + 1);
      });
      const content = this.#content([...members, ...this.#neighbours(members)], frames);
      add('domain', id, `Domain: ${view.name(id)}`, content);
    }
    const parents = new Set(parts.map((id) => this.#containerOf(id)));
    for (const [collection, kind] of [
      ['systems', 'system'],
      ['components', 'component'],
    ] as const) {
      for (const [id] of view.all(collection)) {
        if (!parents.has(id)) continue;
        const name = `${kind === 'system' ? 'System' : 'Component'}: ${view.name(id)}`;
        add(kind, id, name, this.#inside(id));
      }
    }
    for (const [id] of view.all('environments')) {
      const content = this.#deployment(id);
      if (content.elements.size === 0) continue;
      add('environment', id, `Environment: ${view.name(id)}`, content);
    }
    for (const [id] of view.all('flows')) add('flow', id, `Flow: ${view.name(id)}`, this.#flow(id));
    return diagrams;
  }

  // Where elements are

  #containerOf(id: string): string | undefined {
    return containerOf(this.#view, id);
  }

  #path(id: string): string[] {
    return pathOf(this.#view, id);
  }

  #within(id: string, container: string): boolean {
    return this.#path(id).includes(container);
  }

  /**
   * The domain of an element, else of what it is inside of, and the domains that one is part of,
   * from the inside out; for a domain, those that it is part of.
   */
  #domains(id: string): string[] {
    const view = this.#view;
    const domains: string[] = [];
    let at = view.type(id) === 'domain' ? text(view.get(id)?.['parent']) : domainOf(view, id);
    while (at !== undefined && !domains.includes(at)) {
      domains.push(at);
      at = text(view.get(at)?.['parent']);
    }
    return domains;
  }

  /** The outermost element that an element is in, and none of the scopes is. */
  #outside(id: string, scopes: readonly string[]): string {
    const around = new Set(scopes.flatMap((scope) => this.#path(scope)));
    return this.#path(id).findLast((element) => !around.has(element)) ?? id;
  }

  /** What the scopes, or what is inside them, interact with. */
  #neighbours(scopes: readonly string[]): string[] {
    const inside = (id: string): boolean => this.#path(id).some((at) => scopes.includes(at));
    return this.#links.flatMap(({ source, target }) => {
      const [a, b] = [inside(source), inside(target)];
      if (a === b) return [];
      const other = this.#outside(a ? target : source, scopes);
      return ['actor', 'system', 'component'].includes(this.#view.type(other) ?? '') ? [other] : [];
    });
  }

  /** What an interaction starts at: what serves it is its target. */
  #callerOf(link: Link): string {
    return this.#endOf(link.type === 'Serving' ? link.target : link.source);
  }

  /** The element that an end of an interaction stands for: the provider of an interface. */
  #endOf(id: string): string {
    return this.#view.type(id) === 'interface' ? (this.#containerOf(id) ?? id) : id;
  }

  // Drawing

  /**
   * The elements and relationships that are drawn. A connection stands for one relationship of the
   * model, between the elements that the model relates: where these are parts of an element of the
   * view, they are drawn inside it.
   */
  #shown(content: Content): { shown: Set<string>; links: Link[] } {
    const known = (id: string): boolean =>
      this.#view.get(id) !== undefined && !this.#path(id).some((at) => content.excluded.has(at));
    const shown = new Set([...content.elements].filter(known));
    const { frames } = content;
    const path = new Map<string, string[]>();
    /** An end and what it is inside of, up to an element of the view. */
    const reach = (id: string): string[] | undefined => {
      const known = path.get(id);
      if (known !== undefined) return known.length === 0 ? undefined : known;
      const above = this.#path(id);
      let at = above.findIndex((element) => content.elements.has(element));
      // A frame is an end itself, and its interfaces are.
      if (at < 0 && (frames.has(id) || frames.has(this.#endOf(id)))) at = 0;
      const hidden = above.some((element) => content.excluded.has(element));
      const steps = hidden ? [] : above.slice(0, at + 1);
      path.set(id, steps);
      return steps.length === 0 ? undefined : steps;
    };
    const links = content.links.filter((link) => {
      const [source, target] = [reach(link.source), reach(link.target)];
      // What happens inside one element of the view is not shown.
      return source !== undefined && target !== undefined && source.at(-1) !== target.at(-1);
    });
    for (const link of links) {
      for (const id of [...reach(link.source)!, ...reach(link.target)!]) shown.add(id);
    }
    // A frame is there for what is inside it.
    for (const id of [...shown]) {
      for (const at of [...this.#path(id), ...this.#domains(id)]) {
        if (frames.has(at)) shown.add(at);
      }
    }
    if (content.outer !== undefined && shown.size > 0) shown.add(content.outer);
    return { shown, links };
  }

  #draw(content: Content, entity: Json): Pick<Diagram, 'nodes' | 'connections'> {
    const view = this.#view;
    const { shown, links } = this.#shown(content);
    const ids = [...shown].sort(compare);
    const boxes = new Map<string, Box>(ids.map((id) => [id, { id, children: [] }]));
    const roots: Box[] = [];
    for (const id of ids) {
      const { outer } = content;
      const container = [
        ...this.#path(id).slice(1),
        ...this.#domains(id),
        ...(outer === undefined || outer === id ? [] : [outer]),
      ].find((other) => boxes.has(other));
      (container === undefined ? roots : boxes.get(container)!.children).push(boxes.get(id)!);
    }
    const layout = record(entity['layout']) ?? {};
    const number = (value: unknown): number | undefined =>
      typeof value === 'number' ? value : undefined;
    const arranged = arrange(
      roots,
      // What serves an element is drawn after it, as a call goes from the caller to it.
      links.map(({ identifier, type, source, target, name }) => ({
        id: identifier,
        ...(type === 'Serving' ? { from: target, to: source } : { from: source, to: target }),
        label: content.labels.get(identifier) ?? name,
      })),
      {
        direction: DIRECTIONS[text(layout['direction']) ?? ''],
        rankSeparation: number(layout['rankSeparation']),
        nodeSeparation: number(layout['nodeSeparation']),
      },
    );
    for (const { identifier, type } of links) {
      if (type === 'Serving') arranged.bends.get(identifier)?.reverse();
    }
    if (layout['automatic'] === false) place(roots, links, arranged, entity);
    const nodes = (level: readonly Box[]): DiagramNode[] =>
      level.map(({ id, children }) => ({
        id,
        place: arranged.boxes.get(id)!,
        style: styleOf(view, 'element', styleTags(view.get(id) ?? {})),
        children: nodes(children),
      }));
    return {
      nodes: nodes(roots),
      connections: links.map((link) => {
        const label = content.labels.get(link.identifier);
        const related = link.entity === undefined ? undefined : view.get(link.entity);
        return {
          link,
          ...(label === undefined ? {} : { label }),
          style: related === undefined ? {} : styleOf(view, 'relationship', linkTags(related)),
          bends: arranged.bends.get(link.identifier) ?? [],
        };
      }),
    };
  }

  #label(id: string): string | undefined {
    const entity = this.#view.get(id) ?? {};
    return text(entity['name']) ?? text(entity['summary']);
  }
}

/** What an element is directly inside of: the box that it is drawn in when both are shown. */
export function containerOf(view: View, id: string): string | undefined {
  const entity = view.get(id) ?? {};
  switch (view.type(id)) {
    case 'component':
      return text(entity['parent']) ?? text(entity['system']);
    case 'system':
      return text(entity['parent']);
    case 'interface':
      return text(entity['provider']);
    case 'resource':
      return text(entity['parent']) ?? text(entity['environment']);
    case 'deployment':
      return texts(entity['resources'])[0] ?? text(entity['environment']);
    default:
      return undefined;
  }
}

/** An element and what it is inside of, from the inside out. */
export function pathOf(view: View, id: string): string[] {
  const path = [id];
  for (let at = containerOf(view, id); at !== undefined && !path.includes(at);) {
    path.push(at);
    at = containerOf(view, at);
  }
  return path;
}

/** The domain of an element, else of what it is inside of. */
export function domainOf(view: View, id: string): string | undefined {
  return pathOf(view, id)
    .map((element) => text(view.get(element)?.['domain']))
    .find((domain) => domain !== undefined);
}

/**
 * The steps of a flow in the order they are written: branches and failure paths in line, and the
 * steps of the flows that it runs.
 */
export function flowSteps(view: View, flow: string, subflows = true): Json[] {
  const steps: Json[] = [];
  const walk = (value: unknown, flows: readonly string[]): void => {
    for (const step of list(value)) {
      steps.push(step);
      for (const branch of list(step['branches'])) walk(branch['steps'], flows);
      for (const path of [step['onFailure'], step['onTimeout']])
        walk(record(path)?.['steps'], flows);
      const inner = step['kind'] === 'subflow' ? text(step['flow']) : undefined;
      if (subflows && inner !== undefined && !flows.includes(inner)) {
        walk(view.get(inner)?.['steps'], [...flows, inner]);
      }
    }
  };
  walk(view.get(flow)?.['steps'], [flow]);
  return steps;
}

const hasTag = (tags: readonly string[], names: readonly string[]): boolean =>
  names.some((name) => tags.includes(name));

/** What styles name of an element: its tags, its kind, and `External`. */
function styleTags(entity: Json): string[] {
  return [...elementTags(entity), ...(entity['external'] === true ? ['External'] : [])];
}

/** What styles and selections name of an interaction or relationship: tags, type and style. */
function linkTags(entity: Json): string[] {
  const style = text(entity['style']);
  return [
    ...texts(entity['tags']),
    ...texts([entity['type'], style]),
    ...(style === undefined ? [] : [style === 'synchronous' ? 'Synchronous' : 'Asynchronous']),
  ];
}

/**
 * The positions of a manual layout: elements with one go there, with what is inside them; boxes
 * around such elements grow around them; the rest stays below, as it was arranged.
 */
function place(
  roots: readonly Box[],
  links: readonly Link[],
  arranged: { boxes: Map<string, Rectangle>; bends: Map<string, Point[]> },
  entity: Json,
): void {
  const { boxes, bends } = arranged;
  const positions = new Map(
    list(entity['positions']).map((item) => [String(item['element']), item]),
  );
  const move = (box: Box, by: Point): void => {
    const at = boxes.get(box.id)!;
    boxes.set(box.id, { ...at, x: at.x + by.x, y: at.y + by.y });
    for (const child of box.children) move(child, by);
  };
  /** Places a box and what is inside it; whether a position said where. */
  const settle = (box: Box): boolean => {
    const position = positions.get(box.id);
    const at = boxes.get(box.id)!;
    if (position !== undefined) {
      move(box, { x: Number(position['x']) - at.x, y: Number(position['y']) - at.y });
    }
    const placed = box.children.filter(settle);
    const around = placed.length === 0 ? [] : box.children;
    const now = boxes.get(box.id)!;
    const size = {
      width: Number(position?.['width'] ?? now.width),
      height: Number(position?.['height'] ?? now.height),
    };
    if (around.length > 0) {
      const rest = around.filter((child) => !placed.includes(child));
      const taken = extent(placed.map((child) => boxes.get(child.id)!));
      below(rest, taken, boxes, move);
      const inner = extent(around.map((child) => boxes.get(child.id)!));
      const corner = position === undefined ? undefined : now;
      const x = Math.min(corner?.x ?? Infinity, inner.x - FRAME.side);
      const y = Math.min(corner?.y ?? Infinity, inner.y - FRAME.top);
      const right = Math.max(
        (corner?.x ?? x) + (corner ? size.width : 0),
        inner.x + inner.width + FRAME.side,
      );
      const bottom = Math.max(
        (corner?.y ?? y) + (corner ? size.height : 0),
        inner.y + inner.height + FRAME.side,
      );
      boxes.set(box.id, { x, y, width: Math.max(right - x, BOX.width), height: bottom - y });
    } else {
      boxes.set(box.id, { ...now, ...size });
    }
    return position !== undefined || placed.length > 0;
  };
  const placed = roots.filter(settle);
  if (placed.length > 0) {
    const rest = roots.filter((root) => !placed.includes(root));
    below(rest, extent(placed.map((root) => boxes.get(root.id)!)), boxes, move);
  }
  const vertices = new Map(
    list(entity['vertices']).map((item) => [
      String(item['relationship']),
      list(item['points']).map((point) => ({ x: Number(point['x']), y: Number(point['y']) })),
    ]),
  );
  for (const link of links) {
    bends.delete(link.identifier);
    const points = vertices.get(link.entity ?? '');
    if (points !== undefined) bends.set(link.identifier, points);
  }
  // A diagram has no negative coordinates.
  const xs = [...boxes.values(), ...[...bends.values()].flat()].map((point) => point.x);
  const ys = [...boxes.values(), ...[...bends.values()].flat()].map((point) => point.y);
  const by = { x: Math.max(0, -Math.min(...xs)), y: Math.max(0, -Math.min(...ys)) };
  for (const root of roots) move(root, by);
  for (const [id, points] of bends) {
    bends.set(
      id,
      points.map((point) => ({ x: point.x + by.x, y: point.y + by.y })),
    );
  }
}

/** Moves boxes, as they are to each other, below a rectangle. */
function below(
  rest: readonly Box[],
  taken: Rectangle,
  boxes: ReadonlyMap<string, Rectangle>,
  move: (box: Box, by: Point) => void,
): void {
  if (rest.length === 0) return;
  const now = extent(rest.map((box) => boxes.get(box.id)!));
  for (const box of rest) {
    move(box, { x: taken.x - now.x, y: taken.y + taken.height + 60 - now.y });
  }
}

function extent(rectangles: readonly Rectangle[]): Rectangle {
  const x = Math.min(...rectangles.map((rectangle) => rectangle.x));
  const y = Math.min(...rectangles.map((rectangle) => rectangle.y));
  return {
    x,
    y,
    width: Math.max(...rectangles.map((rectangle) => rectangle.x + rectangle.width)) - x,
    height: Math.max(...rectangles.map((rectangle) => rectangle.y + rectangle.height)) - y,
  };
}
