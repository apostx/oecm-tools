// OpenAPI 3.1: one document for each interface with requests that HTTP carries. Received requests
// are paths, sent ones are callbacks of the request they answer, or webhooks; the named types they
// use are component schemas. spec/formats/openapi.md has the coverage matrix.

import { posix } from 'node:path';
import { parsePointer } from '@oecm/core';
import type { ExportFile, Exporter } from './index.ts';
import {
  componentKeys,
  definitionKeys,
  externalDocs,
  fragmentToken,
  put,
  referencedTypes,
  withTypes,
  SchemaWriter,
  type ObjectShape,
  type PlacedField,
  type Place,
  type Report,
} from './schema-writer.ts';
import {
  compare,
  list,
  record,
  splitId,
  text,
  texts,
  uniqueDiagnostics,
  View,
  type Json,
} from './view.ts';
import { yamlText } from './yaml-text.ts';

const VERSION = '3.1.1';
const BLOCK = 'openapi';
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const JSON_MEDIA_TYPE = 'application/json';
const RETIRING = new Set(['deprecated', 'retired']);

/** The members of the openapi block, by entity type. */
const BLOCK_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  interface: ['jsonSchemaDialect', 'types', 'add'],
  type: ['xml'],
};

/** Security scheme kinds and their OpenAPI types; the others are AsyncAPI's only. */
const SCHEME_TYPES: Readonly<Record<string, string>> = {
  'api-key': 'apiKey',
  http: 'http',
  'mutual-tls': 'mutualTLS',
  oauth2: 'oauth2',
  'openid-connect': 'openIdConnect',
};

/** The descriptions of responses that the model does not describe: the reason phrases. */
const REASONS: Readonly<Record<string, string>> = {
  '100': 'Continue',
  '101': 'Switching Protocols',
  '102': 'Processing',
  '103': 'Early Hints',
  '200': 'OK',
  '201': 'Created',
  '202': 'Accepted',
  '203': 'Non-Authoritative Information',
  '204': 'No Content',
  '205': 'Reset Content',
  '206': 'Partial Content',
  '207': 'Multi-Status',
  '208': 'Already Reported',
  '226': 'IM Used',
  '300': 'Multiple Choices',
  '301': 'Moved Permanently',
  '302': 'Found',
  '303': 'See Other',
  '304': 'Not Modified',
  '305': 'Use Proxy',
  '307': 'Temporary Redirect',
  '308': 'Permanent Redirect',
  '400': 'Bad Request',
  '401': 'Unauthorized',
  '402': 'Payment Required',
  '403': 'Forbidden',
  '404': 'Not Found',
  '405': 'Method Not Allowed',
  '406': 'Not Acceptable',
  '407': 'Proxy Authentication Required',
  '408': 'Request Timeout',
  '409': 'Conflict',
  '410': 'Gone',
  '411': 'Length Required',
  '412': 'Precondition Failed',
  '413': 'Content Too Large',
  '414': 'URI Too Long',
  '415': 'Unsupported Media Type',
  '416': 'Range Not Satisfiable',
  '417': 'Expectation Failed',
  '421': 'Misdirected Request',
  '422': 'Unprocessable Content',
  '423': 'Locked',
  '424': 'Failed Dependency',
  '425': 'Too Early',
  '426': 'Upgrade Required',
  '428': 'Precondition Required',
  '429': 'Too Many Requests',
  '431': 'Request Header Fields Too Large',
  '451': 'Unavailable For Legal Reasons',
  '500': 'Internal Server Error',
  '501': 'Not Implemented',
  '502': 'Bad Gateway',
  '503': 'Service Unavailable',
  '504': 'Gateway Timeout',
  '505': 'HTTP Version Not Supported',
  '506': 'Variant Also Negotiates',
  '507': 'Insufficient Storage',
  '508': 'Loop Detected',
  '511': 'Network Authentication Required',
  '1XX': 'Informational',
  '2XX': 'Success',
  '3XX': 'Redirection',
  '4XX': 'Client error',
  '5XX': 'Server error',
  default: 'Other responses',
};

export const openapi: Exporter = {
  id: 'openapi',
  name: 'OpenAPI',
  target: 'OpenAPI 3.1',
  export(result) {
    const view = new View(result);
    view.checkBlocks(BLOCK, 'OpenAPI', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
    const report: Report = (code, message, place) =>
      view.reportIn(code, message, place.id, place.tokens);
    const index = new Index(view, report);
    const files = index.interfaces.map((id) => documentFile(view, id, index, report));
    return { files, diagnostics: uniqueDiagnostics(view.diagnostics) };
  },
};

function documentFile(view: View, id: string, index: Index, report: Report): ExportFile {
  const quiet: Report = () => undefined;
  const referenced = withTypes(
    view,
    id,
    referencedTypes(
      view,
      (schemas) => new DocumentWriter(view, id, index, schemas, quiet, new Map()).write(),
      { openapi: true },
    ),
    BLOCK,
    { openapi: true },
  );
  const keys = componentKeys(definitionKeys(view, referenced), report, 'OpenAPI', 'schemas');
  const schemas = new SchemaWriter(
    view,
    (target) => `#/components/schemas/${fragmentToken(keys.get(target) ?? target)}`,
    report,
    { openapi: true },
  );
  const document = new DocumentWriter(view, id, index, schemas, report, keys).write();
  return { path: index.file(id), content: yamlText(document) };
}

/** Where a received request is written: its document, path and method. */
interface Placement {
  id: string;
  file: string;
  path: string;
  method: string;
}

/** The documents of a model and what each one holds. */
class Index {
  /** The interfaces that have a document, sorted. */
  readonly interfaces: string[];
  /** The received requests of each interface, by identifier. */
  readonly received = new Map<string, Placement[]>();
  readonly placements = new Map<string, Placement>();
  /** The sent requests that are callbacks of each received request. */
  readonly callbacks = new Map<string, string[]>();
  /** The sent requests of each interface that are webhooks. */
  readonly webhooks = new Map<string, string[]>();

  constructor(view: View, report: Report) {
    const templates = new Map<string, Map<string, Placement>>();
    for (const [id, operation] of view.all('operations')) {
      const http = httpOf(operation);
      const owner = text(operation['interface']);
      if (!http || owner === undefined) continue;
      if (operation['action'] === 'send') {
        const target = text(http['callback']);
        if (target === undefined) push(this.webhooks, owner, id);
        else push(this.callbacks, target, id);
        continue;
      }
      // The names in braces are those of fields; OpenAPI's are those of the parameters.
      const parameters = record(http['parameters']) ?? {};
      const path = String(http['path']).replace(
        /\{([^}]*)\}/g,
        (_match, name: string) => `{${text(record(parameters[name])?.['name']) ?? name}}`,
      );
      const method = String(http['method']);
      const at = { id, tokens: ['bindings', 'http', 'path'] };
      if (!path.startsWith('/')) {
        report(
          'export-left-out',
          'OpenAPI needs paths that start with "/"; the operation is left out',
          at,
        );
        continue;
      }
      // Paths that differ only in the names of their parameters are the same path.
      const template = path.replace(/\{[^}]*\}/g, '{}');
      const byTemplate = templates.get(owner) ?? new Map<string, Placement>();
      templates.set(owner, byTemplate);
      const earlier = byTemplate.get(template);
      if (earlier && earlier.path !== path) {
        report(
          'export-left-out',
          `OpenAPI reads "${path}" as the path "${earlier.path}" of operation "${earlier.id}", with other names of parameters; the operation is left out`,
          at,
        );
        continue;
      }
      const same = byTemplate.get(`${template} ${method}`);
      if (same) {
        report(
          'export-left-out',
          `OpenAPI allows one operation for a method and path, and operation "${same.id}" has ${method.toUpperCase()} ${path}; the operation is left out`,
          at,
        );
        continue;
      }
      const placement = { id, file: this.file(owner), path, method };
      if (!earlier) byTemplate.set(template, placement);
      byTemplate.set(`${template} ${method}`, placement);
      push(this.received, owner, placement);
      this.placements.set(id, placement);
    }
    for (const [target, ids] of this.callbacks) {
      if (this.placements.has(target)) continue;
      for (const id of ids) {
        report(
          'export-left-out',
          `OpenAPI writes a callback in the request it answers, and operation "${target}" is not written; the callback is left out`,
          { id, tokens: ['bindings', 'http', 'callback'] },
        );
      }
    }
    this.interfaces = [...new Set([...this.received.keys(), ...this.webhooks.keys()])]
      .filter((id) => view.get(id) !== undefined)
      .sort(compare);
  }

  /** The path of the document of an interface. */
  file(id: string): string {
    const { namespace, localId } = splitId(id);
    return `${namespace === undefined ? '' : `${namespace}/`}${localId}.openapi.yaml`;
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  map.set(key, [...(map.get(key) ?? []), value]);
}

function httpOf(operation: Json | undefined): Json | undefined {
  return record(record(operation?.['bindings'])?.['http']);
}

function joined(...parts: Array<string | undefined>): string | undefined {
  const present = parts.filter((part) => part !== undefined);
  return present.length > 0 ? present.join('\n\n') : undefined;
}

function extensions(value: Json | undefined, target: Json): void {
  for (const [key, extension] of Object.entries(value ?? {})) {
    if (key.startsWith('x-')) put(target, key, extension);
  }
}

function copy(value: Json, target: Json, members: readonly string[]): void {
  for (const member of members) if (value[member] !== undefined) target[member] = value[member];
}

/** Moves a member of a schema to the object that holds the schema, such as a parameter. */
function lift(schema: Json, member: string, target: Json): void {
  if (schema[member] === undefined) return;
  target[member] = schema[member];
  delete schema[member];
}

/** An outcome of a request that a response carries: the output, an error or a variant. */
interface Outcome {
  value: Json;
  place: Place;
}

/** An example call of an operation, with where it is. */
interface Example {
  value: Json;
  name: string;
}

class DocumentWriter {
  readonly #view: View;
  readonly #id: string;
  readonly #index: Index;
  readonly #schemas: SchemaWriter;
  readonly #report: Report;
  readonly #keys: Map<string, string>;
  readonly #file: string;
  readonly #schemeKeys = new Map<string, string>();
  readonly #usedSchemes = new Set<string>();
  readonly #operationIds = new Set<string>();
  /** The keys that responses want in components: the names of their outcomes, else the status. */
  readonly #responseKeys = new WeakMap<Json, string>();
  /** Parameters and responses that several operations of the document have, by key. */
  readonly #shared: Record<'parameters' | 'responses', Array<[string, Json]>> = {
    parameters: [],
    responses: [],
  };

  constructor(
    view: View,
    id: string,
    index: Index,
    schemas: SchemaWriter,
    report: Report,
    keys: Map<string, string>,
  ) {
    this.#view = view;
    this.#id = id;
    this.#index = index;
    this.#schemas = schemas;
    this.#report = report;
    this.#keys = keys;
    this.#file = index.file(id);
  }

  write(): Json {
    const entity = this.#view.get(this.#id) ?? {};
    const block = this.#view.block(this.#id, BLOCK);
    this.#keySchemes(entity);
    const paths = this.#paths();
    const webhooks = this.#webhooks();
    this.#share([paths, webhooks]);
    const security = this.#security(entity['security'], { id: this.#id, tokens: ['security'] });
    const document: Json = { openapi: VERSION, info: this.#info(entity) };
    if (block['jsonSchemaDialect'] !== undefined) {
      document['jsonSchemaDialect'] = block['jsonSchemaDialect'];
    }
    const servers = this.#servers();
    if (servers.length > 0) document['servers'] = servers;
    if (Object.keys(paths).length > 0) document['paths'] = paths;
    if (Object.keys(webhooks).length > 0) document['webhooks'] = webhooks;
    const components = this.#components();
    if (Object.keys(components).length > 0) document['components'] = components;
    if (security !== undefined) document['security'] = security;
    const tags = list(entity['tagDefinitions']).map((tag) => {
      const written: Json = { name: tag['name'] };
      copy(tag, written, ['description']);
      const link = list(tag['links'])[0];
      if (link) written['externalDocs'] = externalDocs(link);
      extensions(tag, written);
      return written;
    });
    if (tags.length > 0) document['tags'] = tags;
    const link = list(entity['links'])[0];
    if (link) document['externalDocs'] = externalDocs(link);
    extensions(entity, document);
    this.#add(document, block);
    return document;
  }

  #info(entity: Json): Json {
    const info: Json = { title: text(entity['name']) ?? splitId(this.#id).localId };
    copy(entity, info, ['summary', 'description', 'termsOfService']);
    if (entity['contact'] !== undefined) info['contact'] = inOrder(entity['contact'], CONTACT);
    if (entity['license'] !== undefined) info['license'] = inOrder(entity['license'], LICENSE);
    if (entity['version'] === undefined) {
      this.#report(
        'export-missing-member',
        'OpenAPI needs the version of the interface: set "version"',
        {
          id: this.#id,
          tokens: [],
        },
      );
    } else info['version'] = entity['version'];
    return info;
  }

  /** The endpoints of deployments that reach the interface. */
  #servers(): Json[] {
    const servers: Json[] = [];
    const seen = new Set<string>();
    for (const [, deployment] of this.#view.all('deployments')) {
      const environment = text(deployment['environment']);
      for (const endpoint of list(deployment['endpoints'])) {
        if (endpoint['interface'] !== this.#id || endpoint['url'] === undefined) continue;
        const server: Json = { url: endpoint['url'] };
        if (environment !== undefined) server['description'] = this.#view.name(environment);
        const variables = record(endpoint['variables']);
        if (variables) server['variables'] = mapValues(variables, VARIABLE);
        extensions(endpoint, server);
        const key = JSON.stringify(server);
        if (seen.has(key)) continue;
        seen.add(key);
        servers.push(server);
      }
    }
    return servers;
  }

  #paths(): Json {
    const placements = [...(this.#index.received.get(this.#id) ?? [])].sort(
      (a, b) => compare(a.path, b.path) || METHODS.indexOf(a.method) - METHODS.indexOf(b.method),
    );
    const paths: Json = {};
    for (const placement of placements) {
      const item = record(paths[placement.path]) ?? {};
      put(paths, placement.path, item);
      item[placement.method] = this.#operation(placement.id, true);
    }
    return paths;
  }

  #webhooks(): Json {
    const webhooks: Json = {};
    const ids = [...(this.#index.webhooks.get(this.#id) ?? [])].sort((a, b) =>
      compare(this.#view.contractName(a), this.#view.contractName(b)),
    );
    for (const id of ids) {
      const http = httpOf(this.#view.get(id)) ?? {};
      put(webhooks, this.#view.contractName(id), {
        [String(http['method'])]: this.#operation(id, false),
      });
    }
    return webhooks;
  }

  #components(): Json {
    const components: Json = {};
    const schemas: Json = {};
    const sorted = [...this.#keys].sort(([, a], [, b]) => compare(a, b));
    for (const [id, key] of sorted) put(schemas, key, this.#schemas.type(id));
    if (sorted.length > 0) components['schemas'] = schemas;
    for (const kind of ['responses', 'parameters'] as const) {
      const shared = [...this.#shared[kind]].sort(([a], [b]) => compare(a, b));
      if (shared.length === 0) continue;
      const written: Json = {};
      for (const [key, value] of shared) put(written, key, value);
      components[kind] = written;
    }
    const schemes: Json = {};
    const used = [...this.#usedSchemes]
      .map((id) => [id, this.#schemeKeys.get(id) ?? id] as const)
      .sort(([, a], [, b]) => compare(a, b));
    for (const [id, key] of used) put(schemes, key, this.#scheme(id));
    if (used.length > 0) components['securitySchemes'] = schemes;
    return components;
  }

  /**
   * Writes the parameters, and the responses with content or headers, that two or more operations
   * of the document have alike, but for their descriptions, once, in components, and refers to them
   * there: in the order of the paths, then of the webhooks, each operation before its callbacks.
   * The shared object has the description most of them have, unless one of them has none; a
   * reference whose object has another description gives it beside `$ref`.
   */
  #share(roots: Json[]): void {
    const operations: Json[] = [];
    const visit = (items: Json): void => {
      for (const item of Object.values(items)) {
        for (const method of METHODS) {
          const operation = record(record(item)?.[method]);
          if (operation === undefined) continue;
          operations.push(operation);
          for (const callback of Object.values(record(operation['callbacks']) ?? {})) {
            visit(record(callback) ?? {});
          }
        }
      }
    };
    roots.forEach(visit);
    /** An object without its description, which references can give. */
    const shapeOf = (value: Json): string => {
      const { description: _description, ...rest } = value;
      return JSON.stringify(rest);
    };
    /** The descriptions of the objects of each shape, in order; undefined for none. */
    const descriptions = new Map<string, Array<string | undefined>>();
    /** The keys that the objects of each shape would have, by their outcomes or statuses. */
    const names = new Map<string, Set<string>>();
    const count = (value: Json, name?: string): void => {
      const key = shapeOf(value);
      descriptions.set(key, [...(descriptions.get(key) ?? []), text(value['description'])]);
      if (name !== undefined) names.set(key, (names.get(key) ?? new Set()).add(name));
    };
    for (const operation of operations) {
      list(operation['parameters']).forEach((value) => count(value));
      for (const [status, value] of Object.entries(record(operation['responses']) ?? {})) {
        count(value as Json, this.#responseKeys.get(value as Json) ?? status);
      }
    }
    /** The key of shared responses that go by other names: the name of their one schema. */
    const contentKey = (value: Json): string | undefined => {
      const schemas = Object.values(record(value['content']) ?? {}).map(
        (media) => record(record(media)?.['schema'])?.['$ref'],
      );
      const first = schemas[0];
      if (typeof first !== 'string' || schemas.some((schema) => schema !== first)) return undefined;
      return decodeURIComponent(first.slice(first.lastIndexOf('/') + 1))
        .replace(/~1/g, '/')
        .replace(/~0/g, '~');
    };
    /** The description of the shared object of a shape: the most common one, if all have one. */
    const sharedDescription = (shape: string): string | undefined => {
      const all = descriptions.get(shape) ?? [];
      if (all.includes(undefined)) return undefined;
      const tally = new Map<string, number>();
      for (const description of all) tally.set(description!, (tally.get(description!) ?? 0) + 1);
      let best: string | undefined;
      for (const [description, number] of tally) {
        if (best === undefined || number > tally.get(best)!) best = description;
      }
      return best;
    };
    const keys = new Map<string, string>();
    const used = { parameters: new Set<string>(), responses: new Set<string>() };
    const refer = (value: Json, kind: 'parameters' | 'responses', wanted: string[]): Json => {
      const canonical = shapeOf(value);
      if ((descriptions.get(canonical)?.length ?? 0) < 2) return value;
      // A response of a description alone is as short in place.
      if (
        kind === 'responses' &&
        value['content'] === undefined &&
        value['headers'] === undefined
      ) {
        return value;
      }
      let key = keys.get(`${kind} ${canonical}`);
      if (key === undefined) {
        const byContent = (names.get(canonical)?.size ?? 0) > 1 ? contentKey(value) : undefined;
        if (byContent !== undefined) wanted = [byContent, ...wanted];
        const candidates = wanted.map((name) => name.replace(/[^a-zA-Z0-9.\-_]/g, '_'));
        key = candidates.find((name) => !used[kind].has(name));
        for (let number = 2; key === undefined; number++) {
          if (!used[kind].has(`${candidates[0]}_${number}`)) key = `${candidates[0]}_${number}`;
        }
        used[kind].add(key);
        keys.set(`${kind} ${canonical}`, key);
        const shared = sharedDescription(canonical);
        const { description: _description, ...rest } = value;
        const object: Json = {};
        // The members in the order the object has them, with the shared description.
        for (const member of Object.keys(value)) {
          if (member === 'description') {
            if (shared !== undefined) object['description'] = shared;
          } else object[member] = rest[member];
        }
        if (shared !== undefined && !('description' in object)) object['description'] = shared;
        this.#shared[kind].push([key, object]);
      }
      const reference: Json = { $ref: `#/components/${kind}/${fragmentToken(key)}` };
      const own = text(value['description']);
      if (own !== undefined && own !== sharedDescription(canonical)) reference['description'] = own;
      return reference;
    };
    for (const operation of operations) {
      if (Array.isArray(operation['parameters'])) {
        operation['parameters'] = list(operation['parameters']).map((parameter) =>
          refer(parameter, 'parameters', [
            String(parameter['name']),
            `${String(parameter['name'])}.${String(parameter['in'])}`,
          ]),
        );
      }
      const responses = record(operation['responses']);
      for (const [status, response] of Object.entries(responses ?? {})) {
        const value = response as Json;
        responses![status] = refer(value, 'responses', [this.#responseKeys.get(value) ?? status]);
      }
    }
  }

  /** The operation object of a request with an HTTP binding. */
  #operation(id: string, received: boolean): Json {
    const view = this.#view;
    const operation = view.get(id) ?? {};
    const http = httpOf(operation) ?? {};
    const place = (...tokens: Array<string | number>): Place => ({ id, tokens });
    const examples = list(operation['examples']).map((value) => ({
      value,
      name: String(value['name']),
    }));
    const written: Json = {};
    const tags = texts(operation['tags']);
    if (tags.length > 0) written['tags'] = tags;
    const summary = text(operation['summary']) ?? text(operation['title']);
    if (summary !== undefined) written['summary'] = summary;
    copy(operation, written, ['description']);
    const link = list(operation['links'])[0];
    if (link) written['externalDocs'] = externalDocs(link);
    const operationId = view.contractName(id);
    if (this.#operationIds.has(operationId)) {
      this.#report(
        'export-left-out',
        `OpenAPI needs the operation IDs of a document to differ, and another operation of the document is "${operationId}"; it is left out`,
        place(),
      );
    } else {
      this.#operationIds.add(operationId);
      written['operationId'] = operationId;
    }
    const input = record(operation['input']);
    const shape = input ? this.#schemas.shape(input, place('input')) : undefined;
    const pathNames = received
      ? [...String(http['path']).matchAll(/\{([^}]+)\}/g)].map((match) => match[1]!)
      : [];
    const declared = record(http['parameters']) ?? {};
    const isParameter = (name: string): boolean =>
      Object.hasOwn(declared, name) || pathNames.includes(name);
    const parameters = (shape?.fields ?? [])
      .filter((entry) => isParameter(String(entry.field['name'])))
      .map((entry) =>
        this.#parameter(entry, record(declared[String(entry.field['name'])]), examples),
      );
    if (parameters.length > 0) written['parameters'] = parameters;
    if (shape?.block && (parameters.length > 0 || text(http['body']) !== undefined)) {
      this.#report(
        'export-left-out',
        'OpenAPI carries the fields of this input as parameters and a body, not as one object, so the keywords of its JSON Schema block are left out',
        shape.block,
      );
    }
    const body = this.#requestBody(operation, http, shape, isParameter, examples, place);
    if (body) written['requestBody'] = body;
    written['responses'] = this.#responses(id, operation, http, examples);
    const callbacks: Json = {};
    const sent = [...(this.#index.callbacks.get(id) ?? [])].sort((a, b) =>
      compare(view.contractName(a), view.contractName(b)),
    );
    for (const callback of sent) {
      const callbackHttp = httpOf(view.get(callback)) ?? {};
      const url = text(callbackHttp['path']);
      const key = view.contractName(callback);
      if (url === undefined) {
        this.#report(
          'export-left-out',
          'OpenAPI needs the URL of a callback, which "path" gives; the callback is left out',
          {
            id: callback,
            tokens: ['bindings', 'http'],
          },
        );
        continue;
      }
      if (Object.hasOwn(callbacks, key)) {
        this.#report(
          'export-left-out',
          `OpenAPI needs the callbacks of a request to have different names, and another callback of operation "${id}" is named "${key}"; it is left out`,
          { id: callback, tokens: [] },
        );
        continue;
      }
      const item: Json = {};
      put(item, url, { [String(callbackHttp['method'])]: this.#operation(callback, false) });
      put(callbacks, key, item);
    }
    if (Object.keys(callbacks).length > 0) written['callbacks'] = callbacks;
    const deprecated = operation['deprecated'];
    if (deprecated !== undefined) written['deprecated'] = deprecated !== false;
    else if (RETIRING.has(String(operation['lifecycle']))) written['deprecated'] = true;
    const security = this.#security(operation['security'], place('security'));
    if (security !== undefined) written['security'] = security;
    extensions(operation, written);
    extensions(http, written);
    if (operation['streaming'] !== undefined) {
      this.#report(
        'export-left-out',
        'OpenAPI 3.1 has no streams of values: each side is written as one value',
        place('streaming'),
      );
    }
    return written;
  }

  #parameter(entry: PlacedField, declared: Json | undefined, examples: Example[]): Json {
    const name = String(entry.field['name']);
    const location = text(declared?.['in']) ?? 'path';
    const parameter: Json = { name: text(declared?.['name']) ?? name, in: location };
    const schema = this.#schemas.expression(entry.field, entry.place);
    lift(schema, 'description', parameter);
    lift(schema, 'deprecated', parameter);
    if (location === 'path' || entry.field['required'] === true) parameter['required'] = true;
    copy(declared ?? {}, parameter, ['allowEmptyValue', 'style', 'explode', 'allowReserved']);
    const mediaType = text(declared?.['mediaType']);
    if (mediaType === undefined) parameter['schema'] = schema;
    else parameter['content'] = { [mediaType]: { schema } };
    const values = this.#examples(examples, (example) => record(example['input'])?.[name]);
    if (values) parameter['examples'] = values;
    extensions(declared, parameter);
    return parameter;
  }

  /** The examples whose value `pick` finds, by name. */
  #examples(examples: Example[], pick: (example: Json) => unknown): Json | undefined {
    const written: Json = {};
    for (const { value, name } of examples) {
      const picked = pick(value);
      if (picked === undefined) continue;
      const example: Json = {};
      copy(value, example, ['summary', 'description']);
      example['value'] = picked;
      extensions(value, example);
      put(written, name, example);
    }
    return Object.keys(written).length > 0 ? written : undefined;
  }

  #requestBody(
    operation: Json,
    http: Json,
    shape: ObjectShape | undefined,
    isParameter: (name: string) => boolean,
    examples: Example[],
    place: (...tokens: Array<string | number>) => Place,
  ): Json | undefined {
    const input = record(operation['input']);
    if (!input) return undefined;
    const body: Json = {};
    let schema: Json;
    let required: boolean;
    let pick: (value: unknown) => unknown = (value) => value;
    const bodyName = text(http['body']);
    if (bodyName !== undefined) {
      const entry = shape?.fields.find((item) => item.field['name'] === bodyName);
      if (!entry) return undefined;
      schema = this.#schemas.expression(entry.field, entry.place);
      lift(schema, 'description', body);
      required = entry.field['required'] === true;
      pick = (value) => record(value)?.[bodyName];
    } else if (shape === undefined) {
      schema = this.#schemas.expression(input, place('input'));
      required = true;
    } else {
      const rest = shape.fields.filter((entry) => !isParameter(String(entry.field['name'])));
      if (rest.length === 0) return undefined;
      required = rest.some((entry) => entry.field['required'] === true);
      if (rest.length === shape.fields.length) {
        schema = this.#schemas.expression(input, place('input'));
      } else {
        schema = this.#schemas.object(rest, shape.additional);
        const names = rest.map((entry) => String(entry.field['name']));
        pick = (value) => pickMembers(value, names);
      }
    }
    const encoding =
      http['encoding'] === undefined ? undefined : mapValues(http['encoding'], ENCODING);
    const values = this.#examples(examples, (example) =>
      example['input'] === undefined ? undefined : pick(example['input']),
    );
    const content: Json = {};
    let encoded = false;
    for (const mediaType of mediaTypes(http)) {
      const media: Json = { schema };
      if (values) media['examples'] = values;
      // OpenAPI applies encodings to the parts of multipart and form bodies only.
      if (encoding && /^(multipart\/|application\/x-www-form-urlencoded)/i.test(mediaType)) {
        media['encoding'] = encoding;
        encoded = true;
      }
      put(content, mediaType, media);
    }
    if (encoding && !encoded) {
      this.#report(
        'export-left-out',
        'OpenAPI applies encodings to multipart and form bodies, and the body has neither media type; the encoding is left out',
        place('bindings', 'http', 'encoding'),
      );
    }
    body['content'] = content;
    if (required) body['required'] = true;
    return body;
  }

  #responses(id: string, operation: Json, http: Json, examples: Example[]): Json {
    const declared = Array.isArray(http['responses'])
      ? http['responses'].map((item) => record(item) ?? {})
      : [];
    const output = record(operation['output']);
    const errors = list(operation['errors']);
    const responses: Json = {};
    if (declared.length === 0) {
      const outcomes = output ? [{ value: output, place: { id, tokens: ['output'] } }] : [];
      responses[output ? '200' : '204'] = this.#response(
        output ? '200' : '204',
        {},
        outcomes,
        examples.filter((example) => example.value['error'] === undefined),
        { id, tokens: ['bindings', 'http'] },
      );
      return responses;
    }
    // Each example goes to the first response that carries its error, or the output.
    const target = (example: Example): number => {
      const error = text(example.value['error']);
      return declared.findIndex((response) => {
        const names = texts(response['outcomes']);
        if (error !== undefined) return names.includes(error);
        return (
          names.length === 0 || names.some((name) => !errors.some((item) => item['name'] === name))
        );
      });
    };
    declared.forEach((response, index) => {
      const status = String(response['status']);
      if (Object.hasOwn(responses, status)) return;
      const outcomes = this.#outcomes(id, operation, response);
      const written = this.#response(
        status,
        response,
        outcomes,
        examples.filter((example) => target(example) === index),
        { id, tokens: ['bindings', 'http', 'responses', index] },
      );
      const names = texts(response['outcomes']);
      if (names.length > 0) this.#responseKeys.set(written, names.join('.'));
      responses[status] = written;
    });
    return responses;
  }

  /** What a response carries: the errors and variants it names, else the output. */
  #outcomes(id: string, operation: Json, response: Json): Outcome[] {
    const names = texts(response['outcomes']);
    const output = record(operation['output']);
    if (names.length === 0)
      return output ? [{ value: output, place: { id, tokens: ['output'] } }] : [];
    const errors = Array.isArray(operation['errors']) ? operation['errors'] : [];
    const outcomes: Outcome[] = [];
    for (const name of names) {
      const index = errors.findIndex((error) => record(error)?.['name'] === name);
      if (index >= 0) {
        outcomes.push({
          value: record(errors[index]) ?? {},
          place: { id, tokens: ['errors', index] },
        });
        continue;
      }
      const variant = this.#variant(output, { id, tokens: ['output'] }, name);
      if (variant) outcomes.push(variant);
    }
    return outcomes;
  }

  /** The variant of a union, through references to named types, that has a name. */
  #variant(value: Json | undefined, place: Place, name: string): Outcome | undefined {
    let current = value;
    let where = place;
    const seen = new Set<string>();
    while (current && typeof current['type'] === 'string' && !seen.has(current['type'])) {
      seen.add(current['type']);
      where = { id: current['type'], tokens: [] };
      current = this.#view.get(current['type']);
    }
    const variants = Array.isArray(current?.['union']) ? current['union'] : [];
    const index = variants.findIndex((item) => {
      const variant = record(item) ?? {};
      const variantName =
        text(variant['name']) ??
        (typeof variant['type'] === 'string'
          ? this.#view.contractName(variant['type'])
          : undefined);
      return variantName === name;
    });
    if (index < 0) return undefined;
    return {
      value: record(variants[index]) ?? {},
      place: { id: where.id, tokens: [...where.tokens, 'union', index] },
    };
  }

  #response(
    status: string,
    response: Json,
    outcomes: Outcome[],
    examples: Example[],
    place: Place,
  ): Json {
    const written: Json = {};
    const headerNames = record(response['headers']) ?? {};
    const headerFields = Object.keys(headerNames);
    const bodyName = text(response['body']);
    const schemas: Json[] = [];
    const headers: Json = {};
    for (const outcome of outcomes) {
      const shape = this.#schemas.shape(outcome.value, outcome.place);
      const fields = shape?.fields;
      for (const [field, header] of Object.entries(headerNames)) {
        const entry = fields?.find((item) => item.field['name'] === field);
        if (entry && !Object.hasOwn(headers, String(header))) {
          put(headers, String(header), this.#header(entry, examples, field));
        }
      }
      if (shape?.block && (bodyName !== undefined || headerFields.length > 0)) {
        this.#report(
          'export-left-out',
          'OpenAPI carries the fields of this outcome as headers and a body, not as one object, so the keywords of its JSON Schema block are left out',
          shape.block,
        );
      }
      if (bodyName !== undefined) {
        const entry = fields?.find((item) => item.field['name'] === bodyName);
        if (entry) schemas.push(this.#schemas.expression(entry.field, entry.place));
      } else if (shape !== undefined && headerFields.length > 0) {
        const rest = shape.fields.filter(
          (entry) => !headerFields.includes(String(entry.field['name'])),
        );
        if (rest.length > 0) schemas.push(this.#schemas.object(rest, shape.additional));
      } else schemas.push(this.#schemas.expression(outcome.value, outcome.place));
    }
    let description = text(response['description']);
    if (description === undefined && outcomes.length === 1) {
      description = text(outcomes[0]!.value['description']);
      if (description !== undefined && schemas[0]?.['description'] === description) {
        delete schemas[0]!['description'];
      }
    }
    written['description'] = description ?? REASONS[status] ?? `Status ${status}`;
    if (Object.keys(headers).length > 0) written['headers'] = headers;
    if (schemas.length > 0) {
      const schema = schemas.length === 1 ? schemas[0]! : { oneOf: schemas };
      const values = this.#examples(examples, (example) => {
        const output = example['output'];
        if (output === undefined) return undefined;
        if (bodyName !== undefined) return record(output)?.[bodyName];
        if (headerFields.length > 0 && record(output)) {
          return pickMembers(
            output,
            Object.keys(record(output)!).filter((key) => !headerFields.includes(key)),
          );
        }
        return output;
      });
      const content: Json = {};
      for (const mediaType of mediaTypes(response)) {
        const media: Json = { schema };
        if (values) media['examples'] = values;
        put(content, mediaType, media);
      }
      written['content'] = content;
    }
    const links: Json = {};
    for (const [name, value] of Object.entries(record(response['links']) ?? {})) {
      const link = this.#link(record(value) ?? {}, {
        ...place,
        tokens: [...place.tokens, 'links', name],
      });
      if (link) put(links, name, link);
    }
    if (Object.keys(links).length > 0) written['links'] = links;
    extensions(response, written);
    return written;
  }

  #header(entry: PlacedField, examples: Example[], field: string): Json {
    const header: Json = {};
    const schema = this.#schemas.expression(entry.field, entry.place);
    lift(schema, 'description', header);
    if (entry.field['required'] === true) header['required'] = true;
    lift(schema, 'deprecated', header);
    header['schema'] = schema;
    const values = this.#examples(examples, (example) => record(example['output'])?.[field]);
    if (values) header['examples'] = values;
    return header;
  }

  #link(link: Json, place: Place): Json | undefined {
    const target = String(link['operation']);
    const placement = this.#index.placements.get(target);
    if (!placement) {
      this.#report(
        'export-left-out',
        `OpenAPI links lead to requests that a document has in its paths, and operation "${target}" is not one; the link is left out`,
        place,
      );
      return undefined;
    }
    const written: Json =
      placement.file === this.#file
        ? { operationId: this.#view.contractName(target) }
        : {
            operationRef: `${posix.relative(posix.dirname(this.#file), placement.file)}#/paths/${fragmentToken(placement.path)}/${placement.method}`,
          };
    copy(link, written, ['parameters', 'requestBody', 'description']);
    extensions(link, written);
    return written;
  }

  /** The keys of the security schemes that the document's requirements name. */
  #keySchemes(entity: Json): void {
    const ids = new Set<string>();
    const collect = (requirements: unknown): void => {
      for (const alternative of Array.isArray(requirements) ? requirements : []) {
        for (const item of Array.isArray(alternative) ? alternative : []) {
          const scheme = text(record(item)?.['scheme']);
          if (scheme !== undefined) ids.add(scheme);
        }
      }
    };
    collect(entity['security']);
    const operations = [
      ...(this.#index.received.get(this.#id) ?? []).map((placement) => placement.id),
      ...(this.#index.webhooks.get(this.#id) ?? []),
    ];
    for (const id of [...operations]) operations.push(...(this.#index.callbacks.get(id) ?? []));
    for (const id of operations) collect(this.#view.get(id)?.['security']);
    const byLocalId = new Map<string, string[]>();
    for (const id of ids) push(byLocalId, splitId(id).localId, id);
    for (const [localId, same] of byLocalId) {
      for (const id of same) {
        const namespace = splitId(id).namespace;
        this.#schemeKeys.set(
          id,
          same.length === 1 || namespace === undefined ? localId : `${namespace}.${localId}`,
        );
      }
    }
  }

  /**
   * Security requirements. An alternative that needs a scheme OpenAPI has no type for is left
   * out; so are all the requirements when every alternative is.
   */
  #security(value: unknown, place: Place): Json[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const requirements: Json[] = [];
    value.forEach((alternative, index) => {
      const requirement: Json = {};
      const schemes: string[] = [];
      let expressible = true;
      (Array.isArray(alternative) ? alternative : []).forEach((item, position) => {
        const scheme = String(record(item)?.['scheme']);
        const kind = String(this.#view.get(scheme)?.['kind']);
        const inQuery = ['query', 'header', 'cookie'].includes(
          String(this.#view.get(scheme)?.['in']),
        );
        if (!SCHEME_TYPES[kind] || (kind === 'api-key' && !inQuery)) {
          expressible = false;
          const what =
            kind === 'api-key'
              ? 'API keys sent as a user name or password'
              : `security schemes of kind "${kind}"`;
          this.#report(
            'export-left-out',
            `OpenAPI has no ${what}; the alternative that needs one is left out`,
            { ...place, tokens: [...place.tokens, index, position, 'scheme'] },
          );
          return;
        }
        schemes.push(scheme);
        put(requirement, this.#schemeKeys.get(scheme) ?? scheme, texts(record(item)?.['scopes']));
      });
      if (!expressible) return;
      for (const scheme of schemes) this.#usedSchemes.add(scheme);
      requirements.push(requirement);
    });
    return value.length > 0 && requirements.length === 0 ? undefined : requirements;
  }

  #scheme(id: string): Json {
    const entity = this.#view.get(id) ?? {};
    const kind = String(entity['kind']);
    const scheme: Json = { type: SCHEME_TYPES[kind] };
    const description = joined(text(entity['summary']), text(entity['description']));
    if (description !== undefined) scheme['description'] = description;
    const needs = (members: string[], what: string): void => {
      const missing = members.filter((member) => entity[member] === undefined);
      if (missing.length === 0) return;
      this.#report(
        'export-missing-member',
        `OpenAPI needs ${what}: set ${missing.map((member) => `"${member}"`).join(' and ')}`,
        { id, tokens: [] },
      );
    };
    switch (kind) {
      case 'api-key':
        needs(['parameter'], 'the name of the parameter that carries an API key');
        if (entity['parameter'] !== undefined) scheme['name'] = entity['parameter'];
        scheme['in'] = entity['in'];
        break;
      case 'http':
        needs(['scheme'], 'the scheme of HTTP authentication');
        copy(entity, scheme, ['scheme', 'bearerFormat']);
        break;
      case 'oauth2':
        needs(['flows'], 'the flows of OAuth 2.0');
        if (entity['flows'] !== undefined) {
          const flows = inOrder(entity['flows'], FLOWS);
          for (const flow of FLOWS)
            if (flows[flow] !== undefined) flows[flow] = inOrder(flows[flow], FLOW);
          scheme['flows'] = flows;
        }
        break;
      case 'openid-connect':
        needs(['openIdConnectUrl'], 'the discovery URL of OpenID Connect');
        copy(entity, scheme, ['openIdConnectUrl']);
        break;
    }
    extensions(entity, scheme);
    return scheme;
  }

  /** Adds the members of the block's add to the objects of the document they name. */
  #add(document: Json, block: Json): void {
    for (const [pointer, members] of Object.entries(record(block['add']) ?? {})) {
      const place: Place = { id: this.#id, tokens: ['formats', BLOCK, 'add', pointer] };
      let target: unknown = document;
      for (const token of parsePointer(pointer)) {
        target = Array.isArray(target)
          ? target[Number(token)]
          : record(target) && Object.hasOwn(record(target)!, token)
            ? record(target)![token]
            : undefined;
      }
      const object = record(target);
      if (!object) {
        this.#report(
          'export-left-out',
          `the document has no object at "${pointer}"; the members to add there are left out`,
          place,
        );
        continue;
      }
      for (const [key, value] of Object.entries(record(members) ?? {})) {
        const existing = record(object[key]);
        const added = record(value);
        if (pointer === '/components' && existing && added && Object.hasOwn(object, key)) {
          // Components of a kind that the document shares already, such as parameters.
          for (const [name, component] of Object.entries(added)) {
            if (Object.hasOwn(existing, name)) {
              this.#report(
                'export-left-out',
                `the document has "${name}" in its ${key} already; the one to add is left out`,
                { ...place, tokens: [...place.tokens, key, name] },
              );
            } else put(existing, name, component);
          }
        } else if (Object.hasOwn(object, key)) {
          this.#report(
            'export-left-out',
            `the object at "${pointer}" has "${key}" already; the one to add is left out`,
            { ...place, tokens: [...place.tokens, key] },
          );
        } else put(object, key, value);
      }
    }
  }
}

/** The members of objects in the order of the OpenAPI Specification, before extensions. */
const CONTACT = ['name', 'url', 'email'];
const LICENSE = ['name', 'identifier', 'url'];
const VARIABLE = ['enum', 'default', 'description'];
const ENCODING = ['contentType', 'style', 'explode', 'allowReserved'];
const FLOWS = ['implicit', 'password', 'clientCredentials', 'authorizationCode'];
const FLOW = ['authorizationUrl', 'tokenUrl', 'refreshUrl', 'scopes'];

/** A copy of an object with the members that `order` names first, in that order. */
function inOrder(value: unknown, order: readonly string[]): Json {
  const object = record(value) ?? {};
  const written: Json = {};
  for (const key of order) if (Object.hasOwn(object, key)) put(written, key, object[key]);
  for (const [key, item] of Object.entries(object)) {
    if (!Object.hasOwn(written, key)) put(written, key, item);
  }
  return written;
}

/** A copy of a map whose values are objects, each with its members in order. */
function mapValues(value: unknown, order: readonly string[]): Json {
  const written: Json = {};
  for (const [key, item] of Object.entries(record(value) ?? {}))
    put(written, key, inOrder(item, order));
  return written;
}

function mediaTypes(value: Json): string[] {
  const types = texts(value['mediaTypes']);
  return types.length > 0 ? types : [JSON_MEDIA_TYPE];
}

function pickMembers(value: unknown, names: string[]): Json | undefined {
  const object = record(value);
  if (!object) return undefined;
  const picked: Json = {};
  for (const name of names) if (Object.hasOwn(object, name)) put(picked, name, object[name]);
  return Object.keys(picked).length > 0 ? picked : undefined;
}
