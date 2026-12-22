/// <reference lib="dom" />
/**
 * The files open in the viewers of their formats, in Chromium, when OECM_BROWSER is set and
 * Playwright can be loaded: BPMN files in bpmn.io, OpenAPI documents in Swagger UI and AsyncAPI
 * documents in the AsyncAPI React component, the viewer of AsyncAPI Studio. Each file opens
 * without an error, and the viewer shows every element of it.
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadModel } from '@oecm/core';
import { BpmnModdle } from 'bpmn-moddle';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { EXPORTERS } from '../src/index.ts';
import { repository, specification } from './helpers.ts';

const BROWSER = process.env['OECM_BROWSER'] !== undefined;
const require = createRequire(import.meta.url);
const modules = join(repository, 'node_modules');

interface Page {
  setContent(html: string): Promise<void>;
  addScriptTag(options: { path: string }): Promise<unknown>;
  evaluate<T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
  waitForSelector(selector: string, options?: { timeout?: number }): Promise<unknown>;
  waitForFunction<A>(
    fn: (arg: A) => boolean,
    arg: A,
    options?: { timeout?: number },
  ): Promise<unknown>;
  on(event: 'pageerror', listener: (error: Error) => void): void;
  close(): Promise<void>;
}
interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

/** The files that a format writes for the platform example and for its own test model. */
async function files(format: string): Promise<Array<{ path: string; content: string }>> {
  const models = [join(specification, 'examples/platform/oecm.yaml')];
  const own = join(repository, 'packages/export/test/fixtures', format, 'oecm.yaml');
  if (existsSync(own)) models.push(own);
  const out: Array<{ path: string; content: string }> = [];
  for (const model of models) {
    const name = model.split('/').at(-2)!;
    for (const file of EXPORTERS[format]!.export(await loadModel(model)).files) {
      out.push({ path: `${name}/${file.path}`, content: file.content });
    }
  }
  return out;
}

describe.skipIf(!BROWSER)('in viewers', () => {
  let browser: Browser;
  beforeAll(async () => {
    const { chromium } = require('playwright') as { chromium: { launch(): Promise<Browser> } };
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  /** A new page with a viewer's script; errors of the page are collected. */
  async function open(script: string, body: string): Promise<[Page, string[]]> {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message.split('\n')[0]!));
    await page.setContent(body);
    await page.addScriptTag({ path: join(modules, script) });
    return [page, errors];
  }

  it('bpmn.io draws every element of each BPMN file', async () => {
    const written = await files('bpmn');
    expect(written.length).toBeGreaterThan(0);
    for (const file of written) {
      const [page, errors] = await open(
        'bpmn-js/dist/bpmn-viewer.production.min.js',
        '<div id="canvas" style="width:1200px;height:800px"></div>',
      );
      const shown = await page.evaluate(async (xml: string) => {
        const viewer = new (window as never as { BpmnJS: new (o: object) => Viewer }).BpmnJS({
          container: '#canvas',
        });
        const { warnings } = await viewer.importXML(xml);
        // A file has a diagram for each process: the flow and the subflows it calls.
        const ids: Array<string | undefined> = [];
        for (const diagram of viewer.getDefinitions().diagrams) {
          const opened = await viewer.open(diagram);
          warnings.push(...opened.warnings);
          ids.push(
            ...viewer
              .get('elementRegistry')
              .getAll()
              .map((e) => e.businessObject?.id),
          );
        }
        return { warnings: warnings.map((warning) => warning.message), ids };
      }, file.content);
      await page.close();
      expect(errors, file.path).toEqual([]);
      expect(shown.warnings, file.path).toEqual([]);
      const { rootElement } = await new BpmnModdle().fromXML(file.content);
      const expected = new Set<string>();
      for (const root of (rootElement as Moddle).rootElements ?? []) {
        if (root.$type !== 'bpmn:Process') continue;
        for (const element of [...(root.flowElements ?? []), ...(root.artifacts ?? [])]) {
          expected.add(element.id);
        }
      }
      const missing = [...expected].filter((id) => !shown.ids.includes(id));
      expect(missing, file.path).toEqual([]);
    }
  });

  it('Swagger UI shows every operation and schema of each OpenAPI document', async () => {
    const written = await files('openapi');
    expect(written.length).toBeGreaterThan(0);
    for (const file of written) {
      const spec = parse(file.content) as OpenApi;
      const [page, errors] = await open(
        'swagger-ui-dist/swagger-ui-bundle.js',
        '<div id="ui"></div>',
      );
      await page.evaluate((document: OpenApi) => {
        (window as never as { SwaggerUIBundle(o: object): void }).SwaggerUIBundle({
          spec: document,
          dom_id: '#ui',
        });
      }, spec);
      // Swagger UI lists webhooks as operations by their names.
      const items = [...Object.entries(spec.paths ?? {}), ...Object.entries(spec.webhooks ?? {})];
      const operations = items.flatMap(([path, item]) =>
        Object.keys(item)
          .filter((key) => METHODS.has(key))
          .map((method) => `${method.toUpperCase()} ${path}`),
      );
      if (operations.length > 0) await page.waitForSelector('.opblock', { timeout: 20000 });
      else await page.waitForSelector('.information-container', { timeout: 20000 });
      const shown = await page.evaluate(
        () => ({
          operations: [...document.querySelectorAll('.opblock-summary')].map(
            (block) =>
              `${block.querySelector('.opblock-summary-method')?.textContent} ${block
                .querySelector('[data-path]')
                ?.getAttribute('data-path')}`,
          ),
          schemas: document.querySelectorAll('.models [data-json-schema-level="0"]').length,
          problems: [...document.querySelectorAll('.errors-wrapper')].map((e) => e.textContent),
        }),
        undefined,
      );
      await page.close();
      expect(errors, file.path).toEqual([]);
      expect(shown.problems, file.path).toEqual([]);
      // An operation with several tags is shown under each of them.
      expect([...new Set(shown.operations)].sort(), file.path).toEqual(operations.sort());
      expect(shown.schemas, file.path).toBe(Object.keys(spec.components?.schemas ?? {}).length);
    }
  });

  it('the AsyncAPI viewer shows every server, operation, message and schema', async () => {
    const written = await files('asyncapi');
    expect(written.length).toBeGreaterThan(0);
    for (const file of written) {
      const spec = parse(file.content) as AsyncApi;
      const [page, errors] = await open(
        '@asyncapi/react-component/browser/standalone/index.js',
        '<div id="ui"></div>',
      );
      await page.evaluate((schema: string) => {
        const viewer = (
          window as never as { AsyncApiStandalone: { render(...a: unknown[]): void } }
        ).AsyncApiStandalone;
        viewer.render(
          { schema, config: { show: { sidebar: false } } },
          document.getElementById('ui'),
        );
      }, file.content);
      await page.waitForFunction(
        () => {
          const text = document.getElementById('ui')?.innerText ?? '';
          return (
            text.includes('errors in your') || document.getElementById('introduction') !== null
          );
        },
        undefined,
        { timeout: 20000 },
      );
      const shown = await page.evaluate(
        () => ({
          text: document.getElementById('ui')!.innerText,
          ids: [...document.querySelectorAll('[id]')].map((element) => element.id),
        }),
        undefined,
      );
      await page.close();
      expect(errors, file.path).toEqual([]);
      expect(shown.text, file.path).not.toContain('errors in your');
      const lacking = [
        ...Object.keys(spec.servers ?? {}).map((name) => `server-${name}`),
        ...Object.keys(spec.operations ?? {}).map((name) => `-${name}`),
        ...Object.keys(spec.components?.messages ?? {}).map((name) => `message-${name}`),
        ...Object.keys(spec.components?.schemas ?? {}).map((name) => `schema-${name}`),
      ].filter((id) => !shown.ids.some((shownId) => shownId === id || shownId.endsWith(id)));
      expect(lacking, file.path).toEqual([]);
    }
  });
});

const METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

interface Viewer {
  importXML(xml: string): Promise<{ warnings: Array<{ message: string }> }>;
  getDefinitions(): { diagrams: unknown[] };
  open(diagram: unknown): Promise<{ warnings: Array<{ message: string }> }>;
  get(name: 'elementRegistry'): { getAll(): Array<{ businessObject?: { id: string } }> };
}
interface Moddle {
  $type: string;
  id: string;
  rootElements?: Moddle[];
  flowElements?: Moddle[];
  artifacts?: Moddle[];
}
interface OpenApi {
  paths?: Record<string, Record<string, unknown>>;
  webhooks?: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, unknown> };
}
interface AsyncApi {
  servers?: Record<string, unknown>;
  operations?: Record<string, unknown>;
  components?: { messages?: Record<string, unknown>; schemas?: Record<string, unknown> };
}
