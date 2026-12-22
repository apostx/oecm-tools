// Structural validation against the normative JSON Schemas, collecting the OECM annotations.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';

export const SPEC_VERSION = '1.1';

const SCHEMA_FILES = [
  'core.schema.json',
  'formats/asyncapi.schema.json',
  'formats/avro.schema.json',
  'formats/backstage.schema.json',
  'formats/calm.schema.json',
  'formats/dbml.schema.json',
  'formats/graphql.schema.json',
  'formats/json-schema.schema.json',
  'formats/openapi.schema.json',
  'formats/protobuf.schema.json',
  'formats/prov.schema.json',
  'formats/skos.schema.json',
  'formats/structurizr.schema.json',
  'modules/business.schema.json',
  'modules/architecture.schema.json',
  'modules/deployment.schema.json',
  'modules/operations.schema.json',
  'modules/source.schema.json',
  'modules/data.schema.json',
  'modules/contracts.schema.json',
  'modules/knowledge.schema.json',
  'modules/glossary.schema.json',
  'modules/documents.schema.json',
  'modules/flows.schema.json',
  'modules/views.schema.json',
  'modules/ai.schema.json',
  'model.schema.json',
];

/** A collection met during validation: the entity type and the map of entities. */
export interface CollectionAnnotation {
  path: string;
  entityType: string;
  value: unknown;
}

/** A reference met during validation, with the entity types it may point to. */
export interface ReferenceAnnotation {
  path: string;
  value: unknown;
  types: string[];
  containment: boolean;
}

export interface SchemaResult {
  valid: boolean;
  errors: ErrorObject[];
  collections: CollectionAnnotation[];
  references: ReferenceAnnotation[];
}

interface Collector {
  collections: CollectionAnnotation[];
  references: ReferenceAnnotation[];
}

let collector: Collector | undefined;
const validators = new Map<string, ValidateFunction>();

const require = createRequire(import.meta.url);

/** Path of a schema file of a version, by default this one, such as "core.schema.json". */
export function schemaPath(file: string, version: string = SPEC_VERSION): string {
  return require.resolve(`@oecm/specification/schemas/${version}/${file}`);
}

/** The JSON Schemas of a version, keyed by file name relative to the version directory. */
export function loadSchemas(
  version: string = SPEC_VERSION,
): Record<string, Record<string, unknown>> {
  const schemas: Record<string, Record<string, unknown>> = {};
  for (const file of SCHEMA_FILES) {
    let path: string;
    try {
      path = schemaPath(file, version);
    } catch {
      continue; // a module of a later version
    }
    schemas[file] = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  }
  return schemas;
}

/**
 * The collections of a version, by the member of the model that holds each, such as "systems":
 * the members of the model whose schema has `x-oecm-collection`.
 */
export function collectionNames(version: string = SPEC_VERSION): string[] {
  const schemas = loadSchemas(version);
  const model = schemas['model.schema.json']?.['$defs'] as Record<string, Record<string, unknown>>;
  const properties = (model?.['model']?.['properties'] ?? {}) as Record<string, { $ref?: string }>;
  return Object.entries(properties).flatMap(([member, schema]) => {
    const [file, pointer] = (schema.$ref ?? '').split('#/$defs/');
    const defs = schemas[file ?? '']?.['$defs'] as
      Record<string, Record<string, unknown>> | undefined;
    return defs?.[pointer ?? '']?.['x-oecm-collection'] === undefined ? [] : [member];
  });
}

/** The members of the model of a version that are not collections, such as "name". */
export function modelMemberNames(version: string = SPEC_VERSION): string[] {
  const schemas = loadSchemas(version);
  const model = schemas['model.schema.json']?.['$defs'] as Record<string, Record<string, unknown>>;
  const collections = new Set(collectionNames(version));
  return Object.keys((model?.['model']?.['properties'] ?? {}) as object).filter(
    (member) => !collections.has(member),
  );
}

function compile(version: string): ValidateFunction {
  // Strict mode keeps the schemas clean; "required" may name members defined through "$ref".
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    strictRequired: false,
    allowUnionTypes: true,
    verbose: true,
  });
  const addFormats = addFormatsModule as unknown as (instance: Ajv2020) => Ajv2020;
  addFormats(ajv);
  ajv.addKeyword({
    keyword: 'x-oecm-collection',
    schemaType: 'string',
    errors: false,
    validate: (
      entityType: string,
      data: unknown,
      _schema: unknown,
      context?: { instancePath: string },
    ) => {
      collector?.collections.push({ path: context?.instancePath ?? '', entityType, value: data });
      return true;
    },
  });
  ajv.addKeyword({
    keyword: 'x-oecm-ref',
    schemaType: 'object',
    errors: false,
    metaSchema: {
      type: 'object',
      required: ['types'],
      properties: {
        types: { type: 'array', items: { type: 'string' }, uniqueItems: true },
        containment: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    validate: (
      annotation: { types: string[]; containment?: boolean },
      data: unknown,
      _schema: unknown,
      context?: { instancePath: string },
    ) => {
      collector?.references.push({
        path: context?.instancePath ?? '',
        value: data,
        types: annotation.types,
        containment: annotation.containment === true,
      });
      return true;
    },
  });
  const schemas = loadSchemas(version);
  for (const [file, schema] of Object.entries(schemas)) {
    index(schema);
    if (file !== 'model.schema.json') ajv.addSchema(schema);
  }
  return ajv.compile(schemas['model.schema.json']!);
}

// Schema objects by "$id", and the "$id" of the file every schema object belongs to.
const schemaById = new Map<string, Record<string, unknown>>();
const baseOf = new WeakMap<object, string>();

function index(schema: Record<string, unknown>): void {
  const id = schema['$id'];
  if (typeof id !== 'string') throw new Error('every schema file needs an "$id"');
  schemaById.set(id, schema);
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object' || baseOf.has(value)) return;
    baseOf.set(value, id);
    for (const child of Object.values(value)) visit(child);
  };
  visit(schema);
}

function resolveSchemaRef(reference: string, base: string): unknown {
  const url = new URL(reference, base);
  let current: unknown = schemaById.get(url.href.replace(/#.*$/, ''));
  const pointer = decodeURIComponent(url.hash.slice(1));
  for (const token of pointer === '' ? [] : pointer.slice(1).split('/')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[token.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return current;
}

interface Members {
  names: Set<string>;
  patterns: RegExp[];
}

const membersCache = new WeakMap<object, Members>();

/** The members an object schema evaluates, through "$ref" and the applicators. */
function membersOf(schema: object): Members {
  const cached = membersCache.get(schema);
  if (cached) return cached;
  const members: Members = { names: new Set(), patterns: [] };
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const node = value as Record<string, unknown>;
    const properties = node['properties'];
    if (properties && typeof properties === 'object') {
      for (const name of Object.keys(properties)) members.names.add(name);
    }
    const patterns = node['patternProperties'];
    if (patterns && typeof patterns === 'object') {
      for (const pattern of Object.keys(patterns)) members.patterns.push(new RegExp(pattern, 'u'));
    }
    const reference = node['$ref'];
    const base = baseOf.get(node);
    if (typeof reference === 'string' && base) visit(resolveSchemaRef(reference, base));
    for (const keyword of ['allOf', 'anyOf', 'oneOf']) {
      const list = node[keyword];
      if (Array.isArray(list)) list.forEach(visit);
    }
    for (const keyword of ['if', 'then', 'else']) visit(node[keyword]);
  };
  visit(schema);
  membersCache.set(schema, members);
  return members;
}

/**
 * Whether `schema`, an object schema, evaluates `member`. When a subschema fails, JSON Schema
 * drops what it evaluated, so "unevaluatedProperties" also reports known members; those reports
 * only repeat the error that made the subschema fail.
 */
export function evaluatesMember(schema: unknown, member: string): boolean {
  if (schema === null || typeof schema !== 'object') return false;
  const members = membersOf(schema);
  return members.names.has(member) || members.patterns.some((pattern) => pattern.test(member));
}

/** Validates a resolved root model. Not reentrant: validations run one at a time. */
export function validateSchema(root: unknown, version: string = SPEC_VERSION): SchemaResult {
  let validator = validators.get(version);
  if (!validator) {
    validator = compile(version);
    validators.set(version, validator);
  }
  const collected: Collector = { collections: [], references: [] };
  collector = collected;
  try {
    const valid = validator(root) as boolean;
    return { valid, errors: [...(validator.errors ?? [])], ...collected };
  } finally {
    collector = undefined;
  }
}
