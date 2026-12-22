# AsyncAPI

Identifier: `asyncapi`. Status: **supported**. Every object of AsyncAPI 3.0 has a place in the
model: in the [interfaces, operations, messages, channels, types and security
schemes](../modules/contracts.md) of the contracts module, in the endpoints of
[deployments](../modules/deployment.md), or in the format block of an interface, a channel, an
operation or a message.

- **Version:** AsyncAPI 3.0; documents declare `3.0.0`.
- **Validator:** the export tests parse every document with the AsyncAPI parser
  (`@asyncapi/parser`), which checks it against the schema of the AsyncAPI 3.0 specification and
  applies its rules; check every Schema Object against the JSON Schema draft-07 meta-schema and
  compile it with Ajv 8 (strict about keywords other than those AsyncAPI adds); validate sample
  values that the model accepts and rejects; and read every document back: every server, channel,
  operation, message, security scheme, tag and schema has what the model gives it. Documents with
  Avro payloads are parsed with the Avro schema parser of AsyncAPI (`@asyncapi/avro-schema-parser`)
  too, and each payload is the schema that the [Avro](avro.md) export writes for the message.
  Documents with Protocol Buffers payloads are parsed with the Protocol Buffers schema parser of
  AsyncAPI (`@asyncapi/protobuf-schema-parser`) too.
- **Viewer:** with `OECM_BROWSER=1`, the export tests render every document with the AsyncAPI React
  component, the viewer of AsyncAPI Studio, and check that it shows every server, operation,
  message and schema without an error.
- **Output:** one document for each [interface](../modules/architecture.md) that has message
  exchanges, `<namespace>/<local identifier>.asyncapi.yaml`, or `<local identifier>.asyncapi.yaml`
  in the root namespace.

## Coverage matrix

The block is the `asyncapi` [format block](#format-block). Objects that the model has no member
for, such as the `servers` of a channel or the `protocolVersion` of a server, are written with
`add` of the interface's block.

### AsyncAPI Object

| AsyncAPI             | Model                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| `asyncapi`           | Always `3.0.0`.                                                                                   |
| `id`                 | `id` of the interface's block.                                                                    |
| `info`               | The interface: see [Info](#info-contact-and-license).                                             |
| `servers`            | The endpoints of deployments that reach the interface: see [Server](#server-and-server-variable). |
| `defaultContentType` | `defaultContentType` of the interface's block.                                                    |
| `channels`           | The channels of the interface's message exchanges and of their replies, by key.                   |
| `operations`         | The message exchanges of the interface, by contract name.                                         |
| `components`         | See [Components](#components).                                                                    |
| Extensions           | [Extensions](../core.md#extensions) of the interface.                                             |

### Info, Contact and License

| AsyncAPI                               | Model                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| Info `title`                           | `name` of the interface; its local identifier without one.                     |
| Info `version`, `termsOfService`       | The members of the interface with these names.                                 |
| Info `description`                     | `summary` and `description` of the interface, with an empty line between them. |
| Info `contact`: `name`, `url`, `email` | `contact` of the interface.                                                    |
| Info `license`: `name`, `url`          | `license` of the interface.                                                    |
| Info `tags`                            | `tags` of the interface: see [Tag](#tag-and-external-documentation).           |
| Info `externalDocs`                    | The first of the interface's `links`.                                          |
| Extensions of Contact and License      | Extensions of `contact` and `license`.                                         |
| Extensions of Info                     | `add` of the block, at `/info`.                                                |

### Server and Server Variable

| AsyncAPI                                                                                                         | Model                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| The key of a server                                                                                              | The local identifier of the endpoint's deployment, numbered for its other endpoints, such as `shop-production-2`.                           |
| `host`                                                                                                           | The host and port of the endpoint's `url`, such as `broker.example.com:9092` of `kafka://broker.example.com:9092`: see [Servers](#servers). |
| `protocol`                                                                                                       | The scheme of the URL, in lower case; `protocol` of the interface for a URL without one.                                                    |
| `pathname`                                                                                                       | The path of the URL.                                                                                                                        |
| `title`                                                                                                          | The name of the deployment's environment.                                                                                                   |
| `variables`: `enum`, `default`, `description`                                                                    | `variables` of the endpoint.                                                                                                                |
| Variable `examples`; `protocolVersion`, `description`, `summary`, `security`, `tags`, `externalDocs`, `bindings` | `add` of the block, at the server, such as `/servers/shop-production`.                                                                      |
| Extensions                                                                                                       | Extensions of the endpoint and of its variables.                                                                                            |

### Channel and Parameter

| AsyncAPI                                                           | Model                                                                                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| The key of a channel                                               | Its local identifier; its namespace and local identifier, such as `admin.item-events`, where two have the same local identifier. |
| `address`                                                          | `address` of the channel.                                                                                                        |
| `messages`                                                         | `messages` of the channel, each a reference to the message in `components`, by the message's key.                                |
| `title`, `summary`, `description`                                  | Of the channel.                                                                                                                  |
| `servers`                                                          | `add` of the block: without it, a channel is on every server of the document.                                                    |
| `parameters`                                                       | `parameters` of the channel, by name.                                                                                            |
| Parameter `enum`, `default`, `description`, `examples`, `location` | Of the parameter.                                                                                                                |
| `tags`                                                             | `tags` of the channel.                                                                                                           |
| `externalDocs`                                                     | The first of its `links`.                                                                                                        |
| `bindings`                                                         | `bindings` of the channel's block.                                                                                               |
| Extensions                                                         | Extensions of the channel and of its parameters.                                                                                 |

### Operation, Reply and Reply Address

| AsyncAPI                                   | Model                                                                                                                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The key of an operation                    | Its [contract name](../modules/contracts.md#contract-names).                                                                                                            |
| `action`                                   | `action` of the operation; `receive` when it is left out.                                                                                                               |
| `channel`                                  | A reference to the operation's `channel`.                                                                                                                               |
| `title`, `summary`, `description`          | Of the operation.                                                                                                                                                       |
| `security`                                 | `security` of the operation; without it, of the interface: see [Security](#security).                                                                                   |
| `tags`                                     | `tags` of the operation.                                                                                                                                                |
| `externalDocs`                             | The first of its `links`.                                                                                                                                               |
| `bindings`                                 | `bindings` of the operation's block.                                                                                                                                    |
| `messages`                                 | `messages` of the operation, each a reference to the message in its channel, such as `#/channels/item-events/messages/ItemCreated`; without them, all of the channel's. |
| `reply`                                    | `reply` of the operation.                                                                                                                                               |
| Reply `address`: `description`, `location` | `address` of the reply.                                                                                                                                                 |
| Reply `channel`                            | A reference to the reply's `channel`.                                                                                                                                   |
| Reply `messages`                           | `messages` of the reply, each a reference to the message in the reply's channel.                                                                                        |
| `traits`                                   | Another way of writing: operations have all their members in place.                                                                                                     |
| Extensions                                 | Extensions of the operation, of its reply and of the reply's address.                                                                                                   |

### Message, Correlation ID and Message Example

| AsyncAPI                                            | Model                                                                                                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The key of a message                                | Its contract name; where two messages of the document have the same name, their packages and names, such as `admin.ItemCreated`: see [Documents](#documents).             |
| `headers`, `payload`                                | `headers` and `payload` of the message: see [Schemas](#schemas); the payload of an Avro message is an Avro schema: see [Avro payloads](#avro-payloads).                   |
| `correlationId`: `description`, `location`          | `correlationId` of the message.                                                                                                                                           |
| `contentType`                                       | `contentType` of the message.                                                                                                                                             |
| `name`                                              | The contract name of the message.                                                                                                                                         |
| `title`, `summary`, `description`                   | Of the message.                                                                                                                                                           |
| `tags`                                              | `tags` of the message.                                                                                                                                                    |
| `externalDocs`                                      | The first of its `links`.                                                                                                                                                 |
| `bindings`                                          | `bindings` of the message's block. In the document of an interface whose `protocol` is `kafka` or `kafka-secure`, the Kafka binding has the message's `key` as its `key`. |
| `examples`: `headers`, `payload`, `name`, `summary` | `examples` of the message.                                                                                                                                                |
| `traits`                                            | Another way of writing: messages have all their members in place.                                                                                                         |
| Extensions                                          | Extensions of the message and of its correlation ID.                                                                                                                      |

### Components

| AsyncAPI                                                                                                                                                                                                                                             | Model                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemas`                                                                                                                                                                                                                                            | The named types that the document's messages refer to, and those that `types` of the interface's block adds, directly or through other types, by [key](#documents).                                |
| `messages`                                                                                                                                                                                                                                           | The messages of the document's channels, by key.                                                                                                                                                   |
| `securitySchemes`                                                                                                                                                                                                                                    | The security schemes that the document's requirements use, by key: the local identifier, or the namespace and the local identifier, such as `admin.key`, where two have the same local identifier. |
| `tags`                                                                                                                                                                                                                                               | `tagDefinitions` of the interface, by name.                                                                                                                                                        |
| `servers`, `channels`, `operations`, `serverVariables`, `parameters`, `correlationIds`, `replies`, `replyAddresses`, `externalDocs`, `operationTraits`, `messageTraits`, `serverBindings`, `channelBindings`, `operationBindings`, `messageBindings` | Written in place, where the model has them; `add` of the block, at `/components`, for more.                                                                                                        |
| Reference Object (`$ref`)                                                                                                                                                                                                                            | Of channels, messages, security schemes, tags and schemas: to their keys in the document.                                                                                                          |

### Security Scheme and OAuth Flows

| AsyncAPI                                                                                                                                         | Model                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`                                                                                                                                           | `kind` of the [security scheme](../modules/contracts.md#security-schemes): `api-key` as `httpApiKey`, or as `apiKey` when `in` is `user` or `password`; `http`; `mutual-tls` as `X509`; `oauth2`; `openid-connect` as `openIdConnect`; `user-password` as `userPassword`; `symmetric-encryption` as `symmetricEncryption`; `asymmetric-encryption` as `asymmetricEncryption`; `plain`; `scram-sha256` as `scramSha256`; `scram-sha512` as `scramSha512`; `gssapi`. |
| `description`                                                                                                                                    | `summary` and `description`, with an empty line between them.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `name`, `in`                                                                                                                                     | `parameter` and `in` of an API key; one sent as a user or password has `in` alone.                                                                                                                                                                                                                                                                                                                                                                                 |
| `scheme`, `bearerFormat`                                                                                                                         | Of `http`; `bearerFormat` with the scheme `bearer`.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `flows`: `implicit`, `password`, `clientCredentials`, `authorizationCode`; their `authorizationUrl`, `tokenUrl`, `refreshUrl`, `availableScopes` | `flows`, each with `authorizationUrl`, `tokenUrl`, `refreshUrl`, and its `scopes` as `availableScopes`.                                                                                                                                                                                                                                                                                                                                                            |
| `openIdConnectUrl`                                                                                                                               | Of `openid-connect`.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `scopes`                                                                                                                                         | The `scopes` of a [requirement](#security) of `oauth2` or `openid-connect`.                                                                                                                                                                                                                                                                                                                                                                                        |
| Extensions                                                                                                                                       | Extensions of the scheme and of each flow.                                                                                                                                                                                                                                                                                                                                                                                                                         |

### Tag and External Documentation

| AsyncAPI                                                       | Model                                                                                                                                          |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Tag `name`, `description`                                      | Of a tag definition of the interface.                                                                                                          |
| Tag `externalDocs`                                             | The first of its `links`.                                                                                                                      |
| The tags of the document, a channel, an operation or a message | A reference to the tag's definition in `components`, such as `#/components/tags/shop`; a Tag Object with the name alone for a tag without one. |
| External Documentation `url`, `description`                    | `url` and `title` of a [link](../core.md#links).                                                                                               |
| Extensions                                                     | Extensions of the tag definition and of the link.                                                                                              |

### Schema

| AsyncAPI                                                           | Model                                                                                                                                                |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema Object                                                      | A type expression, as for [JSON Schema](json-schema.md), with the `json-schema` block, in draft-07: see [Schemas](#schemas).                         |
| `deprecated`                                                       | As for JSON Schema.                                                                                                                                  |
| `externalDocs`                                                     | The first of the `links` of a type or an expression.                                                                                                 |
| `discriminator`                                                    | `add` of the block, at the schema of the type that others extend, such as `/components/schemas/Item`.                                                |
| Multi Format Schema Object (`schemaFormat`, `schema`)              | The payload of an Avro or Protocol Buffers message: see [Avro payloads](#avro-payloads) and [Protocol Buffers payloads](#protocol-buffers-payloads). |
| Other schema formats, such as JSON Schema, RAML or OpenAPI schemas | Another way of writing the same type expressions, which are written as AsyncAPI schemas.                                                             |

## Format block

Schema: [`formats/asyncapi.schema.json`](../../schemas/1.1/formats/asyncapi.schema.json). Interfaces
have `id`, `defaultContentType`, `types` and `add`; channels, operations and messages have
`bindings`.

| Member               | Type                          | Description                                                                                                                                                                                       |
| -------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | URI                           | Of an interface: the `id` of its document.                                                                                                                                                        |
| `types`              | list of references            | Of an interface: types that its document has besides those that its messages refer to.                                                                                                            |
| `defaultContentType` | string                        | Of an interface: the `defaultContentType` of its document.                                                                                                                                        |
| `add`                | map of JSON Pointer to object | Of an interface: members to add to objects of its document, by the JSON Pointer of the object, such as `/servers/shop-production` for a server. A member that the object has already is left out. |
| `bindings`           | map of protocol to object     | Of a channel, an operation or a message: its bindings, by protocol, such as `kafka`, as the [AsyncAPI bindings](https://github.com/asyncapi/bindings) define them. They are written as they are.  |

## Export

### Documents

An interface has a document when it has a message exchange: an operation with a `channel`. The
document's channels are those of its message exchanges and of their replies; its messages, those of
the channels; its schemas, the named types that the messages refer to. The key of a message or a
type in `components` is its contract name; where two of the document have the same name, its package
and name: the package of a type, such as `acme.billing.v1.Money`, or the namespace of a type without
one and of a message, such as `admin.ItemCreated`. AsyncAPI allows only letters, digits, `.`, `-`
and `_` in these keys, and only letters, digits, `-` and `_` in the keys of servers, the names of
parameters, and the names of extensions after `x-`: other characters are written as `_`, numbered
where two keys would be the same, also in the names in braces of the address; extensions with other
names are left out. Members are written in the order of the AsyncAPI Specification, then extensions,
then the members that `add` gives; channels, operations and components are sorted by key, and tags
are in the order of the tag definitions.

### Servers

The URL of an endpoint gives the protocol, host and path of a server:
`kafka-secure://{region}.broker.example.com:9093/cluster` has the protocol `kafka-secure`, the host
`{region}.broker.example.com:9093` and the path `/cluster`. A URL without a scheme, such as
`{host}:9092`, is a host, with the `protocol` of the interface. The query, the fragment and the
user information of a URL have no place in a server. Endpoints that give the same server are
written once.

### Security

AsyncAPI has the security of an operation as a list of schemes, any one of which is enough: an
alternative of the model is written when it has one scheme, as a reference to the scheme. Scopes
go in a copy of the scheme with `scopes`, as a reference cannot have them; AsyncAPI has scopes of
`oauth2` and `openid-connect` only.

### Schemas

The schemas of AsyncAPI are JSON Schema draft-07, with `deprecated` and `externalDocs`. Type
expressions are written as for [JSON Schema](json-schema.md), with these differences:

- a `$ref` with other keywords goes first in `allOf`, as draft-07 ignores the other keywords of a
  schema with `$ref`: a field `{ type: money, description: … }` is
  `{ description: …, allOf: [{ $ref: … }] }`;
- a tuple has its items in `items`, and those after them, of `rest`, in `additionalItems`;
- an object that extends others and has `additionalFields` has the fields of the types it extends,
  as `additionalProperties` of draft-07 does not see the properties in `allOf`;
- `dependentRequired` and `dependentSchemas` of the block are written as `dependencies`; a
  property that both have is a schema with `required` and the dependent schema in `allOf`;
- the block's keywords that draft-07 lacks are left out: `anchor`, `dynamicAnchor`, `dynamicRef`,
  `minContains`, `maxContains`, `unevaluatedItems`, `unevaluatedProperties` and `contentSchema`;
- a union with a `discriminator` is a `oneOf` whose variants have their values of that field, as in
  JSON Schema. The `discriminator` of AsyncAPI, which names a field of a type that others extend,
  is not written.

### Avro payloads

A message is an Avro message when its `contentType`, or else the `defaultContentType` of the
interface's block, is `avro/binary`, `application/avro`, or `application/vnd.apache.avro` with any
suffix or parameters. Its payload is a Multi Format Schema Object: `schemaFormat`
`application/vnd.apache.avro;version=1.9.0`, and as `schema` the file that the [Avro](avro.md)
export writes for the payload, with the definitions it needs in place. The exporter also reports
what the Avro export reports about the message and the types it refers to. The headers stay
AsyncAPI schemas, as AsyncAPI needs, and so does the key in the Kafka binding, which takes no other
schema format. Types that only Avro payloads refer to are not in `components`.

### Protocol Buffers payloads

A message is a Protocol Buffers message when its `contentType`, or else the `defaultContentType` of
the interface's block, is `application/protobuf`, `application/x-protobuf` or
`application/vnd.google.protobuf`, with any parameters. Its payload is a Multi Format Schema
Object: `schemaFormat` `application/vnd.google.protobuf;version=3`, and as `schema` a Protocol
Buffers file with the message that the [Protocol Buffers](protobuf.md) export writes for the
payload, written as that export writes it, and the definitions it uses. The parser of AsyncAPI reads
one file without imports but those of well-known types, and takes as the payload the message that
no other message uses, so:

- the file has only the payload's message, marked `// @RootNode`, and the definitions that it uses,
  directly or through others, with the package and the options of the file that the export writes,
  but no services, extensions or custom options;
- when the message is nested, or uses definitions of another package, types that are not
  well-known, or custom options, the payload is written as an AsyncAPI schema instead, with a
  warning (`export-changed`).

The exporter also reports what the Protocol Buffers export reports about the message and the types
it refers to. Types that only Protocol Buffers payloads refer to are not in `components`.

### Diagnostics

The exporter reports:

- `export-missing-member` for an interface without `version`, which Info needs; a server without a
  protocol: an endpoint whose URL has no scheme, of an interface without `protocol`; and a
  security scheme without what its type needs: `parameter` and `in` of an API key, `scheme` of
  `http`, `flows` of `oauth2`, `openIdConnectUrl` of `openid-connect`. The document is written
  without them.
- `export-changed` for keys of components and names of parameters with characters that AsyncAPI does
  not allow, which are written with `_`.
- `export-left-out` for names of extensions that AsyncAPI does not allow; a `location` that is not a
  runtime expression into a header or the payload of a message, such as `$message.header#/id`: the
  location of a parameter is left out, and so are a correlation ID and the address of a reply with
  one; the query, fragment or user information of an endpoint's URL, and a scheme with variables,
  such as `{scheme}://broker.example.com`; the `identifier` of a license; `deprecated` and
  `examples` of operations, and `deprecated` of messages; the `key` and extensions of message
  examples, and examples with neither headers nor a payload; the `key` of a message in the document
  of an interface whose protocol is not Kafka, or when the message's block has a Kafka binding with
  a key; the scopes of a scheme other than `oauth2` and `openid-connect`; extensions of `flows`; a
  `bearerFormat` of another scheme than `bearer`; alternatives of security requirements with no
  scheme or several; the address of a reply whose channel has an address, and the messages of a
  reply without a channel; the keywords of the JSON Schema block that draft-07 lacks; and an `add`
  member that its object has already, or a pointer that names no object.
- `export-ignored-member` for members of the block that an entity does not have, such as
  `bindings` of an interface.

### Not in the files

AsyncAPI has no place for these, so the exporter leaves them out: of interfaces, `provider`,
`owner`, `lifecycle`, `package`, `aliases` and `properties`, and `protocol` other than in servers;
of channels, operations and messages, `owner`, `lifecycle`, `aliases` and `properties`, and the
`name` of channels; the links after the first; the reason that a `deprecated` string gives; the
`name` of security schemes and the extensions of security requirements; the names of deployments,
and the endpoints of other interfaces. Requests, which have no channel, are written by the other
exporters, such as OpenAPI; so are the types that no message of a document refers to and `types`
does not add, which the JSON Schema exporter writes.
