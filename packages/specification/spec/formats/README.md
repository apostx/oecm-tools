# Formats

Export targets of the model. A format is officially supported, for a version of it, only when the
requirements of [Conformance](../conformance.md#format-support) are met. The
[coverage report](https://github.com/oecm-org/oecm-tools/blob/main/docs/coverage-report.md) of the
[reference tooling](https://github.com/oecm-org/oecm-tools) sums up the coverage of every format and how it is verified. The export
tests that the pages name are the tests of that tooling.

| Format                            | Identifier      | Knowledge exported                                           | Status                                                                     |
| --------------------------------- | --------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| [Backstage Catalog](backstage.md) | `backstage`     | Domains, systems, components, APIs, resources, groups, users | supported                                                                  |
| [FINOS CALM](calm.md)             | `calm`          | Architecture, deployment, flows                              | partial: no decorators, timelines, evidence, patterns                      |
| [Structurizr](structurizr.md)     | `structurizr`   | Architecture (C4), deployment, flows                         | partial: no custom elements, deployment groups, image views, tool settings |
| [ArchiMate](archimate.md)         | `archimate`     | Domains, teams, architecture, data, deployment, flows, views | partial: no motivation, strategy, application behaviour elements           |
| [BPMN](bpmn.md)                   | `bpmn`          | Business flows                                               | partial: no collaborations, choreographies, process data, loops            |
| [SQL DDL](sql.md)                 | `sql`           | Database structure and rows, for PostgreSQL and MySQL        | partial: no views, generated columns, partitions, routines                 |
| [MongoDB](mongodb.md)             | `mongodb`       | Document collections, their schemas, indexes and documents   | partial: no views, capped collections, limits of values, partial indexes   |
| [DynamoDB](dynamodb.md)           | `dynamodb`      | Key-value tables, their keys, indexes and items              | partial: no capacities, streams, expiry, encryption, vector indexes        |
| [Elasticsearch](elasticsearch.md) | `elasticsearch` | Search indexes, their mappings and documents                 | partial: no settings, analyzers, aliases, parameters of fields             |
| [OpenLineage](openlineage.md)     | `openlineage`   | Data lineage: datasets, derivations, what reads and writes   | partial: no runs, queries, statistics, data quality                        |
| [DBML](dbml.md)                   | `dbml`          | Database structure, architecture files                       | supported                                                                  |
| [JSON Schema](json-schema.md)     | `json-schema`   | Data types                                                   | supported                                                                  |
| [OpenAPI](openapi.md)             | `openapi`       | HTTP APIs                                                    | supported                                                                  |
| [AsyncAPI](asyncapi.md)           | `asyncapi`      | Messaging                                                    | supported                                                                  |
| [Protocol Buffers](protobuf.md)   | `protobuf`      | gRPC services and messages                                   | supported                                                                  |
| [GraphQL](graphql.md)             | `graphql`       | GraphQL schemas                                              | supported                                                                  |
| [Apache Avro](avro.md)            | `avro`          | Data types and protocols                                     | supported                                                                  |
| [Documents](documents.md)         | `documents`     | The documents of the model, as they are                      | supported                                                                  |
| [OECM](oecm.md)                   | `oecm`          | The model as it is, or the members that a query keeps        | supported                                                                  |
| [SKOS](skos.md)                   | `skos`          | Glossaries, topics and terms                                 | supported                                                                  |
| [PROV-O](prov.md)                 | `prov`          | Knowledge about the model: sources, citations, reliability   | partial: no activities, bundles, collections, revisions                    |

Exporters write the knowledge of a model, and [PROV-O](prov.md) the knowledge about it: sources,
citations, alternatives, reliabilities and coverage ([Knowledge](../modules/knowledge.md)), former
identifiers, and the identifier, revision and generator of the model are in no other format. The
[snapshots](../modules/data.md#snapshots) of data stores are in [DBML](dbml.md), a file each, and in
the format of their store: [SQL DDL](sql.md), [MongoDB](mongodb.md), [DynamoDB](dynamodb.md) or
[Elasticsearch](elasticsearch.md).

## Page of a format

Each format gets a page with:

1. the versions it covers and the official validator or parser used by the tests;
2. the **coverage matrix**: one row per construct of the format, naming the shared concept or the
   format block member that holds it. A row of a construct that the exporter does not write starts
   with its reason, one of:
   - **Derived by** a tool, such as an inverse relation that the catalog adds;
   - **Deprecated by** the format, with what takes its place;
   - **Another way of writing** what other rows write, with the same meaning, such as aliases or
     traits;
   - **Outside the document**: a construct of other documents, such as the queries of GraphQL, or
     knowledge that the model holds and other documents carry;
   - **Presentation**: how a tool draws the knowledge, beyond what the views module holds;
   - **Not model data**: such as settings of a tool or rules for other documents;
   - **Not covered yet**: a gap of this version.

   The model holds none of the last three, so each makes the format partial: a supported format
   has a place in the model for every construct. A row is either written or not: a written row
   does not leave out part of its construct. Tests check the matrix against the format's official
   definition, that the expected files of the format's tests have every row that the exporter
   writes, and that the texts of the test models are written;

3. the schema of its **format block**, if the format needs one;
4. how the exporter maps the model, including what it generates (such as default views) and what it
   reports when required data is missing.
