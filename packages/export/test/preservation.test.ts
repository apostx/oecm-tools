/**
 * Every text of the test models is in what the exporters write, or in a diagnostic, or on the
 * list below of what a format has no place for, which names the section of the format's page
 * that says so. A text that an exporter drops without a word fails the test, and so does an
 * entry of the list that nothing needs any more.
 *
 * The texts are the values of `name`, `title`, `summary`, `description`, `url`, `definition` and
 * `note`, wherever they are in the entities of the collections that the format writes. A text is
 * found when each of its lines is in a file, or in a string of a JSON or YAML file, with spaces
 * collapsed, also once the escapes of string literals, and the doubled quotes of SQL, are undone.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectionNames, loadModel } from '@oecm/core';
import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { EXPORTERS } from '../src/index.ts';
import { repository, specification } from './helpers.ts';

/** The collections whose entities a format writes. */
const SCOPE: Record<string, readonly string[]> = {
  archimate: [
    ...['domains', 'groups', 'people', 'actors', 'systems', 'components', 'interfaces'],
    ...['dataStores', 'tables', 'dataSnapshots', 'logSources', 'environments', 'resources'],
    ...['deployments', 'repositories', 'documents', 'interactions', 'relationships'],
    ...['flows', 'views', 'styles'],
  ],
  asyncapi: ['interfaces', 'operations', 'messages', 'channels', 'types', 'securitySchemes'],
  avro: ['interfaces', 'operations', 'messages', 'types'],
  backstage: ['domains', 'systems', 'components', 'resources', 'groups', 'people', 'interfaces'],
  bpmn: ['flows'],
  calm: [
    ...['actors', 'systems', 'components', 'environments', 'resources', 'deployments'],
    ...['interactions', 'relationships', 'flows'],
  ],
  dbml: ['dataStores', 'tables', 'dataSnapshots'],
  documents: ['documents'],
  dynamodb: ['dataStores', 'tables', 'dataSnapshots'],
  elasticsearch: ['dataStores', 'tables', 'dataSnapshots'],
  graphql: ['interfaces', 'operations', 'types'],
  'json-schema': ['types'],
  mongodb: ['dataStores', 'tables', 'dataSnapshots'],
  oecm: collectionNames(),
  openlineage: ['dataStores', 'tables'],
  openapi: ['interfaces', 'operations', 'types', 'securitySchemes'],
  protobuf: ['interfaces', 'operations', 'messages', 'types'],
  prov: ['sources'],
  skos: ['glossaries', 'topics', 'terms'],
  sql: ['dataStores', 'tables', 'dataSnapshots'],
  structurizr: [
    ...['actors', 'systems', 'components', 'environments', 'resources', 'deployments'],
    ...['interactions', 'relationships', 'flows', 'views', 'styles'],
  ],
};

const TEXT = new Set(['name', 'title', 'summary', 'description', 'url', 'definition', 'note']);

/** Where a text is not written: the model, the start of its pointer, the section, the reason. */
type Unwritten = readonly [
  model: 'platform' | 'own',
  pointer: string,
  section: string,
  why: string,
];

const ELSEWHERE = 'Requests and types that no message refers to are written by other exporters';
const NO_DOCUMENT = 'An interface without operations of the format has no document';

const UNWRITTEN: Record<string, readonly Unwritten[]> = {
  archimate: [
    ['platform', '/models/0/flows/ordering-flow/steps', 'Not in the file', 'Steps are in BPMN'],
    ['own', '/flows/checkout-flow/steps', 'Not in the file', 'Steps are in BPMN'],
    ['own', '/flows/checkout-flow/phases', 'Not in the file', 'Phases are in BPMN'],
    ['own', '/views/cart-tables', 'Views', 'Data views are in DBML'],
  ],
  documents: [
    ['own', '/documents/orders-openapi/name', 'Coverage matrix', 'Names are in ArchiMate'],
    ['own', '/documents/published', 'Coverage matrix', 'A document without content'],
  ],
  openlineage: [
    ['platform', '/models/0/dataStores/orders-data/enums', 'Not in the files', 'No enums'],
    ['platform', '/models/0/tables/orders/indexes', 'Not in the files', 'No indexes'],
    ['platform', '/models/0/tables/order-items/relations', 'Not in the files', 'No relations'],
  ],
  dynamodb: [
    ['platform', '/models/0/dataStores/orders-data', 'Not in the files', 'A relational store'],
    ['platform', '/models/0/tables/', 'Not in the files', 'Tables of a relational store'],
  ],
  elasticsearch: [
    ['platform', '/models/0/dataStores/orders-data', 'Not in the files', 'A relational store'],
    ['platform', '/models/0/tables/', 'Not in the files', 'Tables of a relational store'],
  ],
  mongodb: [
    ['platform', '/models/0/dataStores/orders-data', 'Not in the files', 'A relational store'],
    ['platform', '/models/0/tables/', 'Not in the files', 'Tables of a relational store'],
    ['own', '/dataStores/shop-docs/enums/0/values/1/description', 'Not in the files', 'No place'],
  ],
  sql: [
    [
      'platform',
      '/models/0/dataStores/orders-data/enums/0/values/0/description',
      'Not in the files',
      'No place',
    ],
    ['own', '/dataStores/shop-db/enums/0/values/0/description', 'Not in the files', 'No place'],
    ['own', '/dataStores/shop-mysql/enums/0/name', 'Not in the files', 'MySQL enums have no names'],
    ['own', '/tables/orders/summary', 'Not in the files', 'Beside a description'],
    ['own', '/tables/customer-orders/relations/0/description', 'Not in the files', 'MySQL'],
  ],
  asyncapi: [
    ['platform', '/models/0/types/problem', 'Not in the files', ELSEWHERE],
    ['platform', '/models/0/operations/list-orders', 'Not in the files', ELSEWHERE],
    ['platform', '/models/0/operations/get-order', 'Not in the files', ELSEWHERE],
    ['platform', '/models/0/operations/place-order', 'Not in the files', ELSEWHERE],
    ['platform', '/models/0/interfaces/orders-http', 'Not in the files', NO_DOCUMENT],
    ['platform', '/models/0/securitySchemes/oauth/name', 'Not in the files', 'No place'],
    ['own', '/interfaces/shop-http', 'Not in the files', NO_DOCUMENT],
    ['own', '/interfaces/shop-events/links/1', 'Not in the files', 'Only the first link'],
    ['own', '/securitySchemes/user-key/name', 'Not in the files', 'No place'],
  ],
  avro: [
    ['platform', '/models/0/types/order-status/enum/0/description', 'Not in the files', 'No doc'],
    ['platform', '/models/0/operations/get-order', 'Not in the files', 'No Avro binding'],
    ['platform', '/models/0/operations/place-order', 'Not in the files', 'No Avro binding'],
    ['platform', '/models/0/operations/publish-order-events', 'Not in the files', 'An exchange'],
    ['platform', '/models/0/messages/order-placed/summary', 'Not in the files', 'Of the type'],
    ['platform', '/models/0/messages/order-placed/key', 'Not in the files', 'No doc'],
    ['platform', '/models/0/messages/order-shipped/key', 'Not in the files', 'No doc'],
    ['platform', '/models/0/interfaces/orders-events', 'Files', NO_DOCUMENT],
    ['own', '/models/0/interfaces/reports', 'Files', NO_DOCUMENT],
    ['own', '/models/0/types/status/enum/0/description', 'Not in the files', 'No doc'],
    ['own', '/models/0/types/payment/summary', 'Not in the files', 'A union has no doc'],
    ['own', '/models/0/types/payment/union/1/name', 'Not in the files', 'Not a record'],
    ['own', '/models/0/types/label/summary', 'Not in the files', 'A string has no doc'],
    ['own', '/models/0/types/history/summary', 'Not in the files', 'An array has no doc'],
    ['own', '/models/0/operations/get-product/input/fields/1', 'Not in the files', 'Read-only'],
    ['own', '/models/0/operations/get-product/errors/0/name', 'Names', 'GetProductNotFound'],
    ['own', '/models/0/messages/product-added/summary', 'Not in the files', 'Of the type'],
  ],
  graphql: [
    ['platform', '/models/0/types/problem', 'Files', 'No request reaches it'],
    ['platform', '/models/0/operations/get-order/errors', 'Not in the files', 'Errors'],
    ['platform', '/models/0/operations/place-order/errors', 'Not in the files', 'Errors'],
    ['platform', '/models/0/operations/publish-order-events', 'Not in the files', 'An exchange'],
    ['platform', '/models/0/interfaces/orders-events', 'Files', NO_DOCUMENT],
    ['own', '/types/tree/summary', 'Not in the files', 'A list is no GraphQL type'],
    ['own', '/operations/place-order/errors', 'Not in the files', 'Errors'],
  ],
  'json-schema': [['own', '/types/shape/union/2/name', 'Not in the files', 'No discriminator']],
  openapi: [
    ['platform', '/models/0/operations/get-order/errors/0/name', 'Not in the files', 'By status'],
    ['platform', '/models/0/operations/place-order/errors/0/name', 'Not in the files', 'By status'],
    ['platform', '/models/0/operations/publish-order-events', 'Not in the files', 'An exchange'],
    ['platform', '/models/0/securitySchemes/oauth/name', 'Not in the files', 'No place'],
    ['platform', '/models/0/interfaces/orders-events', 'Not in the files', NO_DOCUMENT],
    ['own', '/interfaces/shop-http/links/1', 'Not in the files', 'Only the first link'],
    ['own', '/interfaces/partner-http', 'Not in the files', NO_DOCUMENT],
    ['own', '/interfaces/shop-events', 'Not in the files', NO_DOCUMENT],
    ['own', '/types/payment-result/union/1/name', 'Not in the files', 'No discriminator'],
    ['own', '/operations/list-items/output/fields/1/name', 'Not in the files', 'A header'],
    ['own', '/operations/get-item/errors', 'Not in the files', 'By status'],
    ['own', '/operations/update-item/input/fields/1/name', 'Not in the files', 'A header'],
    ['own', '/operations/upload-image/output/fields/0/name', 'Not in the files', 'A header'],
  ],
  protobuf: [
    ['platform', '/models/0/operations/list-orders', 'Not in the files', 'No gRPC binding'],
    ['platform', '/models/0/operations/get-order', 'Not in the files', 'No gRPC binding'],
    ['platform', '/models/0/operations/place-order', 'Not in the files', 'No gRPC binding'],
    ['platform', '/models/0/operations/publish-order-events', 'Not in the files', 'An exchange'],
    ['platform', '/models/0/messages/order-placed/summary', 'Not in the files', 'Of the type'],
    ['platform', '/models/0/messages/order-placed/key', 'Not in the files', 'No key'],
    ['platform', '/models/0/messages/order-shipped/key', 'Not in the files', 'No key'],
    ['platform', '/models/0/interfaces/orders-http', 'Not in the files', NO_DOCUMENT],
    ['platform', '/models/0/interfaces/orders-events', 'Not in the files', NO_DOCUMENT],
    ['own', '/types/size/summary', 'Not in the files', 'A scalar is no message'],
    ['own', '/types/tree/summary', 'Not in the files', 'A map is no message'],
    ['own', '/messages/item-added/summary', 'Not in the files', 'Of the type'],
    ['own', '/models/0/interfaces/reports', 'Not in the files', NO_DOCUMENT],
  ],
  structurizr: [
    ['platform', '/models/0/flows/ordering-flow/name', 'Flows', 'The view has its own name'],
    ['platform', '/models/0/flows/ordering-flow/phases', 'Flows', 'No phases'],
    ['platform', '/models/0/flows/ordering-flow/steps/1', 'Flows', 'An action'],
    [
      'platform',
      '/models/0/flows/ordering-flow/steps/4/onFailure/description',
      'Flows',
      'A failure',
    ],
    ['platform', '/models/0/flows/ordering-flow/steps/5/branches/0/name', 'Flows', 'A branch'],
    ['platform', '/models/0/flows/ordering-flow/steps/5/branches/1/name', 'Flows', 'A branch'],
    ['platform', '/models/0/flows/ordering-flow/steps/5/branches/1/steps/0', 'Flows', 'An action'],
  ],
};

/** A JSON Pointer of reference tokens. */
const pointer = (tokens: readonly string[]): string =>
  tokens.map((token) => '/' + token.replaceAll('~', '~0').replaceAll('/', '~1')).join('');

/** The lines of a text, with spaces collapsed. */
const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

/** All the text of the files, and the strings of those that are JSON or YAML. */
function haystack(files: readonly { path: string; content: string }[]): string {
  const parts: string[] = [];
  const strings = (value: unknown): void => {
    if (typeof value === 'string') parts.push(value);
    else if (Array.isArray(value)) value.forEach(strings);
    else if (value !== null && typeof value === 'object') {
      for (const [key, member] of Object.entries(value)) {
        parts.push(key);
        strings(member);
      }
    }
  };
  for (const file of files) {
    parts.push(file.content, unquote(file.content), unquote(file.content.replace(/''/g, "'")));
    if (/\.(json|ya?ml|avsc|avpr)$/.test(file.path)) {
      for (const document of parseAllDocuments(file.content)) strings(document.toJS());
    }
  }
  return parts.join('\n').replace(/\s+/g, ' ');
}

const fixtures = join(repository, 'packages/export/test/fixtures');

describe.each(Object.keys(EXPORTERS))('%s', (format) => {
  const models: ['platform' | 'own', string][] = [
    ['platform', join(specification, 'examples/platform/oecm.yaml')],
  ];
  const own = join(fixtures, format, 'oecm.yaml');
  if (existsSync(own)) models.push(['own', own]);
  const page = readFileSync(join(specification, 'spec/formats', `${format}.md`), 'utf8');
  const unwritten = UNWRITTEN[format] ?? [];
  const used = new Set<Unwritten>();

  it.each(models)('writes the texts of the %s model, or says why not', async (model, file) => {
    const result = await loadModel(file);
    const exported = EXPORTERS[format]!.export(result);
    const hay = haystack(exported.files);
    const reported = exported.diagnostics.map((diagnostic) => diagnostic.path ?? '');
    const missing: string[] = [];
    const walk = (value: unknown, tokens: string[], member: string | undefined): void => {
      if (typeof value === 'string') {
        if (member === undefined || !TEXT.has(member)) return;
        const path = pointer(tokens);
        if (reported.some((at) => at !== '' && (path.startsWith(at) || at.startsWith(path))))
          return;
        if (lines(value).every((line) => hay.includes(line))) return;
        const entry = unwritten.find(([m, start]) => m === model && path.startsWith(start));
        if (entry === undefined) missing.push(`${path} = ${JSON.stringify(value)}`);
        else used.add(entry);
      } else if (Array.isArray(value)) {
        value.forEach((item, index) => walk(item, [...tokens, String(index)], member));
      } else if (value !== null && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) walk(item, [...tokens, key], key);
      }
    };
    for (const entity of result.entities.values()) {
      if (!SCOPE[format]!.includes(entity.collection)) continue;
      walk(entity.value, entity.path.split('/').slice(1).map(unescape), undefined);
    }
    expect(missing).toEqual([]);
  });

  it('lists only what it needs, each with a section of the format page', () => {
    for (const [, start, section] of unwritten) {
      expect(page, `${start}: section ${section}`).toMatch(
        new RegExp(`^#+ ${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'),
      );
    }
    expect(unwritten.filter((entry) => !used.has(entry)).map(([, start]) => start)).toEqual([]);
  });
});

/**
 * Text with the escapes of string literals, such as `\\'` and `\\n`, undone; the caller undoes the
 * doubled quotes of SQL.
 */
function unquote(text: string): string {
  return text.replace(/\\n/g, '\n').replace(/\\(["'\\])/g, '$1');
}

/** A reference token of a JSON Pointer, unescaped. */
function unescape(token: string): string {
  return token.replaceAll('~1', '/').replaceAll('~0', '~');
}
