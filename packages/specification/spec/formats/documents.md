# Documents

Identifier: `documents`. Status: **supported**. The exporter writes the `content` of each
[document](../modules/documents.md) of the model, unchanged, in a file of its own whose name says
its format. The viewers of each format open the files as they are, such as Swagger UI for OpenAPI
documents, AsyncAPI Studio for AsyncAPI documents and GraphiQL for GraphQL schemas. The other
members of documents, such as their names and versions, are in [ArchiMate](archimate.md).

- **Version:** the format and version of each document, which the exporter does not change.
- **Parser:** the export tests check that each file holds the content of its document exactly,
  and read the files of the fixtures with the parser of their format: OpenAPI with
  `@seriousme/openapi-schema-validator`, AsyncAPI with the AsyncAPI parser, JSON Schema with Ajv,
  Avro schemas and protocols with avro-js, and GraphQL with graphql-js.
- **Output:** one file for each document with `content`, at the local identifier of the document,
  in a directory of its namespace, followed by the ending below, such as
  `billing/invoices.openapi.json`. A model without contents of documents has no files.

## Coverage matrix

The content is JSON when the `mediaType` of the document says so, or, without a media type, when
it starts with `{` or `[`.

| Document                                  | Model                                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| A file                                    | A document with `content`, unchanged.                                                                                     |
| `.openapi.yaml`, `.openapi.json`          | A document of `format` `openapi`, in YAML or in JSON.                                                                     |
| `.asyncapi.yaml`, `.asyncapi.json`        | A document of `format` `asyncapi`.                                                                                        |
| `.schema.json`, `.schema.yaml`            | A document of `format` `json-schema`.                                                                                     |
| `.avsc`, `.avpr`, `.avdl`                 | A document of `format` `avro`: a schema in JSON, a protocol in JSON, which has `protocol`, or Avro IDL.                   |
| `.graphql`, `.graphql.json`               | A document of `format` `graphql`: a schema, or the result of an introspection query in JSON.                              |
| `.proto`                                  | A document of `format` `protobuf`.                                                                                        |
| `.wsdl`                                   | A document of `format` `wsdl`.                                                                                            |
| `.md`                                     | A document of `format` `markdown`, or of another format with the media type `text/markdown`.                              |
| `.json`, `.yaml`, `.xml`, `.html`, `.csv` | A document of another format, by its `mediaType`: JSON, YAML, XML, HTML or CSV, with or without a suffix such as `+json`. |
| `.txt`                                    | A document of another format and media type, or of none.                                                                  |
| Documents without `content`               | Outside the document: the document is where its `url` or `source` says.                                                   |

## Diagnostics

The exporter reports nothing: it writes every content as it is.
