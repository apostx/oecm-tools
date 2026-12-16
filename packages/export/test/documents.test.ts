import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Parser } from '@asyncapi/parser';
import { loadModel, type ModelResult } from '@oecm/core';
import { Validator } from '@seriousme/openapi-schema-validator';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { buildSchema } from 'graphql';
import { describe, expect, it } from 'vitest';
import { documents } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';

const avroJs = createRequire(import.meta.url)('avro-js/lib/files.js') as {
  parse(schema: string): unknown;
};

async function loadConstructs(): Promise<ModelResult> {
  const result = await loadModel(
    join(repository, 'packages/export/test/fixtures/documents/oecm.yaml'),
  );
  expect(result.diagnostics).toEqual([]);
  return result;
}

describe('the documents exporter', () => {
  it('writes the content of each document in a file named for its format', async () => {
    const result = documents.export(await loadConstructs());
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual([
      'billing/invoices.openapi.json',
      'catalog-graphql.graphql',
      'catalog-proto.proto',
      'design-note.md',
      'legacy-wsdl.wsdl',
      'notes.txt',
      'order-events.asyncapi.yaml',
      'order-idl.avdl',
      'order-protocol.avpr',
      'order-record.avsc',
      'order-schema.schema.json',
      'orders-openapi.openapi.yaml',
      'status-page.html',
      'stock-openapi.openapi.json',
    ]);
    await expectGolden('documents', result);
  });

  it('keeps every content unchanged, and leaves documents without content out', async () => {
    const model = await loadConstructs();
    const normalized = model.normalized as { documents: Record<string, { content?: string }> };
    const written = new Map(
      documents.export(model).files.map((file) => [file.path.replace(/\.[^/]*$/, ''), file]),
    );
    for (const [id, document] of Object.entries(normalized.documents)) {
      expect(written.get(id)?.content, id).toBe(document.content);
    }
  });

  it('writes files that the parsers of their formats read', async () => {
    const files = documents.export(await loadConstructs()).files;
    const parser = new Parser();
    for (const file of files) {
      if (/\.openapi\.(json|yaml)$/.test(file.path)) {
        // The validator takes a string for YAML or a file name, and an object for JSON.
        const document = file.path.endsWith('.json') ? JSON.parse(file.content) : file.content;
        const { valid, errors } = await new Validator().validate(document);
        expect(errors, file.path).toBeUndefined();
        expect(valid, file.path).toBe(true);
      } else if (file.path.endsWith('.asyncapi.yaml')) {
        const { diagnostics } = await parser.parse(file.content);
        const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 0);
        expect(errors, file.path).toEqual([]);
      } else if (file.path.endsWith('.schema.json')) {
        expect(() => new Ajv2020().compile(JSON.parse(file.content)), file.path).not.toThrow();
      } else if (/\.av(sc|pr)$/.test(file.path)) {
        expect(() => avroJs.parse(file.content), file.path).not.toThrow();
      } else if (file.path.endsWith('.graphql')) {
        expect(() => buildSchema(file.content), file.path).not.toThrow();
      }
    }
  });

  it('writes nothing for a model without contents of documents', async () => {
    expect(documents.export(await loadExample()).files).toEqual([]);
    const result = documents.export(
      await modelOf("documents:\n  d: { format: openapi, url: 'https://docs.example.com/d' }\n"),
    );
    expect(result.files).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });
});
