import { join, posix } from 'node:path';
import { Validator } from '@seriousme/openapi-schema-validator';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { camelCase, kindOf, loadModel, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { openapi, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';
import { externalDocsOf, RETIRING, SchemaReadBack, type Json } from './schema-read-back.ts';

/** A model with every construct of the export, and the cases it reports. */
async function loadConstructs(): Promise<ModelResult> {
  const uri = join(repository, 'packages/export/test/fixtures/openapi/oecm.yaml');
  const result = await loadModel(uri);
  expect(result.diagnostics).toEqual([]);
  return result;
}

function documents(result: ExportResult): Map<string, Json> {
  return new Map(
    result.files.map((file) => [file.path, inlineShared(parse(file.content) as Json)]),
  );
}

/**
 * A document with its shared parameters and responses in place of the references to them, after
 * checking that each is referred to by two operations at least, and is not a description alone.
 */
function inlineShared(document: Json): Json {
  const components: Json = document['components'] ?? {};
  const uses = new Map<string, number>();
  const take = (value: Json, kind: string): Json => {
    // Each shared object is checked in place, where the model gives it.
    const ref: unknown = value?.['$ref'];
    const prefix = `#/components/${kind}/`;
    if (typeof ref !== 'string' || !ref.startsWith(prefix)) return value;
    uses.set(ref, (uses.get(ref) ?? 0) + 1);
    const shared = components[kind]?.[ref.slice(prefix.length)];
    expect(shared, ref).toBeDefined();
    // A Reference Object's description overrides that of the object it refers to.
    const inPlace = structuredClone(shared);
    if (value['description'] !== undefined) inPlace['description'] = value['description'];
    return inPlace;
  };
  const items = (map: Json | undefined): void => {
    for (const item of Object.values(map ?? {})) {
      for (const method of METHODS) {
        const operation: Json | undefined = (item as Json)[method];
        if (operation === undefined) continue;
        if (operation['parameters'] !== undefined) {
          operation['parameters'] = operation['parameters'].map((parameter: Json) =>
            take(parameter, 'parameters'),
          );
        }
        for (const [status, response] of Object.entries(operation['responses'] ?? {})) {
          operation['responses'][status] = take(response as Json, 'responses');
        }
        for (const callback of Object.values(operation['callbacks'] ?? {})) items(callback as Json);
      }
    }
  };
  items(document['paths']);
  items(document['webhooks']);
  // The shared ones; others are those that the block adds.
  for (const kind of ['parameters', 'responses']) {
    for (const [key, shared] of Object.entries(components[kind] ?? {})) {
      const ref = `#/components/${kind}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
      if (!uses.has(ref)) continue;
      expect(uses.get(ref), ref).toBeGreaterThanOrEqual(2);
      if (kind === 'responses') {
        expect(
          Object.keys(shared as Json).some((member) => member !== 'description'),
          ref,
        ).toBe(true);
      }
      delete components[kind][key];
    }
    if (components[kind] !== undefined && Object.keys(components[kind]).length === 0) {
      delete components[kind];
    }
  }
  return document;
}

/** Validates every document against the schema of the OpenAPI 3.1 specification. */
async function validateAll(result: ExportResult): Promise<void> {
  for (const file of result.files) {
    const { valid, errors } = await new Validator().validate(file.content);
    expect(valid, `${file.path}: ${JSON.stringify(errors)}`).toBe(true);
  }
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** A JSON Pointer token, also as a URI fragment holds it. */
const token = (text: string): string => text.replace(/~/g, '~0').replace(/\//g, '~1');
const fragment = (text: string): string =>
  token(text).replace(/[^-A-Za-z0-9._~!$&'()*+,;=:@]/gu, (character) =>
    encodeURIComponent(character),
  );

function at(document: Json, pointer: string): Json {
  let value: unknown = document;
  for (const part of pointer.split('/').slice(1)) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    value = (value as Json)?.[key];
  }
  return value as Json;
}

/** The pointers of the Schema Objects of a document: components, parameters, bodies, headers. */
function schemaPointers(document: Json): string[] {
  const pointers = Object.keys(document['components']?.['schemas'] ?? {}).map(
    (key) => `/components/schemas/${token(key)}`,
  );
  const content = (holder: Json | undefined, base: string): void => {
    for (const [type, media] of Object.entries(holder?.['content'] ?? {})) {
      if ((media as Json)['schema'] !== undefined) {
        pointers.push(`${base}/content/${token(type)}/schema`);
      }
    }
  };
  const items = (map: Json | undefined, base: string): void => {
    for (const [key, item] of Object.entries(map ?? {})) {
      for (const method of METHODS) {
        const operation: Json | undefined = (item as Json)[method];
        if (operation === undefined) continue;
        const where = `${base}/${token(key)}/${method}`;
        (operation['parameters'] ?? []).forEach((parameter: Json, index: number) => {
          if (parameter['schema'] !== undefined)
            pointers.push(`${where}/parameters/${index}/schema`);
          content(parameter, `${where}/parameters/${index}`);
        });
        content(operation['requestBody'], `${where}/requestBody`);
        for (const [status, response] of Object.entries(operation['responses'] ?? {})) {
          content(response as Json, `${where}/responses/${status}`);
          for (const name of Object.keys((response as Json)['headers'] ?? {})) {
            pointers.push(`${where}/responses/${status}/headers/${token(name)}/schema`);
          }
        }
        for (const [name, callback] of Object.entries(operation['callbacks'] ?? {})) {
          items(callback as Json, `${where}/callbacks/${token(name)}`);
        }
      }
    }
  };
  items(document['paths'], '/paths');
  items(document['webhooks'], '/webhooks');
  return pointers;
}

/** Members whose names start with "x-", anywhere. */
function extensions(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => extensions(item, found));
  else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith('x-')) found.add(key);
      extensions(item, found);
    }
  }
  return found;
}

/**
 * Compiles every Schema Object of every document with Ajv, after checking it against the JSON
 * Schema 2020-12 meta-schema, with the component schemas as $defs: strict about keywords, but for
 * those that OpenAPI adds. Returns validators by document and pointer.
 */
function compileAll(result: ExportResult): Map<string, (instance: unknown) => boolean> {
  const validators = new Map<string, (instance: unknown) => boolean>();
  for (const [path, document] of documents(result)) {
    const rewritten = JSON.parse(
      JSON.stringify(document).replaceAll('"#/components/schemas/', '"#/$defs/'),
    ) as Json;
    const definitions = rewritten['components']?.['schemas'] ?? {};
    for (const pointer of schemaPointers(document)) {
      const ajv = new Ajv2020({
        strict: true,
        strictTypes: false,
        strictTuples: false,
        validateFormats: false,
        allErrors: true,
      });
      for (const keyword of ['discriminator', 'xml', 'externalDocs', ...extensions(rewritten)]) {
        ajv.addKeyword({ keyword });
      }
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        ...at(rewritten, pointer),
        $defs: definitions,
      };
      expect(ajv.validateSchema(schema), `${path}#${pointer}: ${ajv.errorsText()}`).toBe(true);
      const validate = ajv.compile(schema);
      validators.set(`${path}#${pointer}`, (instance) => validate(instance) as boolean);
    }
  }
  return validators;
}

const SCHEME_TYPES: Json = {
  'api-key': 'apiKey',
  http: 'http',
  'mutual-tls': 'mutualTLS',
  oauth2: 'oauth2',
  'openid-connect': 'openIdConnect',
};
const REASONS: Json = {
  '200': 'OK',
  '201': 'Created',
  '202': 'Accepted',
  '204': 'No Content',
  '404': 'Not Found',
  '410': 'Gone',
  '4XX': 'Client error',
  default: 'Other responses',
};
const MULTIPART_OR_FORM = /^(multipart\/|application\/x-www-form-urlencoded)/i;
const DOCUMENT_MEMBERS = [
  'openapi',
  'info',
  'jsonSchemaDialect',
  'servers',
  'paths',
  'webhooks',
  'components',
  'security',
  'tags',
  'externalDocs',
];

const localId = (id: string): string => id.slice(id.indexOf('/') + 1);
const namespaceOf = (id: string): string | undefined =>
  id.includes('/') ? id.slice(0, id.indexOf('/')) : undefined;
const fileOf = (id: string): string =>
  `${namespaceOf(id) === undefined ? '' : `${namespaceOf(id)}/`}${localId(id)}.openapi.yaml`;
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function extensionsOf(value: Json | undefined): Json {
  return Object.fromEntries(Object.entries(value ?? {}).filter(([key]) => key.startsWith('x-')));
}

/** The OpenAPI examples of operation examples, by name, with the value that `pick` finds. */
function examplesOf(examples: Json[], pick: (example: Json) => unknown): Json | undefined {
  const written: Json = {};
  for (const example of examples) {
    const value = pick(example);
    if (value === undefined) continue;
    written[example['name']] = {
      summary: example['summary'],
      description: example['description'],
      value,
      ...extensionsOf(example),
    };
  }
  return Object.keys(written).length > 0 ? written : undefined;
}

function pickMembers(value: unknown, names: string[]): Json | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const picked = Object.fromEntries(
    Object.entries(value).filter(([key]) => names.includes(key)),
  ) as Json;
  return Object.keys(picked).length > 0 ? picked : undefined;
}

/** Where an operation is written: its document, path and method. */
interface Placement {
  file: string;
  path: string;
  method: string;
}

/** An object expression through references: its fields, with those it extends first. */
interface Shape {
  fields: Json[];
  additional: unknown;
}

/**
 * Checks that the documents hold what the model gives, as spec/formats/openapi.md maps it. The
 * schemas are checked once a document's components are known, with the JSON Schema read-back.
 */
class ReadBack {
  readonly #model: Json;
  readonly schemas: SchemaReadBack;
  readonly placements = new Map<string, Placement>();
  readonly #callbacks = new Map<string, string[]>();
  readonly #webhooks = new Map<string, string[]>();
  readonly #received = new Map<string, string[]>();
  /** The members that the add of a block put in documents, as "<file>#<pointer> <member>". */
  readonly added: string[] = [];
  #file = '';
  #pending: Array<() => void> = [];
  #referenced = new Set<string>();
  #operationIds = new Set<string>();
  #schemeKeys = new Map<string, string>();
  #usedSchemes = new Set<string>();
  checked = 0;

  constructor(model: ModelResult) {
    this.#model = model.normalized as Json;
    this.schemas = new SchemaReadBack(model, { openapi: true });
    const templates = new Map<string, Placement>();
    for (const [id, operation] of Object.entries(this.#collection('operations'))) {
      const http = operation['bindings']?.['http'];
      if (http === undefined) continue;
      const owner: string = operation['interface'];
      if (operation['action'] === 'send') {
        const target = http['callback'];
        if (target === undefined) this.#push(this.#webhooks, owner, id);
        else this.#push(this.#callbacks, target, id);
        continue;
      }
      const path = String(http['path']).replace(
        /\{([^}]*)\}/g,
        (_match, name: string) => `{${http['parameters']?.[name]?.['name'] ?? name}}`,
      );
      if (!path.startsWith('/')) continue;
      const template = `${owner} ${path.replace(/\{[^}]*\}/g, '{}')}`;
      const earlier = templates.get(template);
      if (earlier && earlier.path !== path) continue;
      if (templates.has(`${template} ${http['method']}`)) continue;
      const placement = { file: fileOf(owner), path, method: http['method'] };
      if (!earlier) templates.set(template, placement);
      templates.set(`${template} ${http['method']}`, placement);
      this.placements.set(id, placement);
      this.#push(this.#received, owner, id);
    }
  }

  #collection(name: string): Record<string, Json> {
    return this.#model[name] ?? {};
  }

  #push(map: Map<string, string[]>, key: string, value: string): void {
    map.set(key, [...(map.get(key) ?? []), value]);
  }

  /** The interfaces that have a document. */
  interfaces(): string[] {
    return [...new Set([...this.#received.keys(), ...this.#webhooks.keys()])].sort(compare);
  }

  #contractName(id: string): string {
    return this.#collection('operations')[id]?.['name'] ?? camelCase(localId(id));
  }

  document(id: string, document: Json): void {
    this.#file = fileOf(id);
    this.#pending = [];
    this.#referenced = new Set();
    this.#operationIds = new Set();
    this.#usedSchemes = new Set();
    const entity = this.#collection('interfaces')[id]!;
    const block = entity['formats']?.['openapi'] ?? {};
    this.#takeAdded(document, block);
    this.#keySchemes(id, entity);
    expect(document['openapi']).toBe('3.1.1');
    expect(document['info']).toEqual({
      title: entity['name'] ?? localId(id),
      summary: entity['summary'],
      description: entity['description'],
      termsOfService: entity['termsOfService'],
      contact: entity['contact'],
      license: entity['license'],
      version: entity['version'],
    });
    expect(document['jsonSchemaDialect']).toBe(block['jsonSchemaDialect']);
    expect(document['servers']).toEqual(this.#servers(id));
    // Paths, sorted, with their methods in the order of the specification.
    const received = [...(this.#received.get(id) ?? [])].sort(
      (a, b) =>
        compare(this.placements.get(a)!.path, this.placements.get(b)!.path) ||
        METHODS.indexOf(this.placements.get(a)!.method) -
          METHODS.indexOf(this.placements.get(b)!.method),
    );
    const paths = [...new Set(received.map((op) => this.placements.get(op)!.path))];
    expect(Object.keys(document['paths'] ?? {})).toEqual(paths);
    for (const path of paths) {
      const here = received.filter((op) => this.placements.get(op)!.path === path);
      expect(Object.keys(document['paths'][path])).toEqual(
        here.map((op) => this.placements.get(op)!.method),
      );
      for (const op of here) {
        const placement = this.placements.get(op)!;
        this.#operation(op, document['paths'][path][placement.method], true);
      }
    }
    const webhooks = [...(this.#webhooks.get(id) ?? [])].sort((a, b) =>
      compare(this.#contractName(a), this.#contractName(b)),
    );
    expect(Object.keys(document['webhooks'] ?? {})).toEqual(
      webhooks.map((op) => this.#contractName(op)),
    );
    for (const op of webhooks) {
      const method = this.#collection('operations')[op]!['bindings']['http']['method'];
      const item = document['webhooks'][this.#contractName(op)];
      expect(Object.keys(item)).toEqual([method]);
      this.#operation(op, item[method], false);
    }
    expect(document['security']).toEqual(this.#security(entity['security']));
    expect(document['tags']).toEqual(
      entity['tagDefinitions']?.map((tag: Json) => ({
        name: tag['name'],
        description: tag['description'],
        externalDocs: tag['links'] && externalDocsOf(tag['links'][0]),
        ...extensionsOf(tag),
      })),
    );
    expect(document['externalDocs']).toEqual(entity['links'] && externalDocsOf(entity['links'][0]));
    this.#components(document['components']);
    const others = Object.fromEntries(
      Object.entries(document).filter(([key]) => !DOCUMENT_MEMBERS.includes(key)),
    );
    expect(others).toEqual(extensionsOf(entity));
    this.checked++;
  }

  /** Takes the members that the block adds out of the document, which the test then lists. */
  #takeAdded(document: Json, block: Json): void {
    for (const [pointer, members] of Object.entries(block['add'] ?? {})) {
      const target = at(document, pointer);
      if (target === null || typeof target !== 'object') continue;
      for (const [key, value] of Object.entries(members as Json)) {
        if (JSON.stringify(target[key]) !== JSON.stringify(value)) continue;
        this.added.push(`${this.#file}#${pointer} ${key}`);
        delete target[key];
      }
    }
  }

  #servers(id: string): Json[] | undefined {
    const servers: Json[] = [];
    for (const deployment of Object.values(this.#collection('deployments'))) {
      const environment = deployment['environment'];
      for (const endpoint of deployment['endpoints'] ?? []) {
        if (endpoint['interface'] !== id) continue;
        const server: Json = {
          url: endpoint['url'],
          description:
            environment === undefined
              ? undefined
              : (this.#collection('environments')[environment]?.['name'] ?? localId(environment)),
          variables: endpoint['variables'],
          ...extensionsOf(endpoint),
        };
        if (!servers.some((other) => JSON.stringify(other) === JSON.stringify(server))) {
          servers.push(server);
        }
      }
    }
    return servers.length > 0 ? servers : undefined;
  }

  /** The keys of security schemes: local identifiers, with namespaces where two would be one. */
  #keySchemes(id: string, entity: Json): void {
    const mentioned = new Set<string>();
    const collect = (requirements: Json[][] | undefined): void => {
      for (const alternative of requirements ?? []) {
        for (const item of alternative) mentioned.add(item['scheme']);
      }
    };
    collect(entity['security']);
    const operations = [...(this.#received.get(id) ?? []), ...(this.#webhooks.get(id) ?? [])];
    for (const op of [...operations]) operations.push(...(this.#callbacks.get(op) ?? []));
    for (const op of operations) collect(this.#collection('operations')[op]!['security']);
    this.#schemeKeys = new Map();
    for (const scheme of mentioned) {
      const twins = [...mentioned].filter((other) => localId(other) === localId(scheme));
      const namespace = namespaceOf(scheme);
      this.#schemeKeys.set(
        scheme,
        twins.length === 1 || namespace === undefined
          ? localId(scheme)
          : `${namespace}.${localId(scheme)}`,
      );
    }
  }

  #security(value: Json[][] | undefined): Json[] | undefined {
    if (value === undefined) return undefined;
    const requirements: Json[] = [];
    for (const alternative of value) {
      const schemes = this.#collection('securitySchemes');
      const expressible = alternative.every((item) => {
        const scheme = schemes[item['scheme']]!;
        return (
          SCHEME_TYPES[scheme['kind']] !== undefined &&
          (scheme['kind'] !== 'api-key' || ['query', 'header', 'cookie'].includes(scheme['in']))
        );
      });
      if (!expressible) continue;
      const requirement: Json = {};
      for (const item of alternative) {
        this.#usedSchemes.add(item['scheme']);
        requirement[this.#schemeKeys.get(item['scheme'])!] = item['scopes'] ?? [];
      }
      requirements.push(requirement);
    }
    return value.length > 0 && requirements.length === 0 ? undefined : requirements;
  }

  #shape(value: Json): Shape | undefined {
    let current = value;
    const seen = new Set<string>();
    while (kindOf(current) === 'type') {
      if (seen.has(current['type'])) return undefined;
      seen.add(current['type']);
      current = this.schemas.types[current['type']]!;
    }
    if (kindOf(current) !== 'fields') return undefined;
    const fields: Json[] = [];
    for (const field of [
      ...this.schemas.inherited(current['extends'] ?? []),
      ...current['fields'],
    ]) {
      if (!fields.some((other) => other['name'] === field['name'])) fields.push(field);
    }
    return { fields, additional: current['additionalFields'] };
  }

  /** Queues the check of a schema against an expression, once the components are known. */
  #schema(value: Json, schema: Json, where: string): void {
    this.schemas.referenced(value, this.#referenced);
    this.#pending.push(() => this.schemas.expression(value, schema, where));
  }

  /** Queues the check of the schema of an object that has some of the fields of another. */
  #object(fields: Json[], additional: unknown, schema: Json, where: string): void {
    for (const field of fields) this.schemas.referenced(field, this.#referenced);
    this.schemas.referenced(additional, this.#referenced);
    expect(schema['type'], where).toBe('object');
    this.#pending.push(() => {
      this.schemas.properties(fields, schema, where);
      this.schemas.additional(additional, schema['additionalProperties'], where);
    });
  }

  /**
   * Checks a schema whose description and deprecated are written on the object that holds it,
   * such as a parameter.
   */
  #lifted(value: Json, schema: Json, holder: Json, where: string): void {
    expect(schema['description'], where).toBeUndefined();
    expect(schema['deprecated'], where).toBeUndefined();
    expect(holder['description'], where).toBe(value['description']);
    expect(holder['deprecated'], where).toBe(
      value['deprecated'] === undefined ? undefined : value['deprecated'] !== false,
    );
    this.#schema(
      value,
      { ...schema, description: holder['description'], deprecated: holder['deprecated'] },
      where,
    );
  }

  #operation(id: string, written: Json, received: boolean): void {
    const operation = this.#collection('operations')[id]!;
    const http = operation['bindings']['http'];
    const where = `${this.#file}: ${id}`;
    const examples: Json[] = operation['examples'] ?? [];
    const operationId = this.#contractName(id);
    const repeated = this.#operationIds.has(operationId);
    this.#operationIds.add(operationId);
    const shape = operation['input'] === undefined ? undefined : this.#shape(operation['input']);
    const pathNames: string[] = received
      ? [...String(http['path']).matchAll(/\{([^}]+)\}/g)].map((match) => match[1]!)
      : [];
    const declared: Json = http['parameters'] ?? {};
    const isParameter = (name: string): boolean =>
      Object.hasOwn(declared, name) || pathNames.includes(name);
    const parameters = (shape?.fields ?? []).filter((field) => isParameter(field['name']));
    expect(written['parameters']?.length ?? 0, where).toBe(parameters.length);
    parameters.forEach((field, index) =>
      this.#parameter(field, declared[field['name']], written['parameters'][index], examples),
    );
    this.#requestBody(operation, shape, isParameter, written['requestBody'], `${where}: body`);
    this.#responses(operation, written['responses'], where);
    this.#writtenCallbacks(id, written['callbacks'], where);
    const deprecated = operation['deprecated'];
    const {
      parameters: _parameters,
      requestBody: _body,
      responses: _responses,
      callbacks: _callbacks,
      ...rest
    } = written;
    expect(rest, where).toEqual({
      tags: operation['tags'],
      summary: operation['summary'] ?? operation['title'],
      description: operation['description'],
      externalDocs: operation['links'] && externalDocsOf(operation['links'][0]),
      operationId: repeated ? undefined : operationId,
      deprecated:
        deprecated !== undefined
          ? deprecated !== false
          : RETIRING.includes(operation['lifecycle'])
            ? true
            : undefined,
      security: this.#security(operation['security']),
      ...extensionsOf(operation),
      ...extensionsOf(http),
    });
  }

  #parameter(field: Json, declared: Json | undefined, written: Json, examples: Json[]): void {
    const where = `${this.#file}: parameter ${field['name']}`;
    const location = declared?.['in'] ?? 'path';
    const mediaType = declared?.['mediaType'];
    const schema =
      mediaType === undefined ? written['schema'] : written['content'][mediaType]['schema'];
    if (mediaType !== undefined)
      expect(Object.keys(written['content']), where).toEqual([mediaType]);
    this.#lifted(field, schema, written, where);
    const { schema: _schema, content: _content, description, deprecated, ...rest } = written;
    void [description, deprecated];
    expect(rest, where).toEqual({
      name: declared?.['name'] ?? field['name'],
      in: location,
      required: location === 'path' || field['required'] === true ? true : undefined,
      allowEmptyValue: declared?.['allowEmptyValue'],
      style: declared?.['style'],
      explode: declared?.['explode'],
      allowReserved: declared?.['allowReserved'],
      examples: examplesOf(examples, (example) => example['input']?.[field['name']]),
      ...extensionsOf(declared),
    });
  }

  #requestBody(
    operation: Json,
    shape: Shape | undefined,
    isParameter: (name: string) => boolean,
    written: Json | undefined,
    where: string,
  ): void {
    const input = operation['input'];
    const http = operation['bindings']['http'];
    const examples: Json[] = operation['examples'] ?? [];
    const rest = shape?.fields.filter((field) => !isParameter(field['name']));
    if (input === undefined || (http['body'] === undefined && rest?.length === 0)) {
      expect(written, where).toBeUndefined();
      return;
    }
    const types: string[] = http['mediaTypes'] ?? ['application/json'];
    expect(Object.keys(written!['content']), where).toEqual(types);
    const schema: Json = written!['content'][types[0]!]['schema'];
    let pick = (value: unknown): unknown => value;
    let required: boolean;
    let description: string | undefined;
    const bodyName = http['body'];
    if (bodyName !== undefined) {
      const field = shape!.fields.find((item) => item['name'] === bodyName)!;
      expect(schema['description'], where).toBeUndefined();
      description = field['description'];
      this.#schema(field, { ...schema, description }, where);
      required = field['required'] === true;
      pick = (value) => (value as Json | undefined)?.[bodyName];
    } else if (shape === undefined || rest!.length === shape.fields.length) {
      this.#schema(input, schema, where);
      required = shape === undefined || rest!.some((field) => field['required'] === true);
    } else {
      this.#object(rest!, shape.additional, schema, where);
      required = rest!.some((field) => field['required'] === true);
      const names = rest!.map((field) => field['name']);
      pick = (value) => pickMembers(value, names);
    }
    const values = examplesOf(examples, (example) =>
      example['input'] === undefined ? undefined : pick(example['input']),
    );
    for (const type of types) {
      expect(written!['content'][type], `${where}: ${type}`).toEqual({
        schema,
        examples: values,
        encoding: MULTIPART_OR_FORM.test(type) ? http['encoding'] : undefined,
      });
    }
    expect({ ...written, content: undefined }, where).toEqual({
      description,
      required: required ? true : undefined,
    });
  }

  #responses(operation: Json, written: Json, where: string): void {
    const http = operation['bindings']['http'];
    const output = operation['output'];
    const errors: Json[] = operation['errors'] ?? [];
    const examples: Json[] = operation['examples'] ?? [];
    const declared: Json[] = http['responses'] ?? [];
    if (declared.length === 0) {
      const status = output === undefined ? '204' : '200';
      expect(Object.keys(written), where).toEqual([status]);
      this.#response(
        status,
        {},
        output === undefined ? [] : [output],
        examples.filter((example) => example['error'] === undefined),
        written[status],
        `${where}: ${status}`,
      );
      return;
    }
    expect(Object.keys(written).sort(), where).toEqual(
      declared.map((response) => String(response['status'])).sort(),
    );
    const carries = (response: Json, example: Json): boolean => {
      const names: string[] = response['outcomes'] ?? [];
      if (example['error'] !== undefined) return names.includes(example['error']);
      return (
        names.length === 0 || names.some((name) => !errors.some((error) => error['name'] === name))
      );
    };
    declared.forEach((response, index) => {
      const status = String(response['status']);
      const names: string[] | undefined = response['outcomes'];
      const outcomes =
        names === undefined
          ? output === undefined
            ? []
            : [output]
          : names.map(
              (name) =>
                errors.find((error) => error['name'] === name) ?? this.#variant(output, name)!,
            );
      const mine = examples.filter(
        (example) => declared.findIndex((item) => carries(item, example)) === index,
      );
      this.#response(status, response, outcomes, mine, written[status], `${where}: ${status}`);
    });
  }

  #variant(output: Json, name: string): Json | undefined {
    let current = output;
    while (kindOf(current) === 'type') current = this.schemas.types[current['type']]!;
    return (current['union'] as Json[]).find(
      (variant) => (variant['name'] ?? this.schemas.name(variant['type'])) === name,
    );
  }

  #response(
    status: string,
    declared: Json,
    outcomes: Json[],
    examples: Json[],
    written: Json,
    where: string,
  ): void {
    const headerNames: Json = declared['headers'] ?? {};
    const headerFields = Object.keys(headerNames);
    const bodyName = declared['body'];
    const headers = new Map<string, Json>();
    const bodies: Array<(schema: Json, at: string) => void> = [];
    for (const outcome of outcomes) {
      const shape = this.#shape(outcome);
      for (const [field, header] of Object.entries(headerNames)) {
        const entry = shape?.fields.find((item) => item['name'] === field);
        if (entry && !headers.has(header)) headers.set(header, entry);
      }
      if (bodyName !== undefined) {
        const entry = shape?.fields.find((item) => item['name'] === bodyName);
        if (entry) bodies.push((schema, at) => this.#schema(entry, schema, at));
      } else if (shape !== undefined && headerFields.length > 0) {
        const rest = shape.fields.filter((field) => !headerFields.includes(field['name']));
        if (rest.length > 0) {
          bodies.push((schema, at) => this.#object(rest, shape.additional, schema, at));
        }
      } else bodies.push((schema, at) => this.#schema(outcome, schema, at));
    }
    // A single outcome's description describes the response, and not its schema too.
    let description = declared['description'];
    let lifted = false;
    if (description === undefined && outcomes.length === 1) {
      description = outcomes[0]!['description'];
      lifted = description !== undefined && bodyName === undefined && headerFields.length === 0;
    }
    expect(written['description'], where).toBe(description ?? REASONS[status]);
    expect(Object.keys(written['headers'] ?? {}), where).toEqual([...headers.keys()]);
    for (const [name, field] of headers) {
      const header = written['headers'][name];
      this.#lifted(field, header['schema'], header, `${where}: ${name}`);
      expect({
        ...header,
        schema: undefined,
        description: undefined,
        deprecated: undefined,
      }).toEqual({
        required: field['required'] === true ? true : undefined,
        examples: examplesOf(examples, (example) => example['output']?.[field['name']]),
      });
    }
    if (bodies.length === 0) expect(written['content'], where).toBeUndefined();
    else {
      const types: string[] = declared['mediaTypes'] ?? ['application/json'];
      expect(Object.keys(written['content']), where).toEqual(types);
      const schema: Json = written['content'][types[0]!]['schema'];
      if (bodies.length === 1) {
        if (lifted) expect(schema['description'], where).toBeUndefined();
        bodies[0]!(lifted ? { ...schema, description } : schema, where);
      } else {
        expect(Object.keys(schema), where).toEqual(['oneOf']);
        bodies.forEach((body, index) => body(schema['oneOf'][index], `${where}/oneOf/${index}`));
      }
      const values = examplesOf(examples, (example) => {
        const value = example['output'];
        if (value === undefined) return undefined;
        if (bodyName !== undefined) return value[bodyName];
        if (headerFields.length > 0 && typeof value === 'object') {
          return pickMembers(
            value,
            Object.keys(value).filter((key) => !headerFields.includes(key)),
          );
        }
        return value;
      });
      for (const type of types) {
        expect(written['content'][type], `${where}: ${type}`).toEqual({ schema, examples: values });
      }
    }
    const links = Object.entries(declared['links'] ?? {}).filter(([, link]) =>
      this.placements.has((link as Json)['operation']),
    );
    expect(Object.keys(written['links'] ?? {}), where).toEqual(links.map(([name]) => name));
    for (const [name, link] of links as Array<[string, Json]>) {
      const placement = this.placements.get(link['operation'])!;
      expect(written['links'][name], `${where}: ${name}`).toEqual({
        ...(placement.file === this.#file
          ? { operationId: this.#contractName(link['operation']) }
          : {
              operationRef: `${posix.relative(posix.dirname(this.#file), placement.file)}#/paths/${fragment(placement.path)}/${placement.method}`,
            }),
        parameters: link['parameters'],
        requestBody: link['requestBody'],
        description: link['description'],
        ...extensionsOf(link),
      });
    }
    expect(
      {
        ...written,
        description: undefined,
        headers: undefined,
        content: undefined,
        links: undefined,
      },
      where,
    ).toEqual(extensionsOf(declared));
  }

  #writtenCallbacks(id: string, written: Json | undefined, where: string): void {
    const sent = [...(this.#callbacks.get(id) ?? [])].sort((a, b) =>
      compare(this.#contractName(a), this.#contractName(b)),
    );
    const expected: string[] = [];
    for (const callback of sent) {
      const http = this.#collection('operations')[callback]!['bindings']['http'];
      const name = this.#contractName(callback);
      if (http['path'] === undefined || expected.includes(name)) continue;
      expected.push(name);
      const item = written![name];
      expect(Object.keys(item), where).toEqual([http['path']]);
      expect(Object.keys(item[http['path']]), where).toEqual([http['method']]);
      this.#operation(callback, item[http['path']][http['method']], false);
    }
    expect(Object.keys(written ?? {}), where).toEqual(expected);
  }

  #components(components: Json | undefined): void {
    // The schemas of the types that the document refers to, by key.
    const keys = new Map(
      [...this.schemas.keys(this.#closure())].map(([id, key]) => [
        id,
        key.replace(/[^a-zA-Z0-9.\-_]/g, '_'),
      ]),
    );
    const sorted = [...keys].sort(([, a], [, b]) => compare(a, b));
    expect(Object.keys(components?.['schemas'] ?? {}), this.#file).toEqual(
      sorted.map(([, key]) => key),
    );
    this.schemas.begin(
      new Map([...keys].map(([id, key]) => [id, `#/components/schemas/${key}`])),
      this.#file,
    );
    for (const check of this.#pending) check();
    for (const [id, key] of sorted) this.schemas.type(id, components!['schemas'][key]);
    // The security schemes that the requirements use.
    const schemes = [...this.#usedSchemes]
      .map((id) => [id, this.#schemeKeys.get(id)!] as const)
      .sort(([, a], [, b]) => compare(a, b));
    expect(Object.keys(components?.['securitySchemes'] ?? {}), this.#file).toEqual(
      schemes.map(([, key]) => key),
    );
    for (const [id, key] of schemes) {
      const scheme = this.#collection('securitySchemes')[id]!;
      const description = [scheme['summary'], scheme['description']].filter(Boolean);
      expect(components!['securitySchemes'][key], key).toEqual({
        type: SCHEME_TYPES[scheme['kind']],
        description: description.length > 0 ? description.join('\n\n') : undefined,
        name: scheme['kind'] === 'api-key' ? scheme['parameter'] : undefined,
        in: scheme['kind'] === 'api-key' ? scheme['in'] : undefined,
        scheme: scheme['scheme'],
        bearerFormat: scheme['bearerFormat'],
        flows: scheme['flows'],
        openIdConnectUrl: scheme['openIdConnectUrl'],
        ...extensionsOf(scheme),
      });
    }
    const others = { ...components, schemas: undefined, securitySchemes: undefined };
    expect(others, this.#file).toEqual({});
  }

  /** The types that the document's schemas refer to, directly or through other types. */
  #closure(): Set<string> {
    const found = new Set<string>();
    for (const id of this.#referenced) this.schemas.referencedBy(id, found);
    return found;
  }
}

function readBack(model: ModelResult, result: ExportResult): ReadBack {
  const check = new ReadBack(model);
  const written = documents(result);
  expect([...written.keys()]).toEqual(check.interfaces().map(fileOf));
  for (const id of check.interfaces()) check.document(id, written.get(fileOf(id))!);
  return check;
}

describe('OpenAPI export', () => {
  it('writes the types that the interface adds, and the types they refer to', async () => {
    const model = await modelOf(`components: { api: {} }
interfaces: { i: { provider: api, version: '1', formats: { openapi: { types: [extra] } } } }
types:
  extra: { description: Not in any request., fields: [{ name: part, type: part }] }
  part: { fields: [{ name: n, scalar: int32, required: true }] }
  unused: { scalar: string }
operations:
  op: { interface: i, output: { scalar: string }, bindings: { http: { method: get, path: /x } } }
`);
    const result = openapi.export(model);
    expect(messages(result)).toEqual([]);
    await validateAll(result);
    const schemas = documents(result).get('i.openapi.yaml')!['components']['schemas'];
    expect(Object.keys(schemas)).toEqual(['Extra', 'Part']);
    expect(schemas['Extra']['description']).toBe('Not in any request.');
    expect(schemas['Extra']['properties']['part']).toEqual({ $ref: '#/components/schemas/Part' });
    expect(schemas['Part']['required']).toEqual(['n']);
  });

  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = openapi.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['orders/orders-http.openapi.yaml']);
    await expectGolden('platform/openapi', result);
    await validateAll(result);
    compileAll(result);
    const check = readBack(model, result);
    expect([check.checked, check.schemas.checked]).toEqual([1, 5]);
  });

  it('exports every construct, and reports what OpenAPI cannot hold', async () => {
    const model = await loadConstructs();
    const result = openapi.export(model);
    await expectGolden('openapi', result);
    expect(messages(result)).toEqual([
      'export-ignored-member: OpenAPI has no place for "xml" of a component; it is left out',
      'export-ignored-member: OpenAPI has no place for "xml" of an interface; it is left out',
      'export-ignored-member: OpenAPI has no place for "jsonSchemaDialect" of an operation; it is left out',
      'export-left-out: OpenAPI needs paths that start with "/"; the operation is left out',
      'export-left-out: OpenAPI reads "/items/{code}" as the path "/items/{id}" of operation "delete-item", with other names of parameters; the operation is left out',
      'export-left-out: OpenAPI allows one operation for a method and path, and operation "list-items" has GET /items; the operation is left out',
      'export-left-out: OpenAPI writes a callback in the request it answers, and operation "bad-path" is not written; the callback is left out',
      'export-left-out: OpenAPI has no API keys sent as a user name or password; the alternative that needs one is left out',
      'export-changed: OpenAPI needs the names of schemas to have only letters, digits, ".", "-" and "_"; "Odd name" is written as "Odd_name"',
      'export-left-out: OpenAPI 3.1 has no streams of values: each side is written as one value',
      'export-left-out: OpenAPI links lead to requests that a document has in its paths, and operation "bad-path" is not one; the link is left out',
      'export-left-out: OpenAPI carries the fields of this input as parameters and a body, not as one object, so the keywords of its JSON Schema block are left out',
      'export-left-out: OpenAPI applies encodings to multipart and form bodies, and the body has neither media type; the encoding is left out',
      'export-left-out: OpenAPI needs the operation IDs of a document to differ, and another operation of the document is "listItems"; it is left out',
      'export-left-out: OpenAPI needs the URL of a callback, which "path" gives; the callback is left out',
      'export-left-out: OpenAPI needs the callbacks of a request to have different names, and another callback of operation "subscribe" is named "ping"; it is left out',
      'export-left-out: OpenAPI has no security schemes of kind "scram-sha256"; the alternative that needs one is left out',
      'export-left-out: the object at "/info" has "title" already; the one to add is left out',
      'export-left-out: the document has no object at "/nowhere"; the members to add there are left out',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/components/shop/formats/openapi/xml',
      '/interfaces/shop-http/formats/openapi/xml',
      '/operations/stream-items/formats/openapi/jsonSchemaDialect',
      '/operations/bad-path/bindings/http/path',
      '/operations/item-by-code/bindings/http/path',
      '/operations/list-items-again/bindings/http/path',
      '/operations/bad-path-hook/bindings/http/callback',
      '/models/0/interfaces/admin-http/security/2/0/scheme',
      '/types/odd/name',
      '/operations/watch-items/streaming',
      '/operations/get-item/bindings/http/responses/0/links/hidden',
      '/operations/upload-image/input/formats/json-schema',
      '/operations/pay/bindings/http/encoding',
      '/operations/list-items-hook',
      '/operations/no-url-hook/bindings/http',
      '/operations/ping-b',
      '/interfaces/shop-http/security/2/0/scheme',
      '/interfaces/shop-http/formats/openapi/add/~1info/title',
      '/interfaces/shop-http/formats/openapi/add/~1nowhere',
    ]);
    await validateAll(result);
    compileAll(result);
    const check = readBack(model, result);
    expect([check.checked, check.schemas.checked]).toEqual([3, 12]);
    expect(check.added).toEqual([
      'shop-http.openapi.yaml#/components responses',
      'shop-http.openapi.yaml#/info x-logo',
      'shop-http.openapi.yaml#/paths/~1items/get servers',
      'shop-http.openapi.yaml#/paths/~1items~1{id} description',
      'shop-http.openapi.yaml#/paths/~1items~1{id} summary',
      'shop-http.openapi.yaml#/paths/~1items~1{id}/get/responses/410/headers/Sunset style',
      'shop-http.openapi.yaml#/paths/~1items~1{id}~1image/post/requestBody/content/multipart~1form-data/encoding/file headers',
      'shop-http.openapi.yaml#/servers/1 x-note',
    ]);
  });

  it('writes schemas that accept the values of the model, and only those', async () => {
    const validators = compileAll(openapi.export(await loadConstructs()));
    const accepts = (pointer: string, instance: unknown): boolean => {
      const validate = validators.get(`shop-http.openapi.yaml#${pointer}`);
      expect(validate, pointer).toBeDefined();
      return validate!(instance);
    };
    const item = '/components/schemas/Item';
    const event = '/components/schemas/ItemEvent';
    const upload =
      '/paths/~1items~1{id}~1image/post/requestBody/content/multipart~1form-data/schema';
    const list = '/paths/~1items/get/responses/200/content/application~1json/schema';
    const errors = '/paths/~1items~1{id}/get/responses/4XX/content/application~1json/schema';
    const cases: Array<[string, unknown, boolean]> = [
      [item, { id: 1, name: 'Lamp', price: { amount: '1.50', currency: 'EUR' } }, true],
      [item, { id: 1, name: '' }, false],
      [item, { name: 'Lamp' }, false],
      [item, { id: 1, name: 'Lamp', price: { amount: '1.50', currency: 'euro' } }, false],
      [item, { id: 1, name: 'Lamp', kind: 'used' }, true],
      [item, { id: 1, name: 'Lamp', kind: 'broken' }, false],
      // The discriminator selects the variant.
      [event, { type: 'ItemCreated', item: { id: 1, name: 'Lamp' } }, true],
      [event, { type: 'removed', id: 1 }, true],
      [event, { type: 'inline', note: 'x' }, true],
      [event, { type: 'other' }, false],
      [event, { type: 'removed', id: 'one' }, false],
      // A body without the fields that are parameters, and only its own fields.
      [upload, { file: 'aGk=', meta: { alt: 'A lamp' } }, true],
      [upload, { file: 'aGk=', itemId: 1 }, false],
      [upload, { meta: {} }, false],
      // A response body without the fields that are headers.
      [list, { items: [] }, true],
      [list, {}, false],
      // A response that carries several errors.
      [errors, { title: 'Not found' }, true],
      [errors, { since: '2026-01-01T00:00:00Z' }, true],
      [errors, { status: 404 }, false],
    ];
    for (const [pointer, instance, expected] of cases) {
      expect(accepts(pointer, instance), `${pointer}: ${JSON.stringify(instance)}`).toBe(expected);
    }
  });

  it('writes the same bytes for the same model', async () => {
    const contents = (result: ExportResult): string[] => result.files.map((file) => file.content);
    expect(contents(openapi.export(await loadExample()))).toEqual(
      contents(openapi.export(await loadExample())),
    );
    expect(contents(openapi.export(await loadConstructs()))).toEqual(
      contents(openapi.export(await loadConstructs())),
    );
  });

  it('reports what OpenAPI needs and the model lacks, and writes the rest', async () => {
    const model = await modelOf(`components: { api: {} }
interfaces: { i: { provider: api, security: [[{ scheme: a }, { scheme: b }], [{ scheme: c }, { scheme: d }]] } }
securitySchemes:
  a: { kind: api-key, in: query }
  b: { kind: http }
  c: { kind: oauth2 }
  d: { kind: openid-connect }
operations:
  op: { interface: i, bindings: { http: { method: get, path: /x } } }
`);
    const result = openapi.export(model);
    expect(messages(result)).toEqual([
      'export-missing-member: OpenAPI needs the version of the interface: set "version"',
      'export-missing-member: OpenAPI needs the name of the parameter that carries an API key: set "parameter"',
      'export-missing-member: OpenAPI needs the scheme of HTTP authentication: set "scheme"',
      'export-missing-member: OpenAPI needs the flows of OAuth 2.0: set "flows"',
      'export-missing-member: OpenAPI needs the discovery URL of OpenID Connect: set "openIdConnectUrl"',
    ]);
    const document = documents(result).get('i.openapi.yaml')!;
    expect(document['info']).toEqual({ title: 'i' });
    expect(document['components']['securitySchemes']).toEqual({
      a: { type: 'apiKey', in: 'query' },
      b: { type: 'http' },
      c: { type: 'oauth2' },
      d: { type: 'openIdConnect' },
    });
  });

  it('writes the parameters and responses that operations share once, in components', async () => {
    const model = await modelOf(`components: { api: {} }
interfaces:
  i:
    provider: api
    version: '1'
    formats:
      openapi:
        add: { /components: { responses: { Gone: { description: Gone. } }, parameters: { page: {} } } }
types:
  problem: { fields: [{ name: title, scalar: string, required: true }] }
operations:
  get-a:
    interface: i
    input: { fields: [{ name: id, scalar: int64, required: true }, { name: page, scalar: int32 }] }
    errors: [{ name: not-found, type: problem }]
    bindings:
      http:
        method: get
        path: /a/{id}
        parameters: { page: { in: query } }
        responses: [{ status: 200 }, { status: 404, outcomes: [not-found] }]
  get-b:
    interface: i
    input: { fields: [{ name: id, scalar: int64, required: true }, { name: page, scalar: int32 }] }
    errors: [{ name: not-found, type: problem }]
    bindings:
      http:
        method: get
        path: /b/{id}
        parameters: { page: { in: query } }
        responses: [{ status: 200 }, { status: 404, outcomes: [not-found] }]
  get-c:
    interface: i
    input: { fields: [{ name: id, scalar: string, required: true }] }
    bindings: { http: { method: get, path: '/c/{id}' } }
`);
    const result = openapi.export(model);
    expect(messages(result)).toEqual([
      'export-left-out: the document has "page" in its parameters already; the one to add is left out',
    ]);
    await validateAll(result);
    const document = parse(result.files[0]!.content) as Json;
    expect(document['paths']['/a/{id}']['get']['parameters']).toEqual([
      { $ref: '#/components/parameters/id' },
      { $ref: '#/components/parameters/page' },
    ]);
    expect(document['paths']['/b/{id}']['get']['responses']).toEqual({
      '200': { description: 'OK' },
      '404': { $ref: '#/components/responses/not-found' },
    });
    // The id of /c is another parameter, under its name and location.
    expect(document['paths']['/c/{id}']['get']['parameters'][0]['schema']).toEqual({
      type: 'string',
    });
    expect(Object.keys(document['components']['parameters'])).toEqual(['id', 'page']);
    expect(document['components']['responses']).toEqual({
      Gone: { description: 'Gone.' },
      'not-found': {
        description: 'Not Found',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
    });
    readBack(model, result);
  });

  it('shares objects that differ only in their descriptions, which references then give', async () => {
    const operation = (name: string, page: string, size?: string) => `  ${name}:
    interface: i
    input:
      fields:
        - { name: page, scalar: int32, description: ${page} }
        - { name: size, scalar: int32${size === undefined ? '' : `, description: ${size}`} }
    output: { type: order }
    bindings:
      http:
        method: get
        path: /${name}
        parameters: { page: { in: query }, size: { in: query } }
        responses: [{ status: 200, description: ${name} found. }]
`;
    const model = await modelOf(`components: { api: {} }
interfaces: { i: { provider: api, version: '1' } }
types:
  order: { fields: [{ name: id, scalar: string }] }
operations:
${operation('a', 'The page.', 'Rows a page.')}${operation('b', 'The page.')}${operation('c', 'The page of c.', 'Rows a page of c.')}`);
    const result = openapi.export(model);
    expect(messages(result)).toEqual([]);
    await validateAll(result);
    const document = parse(result.files[0]!.content) as Json;
    const parameters = (path: string) => document['paths'][path]['get']['parameters'];
    // The most common description is the shared one; none, when an object has none.
    expect(document['components']['parameters']).toEqual({
      page: {
        name: 'page',
        in: 'query',
        description: 'The page.',
        schema: { type: 'integer', format: 'int32' },
      },
      size: { name: 'size', in: 'query', schema: { type: 'integer', format: 'int32' } },
    });
    expect(parameters('/a')).toEqual([
      { $ref: '#/components/parameters/page' },
      { $ref: '#/components/parameters/size', description: 'Rows a page.' },
    ]);
    expect(parameters('/b')).toEqual([
      { $ref: '#/components/parameters/page' },
      { $ref: '#/components/parameters/size' },
    ]);
    expect(parameters('/c')).toEqual([
      { $ref: '#/components/parameters/page', description: 'The page of c.' },
      { $ref: '#/components/parameters/size', description: 'Rows a page of c.' },
    ]);
    expect(document['paths']['/c']['get']['responses']['200']).toEqual({
      $ref: '#/components/responses/200',
      description: 'c found.',
    });
    readBack(model, result);
  });

  it('writes keys that objects already have, and names that need escaping, as members', async () => {
    const model = await modelOf(`components: { api: {} }
interfaces: { i: { provider: api, version: '1' } }
types:
  odd: { name: 'a~b', fields: [{ name: __proto__, scalar: string }] }
operations:
  get:
    interface: i
    output: { fields: [{ name: tag, scalar: string }, { name: body, type: odd }] }
    examples: [{ name: __proto__, output: { tag: x } }]
    bindings:
      http:
        method: get
        path: /__proto__
        responses:
          - status: 200
            headers: { tag: __proto__ }
            links: { __proto__: { operation: get } }
`);
    const result = openapi.export(model);
    expect(messages(result)).toEqual([
      'export-changed: OpenAPI needs the names of schemas to have only letters, digits, ".", "-" and "_"; "a~b" is written as "a_b"',
    ]);
    await validateAll(result);
    const document = documents(result).get('i.openapi.yaml')!;
    expect(Object.keys(document['paths'])).toEqual(['/__proto__']);
    const response = document['paths']['/__proto__']['get']['responses']['200'];
    expect(Object.keys(response['headers'])).toEqual(['__proto__']);
    expect(Object.keys(response['headers']['__proto__']['examples'])).toEqual(['__proto__']);
    expect(Object.keys(response['links'])).toEqual(['__proto__']);
    expect(Object.keys(document['components']['schemas'])).toEqual(['a_b']);
    expect(document['components']['schemas']['a_b']['properties']).toHaveProperty(['__proto__']);
  });
});
