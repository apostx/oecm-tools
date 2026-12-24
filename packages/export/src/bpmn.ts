// BPMN 2.0.2: a process model for each flow, with its diagram, which bpmn.io and Camunda Modeler
// open. spec/formats/bpmn.md has the coverage matrix.

import { MODEL_RECORD_MEMBERS, SPEC_VERSION } from '@oecm/core';
import type { Exporter } from './index.ts';
import { compare, list, record, text, texts, uniqueDiagnostics, View, type Json } from './view.ts';
import { escapeAttribute, escapeText, NOT_XML } from './xml.ts';

export const BPMN_NAMESPACE = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const BPMNDI = 'http://www.omg.org/spec/BPMN/20100524/DI';
const DC = 'http://www.omg.org/spec/DD/20100524/DC';
const DI = 'http://www.omg.org/spec/DD/20100524/DI';
const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
/** The vocabulary of the members that BPMN has no place for, as for SKOS. */
export const OECM_VOCABULARY = 'https://apostx.github.io/open-enterprise-context-model/vocab/1/';

/** The size of the shapes of the diagram, a task without its text, and the space between them. */
const SIZES: Record<string, readonly [number, number]> = {
  task: [150, 80],
  event: [36, 36],
  gateway: [50, 50],
};
const GAP = 50;
const ROW_GAP = 60;
const MARGIN = 100;
/** The texts of the diagram, as bpmn.io writes them: in tasks, and as labels beside the others. */
const TASK_TEXT = { size: 12, width: SIZES['task']![0] - 10 };
const LABEL_TEXT = { size: 11, width: 90 };
/** The height of the icon of a task, above its text and, as the text is in the middle, below. */
const TASK_ICON = 23;
/** The space between a label and what it is about. */
const LABEL_GAP = 4;
/** From a gateway to its branches, when they have names: the space beside its own name. */
const BRANCH_GAP = 25 + LABEL_TEXT.width + 10;

/** The members of a step that BPMN writes otherwise than as properties, by kind. */
const STEP_MEMBERS: Record<string, readonly string[]> = {
  interaction: ['interaction', 'leg', 'onFailure'],
  action: ['performer', 'onFailure'],
  choice: ['branches', 'inclusive'],
  parallel: ['branches'],
  wait: ['message', 'timeout', 'onTimeout'],
  subflow: ['flow'],
  end: ['outcome'],
};

/** The members of a flow that BPMN writes otherwise than as properties. */
const FLOW_MEMBERS = [
  ...['name', 'description', 'summary', 'formats', 'steps', 'phases'],
  ...['trigger', 'startedBy'],
];

/** The interaction patterns of messages: their steps send rather than call. */
const MESSAGE_PATTERNS = new Set([
  'one-way',
  'publish-subscribe',
  'point-to-point',
  'streaming',
  'batch',
]);

export const bpmn: Exporter = {
  id: 'bpmn',
  name: 'BPMN',
  target: 'BPMN 2.0.2 process models with diagrams',
  export(result) {
    const view = new View(result);
    const files = view.all('flows').map(([id]) => ({
      path: `${id}.bpmn`,
      content: new BpmnWriter(view, id).write(),
    }));
    return { files, diagnostics: uniqueDiagnostics(view.diagnostics) };
  },
};

/** An XML identifier for a qualified identifier: "/" is not allowed in an xs:ID. */
export function bpmnId(prefix: string, id: string): string {
  return `${prefix}-${id.replace('/', '--')}`;
}

interface Property {
  name: string;
  value: string;
}

/** A flow node: an event, an activity or a gateway, with its place in the diagram. */
interface Node {
  id: string;
  tag: string;
  shape: 'task' | 'event' | 'gateway';
  name?: string;
  attributes: Array<[string, string]>;
  /** The XML of what the node holds besides its documentation and properties. */
  body: string[];
  properties: Property[];
  documentation?: string;
  /** The phase the node is in. */
  phase?: string;
  /** Where its step is in the flow, for reports. */
  at: Array<string | number>;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Where its name is, when that is not inside. */
  label?: Rectangle;
}

interface Rectangle {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SequenceFlow {
  id: string;
  source: string;
  target: string;
  name?: string;
  condition?: string;
  properties: Property[];
  at: Array<string | number>;
  via?: Exit['via'];
}

/** Where a path goes on from: a node, with what the flow from it says. */
interface Exit {
  from: string;
  name?: string;
  condition?: string;
  isDefault?: boolean;
  /** The members of a branch that BPMN has no place for. */
  properties?: Property[];
  /** Where the branch is in the flow, for reports. */
  at?: Array<string | number>;
  /** The band of an empty branch, which the flow goes along. */
  via?: { box: Box & { kind: 'split' }; index: number };
}

/** A part of the diagram: its width and height, and the height of its main line. */
type Box =
  | { kind: 'node'; node: Node; w: number; h: number; a: number }
  | { kind: 'row'; items: Box[]; w: number; h: number; a: number }
  | {
      kind: 'split';
      split: Node;
      branches: Box[];
      join?: Node;
      /** The space between the gateway and its branches. */
      gap: number;
      /** The heights of the main lines of the branches, once placed. */
      lines?: number[];
      w: number;
      h: number;
      a: number;
    }
  | {
      kind: 'attached';
      main: Box & { kind: 'node' };
      boundary: Node;
      below: Box;
      w: number;
      h: number;
      a: number;
    };

/** The result of writing steps: the node they start with, where they go on from, their box. */
interface Part {
  entry?: string;
  exits: Exit[];
  box: Box;
}

class ProcessWriter {
  readonly #view: View;
  readonly #flow: string;
  readonly #processId: string;
  readonly nodes: Node[] = [];
  readonly flows: SequenceFlow[] = [];
  /** The resources that perform activities, and the messages that events wait for. */
  readonly resources = new Set<string>();
  readonly messages = new Set<string>();
  readonly subflows = new Set<string>();
  readonly #phases: Json[];
  #phase: string | undefined;
  /** Where the step being written is in the flow. */
  #at: Array<string | number> = [];

  constructor(view: View, flow: string) {
    this.#view = view;
    this.#flow = flow;
    this.#processId = bpmnId('flow', flow);
    this.#phases = list(view.get(flow)?.['phases']);
  }

  /** The process element and its diagram. */
  write(): { process: string[]; diagram: string[]; categories: string[] } {
    const view = this.#view;
    const flow = view.get(this.#flow) ?? {};
    const startedBy = texts(flow['startedBy']);
    const start = this.#node('start', 'startEvent', 'event', text(flow['trigger']), {
      properties: startedBy.length > 0 ? [{ name: 'startedBy', value: startedBy.join(', ') }] : [],
    });
    const steps = this.#steps(list(flow['steps']), 'at', ['steps']);
    const items: Box[] = [leaf(start)];
    let exits: Exit[] = [{ from: start.id }];
    if (steps.entry !== undefined) {
      this.#connect(exits, steps.entry);
      items.push(steps.box);
      exits = steps.exits;
    }
    if (exits.length > 0) {
      // A flow that does not end with an end step ends after its last step.
      const end = this.#node('end', 'endEvent', 'event', undefined, {});
      this.#connect(exits, end.id);
      items.push(leaf(end));
    }
    const box = row(items);
    place(box, MARGIN, MARGIN);

    const process: string[] = [];
    const id = this.#processId;
    process.push(
      `<bpmn:process id="${id}" name="${this.#attribute(view.name(this.#flow), ['name'])}" isExecutable="false">`,
    );
    const description = text(flow['description']) ?? text(flow['summary']);
    if (description !== undefined) {
      process.push(
        `  <bpmn:documentation>${this.#text(description, [text(flow['description']) === undefined ? 'summary' : 'description'])}</bpmn:documentation>`,
      );
    }
    const properties = this.#members(flow, FLOW_MEMBERS);
    if (text(flow['description']) !== undefined && text(flow['summary']) !== undefined) {
      properties.unshift({ name: 'summary', value: String(flow['summary']) });
    }
    process.push(...indent(this.#extensions(properties, [])));
    for (const node of this.nodes) process.push(...indent(this.#nodeXml(node)));
    for (const flowElement of this.flows) process.push(...indent(this.#flowXml(flowElement)));
    const categories: string[] = [];
    const groups: string[] = [];
    const shapes: string[] = [];
    if (this.#phases.length > 0) {
      categories.push(`<bpmn:category id="${id}__phases">`);
      for (const [index, phase] of this.#phases.entries()) {
        const phaseId = `${id}__phase-${String(phase['id'])}`;
        categories.push(
          `  <bpmn:categoryValue id="${phaseId}" value="${this.#attribute(String(phase['name']), ['phases', index, 'name'])}" />`,
        );
        const groupId = `${id}__group-${String(phase['id'])}`;
        const rest = this.#members(phase, ['id', 'name', 'description', 'start']);
        const extensions = this.#extensions(rest, ['phases', index]);
        const documentation = text(phase['description']);
        const inner = [
          ...(documentation === undefined
            ? []
            : [
                `  <bpmn:documentation>${this.#text(documentation, ['phases', index, 'description'])}</bpmn:documentation>`,
              ]),
          ...indent(extensions),
        ];
        groups.push(
          ...(inner.length === 0
            ? [`<bpmn:group id="${groupId}" categoryValueRef="${phaseId}" />`]
            : [
                `<bpmn:group id="${groupId}" categoryValueRef="${phaseId}">`,
                ...inner,
                '</bpmn:group>',
              ]),
        );
        const members = this.nodes.filter((node) => node.phase === String(phase['id']));
        if (members.length > 0) {
          const [x0, y0, x1, y1] = bounds(members.flatMap((node) => [node, node.label ?? node]));
          // Above, there is room for its name, and for viewers to say who performs the tasks.
          shapes.push(shapeXml(groupId, x0 - 20, y0 - 50, x1 - x0 + 40, y1 - y0 + 70));
        }
      }
      categories.push('</bpmn:category>');
    }
    process.push(...indent(groups), '</bpmn:process>');

    const diagram = [
      `<bpmndi:BPMNDiagram id="${id}__diagram">`,
      `  <bpmndi:BPMNPlane id="${id}__plane" bpmnElement="${id}">`,
      ...indent(shapes, 2),
    ];
    for (const node of this.nodes) {
      const { x, y, w, h, label } = node;
      const marker = node.tag === 'exclusiveGateway' ? ' isMarkerVisible="true"' : '';
      diagram.push(...indent([shapeXml(node.id, x, y, w, h, marker, label)], 2));
    }
    const byId = new Map(this.nodes.map((node) => [node.id, node]));
    for (const flowElement of this.flows) {
      const via = flowElement.via;
      const source = byId.get(flowElement.source)!;
      const target = byId.get(flowElement.target)!;
      const line = via === undefined ? undefined : via.box.lines![via.index];
      const points = route(source, target, line);
      diagram.push(
        `    <bpmndi:BPMNEdge id="${flowElement.id}_di" bpmnElement="${flowElement.id}">`,
        ...points.map(([x, y]) => `      <di:waypoint x="${x}" y="${y}" />`),
        ...(flowElement.name === undefined
          ? []
          : indent(labelXml(branchLabel(source, flowElement.name, line ?? points.at(-1)![1])), 3)),
        '    </bpmndi:BPMNEdge>',
      );
    }
    diagram.push('  </bpmndi:BPMNPlane>', '</bpmndi:BPMNDiagram>');
    return { process, diagram, categories };
  }

  // Steps

  #steps(steps: Json[], path: string, at: Array<string | number>): Part {
    const items: Box[] = [];
    let entry: string | undefined;
    let exits: Exit[] = [];
    steps.forEach((step, index) => {
      const outer = this.#at;
      this.#at = [...at, index];
      const part = this.#step(step, `${path}-${index + 1}`);
      this.#at = outer;
      if (entry === undefined) entry = part.entry;
      else this.#connect(exits, part.entry!);
      exits = part.exits;
      items.push(part.box);
    });
    return { entry, exits, box: row(items) };
  }

  #step(step: Json, path: string): Part {
    const view = this.#view;
    const kind = String(step['kind']);
    const stepId = text(step['id']);
    if (stepId !== undefined && this.#phases.some((phase) => phase['start'] === stepId)) {
      this.#phase = String(this.#phases.find((phase) => phase['start'] === stepId)!['id']);
    }
    const base = stepId === undefined ? path : `step-${stepId}`;
    const properties = this.#members(step, [
      'kind',
      'id',
      'description',
      ...(STEP_MEMBERS[kind] ?? []),
    ]);
    const description = text(step['description']);
    switch (kind) {
      case 'interaction': {
        const interaction = String(step['interaction']);
        const entity = view.get(interaction) ?? {};
        const source = String(entity['source']);
        const response = step['leg'] === 'response';
        const message =
          entity['style'] === 'asynchronous' || MESSAGE_PATTERNS.has(text(entity['pattern']) ?? '');
        const tag = response
          ? 'receiveTask'
          : view.type(source) === 'actor'
            ? 'userTask'
            : message
              ? 'sendTask'
              : 'serviceTask';
        const label = description ?? text(entity['name']) ?? text(entity['summary']) ?? interaction;
        properties.unshift(
          { name: 'interaction', value: interaction },
          // Who the performer does it with: the file has no other place that names it.
          { name: 'target', value: view.name(String(entity['target'])) },
          ...(response ? [{ name: 'leg', value: 'response' }] : []),
        );
        return this.#activity(step, base, tag, label, source, properties);
      }
      case 'action': {
        const performer = String(step['performer']);
        const tag = view.type(performer) === 'actor' ? 'userTask' : 'serviceTask';
        return this.#activity(
          step,
          base,
          tag,
          description ?? view.name(performer),
          performer,
          properties,
        );
      }
      case 'choice': {
        const tag = step['inclusive'] === true ? 'inclusiveGateway' : 'exclusiveGateway';
        const branches = list(step['branches']).map((branch, index) => ({
          steps: list(branch['steps']),
          exit: {
            name: String(branch['condition']),
            condition: String(branch['condition']),
            isDefault: branch['default'] === true,
          },
          properties: this.#members(branch, ['condition', 'default', 'steps']),
          path: `${base}-b${index + 1}`,
          at: [...this.#at, 'branches', index],
        }));
        return this.#split(base, tag, description, branches, properties);
      }
      case 'parallel': {
        const branches = list(step['branches']).map((branch, index) => ({
          steps: list(branch['steps']),
          exit: { name: text(branch['name']) },
          properties: this.#members(branch, ['name', 'steps']),
          path: `${base}-b${index + 1}`,
          at: [...this.#at, 'branches', index],
        }));
        return this.#split(base, 'parallelGateway', description, branches, properties);
      }
      case 'wait':
        return this.#wait(step, base, description, properties);
      case 'subflow': {
        const flow = String(step['flow']);
        this.subflows.add(flow);
        const node = this.#node(base, 'callActivity', 'task', description ?? view.name(flow), {
          attributes: [['calledElement', bpmnId('flow', flow)]],
          properties,
        });
        return { entry: node.id, exits: [{ from: node.id }], box: leaf(node) };
      }
      default: {
        // An end step: success ends the flow, failure with an error, cancelled terminates it.
        const outcome = String(step['outcome']);
        const definition =
          outcome === 'failure'
            ? `<bpmn:errorEventDefinition id="${this.#processId}__${base}-error" />`
            : outcome === 'cancelled'
              ? `<bpmn:terminateEventDefinition id="${this.#processId}__${base}-terminate" />`
              : undefined;
        const node = this.#node(base, 'endEvent', 'event', description ?? outcome, {
          body: definition === undefined ? [] : [definition],
          properties,
        });
        return { entry: node.id, exits: [], box: leaf(node) };
      }
    }
  }

  /** An activity, performed by a resource, with its failure path on an error boundary event. */
  #activity(
    step: Json,
    base: string,
    tag: string,
    name: string,
    performer: string,
    properties: Property[],
  ): Part {
    this.resources.add(performer);
    const node = this.#node(base, tag, 'task', name, {
      body: [
        `<bpmn:performer id="${this.#processId}__${base}-performer">`,
        `  <bpmn:resourceRef>${bpmnId('resource', performer)}</bpmn:resourceRef>`,
        '</bpmn:performer>',
      ],
      properties,
    });
    const failure = record(step['onFailure']);
    if (failure === undefined)
      return { entry: node.id, exits: [{ from: node.id }], box: leaf(node) };
    const boundary = this.#node(
      `${base}-failure`,
      'boundaryEvent',
      'event',
      text(failure['description']),
      {
        attributes: [['attachedToRef', node.id]],
        body: [`<bpmn:errorEventDefinition id="${this.#processId}__${base}-failure-error" />`],
        properties: this.#members(failure, ['description', 'steps']),
      },
    );
    const path = this.#path(boundary, list(failure['steps']), `${base}-f`, [
      ...this.#at,
      'onFailure',
      'steps',
    ]);
    return {
      entry: node.id,
      exits: [{ from: node.id }, ...path.exits],
      box: attached(leaf(node), boundary, path.box),
    };
  }

  /** The steps of a path that starts at an event, such as the failure path of a step. */
  #path(event: Node, steps: Json[], path: string, at: Array<string | number>): Part {
    const part = this.#steps(steps, path, at);
    if (part.entry === undefined) return { exits: [{ from: event.id }], box: part.box };
    this.#connect([{ from: event.id }], part.entry);
    return part;
  }

  /** A gateway with branches, joined by a gateway of the same kind when more than one goes on. */
  #split(
    base: string,
    tag: string,
    name: string | undefined,
    branches: Array<{
      steps: Json[];
      exit: Omit<Exit, 'from'>;
      properties: Property[];
      path: string;
      at: Array<string | number>;
    }>,
    properties: Property[],
  ): Part {
    const split = this.#node(`${base}-split`, tag, 'gateway', name, {
      attributes: [['gatewayDirection', 'Diverging']],
      properties,
    });
    const exits: Exit[] = [];
    const boxes: Box[] = [];
    const empty: Exit[] = [];
    for (const branch of branches) {
      const part = this.#steps(branch.steps, branch.path, [...branch.at, 'steps']);
      const exit: Exit = {
        from: split.id,
        ...branch.exit,
        properties: branch.properties,
        at: branch.at,
      };
      if (part.entry === undefined) {
        exits.push(exit);
        empty.push(exit);
      } else {
        this.#connect([exit], part.entry);
        exits.push(...part.exits);
      }
      boxes.push(part.box);
    }
    const box = splitBox(
      split,
      boxes,
      branches.map(({ exit }) => exit.name),
    );
    // An empty branch goes along its band, unless it is the first, on the main line.
    for (const exit of empty) {
      const index = branches.findIndex((branch) => branch.at === exit.at);
      if (index > 0) exit.via = { box: box as Box & { kind: 'split' }, index };
    }
    if (exits.length <= 1) return { entry: split.id, exits, box };
    const joinTag = tag === 'eventBasedGateway' ? 'exclusiveGateway' : tag;
    const join = this.#node(`${base}-join`, joinTag, 'gateway', undefined, {
      attributes: [['gatewayDirection', 'Converging']],
    });
    this.#connect(exits, join.id);
    (box as Box & { kind: 'split' }).join = join;
    box.w += GAP + join.w;
    return { entry: split.id, exits: [{ from: join.id }], box };
  }

  /**
   * A wait: for a message, with a message event; for a time only, with a timer event; for a
   * message or a time, with an event-based gateway; for something else, with a receive task.
   */
  #wait(step: Json, base: string, description: string | undefined, properties: Property[]): Part {
    const view = this.#view;
    const message = text(step['message']);
    const timeout = text(step['timeout']);
    const onTimeout = record(step['onTimeout']);
    if (message !== undefined) this.messages.add(message);
    const catchMessage = (id: string, extra: Property[]): Node =>
      message === undefined
        ? this.#node(id, 'receiveTask', 'task', description ?? 'Wait', { properties: extra })
        : this.#node(id, 'intermediateCatchEvent', 'event', description ?? view.name(message), {
            body: [
              `<bpmn:messageEventDefinition id="${this.#processId}__${id}-message" messageRef="${bpmnId('message', message)}" />`,
            ],
            properties: extra,
          });
    if (timeout === undefined) {
      const node = catchMessage(base, properties);
      return { entry: node.id, exits: [{ from: node.id }], box: leaf(node) };
    }
    const timer = (id: string, name: string | undefined, extra: Property[]): Node =>
      this.#node(id, 'intermediateCatchEvent', 'event', name, {
        body: [
          `<bpmn:timerEventDefinition id="${this.#processId}__${id}-timer">`,
          `  <bpmn:timeDuration xsi:type="bpmn:tFormalExpression">${this.#text(timeout, [...this.#at, 'timeout'])}</bpmn:timeDuration>`,
          '</bpmn:timerEventDefinition>',
        ],
        properties: extra,
      });
    const timeoutProperties =
      onTimeout === undefined ? [] : this.#members(onTimeout, ['description', 'steps']);
    if (message === undefined && onTimeout === undefined) {
      const node = timer(base, description ?? timeout, properties);
      return { entry: node.id, exits: [{ from: node.id }], box: leaf(node) };
    }
    const gateway = this.#node(base, 'eventBasedGateway', 'gateway', description, {
      attributes: [['gatewayDirection', 'Diverging']],
      properties,
    });
    const waited = catchMessage(`${base}-wait`, []);
    const timed = timer(
      `${base}-timeout`,
      text(onTimeout?.['description']) ?? timeout,
      timeoutProperties,
    );
    this.#connect([{ from: gateway.id }], waited.id);
    this.#connect([{ from: gateway.id }], timed.id);
    const path = this.#path(timed, list(onTimeout?.['steps']), `${base}-t`, [
      ...this.#at,
      'onTimeout',
      'steps',
    ]);
    const exits = [{ from: waited.id }, ...path.exits];
    const branches = [leaf(waited), row([leaf(timed), path.box])];
    if (exits.length <= 1)
      return { entry: gateway.id, exits, box: splitBox(gateway, branches, []) };
    const join = this.#node(`${base}-join`, 'exclusiveGateway', 'gateway', undefined, {
      attributes: [['gatewayDirection', 'Converging']],
    });
    this.#connect(exits, join.id);
    return {
      entry: gateway.id,
      exits: [{ from: join.id }],
      box: splitBox(gateway, branches, [], join),
    };
  }

  // Nodes and sequence flows

  #node(
    local: string,
    tag: string,
    shape: Node['shape'],
    name: string | undefined,
    options: { attributes?: Array<[string, string]>; body?: string[]; properties?: Property[] },
  ): Node {
    const [w, height] = SIZES[shape]!;
    const inside = textHeight(name ?? '', TASK_TEXT) + 2 * TASK_ICON;
    const node: Node = {
      id: `${this.#processId}__${local}`,
      tag,
      shape,
      name,
      attributes: options.attributes ?? [],
      body: options.body ?? [],
      properties: options.properties ?? [],
      phase: this.#phase,
      at: this.#at,
      x: 0,
      y: 0,
      w,
      h: shape === 'task' ? Math.max(height, inside) : height,
    };
    this.nodes.push(node);
    return node;
  }

  #connect(exits: Exit[], target: string): void {
    for (const exit of exits) {
      const id = `${this.#processId}__flow-${this.flows.length + 1}`;
      this.flows.push({
        id,
        source: exit.from,
        target,
        name: exit.name,
        condition: exit.condition,
        properties: exit.properties ?? [],
        at: exit.at ?? this.#at,
        via: exit.via,
      });
      if (exit.isDefault) {
        const gateway = this.nodes.find((node) => node.id === exit.from)!;
        gateway.attributes.push(['default', id]);
      }
    }
  }

  #nodeXml(node: Node): string[] {
    const attributes = [`id="${node.id}"`];
    if (node.name !== undefined)
      attributes.push(`name="${this.#attribute(node.name, [...node.at, 'description'])}"`);
    for (const [key, value] of node.attributes) attributes.push(`${key}="${value}"`);
    // The phase of a node is the value of the category of phases that it names.
    const phase =
      node.phase === undefined
        ? []
        : [
            `<bpmn:categoryValueRef>${this.#processId}__phase-${node.phase}</bpmn:categoryValueRef>`,
          ];
    const inner = [...this.#extensions(node.properties, node.at), ...phase, ...node.body];
    const start = `<bpmn:${node.tag} ${attributes.join(' ')}`;
    return inner.length === 0
      ? [`${start} />`]
      : [`${start}>`, ...indent(inner), `</bpmn:${node.tag}>`];
  }

  #flowXml(flowElement: SequenceFlow): string[] {
    const attributes = [
      `id="${flowElement.id}"`,
      ...(flowElement.name === undefined
        ? []
        : [`name="${this.#attribute(flowElement.name, flowElement.at)}"`]),
      `sourceRef="${flowElement.source}"`,
      `targetRef="${flowElement.target}"`,
    ];
    const start = `<bpmn:sequenceFlow ${attributes.join(' ')}`;
    const extensions = this.#extensions(flowElement.properties, flowElement.at);
    if (flowElement.condition === undefined && extensions.length === 0) return [`${start} />`];
    if (flowElement.condition === undefined) {
      return [`${start}>`, ...indent(extensions), '</bpmn:sequenceFlow>'];
    }
    return [
      `${start}>`,
      ...indent(extensions),
      `  <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${this.#text(flowElement.condition, flowElement.at)}</bpmn:conditionExpression>`,
      '</bpmn:sequenceFlow>',
    ];
  }

  // Properties and text

  /** The members of a part of the flow that BPMN has no place for, as properties. */
  #members(part: Json, skip: readonly string[]): Property[] {
    const out: Property[] = [];
    for (const [key, value] of Object.entries(part)) {
      if (skip.includes(key) || key === 'properties' || MODEL_RECORD_MEMBERS.includes(key))
        continue;
      out.push({ name: key, value: stringOf(value) });
    }
    for (const [key, value] of Object.entries(record(part['properties']) ?? {})) {
      out.push({ name: key, value: stringOf(value) });
    }
    return out;
  }

  /** Properties as extension elements of the OECM vocabulary. */
  #extensions(properties: Property[], at: Array<string | number>): string[] {
    if (properties.length === 0) return [];
    return [
      '<bpmn:extensionElements>',
      ...properties.map(
        (property) =>
          `  <oecm:property name="${escapeAttribute(property.name)}" value="${this.#attribute(property.value, [...at, property.name])}" />`,
      ),
      '</bpmn:extensionElements>',
    ];
  }

  #text(value: string, at: Array<string | number>): string {
    return escapeText(this.#clean(value, at));
  }

  #attribute(value: string, at: Array<string | number>): string {
    return escapeAttribute(this.#clean(value, at));
  }

  /** The text without the characters that XML cannot hold; a change is reported. */
  #clean(value: string, at: Array<string | number>): string {
    const cleaned = value.replace(NOT_XML, '');
    if (cleaned !== value) {
      const message = 'XML 1.0 cannot hold the control characters of the text; they are left out';
      this.#view.reportIn('export-changed', message, this.#flow, at);
    }
    return cleaned;
  }
}

class BpmnWriter {
  readonly #view: View;
  readonly #flow: string;

  constructor(view: View, flow: string) {
    this.#view = view;
    this.#flow = flow;
  }

  /** The flow's process, and those of the subflows it calls, each with a diagram. */
  write(): string {
    const view = this.#view;
    const writers: ProcessWriter[] = [];
    const queue = [this.#flow];
    const seen = new Set(queue);
    const written: Array<ReturnType<ProcessWriter['write']>> = [];
    while (queue.length > 0) {
      const writer = new ProcessWriter(view, queue.shift()!);
      written.push(writer.write());
      writers.push(writer);
      for (const subflow of [...writer.subflows].sort(compare)) {
        if (!seen.has(subflow)) {
          seen.add(subflow);
          queue.push(subflow);
        }
      }
    }
    const resources = [...new Set(writers.flatMap((writer) => [...writer.resources]))].sort(
      compare,
    );
    const messages = [...new Set(writers.flatMap((writer) => [...writer.messages]))].sort(compare);
    const out = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<bpmn:definitions xmlns:bpmn="${BPMN_NAMESPACE}" xmlns:bpmndi="${BPMNDI}" xmlns:dc="${DC}" xmlns:di="${DI}" xmlns:xsi="${XSI}" xmlns:oecm="${OECM_VOCABULARY}" id="definitions" targetNamespace="urn:oecm:${this.#flow.replace('/', ':')}" exporter="OECM" exporterVersion="${SPEC_VERSION}">`,
    ];
    for (const resource of resources) {
      out.push(
        `  <bpmn:resource id="${bpmnId('resource', resource)}" name="${escapeAttribute(view.name(resource))}" />`,
      );
    }
    for (const message of messages) {
      out.push(
        `  <bpmn:message id="${bpmnId('message', message)}" name="${escapeAttribute(view.contractName(message))}" />`,
      );
    }
    for (const part of written) out.push(...indent(part.categories));
    for (const part of written) out.push(...indent(part.process));
    for (const part of written) out.push(...indent(part.diagram));
    out.push('</bpmn:definitions>', '');
    return out.join('\n');
  }
}

// Layout: steps from left to right, branches from top to bottom, failure paths below their step.

/** A node with its name: that of an event is below it, and that of a gateway above. */
function leaf(node: Node): Box & { kind: 'node' } {
  const { w, h } = node;
  const name = labelHeight(node);
  if (name === 0) return { kind: 'node', node, w, h, a: h / 2 };
  const above = node.shape === 'gateway' ? name : 0;
  return { kind: 'node', node, w: LABEL_TEXT.width, h: h + name, a: above + h / 2 };
}

/** How much the name of a node takes beside it: none for a task, which has it inside. */
function labelHeight(node: Node): number {
  if (node.shape === 'task' || node.name === undefined) return 0;
  return textHeight(node.name, LABEL_TEXT) + LABEL_GAP;
}

/**
 * The height of a text that is broken into lines of a width. The widths of letters are those of a
 * sans-serif font on average, a little more to be sure.
 */
function textHeight(value: string, { size, width }: { size: number; width: number }): number {
  const letters = Math.floor(width / (size * 0.55));
  let lines = 0;
  for (const paragraph of value.split('\n')) {
    let used = 0;
    lines++;
    for (const word of paragraph.split(/\s+/)) {
      const needed = used === 0 ? word.length : used + 1 + word.length;
      if (needed <= letters) {
        used = needed;
        continue;
      }
      if (used > 0) lines++;
      // A word that is longer than a line goes on in the next one.
      lines += Math.ceil(word.length / letters) - 1;
      used = word.length % letters;
    }
  }
  return Math.ceil(lines * size * 1.2);
}

function row(items: Box[]): Box {
  const shown = items.filter((item) => item.w > 0);
  const a = Math.max(0, ...shown.map((item) => item.a));
  const below = Math.max(0, ...shown.map((item) => item.h - item.a));
  const w = shown.reduce((sum, item) => sum + item.w, 0) + GAP * Math.max(0, shown.length - 1);
  return { kind: 'row', items: shown, w, h: a + below, a };
}

function splitBox(
  split: Node,
  branches: Box[],
  names: Array<string | undefined>,
  join?: Node,
): Box {
  const { w: gw, h: gh } = split;
  const bands = branches.map((branch, index) => {
    // An empty branch is a line straight from the split to the join, or onwards.
    const band = branch.w > 0 ? branch : { ...branch, h: gh, a: gh / 2 };
    // The name of a branch is above its line.
    const name = names[index];
    const above = name === undefined ? 0 : textHeight(name, LABEL_TEXT) + 2 * LABEL_GAP;
    return above > band.a ? shifted(band, above - band.a) : band;
  });
  const gap = names.some((name) => name !== undefined) ? BRANCH_GAP : GAP;
  const inner = Math.max(0, ...bands.map((band) => band.w));
  const w = gw + gap + inner + (join === undefined ? 0 : GAP + gw);
  const a = Math.max(gh / 2 + labelHeight(split), bands[0]?.a ?? 0);
  // The first branch is on the main line, below the top when the gateway is the taller.
  const h =
    a -
    (bands[0]?.a ?? 0) +
    bands.reduce((sum, band) => sum + band.h, 0) +
    ROW_GAP * (bands.length - 1);
  return { kind: 'split', split, branches: bands, join, gap, w, h, a };
}

/** A box with more space above its main line. */
function shifted(box: Box, space: number): Box {
  // An empty box has no items, and only its height counts.
  return {
    kind: 'row',
    items: box.w > 0 ? [box] : [],
    w: box.w,
    h: box.h + space,
    a: box.a + space,
  };
}

/** A task with a failure path: its event at the border, with its name to the left of the path. */
function attached(main: Box & { kind: 'node' }, boundary: Node, below: Box): Box {
  const offset = main.w / 2 + GAP / 2;
  const w = Math.max(main.w, below.w === 0 ? 0 : offset + below.w);
  const h =
    main.h +
    Math.max(
      boundary.h / 2 + labelHeight(boundary),
      below.w === 0 ? boundary.h : ROW_GAP + below.h,
    );
  return { kind: 'attached', main, boundary, below, w, h, a: main.a };
}

/** Sets the places of the nodes of a box whose top left corner is at x, y. */
function place(box: Box, x: number, y: number): void {
  switch (box.kind) {
    case 'node': {
      const { node } = box;
      node.x = x + (box.w - node.w) / 2;
      node.y = y + box.a - node.h / 2;
      placeLabel(node, node.shape === 'gateway' ? 'above' : 'below');
      break;
    }
    case 'row': {
      let left = x;
      for (const item of box.items) {
        place(item, left, y + box.a - item.a);
        left += item.w + GAP;
      }
      break;
    }
    case 'split': {
      const { split, join } = box;
      split.x = x;
      split.y = y + box.a - split.h / 2;
      placeLabel(split, 'above');
      let top = y + box.a - (box.branches[0]?.a ?? 0);
      box.lines = [];
      for (const branch of box.branches) {
        if (branch.w > 0) place(branch, x + split.w + box.gap, top);
        box.lines.push(top + branch.a);
        top += branch.h + ROW_GAP;
      }
      if (join !== undefined) {
        join.x = x + box.w - join.w;
        join.y = y + box.a - join.h / 2;
      }
      break;
    }
    case 'attached': {
      place(box.main, x, y);
      const { boundary, main } = box;
      boundary.x = x + main.w / 2 - boundary.w / 2;
      boundary.y = y + main.h - boundary.h / 2;
      placeLabel(boundary, 'left');
      if (box.below.w > 0) place(box.below, x + main.w / 2 + GAP / 2, y + main.h + ROW_GAP);
      break;
    }
  }
}

/** Places the name of a node beside it: to the left, below it and beside the path that leaves. */
function placeLabel(node: Node, side: 'above' | 'below' | 'left'): void {
  const height = labelHeight(node) - LABEL_GAP;
  if (height <= 0) return;
  const middle = node.x + node.w / 2;
  const { width } = LABEL_TEXT;
  node.label = {
    x: side === 'left' ? middle - width - LABEL_GAP : middle - width / 2,
    y: side === 'above' ? node.y - LABEL_GAP - height : node.y + node.h + LABEL_GAP,
    w: width,
    h: height,
  };
}

/** Where the name of a branch is: above its line, after its gateway. */
function branchLabel(gateway: Node, name: string, line: number): Rectangle {
  const height = textHeight(name, LABEL_TEXT);
  const main = line === gateway.y + gateway.h / 2;
  return {
    // On the main line it is beside the name of the gateway, else beside the line down.
    x: main ? gateway.x + gateway.w + 25 : gateway.x + gateway.w / 2 + LABEL_GAP,
    y: line - LABEL_GAP - height,
    w: LABEL_TEXT.width,
    h: height,
  };
}

/**
 * The waypoints of a sequence flow, at right angles: out of the bottom or top of a gateway that
 * splits and into one that joins, along the line `via` of an empty branch, otherwise from the
 * right of the source to the left of the target.
 */
function route(source: Node, target: Node, via?: number): Array<[number, number]> {
  const { w: sw, h: sh } = source;
  const { w: tw, h: th } = target;
  const s = { cx: source.x + sw / 2, cy: source.y + sh / 2, right: source.x + sw };
  const t = { cx: target.x + tw / 2, cy: target.y + th / 2, left: target.x };
  const out = (y: number): [number, number] => [s.cx, y > s.cy ? source.y + sh : source.y];
  const into = (y: number): [number, number] => [t.cx, y > t.cy ? target.y + th : target.y];
  const splits = source.attributes.some(
    ([key, value]) => key === 'gatewayDirection' && value === 'Diverging',
  );
  const joins = target.attributes.some(
    ([key, value]) => key === 'gatewayDirection' && value === 'Converging',
  );
  if (via !== undefined) {
    return joins
      ? [out(via), [s.cx, via], [t.cx, via], into(via)]
      : [out(via), [s.cx, via], [t.left - GAP / 2, via], [t.left - GAP / 2, t.cy], [t.left, t.cy]];
  }
  if (source.tag === 'boundaryEvent' && s.cy !== t.cy) {
    return [
      [s.cx, source.y + sh],
      [s.cx, t.cy],
      [t.left, t.cy],
    ];
  }
  if (s.cy === t.cy)
    return [
      [s.right, s.cy],
      [t.left, t.cy],
    ];
  if (splits) return [out(t.cy), [s.cx, t.cy], [t.left, t.cy]];
  if (joins) return [[s.right, s.cy], [t.cx, s.cy], into(s.cy)];
  const middle = (s.right + t.left) / 2;
  return [
    [s.right, s.cy],
    [middle, s.cy],
    [middle, t.cy],
    [t.left, t.cy],
  ];
}

/** The smallest rectangle around others: left, top, right, bottom. */
function bounds(shapes: Rectangle[]): [number, number, number, number] {
  const xs = shapes.flatMap(({ x, w }) => [x, x + w]);
  const ys = shapes.flatMap(({ y, h }) => [y, y + h]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function shapeXml(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  extra = '',
  label?: Rectangle,
): string {
  return [
    `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"${extra}>`,
    `  ${boundsXml({ x, y, w, h })}`,
    ...(label === undefined ? [] : indent(labelXml(label))),
    '</bpmndi:BPMNShape>',
  ].join('\n');
}

function labelXml(label: Rectangle): string[] {
  return ['<bpmndi:BPMNLabel>', `  ${boundsXml(label)}`, '</bpmndi:BPMNLabel>'];
}

function boundsXml({ x, y, w, h }: Rectangle): string {
  return `<dc:Bounds x="${x}" y="${y}" width="${w}" height="${h}" />`;
}

function indent(lines: readonly string[], depth = 1): string[] {
  const pad = '  '.repeat(depth);
  return lines.flatMap((line) => line.split('\n')).map((line) => pad + line);
}

/** A member as the value of a property: strings as they are, other values as JSON. */
function stringOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    return value.join(', ');
  return JSON.stringify(value);
}
