// Every row of the coverage matrix of every format is exercised (spec/conformance.md#format-support):
// what the exporter writes appears in the expected files of its tests, and a row of what it does not
// write starts with one of a few reasons (spec/formats/README.md#page-of-a-format). A row cannot
// mix the two. Rows of what the model does not hold, presentation and other data than the model's
// included, are allowed only on partial formats.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BpmnModdle } from 'bpmn-moddle';
import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { repository, specification } from './helpers.ts';
import { names, rows } from './matrix.ts';

/** A row that the model does not hold, which makes the format partial. */
const GAP = /^(Not covered yet|Presentation|Not model data)\b/;
/** The reasons that a row of what the exporter does not write starts with. */
const UNWRITTEN =
  /^(Derived by \S|Deprecated by \S|Another way of writing\b|Outside the document\b)/;
/** Words that say a construct is not written, which only the reasons may use. */
const NOT_WRITTEN =
  /not written|not model data|does not hold|does not write|presentation|derived by|deprecated by|another way of writing|outside version|not covered|outside the document/i;
/** A row of what the block's `add` writes, which the tests of `add` exercise; the rest of the row has rows of its own. */
const ADDED = /`add` of the block/;

/**
 * How to find a row in the expected files, for rows whose constructs have no name to look for:
 * a pattern, patterns that all match, or a pattern in the expectations of the format's tests.
 */
type Probe = RegExp | RegExp[] | { inline: RegExp };

const EXTENSION = /(^|\s|")x-[a-z]/m;

/** Probes by the first cell of a row; `inline` looks in the expectations of the format's tests. */
const PROBES: Record<string, Record<string, Probe>> = {
  archimate: {
    Values: [/<value>\w+, \w+<\/value>/, /<value>\[\{&quot;|<value>\[\{"/],
  },
  asyncapi: {
    Extensions: EXTENSION,
    'Extensions of Contact and License': /contact:\n( +\S[^\n]*\n)*? +x-/,
    'The key of a server': /^servers:\n {2}[a-z][\w-]*:/m,
    'The key of a channel': /^channels:\n {2}[\w.-]+:/m,
    'The key of an operation': /^operations:\n {2}\w+:/m,
    'The key of a message': /^ {2}messages:\n {4}\w+:/m,
    'The tags of the document, a channel, an operation or a message':
      /\$ref: "#\/components\/tags\//,
    'Schema Object': /^ {2}schemas:\n {4}\w+:\n {6}(title|type):/m,
    'Multi Format Schema Object (`schemaFormat`, `schema`)': {
      inline: /schemaFormat: 'application\/vnd\.apache\.avro;version=1\.9\.0'/,
    },
  },
  avro: {
    Attributes: [/"algorithm": "crc32"/, /"avro\.java\.string": "String"/, /"transport": "http"/],
    'Name of a field': /"fields": \[\n\s+\{\n\s+"name":/,
    'Type of a field': /"name": "\w+",\n\s+"type":/,
    'Field attributes': /"field-id": 2/,
    'Logical type of a fixed':
      /"type": "fixed",\n( +"\w+": [^\n]*\n)*? +"logicalType": "(duration|uuid)"/,
    'Primitive types: `type`': /"type": "(string|long|int|double|boolean|bytes)"/,
    'Logical types: `logicalType`, `precision`, `scale`':
      /"logicalType": "(decimal|date|timestamp-\w+|uuid)"/,
    Unions: /\[\n?\s*"null",/,
    'Schema files': /^\{\n {2}"type": "record"/m,
    Protocol: /"protocol": "/,
    'Attributes of a message': /"idempotent": true/,
  },
  backstage: {
    '`metadata.labels`': { inline: /labels: \{/ },
    '`spec.consumesApis`': { inline: /consumesApis/ },
    '`spec.profile` `displayName`, `email`, `picture`': {
      inline: /displayName: 'Ada',\n\s+email: 'ada@example\.com',\n\s+picture: '/,
    },
  },
  bpmn: {},

  calm: {
    '`controls`': { inline: /controls/ },
    '`adrs`': { inline: /adrs/ },
    '`details.detailed-architecture`': { inline: /'detailed-architecture'/ },
    '`details.required-pattern`': { inline: /'required-pattern'/ },
    '`ecosystem`': { inline: /ecosystem/ },
    '`webclient`': { inline: /webclient/ },
    '`service`, `database`, `network`, `ldap`, `data-asset`': {
      inline: /\['service', 'database', 'network', 'ldap', 'data-asset'\]/,
    },
    'other node types': /"node-type": "(database|service|network|ldap|data-asset)"/,
    'Interface type: further members':
      /"interfaces": \[\n\s+\{\n\s+"unique-id": "[^"]+",\n\s+"name"/,
    'Interface definition: `definition-url`, `config`': { inline: /'definition-url'/ },
    '`requirement-url`': { inline: /'requirement-url'/ },
    'Control requirements': { inline: /'requirement-url'/ },
    '`requirements`: `requirement-url`, `config-url`, `config`': { inline: /'requirement-url'/ },
    '`protocol`: `HTTP`, `HTTPS`, `FTP`, `SFTP`, `JDBC`, `WebSocket`, `SocketIO`, `LDAP`, `AMQP`, `TLS`, `mTLS`, `TCP`':
      { inline: /writes every protocol of CALM/ },
  },
  dbml: {
    'A file': /^Table /m,
    'A file of a snapshot': /^origin: (expected|captured|documented|inferred)$/m,
    'Front matter of a snapshot': /^---\n([\w-]+: [^\n]*\n)*origin: /m,
    '`Table` of a snapshot': /^---\n([\w-]+: [^\n]*\n)*origin: [\s\S]*^Table /m,
    'Front matter: `key: value` lines': /^---\n\w+: /m,
    'Schemas: `schema.table`, `schema.enum`': /^Table \w+\.\w+/m,
    'Custom properties of a table': /^Table [^\n]*\[[^\n]*\bowner: '/m,
    'Column name and type': /^ {2}\w+ \w+/m,
    'Custom properties of a column': /^ {2}\w+ [^\n]*\[[^\]\n]*\b\w+: '/m,
    'Inline `ref`': /^Ref /m,
    '`inactive` of a `Ref`': /^Ref[^\n]*\[[^\n]*\binactive\b/m,
    '`headercolor`': { inline: /headerColor/ },
    '`pk`, `primary key`': /\[pk[,\]]/,
    'Composite ends: `table.(a, b)`': /^Ref: [^\n]*\.\([\w, ]+\) > [^\n]*\.\([\w, ]+\)$/m,
    '`Dep` edges: `a -> b`, `a.x -> b.y`': [
      /^Dep [^\n]*\{\n {2}[\w.]+ -> [\w.]+\n/m,
      /^ {2}[^\n]+\.\w+ -> \w+\.\w+\.\w+$/m,
    ],
    '`>`, `<`': /^Ref[^\n]* \??[<>]\?? /m,
    '`-`': /^Ref[^\n]* \??-\?? /m,
    '`<>`': /^Ref[^\n]* \??<>\?? /m,
    '`?` at an end': /^Ref[^\n]* (\?[-<>]|[-<>]\?) /m,
    "Sticky note: `Note name { 'text' }`": /^Note \w+[^\n]*\{\n {2}'/m,
    'An element: `<role> <name>`': /^(User|Service|Database|Team|Browser) \S/m,
    '`label: top`, `label: bottom`, `stacked`': [/^Group [^\n]*\blabel: bottom\b/m, /, stacked\b/],
  },
  graphql: {
    Schema: /^type Query \{/m,
    Description: /^"""/m,
    'Root operation types': /^type (Query|Mutation|Subscription) \{/m,
    'Schema definition': /^schema [@{]/m,
    Directives: /@\w+/,
    'Directive definitions': /^directive @/m,
    Field: /^type Query \{\n(\s+"""[\s\S]*?"""\n)?\s+\w+/m,
    Name: /^(type|input|enum|union|scalar|interface) \w+/m,
    Arguments: /\w+\(\n?\s*\w+: /,
    Type: /\): \[?\w+!?/,
    Subscription: /^type Subscription \{/m,
    Fields: /^type \w+[^\n]*\{\n\s+\w+: /m,
    'Type of fields': /^\s+\w+: \[?\w+!?\]?!?$/m,
    Descriptions: /^\s+"""/m,
    Default: /: \w+!? = /,
    'Input object': /^input \w+ @oneOf/m,
    Null: /^input \w+ @oneOf/m,
    Values: /^enum \w+ \{\n\s+[A-Z_]+/m,
    'Scalars of GraphQL': /: (String|Int|Float|Boolean|ID)!?$/m,
    'Custom scalars': /^scalar \w+/m,
    Locations: /^directive @[\s\S]*? on [A-Z_]+/m,
    Uses: /@\w+\(\w+: /,
    'Types of no request': { inline: /graphql: \{ types: \[extra\] \}/ },
  },
  'json-schema': {
    'Other keywords': /"x-[a-z]/,
  },
  openapi: {
    Extensions: EXTENSION,
    'Extensions of Contact and License': /contact:\n( +\S[^\n]*\n)*? +x-/,
    'A path': /^ {2}\/[\w/{}-]+:/m,
    'Security Requirement': /security:\n\s+- \w+:/,
    'Schema Object': /^ {2}schemas:\n {4}\w+:\n {6}(title|type|description):/m,
    '`get`, `put`, `post`, `delete`, `options`, `head`, `patch`, `trace`': {
      inline: /METHODS = \['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'\]/,
    },
  },
  protobuf: {
    Comments: /^\/\/ /m,
    Name: /^message \w+ \{/m,
    Fields: /^ {2}\w+[\w.<>, ]* \w+ = \d+/m,
    'A message of the model': /^message \w+(Request|Response|Payload)? \{/m,
    Comment: /^ {2}\/\/ /m,
    Number: / = \d+;/,
    Type: /^ {2}(string|int64|int32|bool|double|bytes|google\.protobuf\.\w+) \w+ = /m,
    'Other options': /\[(packed|deprecated|json_name|debug_redact)/,
    'Oneof options': /oneof \w+ \{\n\s+option /,
    Variants: /oneof \w+ \{\n(\s+option[^\n]*\n)?\s+\w+ \w+ = \d+/,
    '`map<K, V>`': /^ {2}map<\w+, [\w.]+> \w+ = \d+;/m,
    Values: /^enum \w+ \{\n( +(\/\/|option)[^\n]*\n)* +\w+ = 0;/m,
    Numbers: /^ {2}[A-Z_]+ = \d+/m,
    'Value options': /^ {2}[A-Z_]+ = \d+ \[/m,
    'Method name': /^ {2}rpc \w+\(/m,
    'Request and response': /rpc \w+\([\w.]+\) returns \([\w.]+\)/,
    'Method options': /rpc [^\n]*\{\n\s+option /,
    'Comment of a method': /^ {2}\/\/[^\n]*\n {2}rpc /m,
    Extensions: /^extend /m,
    'Custom options': /option \(\w/,
  },
  skos: {
    '`oecm:*`': /oecm:\w+/,
    '`skos:historyNote`, `skos:changeNote`': /skos:historyNote/,
  },
  dynamodb: {
    'A template': /^AWSTemplateFormatVersion: "2010-09-09"$/m,
    'An items file': /^\{\n {2}"[\w.-]+": \[\n {4}\{\n {6}"PutRequest"/m,
  },
  elasticsearch: {
    'A file': /^PUT \/[\w-]+\n\{\n {2}"mappings"/m,
    '`PUT /<index>`': /^PUT \/[\w-]+$/m,
    'An array': /"tags": \{\n\s+"type": "keyword"/,
    '`POST /<index>/_bulk`': /^POST \/[\w-]+\/_bulk$/m,
  },
  mongodb: {
    'A script': /^db\.createCollection\(/m,
    'Keys: `1`, `-1`': [/\{"[\w.]+":1[,}]/, /"[\w.]+":-1[,}]/],
  },
  openlineage: {
    'A file': /^\[\n {2}\{\n {4}"eventTime"/,
  },
  oecm: {
    'A file': /^\{"\w+":\{/,
    'A reference': /"system":"shop"/,
  },
  documents: {
    'A file': { inline: /'orders-openapi\.openapi\.yaml',/ },
    '`.openapi.yaml`, `.openapi.json`': { inline: /'stock-openapi\.openapi\.json',/ },
    '`.asyncapi.yaml`, `.asyncapi.json`': { inline: /'order-events\.asyncapi\.yaml',/ },
    '`.schema.json`, `.schema.yaml`': { inline: /'order-schema\.schema\.json',/ },
    '`.avsc`, `.avpr`, `.avdl`': {
      inline: /'order-idl\.avdl',\n\s+'order-protocol\.avpr',\n\s+'order-record\.avsc',/,
    },
    '`.graphql`, `.graphql.json`': { inline: /'catalog-graphql\.graphql',/ },
    '`.proto`': { inline: /'catalog-proto\.proto',/ },
    '`.wsdl`': { inline: /'legacy-wsdl\.wsdl',/ },
    '`.md`': { inline: /'design-note\.md',/ },
    '`.json`, `.yaml`, `.xml`, `.html`, `.csv`': { inline: /'status-page\.html',/ },
    '`.txt`': { inline: /'notes\.txt',/ },
  },
  prov: {
    'A file': /^@prefix dct: <http:\/\/purl\.org\/dc\/terms\/> \.\n/,
    '`oecm:*`': [/oecm:kind /, /oecm:path /, /oecm:x-confidence /],
  },
  sql: {
    '`CREATE TYPE … AS ENUM`': /^CREATE TYPE \S+ AS ENUM \(/m,
    '`DEFAULT`: a string, number, `TRUE`, `FALSE`, `NULL`': [
      /DEFAULT '/,
      /DEFAULT \d/,
      /DEFAULT TRUE/,
      /DEFAULT FALSE/,
      /DEFAULT NULL/,
    ],
    '`INSERT INTO … VALUES`': /^INSERT INTO \S+ \([^)]*\) VALUES$/m,
    '`ALTER TABLE … ADD … FOREIGN KEY … REFERENCES`':
      /^ALTER TABLE \S+ ADD (CONSTRAINT \S+ )?FOREIGN KEY \([^)]*\) REFERENCES /m,
  },

  structurizr: {
    identifier: [/^ +[\w-]+__[\w-]+ = container "/m, /^ +[\w-]+__[\w-]+ = [\w-]+ -> /m],
    name: /= softwareSystem "[^"]+"/,
    '`->` between elements': /^ +[\w-]+ = [\w-]+ -> [\w-]+ "/m,
    '`->` between deployment or infrastructure nodes': /^ +vm-needs-cluster = vm -> cluster /m,
    description: /-> \w+ "[^"]+"/,
    technology: /-> \w+ "[^"]*" "[^"]+"/,
    '`filtered`': { inline: /filtered "[\w-]+" (include|exclude) "/ },
    '`animation`': { inline: /animation \{/ },
    '`include`, `exclude`': { inline: /exclude "element\.tag==legacy" "relationship\.tag==batch"/ },
    '`element "<tag>"`: `shape`, `icon`, `width`, `height`, `background`, `color`, `stroke`, `strokeWidth`, `border`, `opacity`, `fontSize`, `metadata`, `description`':
      { inline: /strokeWidth: 3,/ },
    '`relationship "<tag>"`: `thickness`, `color`, `style`, `routing`, `position`, `opacity`, `fontSize`':
      { inline: /position: 40, opacity: 50, fontSize: 18/ },
    scope: /^ +dynamic [\w-]+ "/m,
    '`perspectives`: `perspective`, `description`, `value`':
      /perspectives \{\n +"[^"]+" "[^"]+" "[^"]+"\n/,
    '`a -> b "text"`': /^ +dynamic [^\n]*\{\n +[\w-]+ -> [\w-]+ "/m,
    elements: /^ +dynamic [^\n]*\{\n +customer -> orders__orders-api "/m,
    '`b -> a`': { inline: /leg: response/ },
    '`{ { … } { … } }`': { inline: /\{\n\s+\{/ },
  },
};

const FORMATS = Object.keys(PROBES);

function files(directory: string): string[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

interface Written {
  text: string;
  keys: Set<string>;
  paths: Set<string>;
  values: Set<string>;
  /** The sources of the format's tests, for inline expectations. */
  tests: string;
  /** Whether the models of the tests use `add` of the block. */
  adds: boolean;
}

/**
 * The types, with the types they extend, and the members of what bpmn-moddle reads from a BPMN
 * file, by the names of its metamodel, which the matrix uses.
 */
async function bpmnNames(content: string, found: Written): Promise<void> {
  const { rootElement } = await new BpmnModdle().fromXML(content);
  const seen = new Set<unknown>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    if (value === null || typeof value !== 'object' || Array.isArray(value) || seen.has(value)) {
      if (value !== null && typeof value !== 'object') found.values.add(String(value));
      return;
    }
    seen.add(value);
    const element = value as Record<string, unknown> & {
      $descriptor?: { allTypes?: Array<{ name: string }> };
    };
    for (const type of element.$descriptor?.allTypes ?? []) {
      found.keys.add(type.name.replace(/^\w+:/, ''));
    }
    for (const [key, item] of Object.entries(element)) {
      if (key.startsWith('$')) continue;
      found.keys.add(key);
      visit(item);
    }
  };
  visit(rootElement);
}

/**
 * The expected files of a format's tests, as text and, for YAML and JSON, as keys and values, and
 * for BPMN, as the names of its metamodel.
 */
async function written(format: string): Promise<Written> {
  const fixtures = join(repository, 'packages/export/test/fixtures');
  const found: Written = {
    text: '',
    keys: new Set(),
    paths: new Set(),
    values: new Set(),
    tests: readFileSync(join(repository, `packages/export/test/${format}.test.ts`), 'utf8'),
    adds: false,
  };
  const collect = (value: unknown, path: string): void => {
    if (Array.isArray(value)) value.forEach((item) => collect(item, path));
    else if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        found.keys.add(key);
        const next = path === '' ? key : `${path}.${key}`;
        found.paths.add(next);
        collect(item, next);
      }
    } else if (value !== null && value !== undefined) found.values.add(String(value));
  };
  for (const path of [
    ...files(join(fixtures, format)),
    ...files(join(fixtures, 'platform', format)),
  ]) {
    const content = readFileSync(path, 'utf8');
    if (path.endsWith('oecm.yaml')) {
      found.adds ||= /^\s+add:/m.test(content);
      continue;
    }
    found.text += `${content}\n`;
    if (path.endsWith('.bpmn')) await bpmnNames(content, found);
    if (/\.(ya?ml|json|avsc|avpr)$/.test(path)) {
      for (const document of parseAllDocuments(content)) collect(document.toJS(), '');
    }
  }
  return found;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function found(name: string, output: Written): boolean {
  if (output.keys.has(name) || output.values.has(name)) return true;
  for (const path of output.paths) if (path === name || path.endsWith(`.${name}`)) return true;
  return new RegExp(`(^|[^A-Za-z0-9_])${escape(name)}($|[^A-Za-z0-9_])`).test(output.text);
}

describe('coverage matrices', () => {
  for (const format of FORMATS) {
    it(`exercises every row of ${format}`, async () => {
      const page = readFileSync(join(specification, `spec/formats/${format}.md`), 'utf8');
      const status = /Status: \*\*(supported|partial)\*\*/.exec(page)?.[1];
      expect(status, 'the status of the page').toBeDefined();
      const output = await written(format);
      const probes = PROBES[format]!;
      const used = new Set<string>();
      const gaps: string[] = [];
      const unexercised: string[] = [];
      const mixed: string[] = [];
      for (const row of rows(page)) {
        if (GAP.test(row.model)) {
          gaps.push(row.construct);
          continue;
        }
        if (UNWRITTEN.test(row.model)) continue;
        // A written row that hides what it does not write.
        if (NOT_WRITTEN.test(row.model)) mixed.push(`${row.construct}: ${row.model}`);
        if (ADDED.test(row.model)) {
          expect(output.adds, `${row.construct}: the tests use add`).toBe(true);
          continue;
        }
        const probe = probes[row.construct];
        if (probe !== undefined) used.add(row.construct);
        const exercised =
          probe === undefined
            ? names(row.construct).every((name) => found(name, output))
            : 'inline' in probe
              ? probe.inline.test(output.tests)
              : [probe].flat().every((pattern) => pattern.test(output.text));
        if (!exercised) unexercised.push(row.construct);
      }
      expect(mixed, 'rows that are written in part, or give no reason first').toEqual([]);
      expect(unexercised, 'rows that no expected file has').toEqual([]);
      expect(
        Object.keys(probes).filter((construct) => !used.has(construct)),
        'probes of no row',
      ).toEqual([]);
      // Only a partial format has rows that the model does not cover yet, and says which.
      if (gaps.length > 0) expect(status).toBe('partial');
      const listed = readFileSync(join(specification, 'spec/formats/README.md'), 'utf8');
      const line = listed.split('\n').find((text) => text.includes(`| \`${format}\``));
      expect(line?.includes(`| ${status}`), 'the status in the list of formats').toBe(true);
    });
  }
});
