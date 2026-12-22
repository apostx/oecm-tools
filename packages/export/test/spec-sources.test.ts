// The coverage matrix of every format against the format's own definition, not against the
// exporter (spec/conformance.md#format-support): each member that the official schema, descriptor
// or parser of the format's version defines is named in the matrix, and each value that the
// schema enumerates is named on the page or in the modules. A construct that the matrix does not
// name is listed below with the row that covers it, or with why it is outside the format's
// version; an entry that nothing needs fails too.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { file_google_protobuf_descriptor } from '@bufbuild/protobuf/wkt';
import { DirectiveLocation, Kind } from 'graphql';
import { describe, expect, it } from 'vitest';
import { ELEMENT_TYPES, MEMBERS, RELATIONSHIP_TYPES, VALUES } from './archimate-definition.ts';
import { repository, specification } from './helpers.ts';
import { names, page, rows } from './matrix.ts';

const require = createRequire(import.meta.url);
const modules = join(repository, 'node_modules');

/** The parser of Structurizr, when Maven has fetched it (CONTRIBUTING.md, "Checks"). */
const STRUCTURIZR_DSL = structurizrDsl(
  join(repository, 'packages/export/test/parsers/structurizr/target/dependency'),
);

function structurizrDsl(directory: string): string | undefined {
  const jars = existsSync(directory) ? readdirSync(directory) : [];
  const dsl = jars.find((file) => /^structurizr-dsl-.*\.jar$/.test(file));
  return dsl === undefined ? undefined : join(directory, dsl);
}

type Json = Record<string, unknown>;

/** A construct of a format: a member or a value, and where the definition has it. */
interface Construct {
  name: string;
  where: string;
}

interface Definition {
  /** The members, such as `info.title` as `title` in `info`. */
  members: Construct[];
  /** The values that the definition enumerates, such as the `in` of a parameter. */
  values: Construct[];
}

/** The members and enumerated values of the definitions of a JSON Schema. */
function fromSchema(
  definitions: Record<string, unknown>,
  skip: (where: string) => boolean,
): Definition {
  const members: Construct[] = [];
  const values: Construct[] = [];
  const walk = (schema: unknown, where: string): void => {
    if (Array.isArray(schema)) return schema.forEach((item) => walk(item, where));
    if (schema === null || typeof schema !== 'object') return;
    const object = schema as Json;
    for (const value of [
      ...(Array.isArray(object['enum']) ? object['enum'] : []),
      object['const'],
    ]) {
      if (typeof value === 'string') values.push({ name: value, where });
    }
    for (const name of Object.keys((object['properties'] as Json | undefined) ?? {})) {
      members.push({ name, where });
    }
    for (const [key, value] of Object.entries(object)) {
      if (['enum', 'const', 'examples', 'default', 'description'].includes(key)) continue;
      // A property named like a keyword, such as `properties`, is a member, not a schema to read.
      if (key === 'properties') Object.values(value as Json).forEach((item) => walk(item, where));
      else if (!['$defs', 'definitions', 'defs'].includes(key)) walk(value, where);
    }
  };
  for (const [where, schema] of Object.entries(definitions)) if (!skip(where)) walk(schema, where);
  return { members, values };
}

/** The definitions of a JSON Schema, its root among them. */
function definitionsOf(schema: Json): Record<string, unknown> {
  const { $defs, definitions, defs, ...root } = schema;
  return { '(root)': root, ...(($defs ?? definitions ?? defs ?? {}) as Json) };
}

const readJson = (path: string): Json => JSON.parse(readFileSync(path, 'utf8')) as Json;

/** The definition of each format's version, from the official schema, descriptor or parser. */
const DEFINITIONS: Record<string, () => Promise<Definition>> = {
  openapi: async () =>
    fromSchema(
      definitionsOf(
        readJson(join(modules, '@seriousme/openapi-schema-validator/schemas/v3.1/schema.json')),
      ),
      () => false,
    ),
  asyncapi: async () => {
    const { definitions, ...root } = readJson(join(modules, '@asyncapi/specs/schemas/3.0.0.json'));
    const short = Object.entries(definitions as Json).map(([key, value]) => [
      key.replace('http://asyncapi.com/definitions/3.0.0/', ''),
      value,
    ]);
    return fromSchema(
      { '(root)': root, ...Object.fromEntries(short) },
      // Bindings are their own specifications, written as they are; the schema formats are those
      // of JSON Schema draft-07, OpenAPI 3.0 and Avro, which the Schema Object rows cover.
      (where) =>
        /\/bindings\/|BindingsObject|draft-07|^schema\.json$|openapiSchema|avroSchema/.test(where),
    );
  },
  'json-schema': async () => {
    const base = join(modules, 'ajv/dist/refs/json-schema-2020-12');
    const vocabularies = readdirSync(join(base, 'meta')).map((file) => [
      file,
      readJson(join(base, 'meta', file)),
    ]);
    return fromSchema(
      Object.fromEntries([...vocabularies, ['schema.json', readJson(join(base, 'schema.json'))]]),
      () => false,
    );
  },
  calm: async () => {
    const base = join(modules, '@finos/calm-schema/schema');
    const all: Definition = { members: [], values: [] };
    for (const file of readdirSync(base)) {
      const found = fromSchema(definitionsOf(readJson(join(base, file))), () => false);
      for (const key of ['members', 'values'] as const) {
        all[key].push(...found[key].map((c) => ({ ...c, where: `${file}#${c.where}` })));
      }
    }
    return all;
  },
  backstage: async () => {
    const base = join(dirname(require.resolve('@backstage/catalog-model')), 'schema');
    const schemas: Json = {};
    const read = async (directory: string): Promise<void> => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) await read(path);
        else if (entry.name.endsWith('.schema.json.esm.js')) {
          schemas[entry.name.replace('.schema.json.esm.js', '')] = (
            (await import(path)) as {
              default: Json;
            }
          ).default;
        }
      }
    };
    await read(base);
    return fromSchema(schemas, () => false);
  },
  protobuf: async () => {
    const members: Construct[] = [];
    const walk = (
      message: (typeof file_google_protobuf_descriptor.messages)[number],
      prefix: string,
    ): void => {
      for (const field of message.fields)
        members.push({ name: field.name, where: prefix + message.name });
      for (const nested of message.nestedMessages) walk(nested, `${prefix}${message.name}.`);
    };
    for (const message of file_google_protobuf_descriptor.messages) walk(message, '');
    return { members, values: [] };
  },
  graphql: async () => ({
    members: Object.values(Kind).map((name) => ({ name, where: 'Kind' })),
    values: Object.values(DirectiveLocation).map((name) => ({ name, where: 'DirectiveLocation' })),
  }),
  structurizr: async () => {
    const out = execFileSync(
      'javap',
      ['-constants', '-cp', STRUCTURIZR_DSL!, 'com.structurizr.dsl.StructurizrDslTokens'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const tokens = [...out.matchAll(/= "([^"]+)";/g)].map((match) => match[1]!);
    return { members: [...new Set(tokens)].map((name) => ({ name, where: 'tokens' })), values: [] };
  },
  // The formats with no machine-readable definition: the constructs of their specifications.
  dbml: async () => ({
    // https://dbml.dbdiagram.io/docs/, as @dbml/core 13 parses it.
    members: [
      ...['Project', 'database_type', 'Note', 'note', 'Table', 'headercolor', 'TableGroup', 'enum'],
      ...['TablePartial', 'pk', 'primary key', 'null', 'not null', 'unique', 'default'],
      ...['increment', 'check', 'checks', 'ref', 'Ref', 'delete', 'update', 'color'],
      ...['indexes', 'type', 'name', 'records', 'Dep', 'DiagramView', 'as'],
      ...['Tables', 'Notes', 'TableGroups', 'Schemas', 'diagram_type', 'Group', 'Link'],
      ...['icon', 'style', 'label', 'stacked', 'proto', 'host'],
    ].map((name) => ({ name, where: 'DBML' })),
    values: [
      '>',
      '<',
      '-',
      '<>',
      'cascade',
      'restrict',
      'set null',
      'set default',
      'no action',
      'none',
      'dashed',
      'top',
      'bottom',
      // The built-in roles of architecture elements.
      ...['Server', 'Function', 'Container', 'Service', 'Registry', 'Database', 'Cache', 'Queue'],
      ...['Topic', 'Storage', 'Bucket', 'Warehouse', 'Search', 'LoadBalancer', 'Proxy', 'VPN'],
      ...['Gateway', 'Firewall', 'Router', 'Secret', 'DNS', 'CDN', 'Internet', 'User', 'Browser'],
      ...['Mobile', 'Team', 'CLI', 'Monitoring', 'Logging', 'Alerting', 'Scheduler', 'Pipeline'],
      ...['Model', 'Agent', 'VectorStore', 'MCP', 'Connector', 'Skill'],
    ].map((name) => ({ name, where: 'DBML' })),
  }),
  avro: async () => ({
    // https://avro.apache.org/docs/1.12.0/specification/
    members: [
      ...['type', 'name', 'namespace', 'doc', 'aliases', 'fields', 'default', 'order'],
      ...['symbols', 'items', 'values', 'size', 'logicalType', 'precision', 'scale'],
      ...['protocol', 'types', 'messages', 'request', 'response', 'errors', 'one-way'],
    ].map((name) => ({ name, where: 'Avro' })),
    values: [
      ...['null', 'boolean', 'int', 'long', 'float', 'double', 'bytes', 'string'],
      ...['record', 'error', 'enum', 'array', 'map', 'fixed', 'decimal', 'big-decimal', 'uuid'],
      ...['date', 'time-millis', 'time-micros', 'timestamp-millis', 'timestamp-micros'],
      ...['timestamp-nanos', 'local-timestamp-millis', 'local-timestamp-micros'],
      ...['local-timestamp-nanos', 'duration', 'ascending', 'descending', 'ignore'],
    ].map((name) => ({ name, where: 'Avro' })),
  }),
  bpmn: async () => {
    // The metamodel of bpmn-moddle, the parser of bpmn.io: BPMN, its diagrams and their elements.
    const definition: Definition = { members: [], values: [] };
    for (const file of ['bpmn', 'bpmndi', 'dc', 'di']) {
      const pkg = readJson(join(modules, `bpmn-moddle/resources/bpmn/json/${file}.json`));
      for (const type of pkg['types'] as Json[]) {
        const name = String(type['name']);
        if (['bpmn', 'bpmndi'].includes(file) && type['isAbstract'] !== true) {
          definition.members.push({ name, where: file });
        }
        for (const property of (type['properties'] ?? []) as Json[]) {
          definition.members.push({ name: String(property['name']), where: `${file}:${name}` });
        }
      }
      for (const enumeration of (pkg['enumerations'] ?? []) as Json[]) {
        for (const literal of enumeration['literalValues'] as Json[]) {
          definition.values.push({
            name: String(literal['name']),
            where: `${file}:${enumeration['name']}`,
          });
        }
      }
    }
    return definition;
  },
  archimate: async () => ({
    // The XML schema of the exchange format: see archimate-definition.ts.
    members: [
      ...[...ELEMENT_TYPES, ...RELATIONSHIP_TYPES].map((name) => ({ name, where: 'xsi:type' })),
      ...Object.entries(MEMBERS).flatMap(([where, names]) =>
        names.map((name) => ({ name, where })),
      ),
    ],
    values: Object.entries(VALUES).flatMap(([where, names]) =>
      names.map((name) => ({ name, where })),
    ),
  }),
  dynamodb: async () => {
    // The resource schema of AWS::DynamoDB::Table, the sections of a template and the attributes
    // of a resource, and the members of a request of BatchWriteItem.
    const table = fromSchema(
      definitionsOf(
        readJson(
          join(repository, 'packages/export/test/parsers/cloudformation/aws-dynamodb-table.json'),
        ),
      ),
      () => false,
    );
    const template = [
      ...['AWSTemplateFormatVersion', 'Description', 'Metadata', 'Parameters', 'Rules'],
      ...['Mappings', 'Conditions', 'Transform', 'Resources', 'Outputs'],
    ].map((name) => ({ name, where: 'template' }));
    const resource = [
      ...['Type', 'Properties', 'Metadata', 'DependsOn', 'Condition', 'DeletionPolicy'],
      ...['UpdatePolicy', 'UpdateReplacePolicy', 'CreationPolicy'],
    ].map((name) => ({ name, where: 'resource' }));
    const batch = [
      ...['PutRequest', 'Item', 'DeleteRequest', 'S', 'N', 'B', 'BOOL', 'NULL', 'M', 'L'],
      ...['SS', 'NS', 'BS'],
    ].map((name) => ({ name, where: 'BatchWriteItem' }));
    return {
      members: [...table.members, ...template, ...resource, ...batch],
      values: table.values,
    };
  },
  openlineage: async () => {
    // The events of OpenLineage 2-0-2 and the dataset and job facets of OpenLineage 1.56.
    const base = join(repository, 'packages/export/test/parsers/openlineage');
    const schemas = readdirSync(base)
      .filter((file) => file.endsWith('.json'))
      .map((file) => [file, readJson(join(base, file))] as const);
    const found = schemas.map(([file, schema]) =>
      fromSchema(
        Object.fromEntries(
          Object.entries(definitionsOf(schema)).map(([where, value]) => [
            `${file}#${where}`,
            value,
          ]),
        ),
        () => false,
      ),
    );
    const facets = schemas
      .filter(([file]) => file !== 'OpenLineage.json')
      .flatMap(([file, schema]) =>
        Object.keys(((schema['properties'] as Json | undefined) ?? {}) as Json).map((name) => ({
          name,
          where: file,
        })),
      );
    return {
      members: [...found.flatMap((definition) => definition.members), ...facets],
      values: found.flatMap((definition) => definition.values),
    };
  },
  prov: async () => {
    // The classes and properties of PROV-O: its starting point, expanded and qualified terms.
    const content = readFileSync(
      join(repository, 'packages/export/test/parsers/prov/prov-o.nq'),
      'utf8',
    );
    const category =
      /^<http:\/\/www\.w3\.org\/ns\/prov#(\w+)> <http:\/\/www\.w3\.org\/ns\/prov#category> "(starting-point|expanded|qualified)"/gm;
    const terms = [...new Set([...content.matchAll(category)].map((match) => match[1]!))];
    return {
      members: terms.map((name) => ({ name: `prov:${name}`, where: 'PROV-O' })),
      values: [],
    };
  },
  elasticsearch: async () => ({
    // Elasticsearch 8.17: the body of a request that creates an index, the members of a mapping
    // and its metadata fields, the mapping parameters of fields, the bulk actions, and the
    // requests of the Console that the files have.
    members: [
      ...['mappings', 'settings', 'aliases'].map((name) => ({ name, where: 'create index' })),
      ...['_meta', 'properties', 'dynamic', 'dynamic_templates', 'runtime', 'date_detection']
        .concat(['numeric_detection', 'subobjects'])
        .map((name) => ({ name, where: 'mapping' })),
      ...['_id', '_index', '_source', '_routing', '_field_names', '_size', '_doc_count']
        .concat(['_ignored', '_tier'])
        .map((name) => ({ name, where: 'metadata fields' })),
      ...['type', 'analyzer', 'search_analyzer', 'normalizer', 'coerce', 'copy_to', 'doc_values']
        .concat(['eager_global_ordinals', 'enabled', 'fielddata', 'fields', 'format'])
        .concat(['ignore_above', 'ignore_malformed', 'index', 'index_options', 'index_phrases'])
        .concat(['index_prefixes', 'meta', 'norms', 'null_value', 'position_increment_gap'])
        .concat(['properties', 'similarity', 'store', 'term_vector'])
        .map((name) => ({ name, where: 'mapping parameters' })),
      ...['index', 'create', 'update', 'delete'].map((name) => ({ name, where: '_bulk' })),
      ...['PUT /<index>', 'POST /<index>/_bulk'].map((name) => ({ name, where: 'Console' })),
    ],
    values: [
      ...['binary', 'boolean', 'keyword', 'constant_keyword', 'wildcard', 'long', 'integer'],
      ...['short', 'byte', 'double', 'float', 'half_float', 'scaled_float', 'unsigned_long'],
      ...['date', 'date_nanos', 'alias', 'object', 'flattened', 'nested', 'join'],
      ...['integer_range', 'float_range', 'long_range', 'double_range', 'date_range'],
      ...['ip_range', 'ip', 'version', 'aggregate_metric_double', 'histogram', 'text'],
      ...['match_only_text', 'completion', 'search_as_you_type', 'semantic_text', 'token_count'],
      ...['dense_vector', 'sparse_vector', 'rank_feature', 'rank_features', 'geo_point'],
      ...['geo_shape', 'point', 'shape', 'percolator'],
    ].map((name) => ({ name, where: 'field types' })),
  }),
  mongodb: async () => ({
    // MongoDB 8.0: the keywords that $jsonSchema takes and its BSON types, the options of
    // db.createCollection and of createIndex, and the index key values; and the mongosh methods
    // and Extended JSON types that the scripts use.
    members: [
      ...['additionalItems', 'additionalProperties', 'allOf', 'anyOf', 'bsonType'],
      ...['dependencies', 'description', 'enum', 'exclusiveMaximum', 'exclusiveMinimum'],
      ...['items', 'maximum', 'maxItems', 'maxLength', 'maxProperties', 'minimum', 'minItems'],
      ...['minLength', 'minProperties', 'not', 'oneOf', 'pattern', 'patternProperties'],
      ...['properties', 'required', 'title', 'type', 'uniqueItems'],
    ]
      .map((name) => ({ name, where: '$jsonSchema' }))
      .concat(
        [
          ...['capped', 'size', 'max', 'timeseries', 'expireAfterSeconds', 'clusteredIndex'],
          ...['changeStreamPreAndPostImages', 'validator', 'validationLevel'],
          ...['validationAction', 'collation', 'storageEngine', 'indexOptionDefaults'],
          ...['viewOn', 'pipeline', 'writeConcern', 'encryptedFields', 'comment'],
        ].map((name) => ({ name, where: 'createCollection' })),
        [
          ...['name', 'unique', 'sparse', 'partialFilterExpression', 'hidden', 'weights'],
          ...['default_language', 'language_override', 'textIndexVersion'],
          ...['2dsphereIndexVersion', 'bits', 'min', 'max', 'wildcardProjection'],
          ...['expireAfterSeconds', 'collation', 'storageEngine'],
        ].map((name) => ({ name, where: 'createIndex' })),
        [
          ...['db.getSiblingDB', 'db.createCollection', 'createIndex', 'insertMany'],
          ...['EJSON.deserialize', '_id'],
        ].map((name) => ({ name, where: 'mongosh' })),
        [
          ...['$numberDecimal', '$numberDouble', '$numberLong', '$numberInt', '$date'],
          ...['$oid'],
        ].map((name) => ({ name, where: 'Extended JSON' })),
      ),
    values: [
      ...['double', 'string', 'object', 'array', 'binData', 'objectId', 'bool', 'date', 'null'],
      ...['regex', 'javascript', 'int', 'timestamp', 'long', 'decimal', 'minKey', 'maxKey'],
    ]
      .map((name) => ({ name, where: 'bsonType' }))
      .concat([
        ...['1', '-1', 'text', '2dsphere', '2d', 'hashed', '$**'].map((name) => ({
          name,
          where: 'index keys',
        })),
      ]),
  }),
  sql: async () => ({
    // The data definition statements of PostgreSQL 16 and MySQL 8.0: the clauses of CREATE TABLE,
    // CREATE INDEX and ALTER TABLE, and the other statements that create objects of a database.
    members: [
      ...['CREATE SCHEMA', 'CREATE DATABASE', 'CREATE TYPE … AS ENUM', 'CREATE TYPE … AS'],
      ...['CREATE DOMAIN', 'CREATE SEQUENCE', 'CREATE FUNCTION', 'CREATE PROCEDURE'],
      ...['CREATE TRIGGER', 'CREATE EXTENSION', 'GRANT', 'REVOKE', 'CREATE ROLE'],
      ...['CREATE POLICY', 'ENABLE ROW LEVEL SECURITY', 'CREATE TABLE', 'CREATE VIEW'],
      ...['CREATE MATERIALIZED VIEW', 'CREATE INDEX', 'INDEX', 'COMMENT ON TABLE', 'COMMENT ='],
      ...['COMMENT ON COLUMN', 'COMMENT ON TYPE', 'COMMENT ON CONSTRAINT', 'COMMENT ON INDEX'],
      ...['COMMENT', 'NOT NULL', 'NULL', 'DEFAULT', 'GENERATED BY DEFAULT AS IDENTITY'],
      ...['AUTO_INCREMENT', 'UNIQUE', 'CHECK', 'CONSTRAINT', 'PRIMARY KEY', 'ENUM'],
      ...['GENERATED ALWAYS AS', 'STORED', 'VIRTUAL', 'COLLATE', 'CHARACTER SET'],
      ...['PARTITION BY', 'INHERITS', 'TABLESPACE', 'UNLOGGED', 'TEMPORARY', 'ENGINE', 'WITH'],
      ...['USING', 'FULLTEXT', 'SPATIAL', 'INCLUDE', 'WHERE', 'NULLS FIRST', 'NULLS LAST'],
      ...['NULLS NOT DISTINCT', 'INVISIBLE', 'CONCURRENTLY', 'EXCLUDE', 'INSERT INTO … VALUES'],
      ...['DEFAULT VALUES', '() VALUES ()', 'ALTER TABLE … ADD … FOREIGN KEY … REFERENCES'],
      ...['ON DELETE', 'ON UPDATE', 'MATCH FULL', 'MATCH PARTIAL', 'MATCH SIMPLE', 'DEFERRABLE'],
      ...['INITIALLY DEFERRED', 'NOT VALID', 'SET standard_conforming_strings'],
    ].map((name) => ({ name, where: 'SQL' })),
    values: [
      ...['CASCADE', 'RESTRICT', 'SET NULL', 'SET DEFAULT', 'NO ACTION', 'ASC', 'DESC'],
      ...['BTREE', 'HASH', 'TRUE', 'FALSE', 'NULL'],
    ].map((name) => ({ name, where: 'SQL' })),
  }),
  skos: async () => ({
    members: [
      // https://www.w3.org/TR/skos-reference/#summary
      ...[
        ...['Concept', 'ConceptScheme', 'Collection', 'OrderedCollection', 'inScheme'],
        ...['hasTopConcept', 'topConceptOf', 'altLabel', 'hiddenLabel', 'prefLabel', 'notation'],
        ...['changeNote', 'definition', 'editorialNote', 'example', 'historyNote', 'note'],
        ...['scopeNote', 'broader', 'broaderTransitive', 'narrower', 'narrowerTransitive'],
        ...['related', 'semanticRelation', 'member', 'memberList', 'mappingRelation'],
        ...['broadMatch', 'closeMatch', 'exactMatch', 'narrowMatch', 'relatedMatch'],
      ].map((name) => ({ name: `skos:${name}`, where: 'SKOS' })),
      // https://www.w3.org/TR/skos-reference/#xl
      ...['Label', 'literalForm', 'prefLabel', 'altLabel', 'hiddenLabel', 'labelRelation'].map(
        (name) => ({ name: `skosxl:${name}`, where: 'SKOS-XL' }),
      ),
    ],
    values: [],
  }),
};

/** Why the matrix does not name a construct: the row that covers it, or why it is outside. */
type Not = { row: string } | { outside: string };

const PROTO2 = 'Only proto2 and editions have it: files are proto3';
const EDITIONS = 'Only editions have it: files are proto3';
const DESCRIPTOR = 'A detail of descriptors, not of the language';
const QUERIES = 'A construct of executable documents, not of schemas';
const AHEAD = 'Not in the specification of September 2025: graphql-js 17 parses it ahead of it';
const COORDINATES =
  'A schema coordinate names a part of a schema from outside it; a schema has none';

/** By format, by `where#name` or `name`. */
// The members of BPMN types that a row of the page names as a whole, other than those named one by one.
const wildcards = (row: string, types: string[]): Record<string, Not> =>
  Object.fromEntries(types.map((type) => [`bpmn:${type}#*`, { row }]));

const NOT_NAMED: Record<string, Record<string, Not>> = {
  openapi: {},
  asyncapi: {
    'infoExtensions.json#x-x': { row: 'Extensions of Info' },
    'infoExtensions.json#x-linkedin': { row: 'Extensions of Info' },
    'multiFormatSchema.json#*': {
      row: 'Other schema formats, such as JSON Schema, RAML or OpenAPI schemas',
    },
  },
  'json-schema': {},
  calm: {
    'control-requirement.json#(root)#control-id': { row: 'Control requirements' },
    'core.json#(root)#additionalProperties': {
      outside:
        'A slip of the CALM 1.3 schema, which has `additionalProperties: false` among the properties of an architecture, and so defines no member',
    },
    'decorators.json#decorator#*': { row: 'Decorators' },
    'evidence.json#(root)#*': { row: 'Evidence' },
    'timeline.json#(root)#*': { row: 'Timelines' },
    'timeline.json#node-moment#*': { row: 'Timelines' },
    'units.json#time-unit#*': { outside: 'Units that no CALM 1.3 document uses' },
    'units.json#rate-unit#*': { outside: 'Units that no CALM 1.3 document uses' },
  },
  backstage: {
    'backstage.io/v1beta1': {
      outside:
        'An older `apiVersion` that catalogs still read; the files are `backstage.io/v1alpha1`',
    },
  },
  protobuf: {
    'FileDescriptorSet#file': { outside: DESCRIPTOR },
    'FileDescriptorProto#name': { row: '`name` of a file' },
    'FileDescriptorProto#package': { row: '`package`' },
    'FileDescriptorProto#service': { row: '`service`' },
    'FileDescriptorProto#syntax': { row: '`syntax`' },
    'FieldDescriptorProto#json_name': { row: '`json_name`' },
    'FileDescriptorProto#dependency': { row: '`import`' },
    'FileDescriptorProto#public_dependency': { row: '`import`' },
    'FileDescriptorProto#weak_dependency': { row: '`import`' },
    'FileDescriptorProto#option_dependency': { outside: EDITIONS },
    'FileDescriptorProto#message_type': { row: '`message`, `enum`' },
    'FileDescriptorProto#enum_type': { row: '`message`, `enum`' },
    'FileDescriptorProto#extension': { row: '`extend`' },
    'FileDescriptorProto#options': { row: '`option`' },
    'FileDescriptorProto#source_code_info': { row: 'Comments' },
    'FileDescriptorProto#edition': { outside: EDITIONS },
    'DescriptorProto#name': { row: 'Name' },
    'DescriptorProto#field': { row: 'Fields' },
    'DescriptorProto#extension': { row: '`extend` in a message' },
    'DescriptorProto#nested_type': { row: 'Nested `message` and `enum`' },
    'DescriptorProto#enum_type': { row: 'Nested `message` and `enum`' },
    'DescriptorProto#extension_range': { outside: PROTO2 },
    'DescriptorProto#oneof_decl': { row: '`oneof`' },
    'DescriptorProto#options': { row: '`option`' },
    'DescriptorProto#reserved_range': { row: '`reserved` numbers and names' },
    'DescriptorProto#reserved_name': { row: '`reserved` numbers and names' },
    'DescriptorProto.ExtensionRange#*': { outside: PROTO2 },
    'DescriptorProto.ReservedRange#*': { row: '`reserved` numbers and names' },
    'ExtensionRangeOptions#*': { outside: PROTO2 },
    'ExtensionRangeOptions.Declaration#*': { outside: PROTO2 },
    'FieldDescriptorProto#name': { row: 'Name' },
    'FieldDescriptorProto#number': { row: 'Number' },
    'FieldDescriptorProto#label': { row: '`repeated`' },
    'FieldDescriptorProto#type': { row: 'Type' },
    'FieldDescriptorProto#type_name': { row: 'Type' },
    'FieldDescriptorProto#extendee': { row: '`extend`' },
    'FieldDescriptorProto#default_value': { outside: PROTO2 },
    'FieldDescriptorProto#oneof_index': { row: 'Variants' },
    'FieldDescriptorProto#options': { row: 'Other options' },
    'FieldDescriptorProto#proto3_optional': { row: '`optional`' },
    'OneofDescriptorProto#name': { row: '`oneof`' },
    'OneofDescriptorProto#options': { row: 'Oneof options' },
    'EnumDescriptorProto#name': { row: '`enum`' },
    'EnumDescriptorProto#value': { row: 'Values' },
    'EnumDescriptorProto#options': { row: '`option`' },
    'EnumDescriptorProto#reserved_range': { row: '`reserved`' },
    'EnumDescriptorProto#reserved_name': { row: '`reserved`' },
    'EnumDescriptorProto.EnumReservedRange#*': { row: '`reserved`' },
    'EnumValueDescriptorProto#name': { row: 'Values' },
    'EnumValueDescriptorProto#number': { row: 'Numbers' },
    'EnumValueDescriptorProto#options': { row: 'Value options' },
    'ServiceDescriptorProto#name': { row: 'Name' },
    'ServiceDescriptorProto#method': { row: '`rpc`' },
    'ServiceDescriptorProto#options': { row: '`option`' },
    'MethodDescriptorProto#name': { row: 'Method name' },
    'MethodDescriptorProto#input_type': { row: 'Request and response' },
    'MethodDescriptorProto#output_type': { row: 'Request and response' },
    'MethodDescriptorProto#options': { row: 'Method options' },
    'MethodDescriptorProto#client_streaming': { row: '`stream`' },
    'MethodDescriptorProto#server_streaming': { row: '`stream`' },
    // Options: those the matrix names, and the rest through `options` of a block.
    visibility: { outside: EDITIONS },
    features: { outside: EDITIONS },
    feature_support: { outside: EDITIONS },
    edition_defaults: { outside: EDITIONS },
    uninterpreted_option: { outside: DESCRIPTOR },
    'MessageOptions#map_entry': { outside: DESCRIPTOR },
    'MessageOptions#message_set_wire_format': { outside: PROTO2 },
    'FileOptions#*': { row: '`option`' },
    'MessageOptions#*': { row: '`option`' },
    'FieldOptions#*': { row: 'Other options' },
    'EnumOptions#*': { row: '`option`' },
    'EnumValueOptions#*': { row: 'Value options' },
    'ServiceOptions#*': { row: '`option`' },
    'MethodOptions#*': { row: 'Method options' },
    'FeatureSet#*': { outside: EDITIONS },
    'FeatureSetDefaults#*': { outside: EDITIONS },
    'FeatureSetDefaults.FeatureSetEditionDefault#*': { outside: EDITIONS },
    'FieldOptions.EditionDefault#*': { outside: EDITIONS },
    'FieldOptions.FeatureSupport#*': { outside: EDITIONS },
    'SourceCodeInfo#location': { row: 'Comments' },
    'SourceCodeInfo.Location#leading_comments': { row: 'Comments' },
    'SourceCodeInfo.Location#trailing_comments': { row: 'Trailing and detached comments' },
    'SourceCodeInfo.Location#leading_detached_comments': { row: 'Trailing and detached comments' },
    'SourceCodeInfo.Location#*': { outside: DESCRIPTOR },
    'GeneratedCodeInfo#*': { outside: DESCRIPTOR },
    'GeneratedCodeInfo.Annotation#*': { outside: DESCRIPTOR },
    'UninterpretedOption#*': { outside: DESCRIPTOR },
    'UninterpretedOption.NamePart#*': { outside: DESCRIPTOR },
  },
  graphql: {
    'Kind#Document': { row: 'Schema' },
    'Kind#OperationDefinition': { outside: QUERIES },
    'Kind#VariableDefinition': { outside: QUERIES },
    'Kind#SelectionSet': { outside: QUERIES },
    'Kind#FragmentArgument': { outside: QUERIES },
    'Kind#FragmentSpread': { outside: QUERIES },
    'Kind#InlineFragment': { outside: QUERIES },
    'Kind#FragmentDefinition': { outside: QUERIES },
    'Kind#Variable': { outside: QUERIES },
    'Kind#Argument': { row: 'Uses' },
    'Kind#IntValue': { row: 'Uses' },
    'Kind#FloatValue': { row: 'Uses' },
    'Kind#StringValue': { row: 'Uses' },
    'Kind#BooleanValue': { row: 'Uses' },
    'Kind#NullValue': { row: 'Uses' },
    'Kind#EnumValue': { row: 'Uses' },
    'Kind#ListValue': { row: 'Uses' },
    'Kind#ObjectValue': { row: 'Uses' },
    'Kind#ObjectField': { row: 'Uses' },
    'Kind#Directive': { row: 'Directives' },
    'Kind#NamedType': { row: 'Type of fields' },
    'Kind#ListType': { row: 'Type of fields' },
    'Kind#NonNullType': { row: 'Type of fields' },
    'Kind#SchemaDefinition': { row: 'Schema definition' },
    'Kind#OperationTypeDefinition': { row: 'Root operation types' },
    'Kind#ScalarTypeDefinition': { row: 'Custom scalars' },
    'Kind#ObjectTypeDefinition': { row: '`type`' },
    'Kind#FieldDefinition': { row: 'Fields' },
    'Kind#InputValueDefinition': { row: 'Arguments' },
    'Kind#InterfaceTypeDefinition': { row: '`interface`' },
    'Kind#UnionTypeDefinition': { row: '`union`' },
    'Kind#EnumTypeDefinition': { row: '`enum`' },
    'Kind#EnumValueDefinition': { row: 'Values' },
    'Kind#InputObjectTypeDefinition': { row: '`input`' },
    'Kind#DirectiveDefinition': { row: 'Directive definitions' },
    'Kind#SchemaExtension': { row: 'Type extensions' },
    'Kind#ScalarTypeExtension': { row: 'Type extensions' },
    'Kind#ObjectTypeExtension': { row: 'Type extensions' },
    'Kind#InterfaceTypeExtension': { row: 'Type extensions' },
    'Kind#UnionTypeExtension': { row: 'Type extensions' },
    'Kind#EnumTypeExtension': { row: 'Type extensions' },
    'Kind#InputObjectTypeExtension': { row: 'Type extensions' },
    'Kind#DirectiveExtension': { outside: AHEAD },
    'DirectiveLocation#FRAGMENT_VARIABLE_DEFINITION': { outside: AHEAD },
    'DirectiveLocation#DIRECTIVE_DEFINITION': { outside: AHEAD },
    'Kind#TypeCoordinate': { outside: COORDINATES },
    'Kind#MemberCoordinate': { outside: COORDINATES },
    'Kind#ArgumentCoordinate': { outside: COORDINATES },
    'Kind#DirectiveCoordinate': { outside: COORDINATES },
    'Kind#DirectiveArgumentCoordinate': { outside: COORDINATES },
  },
  structurizr: {
    '=': { row: 'identifier' },
    animationStep: { row: '`animation`' },
    styles: { row: '`views`' },
    '--': { outside: 'A comment of the DSL, which holds no data' },
  },
  archimate: {},
  bpmn: {
    ...wildcards('Members of collaborations, participants, partners, interfaces and operations', [
      ...['Collaboration', 'Interface', 'Operation', 'Participant', 'ParticipantAssociation'],
      ...['ParticipantMultiplicity', 'PartnerEntity', 'PartnerRole', 'MessageFlowAssociation'],
    ]),
    ...wildcards('Members of conversations and the correlation of messages', [
      ...['CallConversation', 'ConversationAssociation', 'ConversationNode', 'CorrelationKey'],
      ...['CorrelationProperty', 'CorrelationPropertyBinding', 'CorrelationSubscription'],
      ...['CorrelationPropertyRetrievalExpression', 'InteractionNode', 'SubConversation'],
    ]),
    ...wildcards('Members of choreographies', [
      ...['CallChoreography', 'ChoreographyActivity', 'ChoreographyTask'],
      'GlobalChoreographyTask',
    ]),
    ...wildcards('Members of the data of processes, events and activities', [
      ...['Activity', 'Assignment', 'CatchEvent', 'DataAssociation', 'DataInput', 'DataObject'],
      ...['DataObjectReference', 'DataOutput', 'DataStore', 'DataStoreReference', 'ThrowEvent'],
      ...['InputOutputBinding', 'InputOutputSpecification', 'InputSet', 'ItemAwareElement'],
      ...['ItemDefinition', 'Message', 'OutputSet'],
    ]),
    ...Object.fromEntries(
      ['Diagram', 'DiagramElement', 'LabeledEdge', 'LabeledShape'].map((type) => [
        `di:${type}#*`,
        { row: 'Members of diagrams and their elements in general' },
      ]),
    ),
  },
  dbml: {},
  documents: {},
  avro: {},
  skos: {},
  dynamodb: {},
  elasticsearch: {},
  mongodb: {},
  openlineage: {},
  prov: {},
  sql: {},
};

/** The names that a page gives in backticks anywhere, with each part of a dotted name. */
function ticked(text: string): Set<string> {
  return new Set(
    // Line by line, so that a code fence does not pair the backticks of other lines.
    text
      .split('\n')
      .filter((line) => !line.startsWith('```'))
      .flatMap((line) => [...line.matchAll(/`([^`]+)`/g)])
      .flatMap((match) => {
        const parts = match[1]!
          .split(/[\s,()|]+|: /)
          .map((part) => part.replace(/^["'<:]+|["':>]+$/g, ''));
        return [
          match[1]!,
          ...parts,
          ...parts.flatMap((part) => part.replace(/\[\]/g, '').split('.')),
        ];
      }),
  );
}

const MODULES = [
  join(specification, 'spec/core.md'),
  ...readdirSync(join(specification, 'spec/modules')).map((file) =>
    join(specification, 'spec/modules', file),
  ),
].map((path) => readFileSync(path, 'utf8'));

describe.each(Object.keys(DEFINITIONS))('%s', (format) => {
  const missing = format === 'structurizr' && STRUCTURIZR_DSL === undefined;
  it.skipIf(missing)('names every construct of the format, or says why not', async () => {
    const definition = await DEFINITIONS[format]!();
    expect(definition.members.length, 'the definition has members').toBeGreaterThan(0);
    const text = page(format);
    const matrix = rows(text);
    const labels = new Set(matrix.map((row) => row.construct));
    const inMatrix = new Set(
      matrix.flatMap((row) => [row.construct, ...names(row.construct), ...ticked(row.construct)]),
    );
    const onPages = ticked([text, ...MODULES].join('\n'));
    const notNamed = NOT_NAMED[format] ?? {};
    const used = new Set<string>();
    const unnamed: string[] = [];
    const check = (construct: Construct, known: Set<string>): void => {
      if (known.has(construct.name)) return;
      const keys = [`${construct.where}#${construct.name}`, construct.name, `${construct.where}#*`];
      for (const key of keys) {
        const why = notNamed[key];
        if (why === undefined) continue;
        used.add(key);
        if ('row' in why) expect(labels.has(why.row), `${key}: the row ${why.row}`).toBe(true);
        return;
      }
      unnamed.push(`${construct.where}#${construct.name}`);
    };
    // The fields of descriptors have names that the language does not use: each is mapped.
    definition.members.forEach((construct) =>
      check(construct, format === 'protobuf' ? new Set() : inMatrix),
    );
    definition.values.forEach((construct) => check(construct, onPages));
    expect([...new Set(unnamed)], 'constructs that the matrix does not name').toEqual([]);
    expect(
      Object.keys(notNamed).filter((key) => !used.has(key)),
      'entries that nothing needs',
    ).toEqual([]);
  });
});
