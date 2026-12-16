// Rules of the flows module that the schema cannot state (spec/modules/flows.md).

import { isPlainObject } from './parse.ts';
import { parsePointer } from './pointer.ts';
import type { RuleContext } from './rules.ts';

const COMMON = ['kind', 'id', 'description', 'environments', 'exceptEnvironments', 'properties'];

/** The members of each kind of step, besides the common ones and extensions. */
const KIND_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  interaction: ['interaction', 'leg', 'asyncBoundary', 'retry', 'onFailure'],
  action: ['performer', 'asyncBoundary', 'retry', 'onFailure'],
  choice: ['inclusive', 'branches'],
  parallel: ['branches'],
  wait: ['message', 'timeout', 'onTimeout'],
  subflow: ['flow'],
  end: ['outcome'],
};

interface Written {
  id: string;
  tokens: string[];
}

export function checkFlows(context: RuleContext): void {
  for (const entity of context.entities.values()) {
    if (entity.type !== 'flow' || !isPlainObject(entity.value)) continue;
    const base = parsePointer(entity.path);
    const written: Written[] = [];
    walk(context, entity.value['steps'], [...base, 'steps'], written);
    const seen = new Set<string>();
    for (const step of written) {
      if (seen.has(step.id)) {
        context.report('duplicate-name', `another step of the flow has the id "${step.id}"`, [
          ...step.tokens,
          'id',
        ]);
      }
      seen.add(step.id);
    }
    checkPhases(context, entity.value['phases'], [...base, 'phases'], written);
  }
}

/** Checks the steps of a list, in the order they are written, and collects their ids. */
function walk(context: RuleContext, steps: unknown, tokens: string[], written: Written[]): void {
  if (!Array.isArray(steps)) return;
  steps.forEach((step, index) => {
    if (!isPlainObject(step)) return;
    const at = [...tokens, String(index)];
    if (typeof step['id'] === 'string') written.push({ id: step['id'], tokens: at });
    const kind = typeof step['kind'] === 'string' ? step['kind'] : undefined;
    const allowed = kind === undefined ? undefined : KIND_MEMBERS[kind];
    if (allowed !== undefined) {
      for (const member of Object.keys(step)) {
        if (COMMON.includes(member) || allowed.includes(member) || member.startsWith('x-'))
          continue;
        context.report(
          'unknown-member',
          `"${member}" is not a member of a ${kind} step`,
          [...at, member],
          'key',
        );
      }
    }
    if (kind === 'end' && index < steps.length - 1) {
      context.report('invalid-value', 'the flow ends at the step before; no step follows it', [
        ...tokens,
        String(index + 1),
      ]);
    }
    const branches = Array.isArray(step['branches']) ? step['branches'] : [];
    if (kind === 'choice') {
      const defaults = branches.filter(
        (branch) => isPlainObject(branch) && branch['default'] === true,
      );
      if (defaults.length > 1) {
        const last = branches.lastIndexOf(defaults[defaults.length - 1]);
        context.report('invalid-value', 'a choice has one default branch at most', [
          ...at,
          'branches',
          String(last),
          'default',
        ]);
      }
    }
    branches.forEach((branch, position) => {
      if (isPlainObject(branch)) {
        walk(context, branch['steps'], [...at, 'branches', String(position), 'steps'], written);
      }
    });
    for (const path of ['onFailure', 'onTimeout']) {
      const value = step[path];
      if (isPlainObject(value)) walk(context, value['steps'], [...at, path, 'steps'], written);
    }
  });
}

/** Phases have their own ids, start with a step of the flow, and start in the order of the steps. */
function checkPhases(
  context: RuleContext,
  phases: unknown,
  tokens: string[],
  written: Written[],
): void {
  if (!Array.isArray(phases)) return;
  const order = new Map<string, number>();
  written.forEach((step, index) => {
    if (!order.has(step.id)) order.set(step.id, index);
  });
  const ids = new Set<string>();
  let last = -1;
  phases.forEach((phase, index) => {
    if (!isPlainObject(phase)) return;
    const at = [...tokens, String(index)];
    if (typeof phase['id'] === 'string') {
      if (ids.has(phase['id'])) {
        context.report('duplicate-name', `another phase of the flow has the id "${phase['id']}"`, [
          ...at,
          'id',
        ]);
      }
      ids.add(phase['id']);
    }
    const start = phase['start'];
    if (typeof start !== 'string') return;
    const position = order.get(start);
    if (position === undefined) {
      context.report('unknown-name', `the flow has no step "${start}"`, [...at, 'start']);
      return;
    }
    if (position <= last) {
      context.report(
        'invalid-value',
        'phases start in the order of the steps: this one starts before the phase before it, or with the same step',
        [...at, 'start'],
      );
    }
    last = Math.max(last, position);
  });
}
