import { join } from 'node:path';
import { AvroSchemaParser } from '@asyncapi/avro-schema-parser';
import { ProtoBuffSchemaParser } from '@asyncapi/protobuf-schema-parser';
import { Parser } from '@asyncapi/parser';
import { Ajv } from 'ajv';
import { camelCase, loadModel, pascalCase, type ModelResult } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { asyncapi, avro, type ExportResult } from '../src/index.ts';
import { expectGolden, loadExample, messages, modelOf, repository } from './helpers.ts';
import {
  ASYNCAPI_EXTENSION,
  externalDocsOf,
  SchemaReadBack,
  type Json,
} from './schema-read-back.ts';

/** A model with every construct of the export, and the cases it reports. */
async function loadConstructs(): Promise<ModelResult> {
  const uri = join(repository, 'packages/export/test/fixtures/asyncapi/oecm.yaml');
  const result = await loadModel(uri);
  expect(result.diagnostics).toEqual([]);
  return result;
}

function documents(result: ExportResult): Map<string, Json> {
  return new Map(result.files.map((file) => [file.path, parse(file.content) as Json]));
}

/**
 * Parses every document with the AsyncAPI parser, which validates it against the schema of the
 * AsyncAPI 3.0 specification and applies its rules: it finds nothing but that a later version of
 * AsyncAPI exists.
 */
async function validateAll(result: ExportResult): Promise<void> {
  const parser = new Parser();
  for (const file of result.files) {
    const { document, diagnostics } = await parser.parse(file.content);
    const found = diagnostics
      .filter((diagnostic) => diagnostic.code !== 'asyncapi-latest-version')
      .map(
        (diagnostic) => `${diagnostic.code}: ${diagnostic.message} ${diagnostic.path.join('/')}`,
      );
    expect(found, file.path).toEqual([]);
    expect(document, file.path).toBeDefined();
  }
}

/** A JSON Pointer token. */
const token = (text: string): string => text.replace(/~/g, '~0').replace(/\//g, '~1');

function at(document: Json, pointer: string): Json {
  let value: unknown = document;
  for (const part of pointer.split('/').slice(1)) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    value = (value as Json)?.[key];
  }
  return value as Json;
}

/** The pointers of the Schema Objects of a document: components, and in messages. */
function schemaPointers(document: Json): string[] {
  const pointers = Object.keys(document['components']?.['schemas'] ?? {}).map(
    (key) => `/components/schemas/${token(key)}`,
  );
  for (const [key, message] of Object.entries(document['components']?.['messages'] ?? {})) {
    const base = `/components/messages/${token(key)}`;
    for (const member of ['headers', 'payload']) {
      if ((message as Json)[member] !== undefined) pointers.push(`${base}/${member}`);
    }
    if ((message as Json)['bindings']?.['kafka']?.['key'] !== undefined) {
      pointers.push(`${base}/bindings/kafka/key`);
    }
  }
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
 * Schema draft-07 meta-schema, with the component schemas as definitions: strict about keywords,
 * but for those that AsyncAPI adds. Returns validators by document and pointer.
 */
function compileAll(result: ExportResult): Map<string, (instance: unknown) => boolean> {
  const validators = new Map<string, (instance: unknown) => boolean>();
  for (const [path, document] of documents(result)) {
    const rewritten = JSON.parse(
      JSON.stringify(document).replaceAll('"#/components/schemas/', '"#/definitions/'),
    ) as Json;
    const definitions = rewritten['components']?.['schemas'] ?? {};
    for (const pointer of schemaPointers(document)) {
      const ajv = new Ajv({
        strict: true,
        strictTypes: false,
        strictTuples: false,
        // A property that both dependentRequired and dependentSchemas have needs a schema with
        // required, and properties of its own: the dependencies of draft-07 have one.
        strictRequired: false,
        validateFormats: false,
        allErrors: true,
      });
      for (const keyword of ['discriminator', 'externalDocs', ...extensions(rewritten)]) {
        ajv.addKeyword({ keyword });
      }
      const schema = {
        $schema: 'http://json-schema.org/draft-07/schema#',
        ...at(rewritten, pointer),
        definitions,
      };
      expect(ajv.validateSchema(schema), `${path}#${pointer}: ${ajv.errorsText()}`).toBe(true);
      const validate = ajv.compile(schema);
      validators.set(`${path}#${pointer}`, (instance) => validate(instance) as boolean);
    }
  }
  return validators;
}

const VERSION = '3.0.0';
const SCHEME_TYPES: Json = {
  'api-key': 'httpApiKey',
  http: 'http',
  'mutual-tls': 'X509',
  oauth2: 'oauth2',
  'openid-connect': 'openIdConnect',
  'user-password': 'userPassword',
  'symmetric-encryption': 'symmetricEncryption',
  'asymmetric-encryption': 'asymmetricEncryption',
  plain: 'plain',
  'scram-sha256': 'scramSha256',
  'scram-sha512': 'scramSha512',
  gssapi: 'gssapi',
};
const FLOWS = ['implicit', 'password', 'clientCredentials', 'authorizationCode'];
const DOCUMENT_MEMBERS = [
  'asyncapi',
  'id',
  'info',
  'servers',
  'defaultContentType',
  'channels',
  'operations',
  'components',
];
const COMPONENT_MEMBERS = ['schemas', 'messages', 'securitySchemes', 'tags'];
/** The runtime expressions of AsyncAPI, as its schema has them. */
const RUNTIME_EXPRESSION = /^\$message\.(header|payload)#(\/(([^/~])|(~[01]))*)*/;
/** The names of servers and parameters. */
const NAME = /^[A-Za-z0-9_-]+$/;
const COMPONENT_KEY = /^[a-zA-Z0-9._-]+$/;

const localId = (id: string): string => id.slice(id.indexOf('/') + 1);
const namespaceOf = (id: string): string | undefined =>
  id.includes('/') ? id.slice(0, id.indexOf('/')) : undefined;
const fileOf = (id: string): string =>
  `${namespaceOf(id) === undefined ? '' : `${namespaceOf(id)}/`}${localId(id)}.asyncapi.yaml`;
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byKey = (keys: Map<string, string>): Array<[string, string]> =>
  [...keys].sort(([, a], [, b]) => compare(a, b));

function joined(...parts: Array<string | undefined>): string | undefined {
  const present = parts.filter((part) => part !== undefined);
  return present.length > 0 ? present.join('\n\n') : undefined;
}

/** The extensions of a member of the model that AsyncAPI allows. */
function extensionsOf(value: Json | undefined): Json {
  return Object.fromEntries(
    Object.entries(value ?? {}).filter(([key]) => ASYNCAPI_EXTENSION.test(key)),
  );
}

/** Some members of an object, and its extensions. */
function withExtensions(value: Json, members: string[]): Json {
  return {
    ...Object.fromEntries(members.map((member) => [member, value[member]])),
    ...extensionsOf(value),
  };
}

/** Checks the keys of an object, and their order. */
function expectKeys(value: Json | undefined, keys: string[], where: string): void {
  expect(Object.keys(value ?? {}), where).toEqual(keys);
}

/** A key with "_" for characters that `valid` does not allow, numbered where it is taken. */
function freeKey(wanted: string, valid: RegExp, used: Set<string>, separator: string): string {
  const base = [...wanted].map((character) => (valid.test(character) ? character : '_')).join('');
  let key = base;
  for (let number = 2; used.has(key); number++) key = `${base}${separator}${number}`;
  used.add(key);
  return key;
}

/**
 * The keys of components: those that entities want where they are valid; the others with "_",
 * numbered where two would be the same, in the order of the entities' identifiers.
 */
function componentKeys(wanted: Map<string, string>): Map<string, string> {
  const entries = [...wanted].sort(([a], [b]) => compare(a, b));
  const used = new Set(entries.map(([, key]) => key).filter((key) => COMPONENT_KEY.test(key)));
  return new Map(
    entries.map(([id, key]) => [
      id,
      COMPONENT_KEY.test(key) ? key : freeKey(key, /[a-zA-Z0-9._-]/, used, '_'),
    ]),
  );
}

/** Keys of entities: their local identifiers, with their namespaces where two are the same. */
function qualifiedKeys(ids: string[]): Map<string, string> {
  return new Map(
    ids.map((id) => {
      const twins = ids.filter((other) => localId(other) === localId(id));
      const namespace = namespaceOf(id);
      return [
        id,
        twins.length === 1 || namespace === undefined ? localId(id) : `${namespace}.${localId(id)}`,
      ];
    }),
  );
}

/** The parts of an endpoint's URL that a server has. */
function urlParts(url: string): Json {
  let rest = url;
  let scheme: string | undefined;
  const separator = url.indexOf('://');
  if (separator > 0 && !/[:/?#]/.test(url.slice(0, separator))) {
    scheme = url.slice(0, separator);
    rest = url.slice(separator + 3);
  }
  const end = rest.search(/[?#]/);
  if (end >= 0) rest = rest.slice(0, end);
  const slash = rest.indexOf('/');
  let host = slash < 0 ? rest : rest.slice(0, slash);
  // Without the user information.
  if (host.includes('@')) host = host.slice(host.indexOf('@') + 1);
  return { scheme, host, pathname: slash < 0 ? undefined : rest.slice(slash) };
}

/**
 * Checks that the documents hold what the model gives, as spec/formats/asyncapi.md maps it. The
 * schemas are checked once a document's components are known, with the JSON Schema read-back.
 */
class ReadBack {
  readonly #model: Json;
  readonly schemas: SchemaReadBack;
  /** The message exchanges of each interface: its operations with channels. */
  readonly #exchanges = new Map<string, string[]>();
  /** The members that the add of a block put in documents, as "<file>#<pointer> <member>". */
  readonly added: string[] = [];
  #file = '';
  #entity: Json = {};
  #kafka = false;
  #pending: Array<() => void> = [];
  #referenced = new Set<string>();
  #channelKeys = new Map<string, string>();
  #messageKeys = new Map<string, string>();
  #schemeKeys = new Map<string, string>();
  #tagKeys = new Map<string, string>();
  #usedSchemes = new Set<string>();
  checked = 0;

  constructor(model: ModelResult) {
    this.#model = model.normalized as Json;
    this.schemas = new SchemaReadBack(model, { asyncapi: true });
    for (const [id, operation] of Object.entries(this.#collection('operations'))) {
      if (operation['channel'] === undefined) continue;
      const owner: string = operation['interface'];
      this.#exchanges.set(owner, [...(this.#exchanges.get(owner) ?? []), id]);
    }
  }

  #collection(name: string): Record<string, Json> {
    return this.#model[name] ?? {};
  }

  /** The interfaces that have a document. */
  interfaces(): string[] {
    return [...this.#exchanges.keys()].sort(compare);
  }

  #contractName(id: string): string {
    return this.#collection('operations')[id]?.['name'] ?? camelCase(localId(id));
  }

  document(id: string, document: Json): void {
    this.#file = fileOf(id);
    this.#entity = this.#collection('interfaces')[id]!;
    this.#kafka = ['kafka', 'kafka-secure'].includes(this.#entity['protocol']);
    this.#pending = [];
    this.#referenced = new Set();
    this.#usedSchemes = new Set();
    const block = this.#entity['formats']?.['asyncapi'] ?? {};
    const operations = this.#exchanges.get(id)!;
    this.#takeAdded(document, block);
    this.#keys(operations);
    expect(document['asyncapi']).toBe(VERSION);
    expect(document['id']).toBe(block['id']);
    expect(document['info']).toEqual(this.#info(id));
    this.#servers(id, document['servers']);
    expect(document['defaultContentType']).toBe(block['defaultContentType']);
    const channels = byKey(this.#channelKeys);
    expectKeys(
      document['channels'],
      channels.map(([, key]) => key),
      this.#file,
    );
    for (const [channel, key] of channels) this.#channel(channel, document['channels'][key]);
    const names = operations.map((op) => this.#contractName(op));
    expectKeys(document['operations'], [...names].sort(compare), this.#file);
    for (const op of operations)
      this.#operation(op, document['operations'][this.#contractName(op)]);
    this.#components(document['components']);
    const others = Object.fromEntries(
      Object.entries(document).filter(([key]) => !DOCUMENT_MEMBERS.includes(key)),
    );
    expect(others).toEqual(extensionsOf(this.#entity));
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

  /** The keys of the channels, messages, security schemes and tags of a document. */
  #keys(operations: string[]): void {
    const channels: string[] = [];
    const schemes = new Set<string>();
    for (const op of operations) {
      const operation = this.#collection('operations')[op]!;
      for (const channel of [operation['channel'], operation['reply']?.['channel']]) {
        if (channel !== undefined && !channels.includes(channel)) channels.push(channel);
      }
      for (const alternative of operation['security'] ?? this.#entity['security'] ?? []) {
        for (const item of alternative) schemes.add(item['scheme']);
      }
    }
    this.#channelKeys = qualifiedKeys(channels);
    this.#schemeKeys = qualifiedKeys([...schemes]);
    // Messages: their names, with their packages where two are the same.
    const messages = [
      ...new Set(channels.flatMap((id) => this.#collection('channels')[id]!['messages'] ?? [])),
    ] as string[];
    const nameOf = (id: string): string =>
      this.#collection('messages')[id]!['name'] ?? pascalCase(localId(id));
    const wanted = new Map<string, string>();
    for (const id of messages) {
      const twins = messages.filter((other) => nameOf(other) === nameOf(id));
      const pkg = this.#collection('messages')[id]!['package'] ?? namespaceOf(id);
      wanted.set(id, twins.length === 1 || pkg === undefined ? nameOf(id) : `${pkg}.${nameOf(id)}`);
    }
    this.#messageKeys = componentKeys(wanted);
    // Tags: the first definition of each name.
    const used = new Set<string>();
    this.#tagKeys = new Map();
    for (const tag of this.#entity['tagDefinitions'] ?? []) {
      const key = freeKey(tag['name'], /[a-zA-Z0-9._-]/, used, '_');
      if (!this.#tagKeys.has(tag['name'])) this.#tagKeys.set(tag['name'], key);
    }
  }

  #tags(names: string[] | undefined): Json[] | undefined {
    if (names === undefined || names.length === 0) return undefined;
    return names.map((name) =>
      this.#tagKeys.has(name) ? { $ref: `#/components/tags/${this.#tagKeys.get(name)}` } : { name },
    );
  }

  #externalDocs(value: Json): Json | undefined {
    const link = value['links']?.[0];
    return link === undefined ? undefined : externalDocsOf(link, true);
  }

  #info(id: string): Json {
    const entity = this.#entity;
    const license = entity['license'];
    return {
      title: entity['name'] ?? localId(id),
      version: entity['version'],
      description: joined(entity['summary'], entity['description']),
      termsOfService: entity['termsOfService'],
      contact: entity['contact'] && withExtensions(entity['contact'], ['name', 'url', 'email']),
      license: license && withExtensions(license, ['name', 'url']),
      tags: this.#tags(entity['tags']),
      externalDocs: this.#externalDocs(entity),
    };
  }

  /** The endpoints of deployments that reach the interface, once each, keyed by deployment. */
  #servers(id: string, written: Json | undefined): void {
    const servers: Array<[string, Json]> = [];
    const seen = new Set<string>();
    const used = new Set<string>();
    for (const [deployment, value] of Object.entries(this.#collection('deployments'))) {
      const environment = value['environment'];
      for (const endpoint of value['endpoints'] ?? []) {
        if (endpoint['interface'] !== id) continue;
        const { scheme, host, pathname } = urlParts(endpoint['url']);
        const server: Json = {
          host,
          protocol:
            scheme !== undefined && /^[A-Za-z][A-Za-z0-9+.-]*$/.test(scheme)
              ? scheme.toLowerCase()
              : this.#entity['protocol'],
          pathname,
          title:
            environment === undefined
              ? undefined
              : (this.#collection('environments')[environment]?.['name'] ?? localId(environment)),
          variables:
            endpoint['variables'] &&
            Object.fromEntries(
              Object.entries(endpoint['variables'] as Json).map(([name, variable]) => [
                name,
                withExtensions(variable, ['enum', 'default', 'description']),
              ]),
            ),
          ...extensionsOf(endpoint),
        };
        const content = JSON.stringify(server);
        if (seen.has(content)) continue;
        seen.add(content);
        servers.push([freeKey(localId(deployment), /[A-Za-z0-9_-]/, used, '-'), server]);
      }
    }
    expectKeys(
      written,
      servers.map(([key]) => key),
      `${this.#file}: servers`,
    );
    for (const [key, server] of servers) expect(written![key], key).toEqual(server);
  }

  #channel(id: string, written: Json): void {
    const channel = this.#collection('channels')[id]!;
    const where = `${this.#file}: ${id}`;
    // Names of parameters that AsyncAPI does not allow have "_", in the address too.
    const parameters: Json[] = channel['parameters'] ?? [];
    const used = new Set(
      parameters.map((parameter) => parameter['name']).filter((name) => NAME.test(name)),
    );
    const keys = new Map<string, string>(
      parameters.map((parameter) => [
        parameter['name'],
        NAME.test(parameter['name'])
          ? parameter['name']
          : freeKey(parameter['name'], /[A-Za-z0-9_-]/, used, '_'),
      ]),
    );
    const messages: string[] = channel['messages'] ?? [];
    expectKeys(
      written['messages'],
      messages.map((message) => this.#messageKeys.get(message)!),
      where,
    );
    expectKeys(
      written['parameters'],
      parameters.map((parameter) => keys.get(parameter['name'])!),
      where,
    );
    expect(written, where).toEqual({
      address: channel['address']?.replace(
        /\{([^{}]*)\}/g,
        (_match: string, name: string) => `{${keys.get(name)}}`,
      ),
      messages:
        messages.length === 0
          ? undefined
          : Object.fromEntries(
              messages.map((message) => {
                const key = this.#messageKeys.get(message)!;
                return [key, { $ref: `#/components/messages/${key}` }];
              }),
            ),
      title: channel['title'],
      summary: channel['summary'],
      description: channel['description'],
      parameters:
        parameters.length === 0
          ? undefined
          : Object.fromEntries(
              parameters.map((parameter) => [
                keys.get(parameter['name']),
                {
                  ...withExtensions(parameter, ['enum', 'default', 'description', 'examples']),
                  location: RUNTIME_EXPRESSION.test(parameter['location'] ?? '')
                    ? parameter['location']
                    : undefined,
                },
              ]),
            ),
      tags: this.#tags(channel['tags']),
      externalDocs: this.#externalDocs(channel),
      bindings: channel['formats']?.['asyncapi']?.['bindings'],
      ...extensionsOf(channel),
    });
  }

  /** References to messages of a channel, into the channel. */
  #messageRefs(channel: string, messages: string[]): Json[] {
    return messages.map((message) => ({
      $ref: `#/channels/${this.#channelKeys.get(channel)}/messages/${this.#messageKeys.get(message)}`,
    }));
  }

  #operation(id: string, written: Json): void {
    const operation = this.#collection('operations')[id]!;
    const where = `${this.#file}: ${id}`;
    const channel: string = operation['channel'];
    const reply = operation['reply'];
    expect(written, where).toEqual({
      action: operation['action'] ?? 'receive',
      channel: { $ref: `#/channels/${this.#channelKeys.get(channel)}` },
      title: operation['title'],
      summary: operation['summary'],
      description: operation['description'],
      security: this.#security(operation['security'] ?? this.#entity['security']),
      tags: this.#tags(operation['tags']),
      externalDocs: this.#externalDocs(operation),
      bindings: operation['formats']?.['asyncapi']?.['bindings'],
      messages: operation['messages'] && this.#messageRefs(channel, operation['messages']),
      reply: reply && this.#reply(reply),
      ...extensionsOf(operation),
    });
  }

  #reply(reply: Json): Json {
    const channel: string | undefined = reply['channel'];
    const address = reply['address'];
    // The address of a reply whose channel has none, at a runtime expression.
    const written =
      address !== undefined &&
      (channel === undefined || this.#collection('channels')[channel]!['address'] === undefined) &&
      RUNTIME_EXPRESSION.test(address['location']);
    return {
      address: written ? withExtensions(address, ['description', 'location']) : undefined,
      channel: channel && { $ref: `#/channels/${this.#channelKeys.get(channel)}` },
      messages: channel && reply['messages'] && this.#messageRefs(channel, reply['messages']),
      ...extensionsOf(reply),
    };
  }

  /** Security requirements: one scheme for each alternative; scopes in a copy of the scheme. */
  #security(value: Json[][] | undefined): Json[] | undefined {
    const written: Json[] = [];
    for (const alternative of value ?? []) {
      if (alternative.length !== 1) continue;
      const id: string = alternative[0]!['scheme'];
      const scopes: string[] = alternative[0]!['scopes'] ?? [];
      this.#usedSchemes.add(id);
      const kind = this.#collection('securitySchemes')[id]!['kind'];
      if (scopes.length > 0 && (kind === 'oauth2' || kind === 'openid-connect')) {
        written.push(this.#scheme(id, scopes));
      } else written.push({ $ref: `#/components/securitySchemes/${this.#schemeKeys.get(id)}` });
    }
    return written.length > 0 ? written : undefined;
  }

  #scheme(id: string, scopes?: string[]): Json {
    const scheme = this.#collection('securitySchemes')[id]!;
    const kind = scheme['kind'];
    const apiKey = kind === 'api-key';
    const asUser = apiKey && ['user', 'password'].includes(scheme['in']);
    const flows: Json | undefined = kind === 'oauth2' ? scheme['flows'] : undefined;
    return {
      type: asUser ? 'apiKey' : SCHEME_TYPES[kind],
      description: joined(scheme['summary'], scheme['description']),
      name: apiKey && !asUser ? scheme['parameter'] : undefined,
      in: apiKey ? scheme['in'] : undefined,
      scheme: kind === 'http' ? scheme['scheme'] : undefined,
      bearerFormat:
        kind === 'http' && scheme['scheme'] === 'bearer' ? scheme['bearerFormat'] : undefined,
      flows:
        flows &&
        Object.fromEntries(
          FLOWS.filter((name) => flows[name] !== undefined).map((name) => [
            name,
            {
              ...withExtensions(flows[name], ['authorizationUrl', 'tokenUrl', 'refreshUrl']),
              availableScopes: flows[name]['scopes'],
            },
          ]),
        ),
      openIdConnectUrl: kind === 'openid-connect' ? scheme['openIdConnectUrl'] : undefined,
      scopes,
      ...extensionsOf(scheme),
    };
  }

  /** Queues the check of a schema against an expression, once the components are known. */
  #schema(value: Json, schema: Json, where: string): void {
    this.schemas.referenced(value, this.#referenced);
    this.#pending.push(() => this.schemas.expression(value, schema, where));
  }

  #message(id: string, written: Json): void {
    const message = this.#collection('messages')[id]!;
    const where = `${this.#file}: ${id}`;
    const { headers, payload, bindings, ...rest } = written;
    for (const [member, schema] of [
      ['headers', headers],
      ['payload', payload],
    ] as const) {
      if (message[member] === undefined) expect(schema, `${where}: ${member}`).toBeUndefined();
      else this.#schema(message[member], schema, `${where}: ${member}`);
    }
    // The key of a message of a Kafka interface is in the Kafka binding, unless the block has one.
    const block: Json | undefined = message['formats']?.['asyncapi']?.['bindings'];
    const kafka: Json | undefined = block?.['kafka'];
    if (message['key'] !== undefined && this.#kafka && !Object.hasOwn(kafka ?? {}, 'key')) {
      const { key, ...others } = bindings['kafka'];
      this.#schema(message['key'], key, `${where}: key`);
      expect({ ...bindings, kafka: others }, where).toEqual({ ...block, kafka: kafka ?? {} });
    } else expect(bindings, where).toEqual(block);
    const correlation = message['correlationId'];
    const examples: Json[] = (message['examples'] ?? [])
      .filter(
        (example: Json) => example['headers'] !== undefined || example['payload'] !== undefined,
      )
      .map((example: Json) => ({
        headers: example['headers'],
        payload: example['payload'],
        name: example['name'],
        summary: example['summary'],
      }));
    expect(rest, where).toEqual({
      correlationId:
        correlation && RUNTIME_EXPRESSION.test(correlation['location'])
          ? withExtensions(correlation, ['description', 'location'])
          : undefined,
      contentType: message['contentType'],
      name: message['name'] ?? pascalCase(localId(id)),
      title: message['title'],
      summary: message['summary'],
      description: message['description'],
      tags: this.#tags(message['tags']),
      externalDocs: this.#externalDocs(message),
      examples: examples.length > 0 ? examples : undefined,
      ...extensionsOf(message),
    });
  }

  #components(components: Json | undefined): void {
    // The messages of the channels, whose schemas then name the types that the document has.
    const messages = byKey(this.#messageKeys);
    expectKeys(
      components?.['messages'],
      messages.map(([, key]) => key),
      `${this.#file}: messages`,
    );
    for (const [id, key] of messages) this.#message(id, components!['messages'][key]);
    // The schemas of the types that the messages refer to, by key.
    const found = new Set<string>();
    for (const id of this.#referenced) this.schemas.referencedBy(id, found);
    const keys = componentKeys(this.schemas.keys(found));
    const sorted = byKey(keys);
    expectKeys(
      components?.['schemas'],
      sorted.map(([, key]) => key),
      `${this.#file}: schemas`,
    );
    this.schemas.begin(
      new Map([...keys].map(([id, key]) => [id, `#/components/schemas/${key}`])),
      this.#file,
    );
    for (const check of this.#pending) check();
    for (const [id, key] of sorted) this.schemas.type(id, components!['schemas'][key]);
    // The security schemes that the requirements use.
    const schemes = byKey(
      new Map([...this.#usedSchemes].map((id) => [id, this.#schemeKeys.get(id)!])),
    );
    expectKeys(
      components?.['securitySchemes'],
      schemes.map(([, key]) => key),
      `${this.#file}: securitySchemes`,
    );
    for (const [id, key] of schemes) {
      expect(components!['securitySchemes'][key], key).toEqual(this.#scheme(id));
    }
    // The tag definitions of the interface, in their order.
    const used = new Set<string>();
    const tags: Array<[string, Json]> = (this.#entity['tagDefinitions'] ?? []).map((tag: Json) => [
      freeKey(tag['name'], /[a-zA-Z0-9._-]/, used, '_'),
      tag,
    ]);
    expectKeys(
      components?.['tags'],
      tags.map(([key]) => key),
      `${this.#file}: tags`,
    );
    for (const [key, tag] of tags) {
      expect(components!['tags'][key], key).toEqual({
        ...withExtensions(tag, ['name', 'description']),
        externalDocs: this.#externalDocs(tag),
      });
    }
    const others = Object.keys(components ?? {}).filter((key) => !COMPONENT_MEMBERS.includes(key));
    expect(others, this.#file).toEqual([]);
  }
}

function readBack(model: ModelResult, result: ExportResult): ReadBack {
  const check = new ReadBack(model);
  const written = documents(result);
  expect([...written.keys()]).toEqual(check.interfaces().map(fileOf));
  for (const id of check.interfaces()) check.document(id, written.get(fileOf(id))!);
  return check;
}

describe('AsyncAPI export', () => {
  it('writes the types that the interface adds, and the types they refer to', async () => {
    const model = await modelOf(`components: { shop: {} }
interfaces:
  events: { provider: shop, protocol: kafka, version: v1, formats: { asyncapi: { types: [extra] } } }
types:
  extra: { description: Not in any message., fields: [{ name: part, type: part }] }
  part: { fields: [{ name: n, scalar: int32, required: true }] }
  unused: { scalar: string }
messages: { ping: { payload: { scalar: string } } }
channels: { pings: { address: pings, messages: [ping] } }
operations: { send-pings: { interface: events, action: send, channel: pings } }
`);
    const result = asyncapi.export(model);
    expect(messages(result)).toEqual([]);
    await validateAll(result);
    const schemas = documents(result).get('events.asyncapi.yaml')!['components']['schemas'];
    expect(Object.keys(schemas)).toEqual(['Extra', 'Part']);
    expect(schemas['Extra']['description']).toBe('Not in any message.');
    expect(schemas['Extra']['properties']['part']).toEqual({ $ref: '#/components/schemas/Part' });
  });

  it('exports the example as expected', async () => {
    const model = await loadExample();
    const result = asyncapi.export(model);
    expect(messages(result)).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(['orders/orders-events.asyncapi.yaml']);
    await expectGolden('platform/asyncapi', result);
    await validateAll(result);
    compileAll(result);
    const check = readBack(model, result);
    expect([check.checked, check.schemas.checked]).toEqual([1, 4]);
  });

  it('exports every construct, and reports what AsyncAPI cannot hold', async () => {
    const model = await loadConstructs();
    const result = asyncapi.export(model);
    await expectGolden('asyncapi', result);
    expect(messages(result)).toEqual([
      'export-ignored-member: AsyncAPI has no place for "bindings" of an interface; it is left out',
      'export-changed: AsyncAPI needs the names of schemas to have only letters, digits, ".", "-" and "_"; "Odd name" is written as "Odd_name"',
      'export-changed: AsyncAPI needs the names of messages to have only letters, digits, ".", "-" and "_"; "Odd message" is written as "Odd_message"',
      'export-left-out: AsyncAPI servers have no user name or password; the user information of the URL is left out',
      'export-left-out: AsyncAPI schemas are JSON Schema draft-07, which has no "$anchor"; it is left out',
      'export-left-out: AsyncAPI needs the names of extensions to have only letters, digits, "-" and "_" after "x-"; "x-bad.name" is left out',
      'export-left-out: AsyncAPI needs the names of extensions to have only letters, digits, "-" and "_" after "x-"; "x-bad.name" is left out',
      'export-left-out: AsyncAPI schemas are JSON Schema draft-07, which has no "contentSchema"; it is left out',
      'export-left-out: AsyncAPI schemas are JSON Schema draft-07, which has no "$dynamicAnchor"; it is left out',
      'export-left-out: AsyncAPI schemas are JSON Schema draft-07, which has no "minContains"; it is left out',
      'export-left-out: AsyncAPI schemas are JSON Schema draft-07, which has no "unevaluatedProperties"; it is left out',
      'export-left-out: AsyncAPI needs the names of extensions to have only letters, digits, "-" and "_" after "x-"; "x-bad.name" is left out',
      'export-left-out: AsyncAPI has the keys of messages in the Kafka binding, and the protocol of interface "admin/admin-events" is not kafka; the key is left out of its document',
      'export-left-out: AsyncAPI message examples have no key; it is left out',
      'export-left-out: the schema of AsyncAPI 3.0 allows no extensions of message examples; "x-sample" is left out',
      'export-left-out: AsyncAPI needs the headers or the payload of a message example; the example is left out',
      'export-left-out: AsyncAPI messages have no "deprecated"; it is left out',
      'export-left-out: AsyncAPI has the keys of messages in the Kafka binding, and the protocol of interface "admin/admin-events" is not kafka; the key is left out of its document',
      'export-left-out: AsyncAPI servers have no variables in their protocol; "{scheme}" of the URL is left out',
      'export-changed: AsyncAPI needs the names of parameters to have only letters, digits, "-" and "_"; "note.kind" is written as "note_kind", in the address too',
      'export-left-out: AsyncAPI needs runtime expressions into a header or the payload of a message, such as "$message.header#/id", and "body.id" is not one; it is left out',
      'export-left-out: AsyncAPI has the keys of messages in the Kafka binding, and the protocol of interface "partner-ws" is not kafka; the key is left out of its document',
      'export-left-out: AsyncAPI licenses have no SPDX identifier; "identifier" is left out',
      'export-left-out: AsyncAPI servers have no query or fragment; "?tls=1" of the URL is left out',
      'export-left-out: AsyncAPI has scopes for OAuth 2.0 and OpenID Connect only; the scopes are left out',
      'export-left-out: AsyncAPI operations have no "deprecated"; it is left out',
      'export-left-out: AsyncAPI operations have no examples; write them as examples of messages. The examples are left out',
      'export-left-out: AsyncAPI has no extensions of the flows of OAuth 2.0; "x-flows" is left out',
      'export-left-out: AsyncAPI needs one security scheme for each alternative, and this one needs 2; it is left out',
      'export-left-out: AsyncAPI has no alternative without authentication; it is left out',
      'export-left-out: AsyncAPI needs runtime expressions into a header or the payload of a message, such as "$message.header#/id", and "nowhere" is not one; the address of the reply is left out',
      'export-left-out: AsyncAPI takes the messages of a reply from its channel, and the reply has no channel; its messages are left out',
      'export-left-out: AsyncAPI needs the channel of a reply with an address to have no address, and channel "fixed-replies" has "shop.replies"; the address of the reply is left out',
      'export-left-out: the kafka binding in the block of the message has a key already; the key of the message is left out',
      'export-left-out: AsyncAPI needs runtime expressions into a header or the payload of a message, such as "$message.header#/id", and "body.id" is not one; the correlation ID is left out',
      'export-left-out: AsyncAPI has the format of a bearer token for the scheme "bearer" only; "bearerFormat" is left out',
      'export-left-out: AsyncAPI needs the names of extensions to have only letters, digits, "-" and "_" after "x-"; "x-bad.name" is left out',
      'export-left-out: the object at "/info" has "title" already; the one to add is left out',
      'export-left-out: the document has no object at "/nowhere"; the members to add there are left out',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '/interfaces/shop-events/formats/asyncapi/bindings',
      '/types/odd/name',
      '/messages/odd-message/name',
      '/models/0/deployments/console-production/endpoints/0/url',
      '/types/item/formats/json-schema/anchor',
      '/types/item/links/0/x-bad.name',
      '/types/item-kind/enum/1/x-bad.name',
      '/types/item-ref/formats/json-schema/contentSchema',
      '/types/item-ref/formats/json-schema/dynamicAnchor',
      '/types/item-ref/formats/json-schema/minContains',
      '/types/item-ref/formats/json-schema/unevaluatedProperties',
      '/types/odd/x-bad.name',
      '/messages/item-created/key',
      '/messages/item-created/examples/0/key',
      '/messages/item-created/examples/0/x-sample',
      '/messages/item-created/examples/1',
      '/messages/item-created/deprecated',
      '/messages/item-removed/key',
      '/deployments/partner-production/endpoints/1/url',
      '/channels/partner-feed/parameters/1/name',
      '/channels/partner-feed/parameters/0/location',
      '/messages/partner-note/key',
      '/interfaces/shop-events/license/identifier',
      '/deployments/shop-production/endpoints/1/url',
      '/operations/consume-commands/security/0/0/scopes',
      '/operations/consume-commands/deprecated',
      '/operations/consume-commands/examples',
      '/securitySchemes/oauth/flows/x-flows',
      '/interfaces/shop-events/security/2',
      '/interfaces/shop-events/security/3',
      '/operations/reply-anywhere/reply/address/location',
      '/operations/reply-anywhere/reply/messages',
      '/operations/reply-to-fixed/reply/address',
      '/messages/item-removed/key',
      '/messages/remove-item/correlationId/location',
      '/securitySchemes/basic/bearerFormat',
      '/interfaces/shop-events/x-bad.name',
      '/interfaces/shop-events/formats/asyncapi/add/~1info/title',
      '/interfaces/shop-events/formats/asyncapi/add/~1nowhere',
    ]);
    await validateAll(result);
    compileAll(result);
    const check = readBack(model, result);
    expect([check.checked, check.schemas.checked]).toEqual([3, 16]);
    expect(check.added).toEqual([
      'shop-events.asyncapi.yaml#/channels/item-events servers',
      'shop-events.asyncapi.yaml#/components correlationIds',
      'shop-events.asyncapi.yaml#/components/schemas/Item discriminator',
      'shop-events.asyncapi.yaml#/info x-logo',
      'shop-events.asyncapi.yaml#/servers/shop-production bindings',
      'shop-events.asyncapi.yaml#/servers/shop-production protocolVersion',
      'shop-events.asyncapi.yaml#/servers/shop-production security',
    ]);
  });

  it('writes schemas that accept the values of the model, and only those', async () => {
    const validators = compileAll(asyncapi.export(await loadConstructs()));
    const accepts = (pointer: string, instance: unknown): boolean => {
      const validate = validators.get(`shop-events.asyncapi.yaml#${pointer}`);
      expect(validate, pointer).toBeDefined();
      return validate!(instance);
    };
    const item = '/components/schemas/Item';
    const id = '0b8e1a8c-4a1e-4b7b-9d6f-2f0b6d7c9a10';
    const lamp = { id, name: 'Lamp' };
    const event = '/components/schemas/Event';
    const special = '/components/schemas/SpecialItem';
    const labelled = '/components/schemas/LabelledMoney';
    const headers = '/components/messages/ItemCreated/headers';
    const key = '/components/messages/ItemCreated/bindings/kafka/key';
    const cases: Array<[string, unknown, boolean]> = [
      [item, lamp, true],
      [item, { id, name: '' }, false],
      [item, { name: 'Lamp' }, false],
      [item, { ...lamp, kind: 'digital' }, true],
      [item, { ...lamp, kind: 'broken' }, false],
      [item, { ...lamp, previous: null }, true],
      [item, { ...lamp, previous: { amount: '1.50', currency: 'euro' } }, false],
      // Tuples: their items, and those after them.
      [item, { ...lamp, size: [1, 2, 'a', 'b'], pair: ['a', true], tags: ['a'] }, true],
      [item, { ...lamp, size: [1, 'a'], pair: ['a', true], tags: ['a'] }, false],
      [item, { ...lamp, size: [1, 2, 3], pair: ['a', true], tags: ['a'] }, false],
      [item, { ...lamp, pair: ['a', true, 1] }, false],
      // Dependencies: a size needs a pair, and tags that are strings.
      [item, { ...lamp, size: [1, 2], tags: ['a'] }, false],
      [item, { ...lamp, size: [1, 2], pair: ['a', true] }, false],
      [item, { ...lamp, size: [1, 2], pair: ['a', true], tags: ['a', 1] }, false],
      // The value of the discriminator selects the variant.
      [event, { kind: 'removed', id }, true],
      [event, { kind: 'removed' }, false],
      [event, { kind: 'noted', note: 'x' }, true],
      [event, { kind: 'other' }, false],
      // The fields of the type that it extends, and no others.
      [special, { ...lamp, discount: 0.5 }, true],
      [special, { ...lamp, extra: 1 }, false],
      [special, { id }, false],
      [labelled, { amount: '1.50', currency: 'EUR', label: 'x' }, true],
      [labelled, { label: 'x' }, false],
      [headers, { traceId: 't-1', sentAt: '2026-01-01T00:00:00Z' }, true],
      [headers, { sentAt: '2026-01-01T00:00:00Z' }, false],
      [key, id, true],
      [key, 1, false],
    ];
    for (const [pointer, instance, expected] of cases) {
      expect(accepts(pointer, instance), `${pointer}: ${JSON.stringify(instance)}`).toBe(expected);
    }
  });

  it('writes the same bytes for the same model', async () => {
    const contents = (result: ExportResult): string[] => result.files.map((file) => file.content);
    expect(contents(asyncapi.export(await loadExample()))).toEqual(
      contents(asyncapi.export(await loadExample())),
    );
    expect(contents(asyncapi.export(await loadConstructs()))).toEqual(
      contents(asyncapi.export(await loadConstructs())),
    );
  });

  it('writes the payloads of Avro messages as Avro schemas, as the Avro export does', async () => {
    const model = await modelOf(`components: { shop: {} }
interfaces:
  events:
    provider: shop
    protocol: kafka
    version: v1
    formats: { asyncapi: { defaultContentType: application/vnd.apache.avro } }
types:
  item:
    description: An item of the shop.
    fields:
      - { name: sku, scalar: string, required: true }
      - { name: added, scalar: date-time, required: true }
      - { name: kind, type: kind }
  kind: { enum: [{ name: book }, { name: game }] }
  note: { fields: [{ name: text, scalar: string, required: true }] }
  odd: { formats: { avro: { aliases: [Old] } }, scalar: string }
messages:
  item-added: { payload: { type: item }, key: { scalar: string } }
  note-posted: { contentType: application/json, payload: { type: note } }
channels: { items: { address: items, messages: [item-added, note-posted] } }
operations:
  publish-items: { interface: events, action: send, channel: items }
`);
    const result = asyncapi.export(model);
    // The Avro block of "odd", which no Avro message refers to, is not reported here.
    expect(messages(result)).toEqual([]);
    const document = documents(result).get('events.asyncapi.yaml')!;
    const added = document['components']['messages']['ItemAdded'];
    const avroFile = avro.export(model).files.find((file) => file.path === 'ItemAdded.avsc');
    expect(added['payload']).toEqual({
      schemaFormat: 'application/vnd.apache.avro;version=1.9.0',
      schema: JSON.parse(avroFile!.content),
    });
    expect(added['payload']['schema']['fields'].map((field: Json) => field['name'])).toEqual([
      'sku',
      'added',
      'kind',
    ]);
    expect(added['bindings']['kafka']['key']).toEqual({ type: 'string' });
    expect(document['components']['messages']['NotePosted']['payload']).toEqual({
      $ref: '#/components/schemas/Note',
    });
    // Types that only Avro payloads refer to are not AsyncAPI schemas of the document.
    expect(Object.keys(document['components']['schemas'])).toEqual(['Note']);
    const parser = new Parser();
    parser.registerSchemaParser(AvroSchemaParser());
    const parsed = await parser.parse(result.files[0]!.content);
    expect(
      parsed.diagnostics
        .filter((diagnostic) => diagnostic.code !== 'asyncapi-latest-version')
        .map((diagnostic) => diagnostic.message),
    ).toEqual([]);
    const payload = parsed.document?.messages().get('ItemAdded')?.payload();
    expect(Object.keys(payload?.properties() ?? {})).toEqual(['sku', 'added', 'kind']);
  });

  it('writes the payloads of Protocol Buffers messages as Protocol Buffers sources', async () => {
    const model = await modelOf(`components: { shop: {} }
interfaces:
  events:
    provider: shop
    protocol: kafka
    version: v1
    formats: { asyncapi: { defaultContentType: application/x-protobuf } }
types:
  order:
    package: acme.shop.v1
    description: An order.
    fields:
      - { name: id, scalar: string, required: true }
      - { name: placed, scalar: date-time, required: true }
      - { name: lines, list: { type: line } }
      - { name: status, type: status }
  line: { package: acme.shop.v1, fields: [{ name: sku, scalar: string, required: true }] }
  status: { package: acme.shop.v1, enum: [{ name: open }, { name: closed }] }
  money: { package: acme.common.v1, fields: [{ name: cents, scalar: int64, required: true }] }
  refund: { package: acme.shop.v1, fields: [{ name: amount, type: money, required: true }] }
messages:
  order-placed: { payload: { type: order } }
  order-refunded: { payload: { type: refund } }
  pinged: { payload: { fields: [{ name: at, scalar: date-time, required: true }] } }
channels: { orders: { address: orders, messages: [order-placed, order-refunded, pinged] } }
operations:
  publish-orders: { interface: events, action: send, channel: orders }
`);
    const result = asyncapi.export(model);
    // A payload that uses a type of another package cannot be one file without imports.
    expect(messages(result)).toEqual([
      'export-changed: the payload of a Protocol Buffers message is written as an AsyncAPI schema, because its message acme.shop.v1.Refund uses acme.common.v1.Money, of another package, and the Protocol Buffers schemas of AsyncAPI are one file without imports',
    ]);
    const document = documents(result).get('events.asyncapi.yaml')!;
    const placed = document['components']['messages']['OrderPlaced']['payload'];
    expect(placed['schemaFormat']).toBe('application/vnd.google.protobuf;version=3');
    expect(placed['schema']).toBe(`syntax = "proto3";

package acme.shop.v1;

import "google/protobuf/timestamp.proto";

message Line {
  string sku = 1;
}

// An order.
// @RootNode
message Order {
  string id = 1;
  google.protobuf.Timestamp placed = 2;
  repeated Line lines = 3;
  optional Status status = 4;
}

enum Status {
  open = 0;
  closed = 1;
}
`);
    // The message that the exporter makes for a payload of fields is the root.
    expect(document['components']['messages']['Pinged']['payload']['schema']).toBe(
      'syntax = "proto3";\n\nimport "google/protobuf/timestamp.proto";\n\n// @RootNode\nmessage Pinged {\n  google.protobuf.Timestamp at = 1;\n}\n',
    );
    expect(document['components']['messages']['OrderRefunded']['payload']).toEqual({
      $ref: '#/components/schemas/Refund',
    });
    // Types that only Protocol Buffers payloads use are not AsyncAPI schemas of the document.
    expect(Object.keys(document['components']['schemas'])).toEqual(['Money', 'Refund']);
    const parser = new Parser();
    parser.registerSchemaParser(ProtoBuffSchemaParser());
    const parsed = await parser.parse(result.files[0]!.content);
    expect(
      parsed.diagnostics
        .filter((diagnostic) => diagnostic.code !== 'asyncapi-latest-version')
        .map((diagnostic) => diagnostic.message),
    ).toEqual([]);
    const payload = parsed.document?.messages().get('OrderPlaced')?.payload();
    expect(payload?.title()).toBe('Order');
    expect(Object.keys(payload?.properties() ?? {})).toEqual(['id', 'placed', 'lines', 'status']);
    expect(payload?.properties()?.['status']?.enum()).toEqual(['open', 'closed']);
    expect(parsed.document?.messages().get('Pinged')?.payload()?.title()).toBe('Pinged');
  });

  it('reports what AsyncAPI needs and the model lacks, and writes the rest', async () => {
    const model = await modelOf(`components: { api: {} }
interfaces:
  i:
    provider: api
    security: [[{ scheme: a }], [{ scheme: b }], [{ scheme: c }], [{ scheme: d }], [{ scheme: e }]]
deployments:
  api-production: { component: api, endpoints: [{ url: 'broker.example.com:9092', interface: i }] }
securitySchemes:
  a: { kind: api-key, in: query }
  b: { kind: http }
  c: { kind: oauth2 }
  d: { kind: openid-connect }
  e: { kind: api-key, parameter: key }
channels: { things: { address: things } }
operations:
  op: { interface: i, channel: things }
`);
    const result = asyncapi.export(model);
    expect(messages(result)).toEqual([
      'export-missing-member: AsyncAPI needs the version of the interface: set "version"',
      'export-missing-member: AsyncAPI needs the protocol of a server: give the URL of the endpoint a scheme, or set "protocol" of the interface',
      'export-missing-member: AsyncAPI needs the name of the parameter that carries an API key: set "parameter"',
      'export-missing-member: AsyncAPI needs the scheme of HTTP authentication: set "scheme"',
      'export-missing-member: AsyncAPI needs the flows of OAuth 2.0: set "flows"',
      'export-missing-member: AsyncAPI needs the discovery URL of OpenID Connect: set "openIdConnectUrl"',
      'export-missing-member: AsyncAPI needs where an API key is sent: set "in"',
    ]);
    const document = documents(result).get('i.asyncapi.yaml')!;
    expect(document['info']).toEqual({ title: 'i' });
    expect(document['servers']).toEqual({ 'api-production': { host: 'broker.example.com:9092' } });
    expect(document['components']['securitySchemes']).toEqual({
      a: { type: 'httpApiKey', in: 'query' },
      b: { type: 'http' },
      c: { type: 'oauth2' },
      d: { type: 'openIdConnect' },
      e: { type: 'httpApiKey', name: 'key' },
    });
  });

  it('writes keys that objects already have, and names that need escaping, as members', async () => {
    const model = await modelOf(`components: { api: {} }
interfaces:
  i:
    provider: api
    protocol: kafka
    version: '1'
    tagDefinitions: [{ name: __proto__ }, { name: a/b }]
deployments:
  d:
    component: api
    endpoints:
      - url: 'kafka://{__proto__}.example.com'
        interface: i
        variables: { __proto__: { default: eu } }
types:
  odd: { name: 'a~b', fields: [{ name: __proto__, scalar: string }] }
messages:
  m: { name: __proto__, payload: { type: odd }, tags: [__proto__, a/b] }
channels:
  c: { address: 'things.{__proto__}', parameters: [{ name: __proto__ }], messages: [m] }
operations:
  op: { name: __proto__, interface: i, channel: c, messages: [m] }
`);
    const result = asyncapi.export(model);
    expect(messages(result)).toEqual([
      'export-changed: AsyncAPI needs the names of schemas to have only letters, digits, ".", "-" and "_"; "a~b" is written as "a_b"',
    ]);
    // The AsyncAPI parser reads a member named "__proto__" as the prototype of its object, so the
    // documents are read here without it.
    const document = documents(result).get('i.asyncapi.yaml')!;
    expect(Object.keys(document['servers']['d']['variables'])).toEqual(['__proto__']);
    const channel = document['channels']['c'];
    expect(Object.keys(channel['parameters'])).toEqual(['__proto__']);
    expect(channel['messages']).toHaveProperty(['__proto__'], {
      $ref: '#/components/messages/__proto__',
    });
    expect(Object.keys(document['operations'])).toEqual(['__proto__']);
    expect(document['operations']['__proto__']['messages']).toEqual([
      { $ref: '#/channels/c/messages/__proto__' },
    ]);
    const components = document['components'];
    expect(Object.keys(components['messages'])).toEqual(['__proto__']);
    expect(components['messages']['__proto__']['tags']).toEqual([
      { $ref: '#/components/tags/__proto__' },
      { $ref: '#/components/tags/a_b' },
    ]);
    expect(Object.keys(components['schemas'])).toEqual(['a_b']);
    expect(components['schemas']['a_b']['properties']).toHaveProperty(['__proto__']);
    expect(Object.keys(components['tags'])).toEqual(['__proto__', 'a_b']);
  });
});
