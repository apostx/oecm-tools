import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { loadModel, type ModelResult } from '@oecm/core';
import { BpmnModdle } from 'bpmn-moddle';
import { describe, expect, it } from 'vitest';
import { bpmn } from '../src/index.ts';
import { bpmnId } from '../src/bpmn.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const XSD = join(repository, 'node_modules/bpmn-moddle/resources/bpmn/xsd/BPMN20.xsd');

async function loadConstructs(): Promise<ModelResult> {
  return loadModel(join(repository, 'packages/export/test/fixtures/bpmn/oecm.yaml'));
}

/** A file read with bpmn-moddle, the parser of bpmn.io, which warns about anything it cannot read. */
async function read(content: string): Promise<Json> {
  const { rootElement, warnings } = await new BpmnModdle().fromXML(content);
  expect(warnings.map((warning: Json) => warning.message)).toEqual([]);
  return rootElement as Json;
}

/** The extension properties of an element, as name and value. */
function properties(element: Json): Record<string, string> {
  const values = (element.extensionElements?.values ?? []) as Json[];
  return Object.fromEntries(values.map((value) => [value['name'], value['value']]));
}

const MESSAGE_PATTERNS = ['one-way', 'publish-subscribe', 'point-to-point', 'streaming', 'batch'];

/**
 * Checks that a file holds what the model gives, as spec/formats/bpmn.md maps it: a process for the
 * flow and each subflow it calls, a node for each step, its performer, the conditions of choices,
 * the phases as groups, sequence flows that connect every node, and a diagram of all of them.
 */
async function expectReadBack(result: ModelResult, flowId: string, content: string): Promise<void> {
  const normalized = result.normalized as Json;
  const definitions = await read(content);
  const roots = definitions['rootElements'] as Json[];
  const processes = new Map(
    roots.filter((root) => root.$type === 'bpmn:Process').map((process) => [process.id, process]),
  );
  const called = new Set([flowId]);
  const queue = [flowId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const flow = normalized['flows'][id];
    const process = processes.get(bpmnId('flow', id));
    expect(process, id).toBeDefined();
    expect(process!.name).toBe(flow['name'] ?? id.split('/').pop());
    expect(process!.isExecutable).toBe(false);
    const nodes = new Map<string, Json>(
      (process!.flowElements as Json[]).map((element) => [element.id, element]),
    );
    const at = (local: string): Json => {
      const node = nodes.get(`${process!.id}__${local}`);
      expect(node, `${id}: ${local}`).toBeDefined();
      return node!;
    };
    expect(at('start').$type).toBe('bpmn:StartEvent');
    if (flow['trigger'] !== undefined) expect(at('start').name).toBe(flow['trigger']);
    const walk = (steps: Json[], path: string): void => {
      steps.forEach((step, index) => {
        const base = step['id'] === undefined ? `${path}-${index + 1}` : `step-${step['id']}`;
        const kind = step['kind'];
        const types = (node: Json): string[] => [
          node.$type,
          ...((node.eventDefinitions ?? []) as Json[]).map((definition) => definition.$type),
        ];
        if (kind === 'interaction' || kind === 'action') {
          const interaction = normalized['interactions'][step['interaction']] ?? {};
          const performer = kind === 'action' ? step['performer'] : interaction['source'];
          const actor = normalized['actors']?.[performer] !== undefined;
          const message =
            interaction['style'] === 'asynchronous' ||
            MESSAGE_PATTERNS.includes(interaction['pattern']);
          const type =
            step['leg'] === 'response'
              ? 'bpmn:ReceiveTask'
              : actor
                ? 'bpmn:UserTask'
                : message && kind === 'interaction'
                  ? 'bpmn:SendTask'
                  : 'bpmn:ServiceTask';
          const node = at(base);
          expect(node.$type, base).toBe(type);
          expect(node.resources[0].resourceRef.id).toBe(bpmnId('resource', performer));
          if (step['description'] !== undefined) {
            expect(node.name).toBe(step['description'].replace(/[\u0000-\u001F]/g, ''));
          }
          if (kind === 'interaction')
            expect(properties(node)['interaction']).toBe(step['interaction']);
          if (step['retry'] !== undefined) {
            expect(JSON.parse(properties(node)['retry']!)).toEqual(step['retry']);
          }
          if (step['onFailure'] !== undefined) {
            const boundary = at(`${base}-failure`);
            expect(types(boundary)).toEqual(['bpmn:BoundaryEvent', 'bpmn:ErrorEventDefinition']);
            expect(boundary.attachedToRef.id).toBe(node.id);
            expect(boundary.name).toBe(step['onFailure']['description']);
            walk(step['onFailure']['steps'], `${base}-f`);
          }
        } else if (kind === 'choice' || kind === 'parallel') {
          const type =
            kind === 'parallel'
              ? 'bpmn:ParallelGateway'
              : step['inclusive']
                ? 'bpmn:InclusiveGateway'
                : 'bpmn:ExclusiveGateway';
          const split = at(`${base}-split`);
          expect(split.$type).toBe(type);
          const outgoing = (process!.flowElements as Json[]).filter(
            (element) => element.$type === 'bpmn:SequenceFlow' && element.sourceRef.id === split.id,
          );
          expect(outgoing).toHaveLength(step['branches'].length);
          step['branches'].forEach((branch: Json, number: number) => {
            const label = kind === 'choice' ? branch['condition'] : branch['name'];
            expect(outgoing.map((flowElement) => flowElement.name)).toContain(label);
            if (kind === 'choice') {
              const out = outgoing.find((flowElement) => flowElement.name === label)!;
              expect(out.conditionExpression.body).toBe(branch['condition']);
              if (branch['default']) expect(split.default.id).toBe(out.id);
            }
            walk(branch['steps'] ?? [], `${base}-b${number + 1}`);
          });
        } else if (kind === 'wait') {
          const message = step['message'];
          if (step['timeout'] === undefined) {
            expect(types(at(base))).toEqual(
              message === undefined
                ? ['bpmn:ReceiveTask']
                : ['bpmn:IntermediateCatchEvent', 'bpmn:MessageEventDefinition'],
            );
          } else if (message === undefined && step['onTimeout'] === undefined) {
            expect(types(at(base))).toEqual([
              'bpmn:IntermediateCatchEvent',
              'bpmn:TimerEventDefinition',
            ]);
            expect(at(base).eventDefinitions[0].timeDuration.body).toBe(step['timeout']);
          } else {
            expect(at(base).$type).toBe('bpmn:EventBasedGateway');
            const timer = at(`${base}-timeout`);
            expect(timer.eventDefinitions[0].timeDuration.body).toBe(step['timeout']);
            if (message !== undefined) {
              expect(at(`${base}-wait`).eventDefinitions[0].messageRef.id).toBe(
                bpmnId('message', message),
              );
            }
            walk(step['onTimeout']?.['steps'] ?? [], `${base}-t`);
          }
        } else if (kind === 'subflow') {
          expect(at(base).$type).toBe('bpmn:CallActivity');
          expect(at(base).calledElement).toBe(bpmnId('flow', step['flow']));
          if (!called.has(step['flow'])) {
            called.add(step['flow']);
            queue.push(step['flow']);
          }
        } else {
          const definition = {
            failure: 'bpmn:ErrorEventDefinition',
            cancelled: 'bpmn:TerminateEventDefinition',
          }[step['outcome'] as string];
          expect(types(at(base))).toEqual(['bpmn:EndEvent', ...(definition ? [definition] : [])]);
        }
      });
    };
    walk(flow['steps'], 'at');

    // Every node but the start has a way in, and every node but the ends a way out.
    const flows = (process!.flowElements as Json[]).filter(
      (element) => element.$type === 'bpmn:SequenceFlow',
    );
    for (const node of nodes.values()) {
      if (node.$type === 'bpmn:SequenceFlow') continue;
      const into = flows.filter((flowElement) => flowElement.targetRef.id === node.id);
      const out = flows.filter((flowElement) => flowElement.sourceRef.id === node.id);
      if (!['bpmn:StartEvent', 'bpmn:BoundaryEvent'].includes(node.$type))
        expect(into.length, node.id).toBeGreaterThan(0);
      if (node.$type !== 'bpmn:EndEvent') expect(out.length, node.id).toBeGreaterThan(0);
    }

    // The phases are groups of the values of a category.
    const groups = ((process!.artifacts ?? []) as Json[]).filter(
      (artifact) => artifact.$type === 'bpmn:Group',
    );
    expect(groups.map((group) => group.categoryValueRef.value)).toEqual(
      (flow['phases'] ?? []).map((phase: Json) => phase['name']),
    );

    // The diagram has a shape for each node and group, and an edge for each sequence flow.
    const diagram = (definitions['diagrams'] as Json[]).find(
      (candidate) => candidate.plane.bpmnElement.id === process!.id,
    );
    const drawn = new Set(
      (diagram!.plane.planeElement as Json[]).map((element) => element.bpmnElement.id),
    );
    for (const element of [...nodes.values(), ...groups])
      expect(drawn.has(element.id), element.id).toBe(true);
  }
  expect([...processes.keys()].sort()).toEqual([...called].map((id) => bpmnId('flow', id)).sort());
}

describe('BPMN export', () => {
  it('exports the example as expected', async () => {
    const result = bpmn.export(await loadExample());
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['orders/ordering-flow.bpmn']);
    await expectGolden('platform/bpmn', result);
  });

  it('exports every construct, and reports what XML cannot hold', async () => {
    const result = bpmn.export(await loadConstructs());
    expect(messages(result)).toEqual([
      'export-changed: XML 1.0 cannot hold the control characters of the text; they are left out',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/flows/checkout/steps/1/description',
    ]);
    expect(result.files.map((file) => file.path)).toEqual(['checkout.bpmn', 'payment.bpmn']);
    await expectGolden('bpmn', result);
  });

  it('writes files that bpmn.io reads, with every step, branch, phase and shape', async () => {
    for (const result of [await loadExample(), await loadConstructs()]) {
      const flows = Object.keys((result.normalized as Json)['flows']);
      const files = bpmn.export(result).files;
      for (const [index, flow] of flows.sort().entries()) {
        await expectReadBack(result, flow, files[index]!.content);
      }
    }
  });

  it('writes the members that BPMN has no place for as properties', async () => {
    const definitions = await read(bpmn.export(await loadConstructs()).files[0]!.content);
    const process = (definitions['rootElements'] as Json[]).find(
      (root) => root.id === 'flow-checkout',
    )!;
    expect(process.documentation[0].text).toBe(
      'A customer pays for the basket, from the cart to the receipt.',
    );
    expect(properties(process)).toEqual({
      summary: 'A customer pays for the basket.',
      domain: 'sales',
      links: '[{"url":"https://wiki.example.com/checkout"}]',
      owner: 'shop-team',
      title: 'Checkout',
    });
    const node = (id: string): Json =>
      (process.flowElements as Json[]).find((element) => element.id === `flow-checkout__${id}`)!;
    expect(properties(node('start'))).toEqual({ startedBy: 'customer' });
    expect(properties(node('at-2'))).toMatchObject({ environments: 'production' });
    expect(properties(node('at-3-b2-1'))).toMatchObject({ asyncBoundary: 'true' });
    expect(properties(node('at-7'))).toEqual({ 'x-sla': '4h', manual: 'true' });
    const vouchers = (process.flowElements as Json[]).find(
      (element) => element.name === 'Vouchers',
    )!;
    expect(properties(vouchers)).toEqual({ 'x-review': 'open' });
    const payment = (process.artifacts as Json[]).find((artifact) =>
      artifact.id.endsWith('group-payment'),
    )!;
    expect(payment.documentation[0].text).toBe('Until the money is in.');
    expect(properties(payment)).toEqual({ title: 'Paying' });
    const resources = (definitions['rootElements'] as Json[]).filter(
      (root) => root.$type === 'bpmn:Resource',
    );
    expect(resources.map((resource) => resource.name)).toEqual([
      'Cart service',
      'Clerk',
      'Customer',
      'Web shop',
    ]);
  });

  it('writes the same bytes for the same model', async () => {
    const first = bpmn.export(await loadConstructs()).files.map((file) => file.content);
    expect(bpmn.export(await loadConstructs()).files.map((file) => file.content)).toEqual(first);
  });

  it('gives no files for a model without flows', async () => {
    expect(bpmn.export(await modelOf('name: Empty\n')).files).toEqual([]);
  });
});

/** Whether xmllint is at hand, to check the files against the XML schema of BPMN. */
function hasXmllint(): boolean {
  try {
    execFileSync('xmllint', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasXmllint())('BPMN export, checked with the XML schema', () => {
  it('writes files that the XML schema of BPMN 2.0 validates', async () => {
    for (const result of [await loadExample(), await loadConstructs()]) {
      for (const file of bpmn.export(result).files) {
        const out = execFileSync('xmllint', ['--nonet', '--noout', '--schema', XSD, '-'], {
          input: file.content,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        expect(out, file.path).toBe('');
      }
    }
  });
});
