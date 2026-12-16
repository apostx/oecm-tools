// AsyncAPI 3.0: one document for each interface with message exchanges. Its operations are the
// interface's message exchanges; its channels, those they and their replies travel on; its
// messages, those of the channels; the named types the messages use are component schemas.
// spec/formats/asyncapi.md has the coverage matrix.

import { parsePointer, type Diagnostic, type ModelResult } from '@oecm/core';
import { avroPayloads } from './avro.ts';
import { protobufPayloads } from './protobuf.ts';
import type { ExportFile, Exporter } from './index.ts';
import {
  asyncapiExtension,
  componentKeys,
  definitionKeys,
  fragmentToken,
  put,
  referencedTypes,
  withTypes,
  SchemaWriter,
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

const VERSION = '3.0.0';
const BLOCK = 'asyncapi';
/** The protocols whose messages have keys in their binding. */
const KAFKA = new Set(['kafka', 'kafka-secure']);
/** The runtime expressions that AsyncAPI allows: into a header or the payload of a message. */
const RUNTIME_EXPRESSION = /^\$message\.(header|payload)#(\/(([^/~])|(~[01]))*)*/;
/** The names of servers and of parameters: letters, digits, "-" and "_". */
const NAME = /^[A-Za-z0-9_-]+$/;
/** Characters that the names of servers and parameters, and the keys of components, cannot have. */
const NOT_IN_NAMES = /[^A-Za-z0-9_-]/g;
const NOT_IN_COMPONENT_KEYS = /[^a-zA-Z0-9._-]/g;
/** A name in braces in the address of a channel. */
const ADDRESS_PARAMETER = /\{([^{}]*)\}/g;
/**
 * The parts of a URL, each optional: its scheme, user information, host and port, path, and
 * query and fragment.
 */
const URL_PARTS = /^(?:([^:/?#]+):\/\/)?(?:([^/?#@]*)@)?([^/?#]*)([^?#]*)([?#][\s\S]*)?$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*$/;

/** The members of the asyncapi block, by entity type. */
const BLOCK_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  interface: ['id', 'defaultContentType', 'types', 'add'],
  channel: ['bindings'],
  operation: ['bindings'],
  message: ['bindings'],
};

/** Security scheme kinds and their AsyncAPI types; API keys sent as a user or password are apiKey. */
const SCHEME_TYPES: Readonly<Record<string, string>> = {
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

/** The schema format of Avro schemas in AsyncAPI documents. */
const AVRO_SCHEMA_FORMAT = 'application/vnd.apache.avro;version=1.9.0';

/** Whether a media type of messages is Avro, such as avro/binary or application/vnd.apache.avro. */
function isAvro(mediaType: string): boolean {
  const essence = mediaType.split(';')[0]!.trim().toLowerCase();
  return (
    essence === 'avro/binary' ||
    essence === 'application/avro' ||
    essence.startsWith('application/vnd.apache.avro')
  );
}

/** The schema format of Protocol Buffers sources in AsyncAPI documents. */
const PROTOBUF_SCHEMA_FORMAT = 'application/vnd.google.protobuf;version=3';

/** Whether a media type of messages is Protocol Buffers, such as application/x-protobuf. */
function isProtobuf(mediaType: string): boolean {
  const essence = mediaType.split(';')[0]!.trim().toLowerCase();
  return (
    essence === 'application/protobuf' ||
    essence === 'application/x-protobuf' ||
    essence === 'application/vnd.google.protobuf'
  );
}

/** The members of objects in the order of the AsyncAPI Specification, before extensions. */
const CONTACT = ['name', 'url', 'email'];
const LICENSE = ['name', 'url'];
const VARIABLE = ['enum', 'default', 'description'];
const FLOWS = ['implicit', 'password', 'clientCredentials', 'authorizationCode'];
const FLOW = ['authorizationUrl', 'tokenUrl', 'refreshUrl'];

export const asyncapi: Exporter = {
  id: 'asyncapi',
  name: 'AsyncAPI',
  target: 'AsyncAPI 3.0',
  export(result) {
    const view = new View(result);
    view.checkBlocks(BLOCK, 'AsyncAPI', (type) => BLOCK_MEMBERS[type ?? ''] ?? []);
    const report: Report = (code, message, place) =>
      view.reportIn(code, message, place.id, place.tokens);
    const exchanges = new Map<string, string[]>();
    for (const [id, operation] of view.all('operations')) {
      const owner = text(operation['interface']);
      if (owner === undefined || text(operation['channel']) === undefined) continue;
      exchanges.set(owner, [...(exchanges.get(owner) ?? []), id]);
    }
    const avro: Diagnostic[] = [];
    const files = [...exchanges.keys()]
      .filter((id) => view.get(id) !== undefined)
      .sort(compare)
      .map((id) => documentFile(view, result, id, exchanges.get(id) ?? [], report, avro));
    return { files, diagnostics: uniqueDiagnostics([...view.diagnostics, ...avro]) };
  },
};

function documentFile(
  view: View,
  result: ModelResult,
  id: string,
  operations: string[],
  report: Report,
  avroDiagnostics: Diagnostic[],
): ExportFile {
  const quiet: Report = () => undefined;
  let avroMessages = new Set<string>();
  let protobufMessages = new Set<string>();
  // Which messages are Avro or Protocol Buffers, as the document writer finds them.
  referencedTypes(
    view,
    (schemas) => {
      const writer = new DocumentWriter(view, id, operations, schemas, quiet, new Map(), new Map());
      avroMessages = writer.avroMessages;
      protobufMessages = writer.protobufMessages;
    },
    { asyncapi: true },
  );
  /** The messages and the types their payloads use, whose diagnostics a payload export keeps. */
  const relatedTo = (messages: ReadonlySet<string>): Set<string> => {
    const types = referencedTypes(
      view,
      (schemas) => {
        for (const message of messages) {
          const payload = record(view.get(message)?.['payload']);
          if (payload) schemas.expression(payload, { id: message, tokens: ['payload'] });
        }
      },
      { asyncapi: true },
    );
    return new Set([...messages, ...types]);
  };
  const payloads = new Map<string, Json>();
  // The payloads of Avro messages are Avro schemas, as the Avro export writes them.
  if (avroMessages.size > 0) {
    const avro = avroPayloads(result, avroMessages, relatedTo(avroMessages));
    for (const message of avroMessages) {
      payloads.set(message, {
        schemaFormat: AVRO_SCHEMA_FORMAT,
        schema: avro.schemas.get(message) ?? {},
      });
    }
    avroDiagnostics.push(...avro.diagnostics);
  }
  // Those of Protocol Buffers messages are Protocol Buffers sources, where one file can hold them.
  if (protobufMessages.size > 0) {
    const protobuf = protobufPayloads(result, protobufMessages, relatedTo(protobufMessages));
    for (const message of protobufMessages) {
      const written = protobuf.sources.get(message);
      if (written !== undefined && 'source' in written) {
        payloads.set(message, { schemaFormat: PROTOBUF_SCHEMA_FORMAT, schema: written.source });
      } else if (written !== undefined && record(view.get(message)?.['payload'])) {
        report(
          'export-changed',
          `the payload of a Protocol Buffers message is written as an AsyncAPI schema, because ${written.reason}, and the Protocol Buffers schemas of AsyncAPI are one file without imports`,
          { id: message, tokens: ['payload'] },
        );
      }
    }
    avroDiagnostics.push(...protobuf.diagnostics);
  }
  // The types that the schemas of the document need, with the payloads in other formats.
  const referenced = withTypes(
    view,
    id,
    referencedTypes(
      view,
      (schemas) =>
        new DocumentWriter(view, id, operations, schemas, quiet, new Map(), payloads).write(),
      { asyncapi: true },
    ),
    BLOCK,
    { asyncapi: true },
  );

  const keys = componentKeys(definitionKeys(view, referenced), report, 'AsyncAPI', 'schemas');
  const schemas = new SchemaWriter(
    view,
    (target) => `#/components/schemas/${fragmentToken(keys.get(target) ?? target)}`,
    report,
    { asyncapi: true },
  );
  const document = new DocumentWriter(
    view,
    id,
    operations,
    schemas,
    report,
    keys,
    payloads,
  ).write();
  const { namespace, localId } = splitId(id);
  return {
    path: `${namespace === undefined ? '' : `${namespace}/`}${localId}.asyncapi.yaml`,
    content: yamlText(document),
  };
}

function joined(...parts: Array<string | undefined>): string | undefined {
  const present = parts.filter((part) => part !== undefined);
  return present.length > 0 ? present.join('\n\n') : undefined;
}

function copy(value: Json, target: Json, members: readonly string[]): void {
  for (const member of members) if (value[member] !== undefined) target[member] = value[member];
}

function arrays(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function at(place: Place, ...tokens: Array<string | number>): Place {
  return { id: place.id, tokens: [...place.tokens, ...tokens] };
}

/** Keys of entities: their local identifiers, with their namespaces where two are the same. */
function qualifiedKeys(ids: Iterable<string>): Map<string, string> {
  const byLocalId = new Map<string, string[]>();
  for (const id of ids) {
    const { localId } = splitId(id);
    byLocalId.set(localId, [...(byLocalId.get(localId) ?? []), id]);
  }
  const keys = new Map<string, string>();
  for (const [localId, same] of byLocalId) {
    for (const id of same) {
      const { namespace } = splitId(id);
      keys.set(
        id,
        same.length === 1 || namespace === undefined ? localId : `${namespace}.${localId}`,
      );
    }
  }
  return keys;
}

/** The entries of a map of keys, sorted by key. */
function byKey(keys: Map<string, string>): Array<[string, string]> {
  return [...keys].sort(([, a], [, b]) => compare(a, b));
}

/** A key with "_" for the characters that `invalid` finds, numbered where `used` has it already. */
function freeKey(wanted: string, invalid: RegExp, used: Set<string>, separator: string): string {
  const base = wanted.replace(invalid, '_');
  let key = base;
  for (let number = 2; used.has(key); number++) key = `${base}${separator}${number}`;
  used.add(key);
  return key;
}

class DocumentWriter {
  readonly #view: View;
  readonly #id: string;
  readonly #entity: Json;
  /** The message exchanges of the interface. */
  readonly #operations: string[];
  readonly #schemas: SchemaWriter;
  readonly #report: Report;
  readonly #schemaKeys: Map<string, string>;
  readonly #channelKeys: Map<string, string>;
  readonly #messageKeys: Map<string, string>;
  readonly #schemeKeys: Map<string, string>;
  /** The key of the first definition of each tag name. */
  readonly #tagKeys = new Map<string, string>();
  /** The tag definitions of the interface, with their keys. */
  readonly #tagDefinitions: Array<[string, Json, number]> = [];
  readonly #usedSchemes = new Set<string>();
  readonly #kafka: boolean;
  /** The messages of the document whose content type is Avro. */
  readonly avroMessages = new Set<string>();
  /** The messages of the document whose content type is Protocol Buffers. */
  readonly protobufMessages = new Set<string>();
  /** Payloads written in other schema formats: Multi Format Schema Objects, by message. */
  readonly #payloads: Map<string, Json>;

  constructor(
    view: View,
    id: string,
    operations: string[],
    schemas: SchemaWriter,
    report: Report,
    schemaKeys: Map<string, string>,
    payloads: Map<string, Json>,
  ) {
    this.#view = view;
    this.#payloads = payloads;
    this.#id = id;
    this.#entity = view.get(id) ?? {};
    this.#operations = operations;
    this.#schemas = schemas;
    this.#report = report;
    this.#schemaKeys = schemaKeys;
    this.#kafka = KAFKA.has(String(this.#entity['protocol']));
    // The channels of the operations and of their replies, and the messages of the channels.
    const channels: string[] = [];
    for (const operation of operations) {
      const value = view.get(operation) ?? {};
      for (const channel of [text(value['channel']), text(record(value['reply'])?.['channel'])]) {
        if (channel !== undefined && view.get(channel) && !channels.includes(channel)) {
          channels.push(channel);
        }
      }
    }
    this.#channelKeys = qualifiedKeys(channels);
    const messages = new Set<string>();
    for (const channel of channels) {
      for (const message of texts(view.get(channel)?.['messages'])) {
        if (view.get(message)) messages.add(message);
      }
    }
    const defaultType = text(view.block(id, BLOCK)['defaultContentType']);
    for (const message of messages) {
      const type = text(view.get(message)?.['contentType']) ?? defaultType;
      if (type !== undefined && isAvro(type)) this.avroMessages.add(message);
      if (type !== undefined && isProtobuf(type)) this.protobufMessages.add(message);
    }
    this.#messageKeys = componentKeys(
      definitionKeys(view, messages),
      report,
      'AsyncAPI',
      'messages',
    );
    this.#schemeKeys = qualifiedKeys(this.#schemesNamed());
    const used = new Set<string>();
    list(this.#entity['tagDefinitions']).forEach((tag, index) => {
      const name = String(tag['name']);
      const key = freeKey(name, NOT_IN_COMPONENT_KEYS, used, '_');
      if (!this.#tagKeys.has(name)) this.#tagKeys.set(name, key);
      this.#tagDefinitions.push([key, tag, index]);
    });
  }

  write(): Json {
    const view = this.#view;
    const entity = this.#entity;
    const block = view.block(this.#id, BLOCK);
    const document: Json = { asyncapi: VERSION };
    if (block['id'] !== undefined) document['id'] = block['id'];
    document['info'] = this.#info(entity);
    const servers = this.#servers();
    if (Object.keys(servers).length > 0) document['servers'] = servers;
    if (block['defaultContentType'] !== undefined) {
      document['defaultContentType'] = block['defaultContentType'];
    }
    const channels: Json = {};
    for (const [id, key] of byKey(this.#channelKeys)) put(channels, key, this.#channel(id));
    if (Object.keys(channels).length > 0) document['channels'] = channels;
    const operations: Json = {};
    const sorted = [...this.#operations].sort((a, b) =>
      compare(view.contractName(a), view.contractName(b)),
    );
    for (const id of sorted) put(operations, view.contractName(id), this.#operation(id));
    if (Object.keys(operations).length > 0) document['operations'] = operations;
    const components = this.#components();
    if (Object.keys(components).length > 0) document['components'] = components;
    this.#extensions(entity, document, { id: this.#id, tokens: [] });
    this.#add(document, block);
    return document;
  }

  #info(entity: Json): Json {
    const place: Place = { id: this.#id, tokens: [] };
    const info: Json = { title: text(entity['name']) ?? splitId(this.#id).localId };
    if (entity['version'] === undefined) {
      this.#report(
        'export-missing-member',
        'AsyncAPI needs the version of the interface: set "version"',
        place,
      );
    } else info['version'] = entity['version'];
    const description = joined(text(entity['summary']), text(entity['description']));
    if (description !== undefined) info['description'] = description;
    copy(entity, info, ['termsOfService']);
    const contact = record(entity['contact']);
    if (contact) info['contact'] = this.#inOrder(contact, CONTACT, at(place, 'contact'));
    const license = record(entity['license']);
    if (license) {
      if (license['identifier'] !== undefined) {
        this.#report(
          'export-left-out',
          'AsyncAPI licenses have no SPDX identifier; "identifier" is left out',
          at(place, 'license', 'identifier'),
        );
      }
      info['license'] = this.#inOrder(license, LICENSE, at(place, 'license'));
    }
    const tags = this.#tags(entity['tags']);
    if (tags.length > 0) info['tags'] = tags;
    const link = list(entity['links'])[0];
    if (link) info['externalDocs'] = this.#externalDocs(link, at(place, 'links', 0));
    return info;
  }

  /**
   * The endpoints of deployments that reach the interface. The key of each is the local
   * identifier of its deployment, numbered where two would be the same.
   */
  #servers(): Json {
    const servers: Json = {};
    const used = new Set<string>();
    const seen = new Set<string>();
    for (const [deployment, value] of this.#view.all('deployments')) {
      const environment = text(value['environment']);
      list(value['endpoints']).forEach((endpoint, index) => {
        if (endpoint['interface'] !== this.#id || endpoint['url'] === undefined) return;
        const server = this.#server(endpoint, environment, {
          id: deployment,
          tokens: ['endpoints', index],
        });
        const content = JSON.stringify(server);
        if (seen.has(content)) return;
        seen.add(content);
        put(servers, freeKey(splitId(deployment).localId, NOT_IN_NAMES, used, '-'), server);
      });
    }
    return servers;
  }

  #server(endpoint: Json, environment: string | undefined, place: Place): Json {
    const url = at(place, 'url');
    const [, scheme, user, host, pathname, rest] = URL_PARTS.exec(String(endpoint['url'])) ?? [];
    const server: Json = { host: host ?? '' };
    // The scheme of the URL, else the protocol of the interface.
    let protocol = text(this.#entity['protocol']);
    if (scheme !== undefined && SCHEME.test(scheme)) protocol = scheme.toLowerCase();
    else if (scheme !== undefined) {
      this.#report(
        'export-left-out',
        `AsyncAPI servers have no variables in their protocol; "${scheme}" of the URL is left out`,
        url,
      );
    }
    if (protocol === undefined) {
      this.#report(
        'export-missing-member',
        'AsyncAPI needs the protocol of a server: give the URL of the endpoint a scheme, or set "protocol" of the interface',
        url,
      );
    } else server['protocol'] = protocol;
    if (pathname) server['pathname'] = pathname;
    if (user !== undefined) {
      this.#report(
        'export-left-out',
        'AsyncAPI servers have no user name or password; the user information of the URL is left out',
        url,
      );
    }
    if (rest) {
      this.#report(
        'export-left-out',
        `AsyncAPI servers have no query or fragment; "${rest}" of the URL is left out`,
        url,
      );
    }
    if (environment !== undefined) server['title'] = this.#view.name(environment);
    const variables = record(endpoint['variables']);
    if (variables) {
      const written: Json = {};
      for (const [name, variable] of Object.entries(variables)) {
        put(
          written,
          name,
          this.#inOrder(record(variable) ?? {}, VARIABLE, at(place, 'variables', name)),
        );
      }
      server['variables'] = written;
    }
    this.#extensions(endpoint, server, place);
    return server;
  }

  #channel(id: string): Json {
    const channel = this.#view.get(id) ?? {};
    const place: Place = { id, tokens: [] };
    const keys = this.#parameterKeys(channel, place);
    const written: Json = {};
    const address = text(channel['address']);
    if (address !== undefined) {
      written['address'] = address.replace(ADDRESS_PARAMETER, (match, name: string) =>
        keys.has(name) ? `{${keys.get(name)}}` : match,
      );
    }
    const messages: Json = {};
    for (const message of texts(channel['messages'])) {
      const key = this.#messageKeys.get(message);
      if (key !== undefined) {
        put(messages, key, { $ref: `#/components/messages/${fragmentToken(key)}` });
      }
    }
    if (Object.keys(messages).length > 0) written['messages'] = messages;
    copy(channel, written, ['title', 'summary', 'description']);
    const parameters: Json = {};
    list(channel['parameters']).forEach((parameter, index) => {
      const where = at(place, 'parameters', index);
      const value: Json = {};
      copy(parameter, value, ['enum', 'default', 'description', 'examples']);
      const location = this.#location(parameter, where, 'it');
      if (location !== undefined) value['location'] = location;
      this.#extensions(parameter, value, where);
      put(parameters, keys.get(String(parameter['name'])) ?? String(parameter['name']), value);
    });
    if (Object.keys(parameters).length > 0) written['parameters'] = parameters;
    this.#common(id, channel, written);
    this.#extensions(channel, written, place);
    return written;
  }

  /**
   * The keys of the parameters of a channel: their names, with "_" for the characters that
   * AsyncAPI does not allow, in the address too, numbered where two would be the same.
   */
  #parameterKeys(channel: Json, place: Place): Map<string, string> {
    const names = list(channel['parameters']).map((parameter) => String(parameter['name']));
    const used = new Set(names.filter((name) => NAME.test(name)));
    const keys = new Map<string, string>();
    names.forEach((name, index) => {
      if (NAME.test(name)) return;
      const key = freeKey(name, NOT_IN_NAMES, used, '_');
      keys.set(name, key);
      this.#report(
        'export-changed',
        `AsyncAPI needs the names of parameters to have only letters, digits, "-" and "_"; "${name}" is written as "${key}", in the address too`,
        at(place, 'parameters', index, 'name'),
      );
    });
    return keys;
  }

  /** The tags, external documentation, bindings and extensions of a channel, operation or message. */
  #common(id: string, entity: Json, written: Json): void {
    const tags = this.#tags(entity['tags']);
    if (tags.length > 0) written['tags'] = tags;
    const link = list(entity['links'])[0];
    if (link) written['externalDocs'] = this.#externalDocs(link, { id, tokens: ['links', 0] });
    const bindings = this.#bindings(id, entity);
    if (bindings) written['bindings'] = bindings;
  }

  #bindings(id: string, entity: Json): Json | undefined {
    const block = record(this.#view.block(id, BLOCK)['bindings']);
    const bindings: Json = { ...block };
    const key = record(entity['key']);
    if (this.#view.type(id) === 'message' && key) {
      const place: Place = { id, tokens: ['key'] };
      const kafka = record(bindings['kafka']) ?? {};
      if (!this.#kafka) {
        this.#report(
          'export-left-out',
          `AsyncAPI has the keys of messages in the Kafka binding, and the protocol of interface "${this.#id}" is not kafka; the key is left out of its document`,
          place,
        );
      } else if (Object.hasOwn(kafka, 'key')) {
        this.#report(
          'export-left-out',
          'the kafka binding in the block of the message has a key already; the key of the message is left out',
          place,
        );
      } else bindings['kafka'] = { key: this.#schemas.expression(key, place), ...kafka };
    }
    return Object.keys(bindings).length > 0 ? bindings : undefined;
  }

  #operation(id: string): Json {
    const view = this.#view;
    const operation = view.get(id) ?? {};
    const place: Place = { id, tokens: [] };
    const channel = String(operation['channel']);
    const written: Json = {
      action: text(operation['action']) ?? 'receive',
      channel: { $ref: this.#channelRef(channel) },
    };
    copy(operation, written, ['title', 'summary', 'description']);
    // The requirements of the interface, unless the operation has its own.
    const own = operation['security'] !== undefined;
    const security = this.#security(
      own ? operation['security'] : this.#entity['security'],
      own ? at(place, 'security') : { id: this.#id, tokens: ['security'] },
    );
    if (security !== undefined) written['security'] = security;
    this.#common(id, operation, written);
    if (operation['messages'] !== undefined) {
      written['messages'] = this.#messageRefs(channel, texts(operation['messages']));
    }
    const reply = record(operation['reply']);
    if (reply) written['reply'] = this.#reply(reply, at(place, 'reply'));
    if (operation['deprecated'] !== undefined) {
      this.#report(
        'export-left-out',
        'AsyncAPI operations have no "deprecated"; it is left out',
        at(place, 'deprecated'),
      );
    }
    if (operation['examples'] !== undefined) {
      this.#report(
        'export-left-out',
        'AsyncAPI operations have no examples; write them as examples of messages. The examples are left out',
        at(place, 'examples'),
      );
    }
    this.#extensions(operation, written, place);
    return written;
  }

  #channelRef(channel: string): string {
    return `#/channels/${fragmentToken(this.#channelKeys.get(channel) ?? splitId(channel).localId)}`;
  }

  /** References to messages of a channel, as AsyncAPI needs them: into the channel. */
  #messageRefs(channel: string, messages: string[]): Json[] {
    const ofChannel = texts(this.#view.get(channel)?.['messages']);
    return messages
      .filter((message) => ofChannel.includes(message) && this.#messageKeys.has(message))
      .map((message) => ({
        $ref: `${this.#channelRef(channel)}/messages/${fragmentToken(this.#messageKeys.get(message)!)}`,
      }));
  }

  #reply(reply: Json, place: Place): Json {
    const written: Json = {};
    const channel = text(reply['channel']);
    const address = record(reply['address']);
    if (address) {
      const own = channel === undefined ? undefined : text(this.#view.get(channel)?.['address']);
      if (own !== undefined) {
        this.#report(
          'export-left-out',
          `AsyncAPI needs the channel of a reply with an address to have no address, and channel "${channel}" has "${own}"; the address of the reply is left out`,
          at(place, 'address'),
        );
      } else {
        const location = this.#location(address, at(place, 'address'), 'the address of the reply');
        if (location !== undefined) {
          const value: Json = {};
          copy(address, value, ['description']);
          value['location'] = location;
          this.#extensions(address, value, at(place, 'address'));
          written['address'] = value;
        }
      }
    }
    if (channel !== undefined && this.#channelKeys.has(channel)) {
      written['channel'] = { $ref: this.#channelRef(channel) };
    }
    if (reply['messages'] !== undefined) {
      if (channel === undefined) {
        this.#report(
          'export-left-out',
          'AsyncAPI takes the messages of a reply from its channel, and the reply has no channel; its messages are left out',
          at(place, 'messages'),
        );
      } else written['messages'] = this.#messageRefs(channel, texts(reply['messages']));
    }
    this.#extensions(reply, written, place);
    return written;
  }

  /** The location of a parameter, correlation ID or reply address, if AsyncAPI allows it. */
  #location(value: Json, place: Place, what: string): string | undefined {
    const location = text(value['location']);
    if (location === undefined || RUNTIME_EXPRESSION.test(location)) return location;
    this.#report(
      'export-left-out',
      `AsyncAPI needs runtime expressions into a header or the payload of a message, such as "$message.header#/id", and "${location}" is not one; ${what} is left out`,
      at(place, 'location'),
    );
    return undefined;
  }

  #message(id: string): Json {
    const message = this.#view.get(id) ?? {};
    const place: Place = { id, tokens: [] };
    const written: Json = {};
    const headers = record(message['headers']);
    if (headers) written['headers'] = this.#schemas.expression(headers, at(place, 'headers'));
    const payload = record(message['payload']);
    if (payload && this.#payloads.has(id)) {
      written['payload'] = this.#payloads.get(id);
    } else if (payload) {
      written['payload'] = this.#schemas.expression(payload, at(place, 'payload'));
    }
    const correlationId = record(message['correlationId']);
    if (correlationId) {
      const where = at(place, 'correlationId');
      const location = this.#location(correlationId, where, 'the correlation ID');
      if (location !== undefined) {
        const value: Json = {};
        copy(correlationId, value, ['description']);
        value['location'] = location;
        this.#extensions(correlationId, value, where);
        written['correlationId'] = value;
      }
    }
    copy(message, written, ['contentType']);
    written['name'] = this.#view.contractName(id);
    copy(message, written, ['title', 'summary', 'description']);
    this.#common(id, message, written);
    const examples: Json[] = [];
    list(message['examples']).forEach((example, index) => {
      const where = at(place, 'examples', index);
      if (example['headers'] === undefined && example['payload'] === undefined) {
        this.#report(
          'export-left-out',
          'AsyncAPI needs the headers or the payload of a message example; the example is left out',
          where,
        );
        return;
      }
      const value: Json = {};
      copy(example, value, ['headers', 'payload', 'name', 'summary']);
      for (const key of Object.keys(example)) {
        if (key !== 'key' && !key.startsWith('x-')) continue;
        this.#report(
          'export-left-out',
          key === 'key'
            ? 'AsyncAPI message examples have no key; it is left out'
            : `the schema of AsyncAPI 3.0 allows no extensions of message examples; "${key}" is left out`,
          at(where, key),
        );
      }
      examples.push(value);
    });
    if (examples.length > 0) written['examples'] = examples;
    if (message['deprecated'] !== undefined) {
      this.#report(
        'export-left-out',
        'AsyncAPI messages have no "deprecated"; it is left out',
        at(place, 'deprecated'),
      );
    }
    this.#extensions(message, written, place);
    return written;
  }

  #components(): Json {
    const components: Json = {};
    const schemas: Json = {};
    for (const [id, key] of byKey(this.#schemaKeys)) put(schemas, key, this.#schemas.type(id));
    if (this.#schemaKeys.size > 0) components['schemas'] = schemas;
    const messages: Json = {};
    for (const [id, key] of byKey(this.#messageKeys)) put(messages, key, this.#message(id));
    if (this.#messageKeys.size > 0) components['messages'] = messages;
    const schemes: Json = {};
    const used = byKey(
      new Map([...this.#usedSchemes].map((id) => [id, this.#schemeKeys.get(id) ?? id])),
    );
    for (const [id, key] of used) put(schemes, key, this.#scheme(id));
    if (used.length > 0) components['securitySchemes'] = schemes;
    const tags: Json = {};
    for (const [key, tag, index] of this.#tagDefinitions) {
      const place: Place = { id: this.#id, tokens: ['tagDefinitions', index] };
      const written: Json = { name: tag['name'] };
      copy(tag, written, ['description']);
      const link = list(tag['links'])[0];
      if (link) written['externalDocs'] = this.#externalDocs(link, at(place, 'links', 0));
      this.#extensions(tag, written, place);
      put(tags, key, written);
    }
    if (this.#tagDefinitions.length > 0) components['tags'] = tags;
    return components;
  }

  /** Tags by name: a reference to their definition, or an object with the name alone. */
  #tags(value: unknown): Json[] {
    return texts(value).map((name) => {
      const key = this.#tagKeys.get(name);
      return key === undefined ? { name } : { $ref: `#/components/tags/${fragmentToken(key)}` };
    });
  }

  #externalDocs(link: Json, place: Place): Json {
    const docs: Json = { url: link['url'] };
    if (typeof link['title'] === 'string') docs['description'] = link['title'];
    this.#extensions(link, docs, place);
    return docs;
  }

  /** The security schemes that the requirements of the operations name. */
  #schemesNamed(): Set<string> {
    const ids = new Set<string>();
    for (const operation of this.#operations) {
      const value = this.#view.get(operation) ?? {};
      const requirements = value['security'] ?? this.#entity['security'];
      for (const alternative of arrays(requirements)) {
        for (const item of arrays(alternative)) {
          const scheme = text(record(item)?.['scheme']);
          if (scheme !== undefined && this.#view.get(scheme)) ids.add(scheme);
        }
      }
    }
    return ids;
  }

  /**
   * Security requirements: one scheme for each alternative, any of which is enough. Scopes go in
   * a copy of the scheme, as a reference cannot have them.
   */
  #security(value: unknown, place: Place): Json[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const written: Json[] = [];
    value.forEach((alternative, index) => {
      const items = arrays(alternative);
      if (items.length !== 1) {
        this.#report(
          'export-left-out',
          items.length === 0
            ? 'AsyncAPI has no alternative without authentication; it is left out'
            : `AsyncAPI needs one security scheme for each alternative, and this one needs ${items.length}; it is left out`,
          at(place, index),
        );
        return;
      }
      const item = record(items[0]) ?? {};
      const scheme = String(item['scheme']);
      const entity = this.#view.get(scheme);
      if (!entity) return;
      this.#usedSchemes.add(scheme);
      const scopes = texts(item['scopes']);
      const ref = {
        $ref: `#/components/securitySchemes/${fragmentToken(this.#schemeKeys.get(scheme) ?? scheme)}`,
      };
      if (scopes.length === 0) written.push(ref);
      else if (entity['kind'] !== 'oauth2' && entity['kind'] !== 'openid-connect') {
        this.#report(
          'export-left-out',
          'AsyncAPI has scopes for OAuth 2.0 and OpenID Connect only; the scopes are left out',
          at(place, index, 0, 'scopes'),
        );
        written.push(ref);
      } else written.push(this.#scheme(scheme, scopes));
    });
    return written.length > 0 ? written : undefined;
  }

  #scheme(id: string, scopes?: string[]): Json {
    const entity = this.#view.get(id) ?? {};
    const place: Place = { id, tokens: [] };
    const kind = String(entity['kind']);
    const asUser = kind === 'api-key' && (entity['in'] === 'user' || entity['in'] === 'password');
    const scheme: Json = { type: asUser ? 'apiKey' : SCHEME_TYPES[kind] };
    const description = joined(text(entity['summary']), text(entity['description']));
    if (description !== undefined) scheme['description'] = description;
    const needs = (member: string, what: string): void => {
      if (entity[member] !== undefined) return;
      this.#report('export-missing-member', `AsyncAPI needs ${what}: set "${member}"`, place);
    };
    switch (kind) {
      case 'api-key':
        if (!asUser) {
          needs('parameter', 'the name of the parameter that carries an API key');
          if (entity['parameter'] !== undefined) scheme['name'] = entity['parameter'];
        }
        needs('in', 'where an API key is sent');
        copy(entity, scheme, ['in']);
        break;
      case 'http':
        needs('scheme', 'the scheme of HTTP authentication');
        copy(entity, scheme, ['scheme']);
        if (entity['bearerFormat'] === undefined) break;
        if (entity['scheme'] === 'bearer') scheme['bearerFormat'] = entity['bearerFormat'];
        else {
          this.#report(
            'export-left-out',
            'AsyncAPI has the format of a bearer token for the scheme "bearer" only; "bearerFormat" is left out',
            at(place, 'bearerFormat'),
          );
        }
        break;
      case 'oauth2':
        needs('flows', 'the flows of OAuth 2.0');
        if (entity['flows'] !== undefined)
          scheme['flows'] = this.#flows(record(entity['flows'])!, id);
        break;
      case 'openid-connect':
        needs('openIdConnectUrl', 'the discovery URL of OpenID Connect');
        copy(entity, scheme, ['openIdConnectUrl']);
        break;
    }
    if (scopes !== undefined) scheme['scopes'] = scopes;
    this.#extensions(entity, scheme, place);
    return scheme;
  }

  #flows(value: Json, id: string): Json {
    const place: Place = { id, tokens: ['flows'] };
    const flows: Json = {};
    for (const name of FLOWS) {
      const flow = record(value[name]);
      if (!flow) continue;
      const written: Json = {};
      copy(flow, written, FLOW);
      written['availableScopes'] = flow['scopes'];
      this.#extensions(flow, written, at(place, name));
      flows[name] = written;
    }
    for (const key of Object.keys(value)) {
      if (!key.startsWith('x-')) continue;
      this.#report(
        'export-left-out',
        `AsyncAPI has no extensions of the flows of OAuth 2.0; "${key}" is left out`,
        at(place, key),
      );
    }
    return flows;
  }

  /** A copy of an object with the members that `order` names, in that order, and extensions. */
  #inOrder(value: Json, order: readonly string[], place: Place): Json {
    const written: Json = {};
    copy(value, written, order);
    this.#extensions(value, written, place);
    return written;
  }

  /** Copies extensions, whose names AsyncAPI allows only letters, digits, "-" and "_". */
  #extensions(value: Json, target: Json, place: Place): void {
    for (const [key, extension] of Object.entries(value)) {
      if (key.startsWith('x-') && asyncapiExtension(key, this.#report, at(place, key))) {
        put(target, key, extension);
      }
    }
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
        if (Object.hasOwn(object, key)) {
          this.#report(
            'export-left-out',
            `the object at "${pointer}" has "${key}" already; the one to add is left out`,
            at(place, key),
          );
        } else put(object, key, value);
      }
    }
  }
}
