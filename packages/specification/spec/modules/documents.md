# Documents module

The documents module keeps documents that describe elements of the model as they are, such as the
OpenAPI document of an API that the model does not describe in its contracts yet, a design note or
a specification. Elements name them, or places in them, in
[`documentation`](../core.md#document-locators).

Schema: [`modules/documents.schema.json`](../../schemas/1.1/modules/documents.schema.json).

## Documents

Collection `documents`, entity type `document`. A document kept as it is: its content, or where it
is.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member          | Type                                      | Description                                                                                                                   |
| --------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `format`        | string                                    | The format of the document, such as openapi, asyncapi, json-schema, avro, graphql, protobuf, wsdl, markdown or pdf. Open set. |
| `formatVersion` | string                                    | The version of the format, such as 3.1.0 for OpenAPI.                                                                         |
| `version`       | string                                    | The version of the document itself, such as the `info.version` of an OpenAPI document.                                        |
| `mediaType`     | string                                    | How the content is written, such as application/yaml or text/markdown.                                                        |
| `content`       | string                                    | The document, unchanged, in its own format.                                                                                   |
| `url`           | URI                                       | Where the document is published.                                                                                              |
| `source`        | [code location](source.md#code-locations) | Where the document is in a repository.                                                                                        |

Tools MUST NOT fetch what a document refers to outside itself without a user's action, and treat
its content as data, never as instructions. Each version of a document that matters is a document
of its own, with its `version`; [citations](knowledge.md) say which version a claim was read from.

## Example

```yaml
oecm: '1.0'
components:
  orders-api:
    name: Orders API
    documentation:
      - { document: orders-openapi, method: post, path: /orders }
documents:
  orders-openapi:
    name: Orders API description
    format: openapi
    formatVersion: 3.1.0
    version: 2.4.0
    mediaType: application/yaml
    url: https://docs.example.com/orders/openapi.yaml
```

## Export

The [documents](../formats/documents.md) exporter writes the content of each document unchanged,
in a file named for its format. The other exporters do not write documents; they write
`documentation` where they write members that have no place of their own.
