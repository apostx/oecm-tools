# Coverage report

The coverage of each export format by the model of version 1.1, and how it is verified. The
[page of each format](../packages/specification/spec/formats/README.md) has the full matrix; this report sums them up. A
format is **supported** when the model holds every construct of the format's version; it is
**partial** when some construct is not covered yet, or is presentation or not model data, which the
model does not hold ([conformance](../packages/specification/spec/conformance.md#format-support)).

## Formats

| Format and version                                                                    | Official check of the output                                                                                        | Matrix checked against                                                | Status    |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------- |
| [JSON Schema](../packages/specification/spec/formats/json-schema.md) 2020-12          | Meta-schema of 2020-12, Ajv 8.20 (`Ajv2020`, strict); sample values accepted and rejected                           | The 2020-12 meta-schema and its vocabularies                          | supported |
| [OpenAPI](../packages/specification/spec/formats/openapi.md) 3.1 (`3.1.1`)            | Schema of OpenAPI 3.1 (`@seriousme/openapi-schema-validator` 2.12); Schema Objects with Ajv 8                       | The schema of OpenAPI 3.1                                             | supported |
| [AsyncAPI](../packages/specification/spec/formats/asyncapi.md) 3.0 (`3.0.0`)          | `@asyncapi/parser` 3.6 with its rules; Schema Objects with Ajv 8; Avro and Protocol Buffers payloads with their own | The schema of AsyncAPI 3.0.0 (`@asyncapi/specs`)                      | supported |
| [Protocol Buffers](../packages/specification/spec/formats/protobuf.md) proto3         | buf 1.76 and protoc 33.2, which give the same descriptors; read back with `@bufbuild/protobuf` 2.17                 | `google/protobuf/descriptor.proto`                                    | supported |
| [GraphQL](../packages/specification/spec/formats/graphql.md) September 2025           | graphql-js 17.1: parse, the type system rules, and read back                                                        | The AST kinds and directive locations of graphql-js                   | supported |
| [Apache Avro](../packages/specification/spec/formats/avro.md) 1.12                    | avro-js 1.12.2 and the Java library of Avro 1.12.2, which find the same definitions; values written and read        | The constructs of the Avro 1.12.0 specification                       | supported |
| [Backstage catalog](../packages/specification/spec/formats/backstage.md) v1alpha1     | The entity policies and kind validators of `@backstage/catalog-model` 1.10; read back against the model             | The entity schemas of `@backstage/catalog-model`                      | supported |
| [FINOS CALM](../packages/specification/spec/formats/calm.md) 1.3                      | Schema of `@finos/calm-schema` 1.3.0 and the reference rules of the CALM validator; `calm validate --strict` (1.75) | The CALM 1.3 meta-schemas                                             | partial   |
| [Structurizr DSL](../packages/specification/spec/formats/structurizr.md) 6.2          | The parser of `structurizr-dsl` 6.2.4, read back against the model                                                  | The tokens of `structurizr-dsl` 6.2.4 and its language reference      | partial   |
| [DBML](../packages/specification/spec/formats/dbml.md)                                | `@dbml/core` 13.1, read back table by table, and the elements, groups and links of architecture files               | The constructs of the DBML documentation                              | supported |
| [SKOS](../packages/specification/spec/formats/skos.md) 2009, in Turtle                | N3.js 2.13 parses the Turtle; the triples are read back                                                             | The classes and properties of the SKOS reference, with SKOS-XL        | supported |
| [ArchiMate](../packages/specification/spec/formats/archimate.md) 3.1 exchange format  | The XML schemas of the exchange format with xmllint, and the relationships that ArchiMate allows; read back         | The XML schema of the exchange format                                 | partial   |
| [BPMN](../packages/specification/spec/formats/bpmn.md) 2.0.2                          | bpmn-moddle 10.4, the parser of bpmn.io, and the XML schema of BPMN 2.0 with xmllint; read back                     | The metamodel of bpmn-moddle                                          | partial   |
| [SQL DDL](../packages/specification/spec/formats/sql.md), PostgreSQL 16 and MySQL 8.0 | The scripts run in PostgreSQL 16 and MySQL 8.0; the catalogs are read back                                          | The data definition statements of PostgreSQL and MySQL                | partial   |
| [MongoDB](../packages/specification/spec/formats/mongodb.md) 8.0                      | The scripts run with mongosh 2 in MongoDB 8.0; collections, validators, indexes and documents are read back         | The keywords of `$jsonSchema`, the options of collections and indexes | partial   |
| [DynamoDB](../packages/specification/spec/formats/dynamodb.md), CloudFormation        | cfn-lint 1.63, with no finding; tables created and items written in DynamoDB Local, and read back                   | The resource schema of `AWS::DynamoDB::Table` of cfn-lint             | partial   |
| [Elasticsearch](../packages/specification/spec/formats/elasticsearch.md) 8            | The requests sent to Elasticsearch 8.17; indexes, mappings and documents read back                                  | The members of mappings, field types and bulk actions of 8.17         | partial   |
| [OpenLineage](../packages/specification/spec/formats/openlineage.md) 2-0-2            | The JSON Schemas of OpenLineage 1.56 for every event and facet, with Ajv 8; the lineage is read back                | The schemas of the events and facets of OpenLineage 1.56              | partial   |
| [PROV-O](../packages/specification/spec/formats/prov.md) 2013, in Turtle              | N3.js 2.13 parses the Turtle; the terms, domains and ranges of PROV-O and DQV are checked; read back                | The classes and properties of the PROV-O namespace document           | partial   |
| [Documents](../packages/specification/spec/formats/documents.md)                      | Each content kept exactly; OpenAPI, AsyncAPI, JSON Schema, Avro and GraphQL contents read by their parsers          | The endings of the formats of documents                               | supported |
| [OECM](../packages/specification/spec/formats/oecm.md), the normalized form           | The file is the normalized form of the model; a query keeps what it selects and nothing else                        | The members of the normalized form                                    | supported |

## What partial formats lack

| Format        | Not covered yet                                                                                                                                                                                                | Presentation or not model data                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| CALM          | Decorators, timelines, evidence                                                                                                                                                                                | Patterns and the `options` relationship, which are rules for architectures                                 |
| Structurizr   | Custom elements; deployment groups; `custom` and `image` views; element style `iconPosition` and `properties`; relationship style `jump`, `width`, `properties`; `light` and `dark` styles; the `default` view | Positions and vertices; `theme`, `themes`, `branding`, `terminology`; `configuration`; `!docs` and `!adrs` |
| ArchiMate     | Motivation, strategy and application behaviour elements; `viewRef` of diagrams                                                                                                                                 | The organizations (folders) of elements; viewpoints; metadata of the file                                  |
| BPMN          | Collaborations, choreographies, process data, loops                                                                                                                                                            | Settings of engines: implementations, scripts, auditing, expression languages                              |
| SQL DDL       | Views, generated columns, partitions, routines                                                                                                                                                                 | `SET standard_conforming_strings`                                                                          |
| MongoDB       | Views, capped collections, limits of values, partial indexes                                                                                                                                                   | `validationLevel`, `validationAction`                                                                      |
| DynamoDB      | Capacities, streams, expiry, encryption, vector indexes                                                                                                                                                        | `BillingMode`, `AWSTemplateFormatVersion`, `DeleteRequest`                                                 |
| Elasticsearch | Settings, analyzers, aliases, parameters of fields                                                                                                                                                             | Changes of documents: `create`, `update`, `delete`                                                         |
| OpenLineage   | Run facets, queries and code of jobs, statistics, data quality, transformations of columns                                                                                                                     | Runs and event times; producers and schema URLs                                                            |
| PROV-O        | Activities, bundles, collections, revisions, quotations, primary sources                                                                                                                                       |                                                                                                            |

## What the model holds and a format has no place for

The other direction: model data that a format cannot hold is left out, and the format's page names
it in its "Not in the …" section; SKOS writes such members as `oecm:` properties. Examples:
Backstage has no place for actors, environments, flows or relationships other than the dependencies
of components and resources; CALM for domains, groups and people; Protocol Buffers for the examples
and errors of operations. Where the exporter leaves out something that the format could hold, it
reports it in a diagnostic, and `oecm export --strict` fails on it.

## Where each area is kept whole

No format of another tool holds the whole model, which [OECM](../packages/specification/spec/formats/oecm.md) writes as
it is, but each area has a format that holds all of its data. The other formats of an area write
what their viewers show.

| Area                                                                                                                                           | Format that holds all of it | Notes                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Domains, groups, people, actors, systems, components, interfaces, interactions, deployment, log sources, repositories, documents, AI resources | ArchiMate                   | Members without an ArchiMate concept are properties; the contracts of interfaces are in the contract formats   |
| Data stores, tables with their columns, keys, indexes, checks, relations, lineage and rows, snapshots                                          | ArchiMate                   | As properties of their elements; DBML, SQL, MongoDB, Elasticsearch and DynamoDB write the structures for tools |
| Flows                                                                                                                                          | BPMN                        |                                                                                                                |
| Glossary                                                                                                                                       | SKOS                        |                                                                                                                |
| The content of documents                                                                                                                       | Documents                   | Unchanged                                                                                                      |
| Sources, citations and reliability of the data                                                                                                 | PROV-O                      |                                                                                                                |

A test keeps the table true on a model that has every member that the schemas allow in these areas:
each value is in the file of its format, or the file changes when the value does.

## Outstanding: a supported format for each area

The requirement is that each knowledge area has at least one **supported** format: one whose every
construct, of the version named, the model can hold and export. Holding all of an area's data, as
above, does not meet it. Five areas meet it; for the others it stays open, for a later minor
version. Closing it only adds optional members, so models written now stay valid and need no
change.

| Area                    | Supported format                                                | Nearest format, and what it lacks                                     |
| ----------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------- |
| Contracts               | JSON Schema, OpenAPI, AsyncAPI, Protocol Buffers, GraphQL, Avro |                                                                       |
| Documents               | Documents                                                       |                                                                       |
| Glossary                | SKOS (from version 1.1)                                         |                                                                       |
| Service catalog         | Backstage (from version 1.1)                                    |                                                                       |
| Enterprise architecture | Open                                                            | ArchiMate: motivation, strategy and application behaviour elements    |
| Software architecture   | Open                                                            | CALM: decorators, timelines, evidence, patterns                       |
| Flows                   | Open                                                            | BPMN: collaborations, choreographies, process data, loops             |
| Relational databases    | DBML (from version 1.1)                                         |                                                                       |
| MongoDB                 | Open                                                            | MongoDB: views, capped collections, limits of values, partial indexes |
| Elasticsearch           | Open                                                            | Elasticsearch: settings, analyzers, aliases, parameters of fields     |
| DynamoDB                | Open                                                            | DynamoDB: capacities, streams, expiry, encryption, vector indexes     |
| Lineage                 | Open                                                            | OpenLineage: runs, queries, statistics, data quality                  |
| Provenance              | Open                                                            | PROV-O: activities, bundles, collections, revisions                   |

## How the coverage is verified

- **Matrix against the official definition.** For each format, a test reads its official
  machine-readable definition (the schemas, the descriptor, the parser's tokens) or, where none
  exists, a list of the constructs of its specification, and fails when a construct or a keyword
  value is not named in the matrix, or when an exception that it allows is no longer needed
  (`spec-sources.test.ts`).
- **Every row written.** Every written row of every matrix is in the output of a test model, and a
  row that is not written gives one of a closed set of reasons (`coverage.test.ts`).
- **Values, not presence.** The output of every format is read back with the official parser or a
  library of the format, and compared with the values of the model: types, constraints, defaults,
  references, relationships and their ends, structure, owners, deployments and memberships
  (`read-back.test.ts` and the tests of each format). Every text of the test models is in the
  output, in a diagnostic, or named as having no place (`preservation.test.ts`).
- **Fragments and bundles.** A model split over files with includes and nested models, and its
  bundle loaded again, have the same normalized form, and every exporter writes the same files and
  reports the same problems for both (`composition.test.ts`).
- **Stable output.** Exporting a model twice gives the same bytes, and the output matches expected
  files.
- **Mutations.** Values dropped from exporters by hand, one at a time, made these tests fail.

## Viewers

Each area has a free viewer (the [formats](../packages/specification/spec/formats/README.md) name them). Where the viewer
runs in a test, the files are opened in it:

| Format                 | Viewer                                                          | Check                                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BPMN                   | bpmn.io (bpmn-js 18.33), which Camunda Modeler is built on      | Each file opens without a warning, and every element of every process is drawn, in Chromium                                                                                         |
| OpenAPI                | Swagger UI 5.36                                                 | Each document renders without an error and shows every operation, webhook and schema, in Chromium                                                                                   |
| AsyncAPI               | The AsyncAPI React component 3.3, the viewer of AsyncAPI Studio | Each document renders without an error and shows every server, operation, message and schema                                                                                        |
| OpenLineage            | Marquez 0.50                                                    | Every event loads; the lineage graph has the inputs and outputs of every job, and datasets their fields                                                                             |
| Elasticsearch          | Kibana 8.17                                                     | The requests run in the Console of Dev Tools; a data view of each index lists every field and document                                                                              |
| CALM                   | The CALM command line 1.76                                      | `calm validate --strict` passes, and `calm docify` writes a page for each node, relationship and flow                                                                               |
| DBML                   | dbdiagram.io                                                    | `@dbml/core`, its parser, reads every file                                                                                                                                          |
| SQL, MongoDB, DynamoDB | MySQL Workbench and DBeaver, MongoDB Compass, NoSQL Workbench   | These show the database: the tests run the files in it and read back what it holds                                                                                                  |
| Structurizr            | Structurizr                                                     | The parser of `structurizr-dsl`, which Structurizr reads workspaces with                                                                                                            |
| Backstage              | The Backstage catalog                                           | The entity policies of `@backstage/catalog-model`, which the catalog applies to the entities it reads                                                                               |
| GraphQL                | GraphiQL                                                        | graphql-js, which GraphiQL builds the schema with                                                                                                                                   |
| ArchiMate              | Archi, ArchiPulse                                               | Not run: the XML schemas of the exchange format, which Archi imports by. ArchiPulse 0.6 imported the examples by hand, and showed their diagrams, domains, processes and technology |
| SKOS, PROV-O           | Skosmos, RDF tools                                              | Not run: N3.js parses the Turtle                                                                                                                                                    |

[Contributing](../CONTRIBUTING.md#checks) says how to run the viewers.

## Test results

On 2026-12-16, with Node.js 22, Java 21, protoc 33.2, the Java library of Avro 1.12.2, the
Structurizr DSL parser 6.2.4, the ArchiMate schemas, cfn-lint 1.63, PostgreSQL 16, MySQL 8.0,
MongoDB 8.0 with mongosh 2, Elasticsearch 8.17, DynamoDB Local, Chromium, Marquez 0.50, Kibana 8.17
and the CALM command line 1.76 at hand:

| Check                  | Result                          |
| ---------------------- | ------------------------------- |
| `npx vitest run`       | 43 files, 559 tests, all passed |
| `npm run typecheck`    | no errors                       |
| `npm run format:check` | no issues                       |

Without these tools and servers, the tests that need them are skipped;
[Contributing](../CONTRIBUTING.md#checks) says how to get them.

## Remaining limitations

- The gaps of the partial formats above, and so the
  [supported format for each area](#outstanding-a-supported-format-for-each-area), which stays open.
- One version of each format is supported: OpenAPI 3.0, AsyncAPI 2, Protocol Buffers editions and
  proto2, Avro IDL and GraphQL executable documents are not written.
- The matrices of Avro, DBML, SKOS, SQL DDL, MongoDB and Elasticsearch are checked against lists
  of their constructs taken from their specifications, since these formats have no
  machine-readable definition.
- Archi and Skosmos are not run, and the desktop viewers of databases are checked through the
  databases they show.
