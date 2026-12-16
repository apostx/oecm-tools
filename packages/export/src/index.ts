// Exporters: each turns a valid model into the files of one format.

import type { Diagnostic, ModelResult } from '@oecm/core';
import { archimate } from './archimate.ts';
import { asyncapi } from './asyncapi.ts';
import { avro } from './avro.ts';
import { backstage } from './backstage.ts';
import { bpmn } from './bpmn.ts';
import { calm } from './calm.ts';
import { dbml } from './dbml.ts';
import { documents } from './documents.ts';
import { dynamodb } from './dynamodb.ts';
import { elasticsearch } from './elasticsearch.ts';
import { graphql } from './graphql.ts';
import { jsonSchema } from './json-schema.ts';
import { mongodb } from './mongodb.ts';
import { openapi } from './openapi.ts';
import { openlineage } from './openlineage.ts';
import { protobuf } from './protobuf.ts';
import { prov } from './prov.ts';
import { skos } from './skos.ts';
import { sql } from './sql.ts';
import { structurizr } from './structurizr.ts';

export interface ExportFile {
  /** Path of the file, relative to the output directory. */
  path: string;
  content: string;
}

export interface ExportResult {
  files: ExportFile[];
  /** Problems that keep the output from being complete or valid in the format. */
  diagnostics: Diagnostic[];
}

export interface Exporter {
  /** The format identifier, as in spec/formats. */
  id: string;
  name: string;
  /** The versions of the format the output conforms to. */
  target: string;
  /** Exports a valid model: one whose normalized form is set. */
  export(model: ModelResult): ExportResult;
}

export const EXPORTERS: Readonly<Record<string, Exporter>> = {
  archimate,
  asyncapi,
  avro,
  backstage,
  bpmn,
  calm,
  dbml,
  documents,
  dynamodb,
  elasticsearch,
  graphql,
  'json-schema': jsonSchema,
  mongodb,
  openapi,
  openlineage,
  protobuf,
  prov,
  skos,
  sql,
  structurizr,
};

export {
  archimate,
  asyncapi,
  avro,
  backstage,
  bpmn,
  calm,
  dbml,
  documents,
  dynamodb,
  elasticsearch,
  graphql,
  jsonSchema,
  mongodb,
  openapi,
  openlineage,
  protobuf,
  prov,
  skos,
  sql,
  structurizr,
};
