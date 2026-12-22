# Contracts module

The contracts module describes what interfaces exchange: data types, the operations of an
interface, the messages it sends and receives and the channels they travel on. It describes them
once, independent of protocol; **bindings** say how a protocol carries an operation. JSON Schema,
OpenAPI, AsyncAPI, Protocol Buffers, GraphQL SDL and Avro are generated from it
([ADR 0003](../../docs/adr/0003-one-contract-model.md)).

Schema: [`modules/contracts.schema.json`](../../schemas/1.1/modules/contracts.schema.json).

| Collection        | Entity type       | Description                                                                |
| ----------------- | ----------------- | -------------------------------------------------------------------------- |
| `types`           | `type`            | Named data types, such as an order or a money amount.                      |
| `operations`      | `operation`       | What an interface does: requests it serves, messages it sends or receives. |
| `messages`        | `message`         | Messages that travel on channels, such as events and commands.             |
| `channels`        | `channel`         | Where messages travel, such as a topic or a queue.                         |
| `securitySchemes` | `security-scheme` | How clients authenticate, such as an API key or OAuth 2.0.                 |

The module also adds members to [interfaces](#interfaces).

## Contract names

Contract formats name things with identifiers. The name of a type, message or operation is its
`name`; without it, exporters derive one from the local identifier: for types and messages each
group of letters and digits between the separators `-`, `_` and `.` starts with a capital letter
and the separators are dropped (`order-item` becomes `OrderItem`); for operations the first group
stays lowercase (`get-order` becomes `getOrder`). The names of fields, variants and enum values are
given in the model. Exporters do not change names otherwise, except where a format page says so.

## Types

Collection `types`, entity type `type`. A named data type: its value is described by the
[type expression](#type-expressions) whose members the entity has.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), the members of a
[type expression](#type-expressions), and:

| Member    | Type      | Description                                                                                                                                                                                       |
| --------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain`  | reference | The business domain the type belongs to. (`domain`)                                                                                                                                               |
| `package` | string    | The dotted name that qualifies the type's name in formats that have one, such as a protobuf package or an Avro namespace: `acme.orders.v1`. Without it, the entity's namespace is, if it has one. |

The `name` of a type is its [contract name](#contract-names).

## Type expressions

A type expression describes a value. It has at most one **kind** member; an expression without one
allows any value.

| Kind     | Type                                | The value is                                                                                                      |
| -------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `type`   | reference                           | a value of the named type. (`type`)                                                                               |
| `scalar` | string                              | a [scalar](#scalars) value, such as `string` or `date-time`.                                                      |
| `list`   | type expression                     | a list whose items the expression describes.                                                                      |
| `map`    | type expression                     | a map whose values the expression describes; `keys` describes the keys.                                           |
| `fields` | list of [fields](#fields)           | an object (a record) with these fields, in this order. The list MAY be empty.                                     |
| `union`  | list of [variants](#variants)       | a value of exactly one of the variants. At least one.                                                             |
| `enum`   | list of [enum values](#enum-values) | one of the listed values. At least one.                                                                           |
| `const`  | any                                 | exactly this JSON value.                                                                                          |
| `tuple`  | list of type expressions            | a list whose first items the expressions describe, in order; `rest` describes the items after them. At least one. |

Members of every type expression:

| Member                               | Type                              | Description                                                                                                    |
| ------------------------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `title`                              | string                            | A name in English, such as the title of a JSON Schema ([Names and languages](../core.md#names-and-languages)). |
| `language`                           | language tag                      | The language of the names in the expression, such as those of its fields.                                      |
| `environments`, `exceptEnvironments` | lists of references               | Where the value is present ([Presence in environments](../core.md#presence-in-environments)).                  |
| `description`                        | Markdown text                     | What the value means.                                                                                          |
| `nullable`                           | boolean                           | Whether the value may also be null.                                                                            |
| `default`                            | any                               | The value assumed when the value is absent. It SHOULD be a value of the expression.                            |
| `examples`                           | list                              | Example values. They SHOULD be values of the expression.                                                       |
| `deprecated`                         | boolean or string                 | Whether the value is being phased out; a string gives the reason or what to use instead.                       |
| `links`                              | list of [links](../core.md#links) | Where to read more.                                                                                            |
| `formats`                            | format blocks                     | Data that only one export format needs, for the formats with a block for type expressions.                     |
| `x-*`                                | any                               | [Extensions](../core.md#extensions).                                                                           |

Constraints narrow the values of a kind; each applies only to the kinds listed:

| Member                                 | Type                       | Applies to        | Description                                                                                                                                          |
| -------------------------------------- | -------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `minLength`, `maxLength`               | integer ≥ 0                | `string`, `bytes` | The least and greatest length: characters of a string, bytes of binary data.                                                                         |
| `pattern`                              | string                     | `string`          | A regular expression (ECMA-262) that the string matches.                                                                                             |
| `format`                               | string                     | `string`          | What the string holds, as a JSON Schema format name, such as `email`, `uri` or `hostname`.                                                           |
| `minimum`, `maximum`                   | number                     | numeric scalars   | The least and greatest value.                                                                                                                        |
| `exclusiveMinimum`, `exclusiveMaximum` | number                     | numeric scalars   | Values the number must be greater or less than.                                                                                                      |
| `multipleOf`                           | number > 0                 | numeric scalars   | The number is a multiple of this.                                                                                                                    |
| `precision`, `scale`                   | integer                    | `decimal`         | The number of significant digits, and of digits after the decimal point.                                                                             |
| `minItems`, `maxItems`                 | integer ≥ 0                | `list`, `tuple`   | The least and greatest number of items.                                                                                                              |
| `uniqueItems`                          | boolean                    | `list`, `tuple`   | Whether every item differs from the others.                                                                                                          |
| `rest`                                 | boolean or type expression | `tuple`           | The items after the tuple's: `true` allows any, an expression describes them. Without it, there are none.                                            |
| `keys`                                 | type expression            | `map`             | The keys. Without it, keys are strings.                                                                                                              |
| `extends`                              | list of references         | `fields`          | Types whose fields this object has too, before its own. They are object types. (`type`)                                                              |
| `additionalFields`                     | boolean or type expression | `fields`          | Whether the object may have fields it does not list: `false` forbids them, an expression describes their values. Without it, the model does not say. |
| `discriminator`                        | string                     | `union`           | The field whose value tells the variants apart. Each variant is an object with this field.                                                           |

The numeric scalars are `integer`, `int8` to `int64`, `uint8` to `uint64`, `number`, `float32`,
`float64` and `decimal`.

### Scalars

| Scalar                                | Values                                     | JSON form      |
| ------------------------------------- | ------------------------------------------ | -------------- |
| `boolean`                             | true or false                              | boolean        |
| `string`                              | Unicode text                               | string         |
| `bytes`                               | binary data                                | string, base64 |
| `integer`                             | an integer of any size                     | number         |
| `int8`, `int16`, `int32`, `int64`     | signed integers of 8, 16, 32 and 64 bits   | number         |
| `uint8`, `uint16`, `uint32`, `uint64` | unsigned integers of 8, 16, 32 and 64 bits | number         |
| `number`                              | any number                                 | number         |
| `float32`, `float64`                  | IEEE 754 binary floating-point numbers     | number         |
| `decimal`                             | an exact decimal number                    | string         |
| `date`                                | a calendar date, as RFC 3339 `full-date`   | string         |
| `time`                                | a time of day, as RFC 3339 `full-time`     | string         |
| `date-time`                           | an instant, as RFC 3339 `date-time`        | string         |
| `duration`                            | a length of time, as an ISO 8601 duration  | string         |
| `uuid`                                | a UUID (RFC 9562)                          | string         |
| `null`                                | only null                                  | null           |

The JSON form is how JSON-based formats write the value; other formats use their own types, as
their pages say.

### Fields

A field is a type expression with these members too:

| Member      | Type    | Description                                                  |
| ----------- | ------- | ------------------------------------------------------------ |
| `name`      | string  | REQUIRED. The field's name.                                  |
| `required`  | boolean | Whether the field is always present.                         |
| `readOnly`  | boolean | Whether the field is only sent by the provider, never to it. |
| `writeOnly` | boolean | Whether the field is only sent to the provider, never back.  |

A field's `description`, `default` and `deprecated` are those of the field. An object that
`extends` other types has their fields, recursively, before its own.

### Variants

A variant of a union is a type expression with a `name` too: the name of the alternative, such as
the field name of a protobuf `oneof`; with a `discriminator`, it is also the value of the
discriminator field that selects the variant. Without a `name`, a variant that names a type uses
the type's name.

### Enum values

| Member        | Type              | Description                                                           |
| ------------- | ----------------- | --------------------------------------------------------------------- |
| `name`        | string            | REQUIRED. The symbol, as protobuf, GraphQL and Avro write it.         |
| `value`       | any               | The value in JSON-based formats. Without it, the value is the `name`. |
| `description` | Markdown text     |                                                                       |
| `deprecated`  | boolean or string | As for type expressions.                                              |
| `formats`     | format blocks     | Data that only one export format needs.                               |
| `x-*`         | any               | [Extensions](../core.md#extensions).                                  |

## Operations

Collection `operations`, entity type `operation`. Something an interface does: a request it serves,
a stream it opens, a callback it makes, a message it sends or receives. The `name` of an operation
is its [contract name](#contract-names).

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member       | Type                                              | Description                                                                                                                                                                                                 |
| ------------ | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface`  | reference                                         | REQUIRED. The interface the operation belongs to. (`interface`) Containment.                                                                                                                                |
| `title`      | string                                            | A name in English, as for every entity.                                                                                                                                                                     |
| `deprecated` | boolean or string                                 | As for type expressions.                                                                                                                                                                                    |
| `action`     | `receive` or `send`                               | `receive` (assumed when left out): the interface's provider handles it, as when it serves a request or consumes a message. `send`: the provider does it, as when it calls a webhook or publishes a message. |
| `input`      | type expression                                   | What the operation takes: an object whose fields are its parameters.                                                                                                                                        |
| `output`     | type expression                                   | What the operation gives back when it succeeds.                                                                                                                                                             |
| `errors`     | list of errors                                    | How it fails: each is a type expression of the error's content, with a `name` (REQUIRED).                                                                                                                   |
| `streaming`  | `input`, `output` or `both`                       | Which side is a stream of values rather than one.                                                                                                                                                           |
| `channel`    | reference                                         | The channel the messages travel on. (`channel`)                                                                                                                                                             |
| `messages`   | list of references                                | The messages of the channel that the operation sends or receives; without it, all of them. (`message`)                                                                                                      |
| `reply`      | [reply](#replies)                                 | The reply to a message.                                                                                                                                                                                     |
| `security`   | [security requirements](#security-requirements)   | How clients authenticate for this operation, instead of the interface's requirements.                                                                                                                       |
| `examples`   | list of [operation examples](#operation-examples) | Example calls.                                                                                                                                                                                              |
| `bindings`   | [bindings](#bindings)                             | How protocols carry the operation.                                                                                                                                                                          |

An operation is a **request** (with `input`, `output`, `errors`, `streaming` and `bindings`) or a
**message exchange** on a channel (with `channel`, `messages` and `reply`); it does not have members
of both.

### Replies

| Member     | Type               | Description                                                                                                                                      |
| ---------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `channel`  | reference          | The channel the reply travels on. (`channel`)                                                                                                    |
| `address`  | object             | Where the reply goes when the request says so: `location`, REQUIRED, a runtime expression such as `$message.header#/replyTo`, and `description`. |
| `messages` | list of references | The messages of the reply. (`message`)                                                                                                           |

### Operation examples

| Member        | Type          | Description                                         |
| ------------- | ------------- | --------------------------------------------------- |
| `name`        | string        | REQUIRED. A key for the example.                    |
| `summary`     | string        | One sentence.                                       |
| `description` | Markdown text |                                                     |
| `input`       | any           | The input.                                          |
| `output`      | any           | The output; with `error`, the content of the error. |
| `error`       | string        | The name of the error the example fails with.       |

## Bindings

The `bindings` member of a request maps protocols to how they carry it. A protocol carries the
operation only if the binding is there.

| Member    | Type                        | Description                                                             |
| --------- | --------------------------- | ----------------------------------------------------------------------- |
| `http`    | [HTTP binding](#http)       | An HTTP request, such as in an OpenAPI document.                        |
| `grpc`    | object                      | A gRPC method. It has no members other than extensions.                 |
| `graphql` | [GraphQL binding](#graphql) | A field of a GraphQL type.                                              |
| `avro`    | object                      | A message of an Avro protocol. It has no members other than extensions. |

Message exchanges have no bindings: the channel and the interface's `protocol` say how they travel.

### HTTP

| Member       | Type              | Description                                                                                                                                                                                |
| ------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `method`     | string            | REQUIRED. `get`, `put`, `post`, `delete`, `options`, `head`, `patch` or `trace`.                                                                                                           |
| `path`       | string            | Of a received request, REQUIRED: the path template relative to the server, such as `/orders/{id}`. Of a callback: its URL as a runtime expression, such as `{$request.body#/callbackUrl}`. |
| `callback`   | reference         | The request whose callback this sent request is; a sent request without it is a webhook. (`operation`)                                                                                     |
| `parameters` | map of parameters | Input fields carried outside the body, by field name.                                                                                                                                      |
| `body`       | string            | The input field that is the whole body. Without it, the input fields that are not parameters form the body.                                                                                |
| `mediaTypes` | list of strings   | The media types of the request body, such as `application/json`, which is assumed without it.                                                                                              |
| `encoding`   | map of encodings  | How fields of a `multipart` or `application/x-www-form-urlencoded` body are encoded, by field name: `contentType`, `style`, `explode`, `allowReserved`.                                    |
| `responses`  | list of responses | The responses. Without it, the output is sent with status 200, or 204 when there is no output.                                                                                             |

Every name in braces in the path names an input field, which is a path parameter. A parameter:

| Member            | Type    | Description                                                                                                          |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `in`              | string  | REQUIRED. `path`, `query`, `header` or `cookie`.                                                                     |
| `name`            | string  | The name on the wire, such as `If-Match`, when it differs from the field's.                                          |
| `style`           | string  | How the value is serialized: `matrix`, `label`, `simple`, `form`, `spaceDelimited`, `pipeDelimited` or `deepObject`. |
| `explode`         | boolean | Whether lists and objects are written as separate parameters.                                                        |
| `allowReserved`   | boolean | Whether reserved characters stay unencoded.                                                                          |
| `allowEmptyValue` | boolean | Whether a query parameter may be sent empty.                                                                         |
| `mediaType`       | string  | The media type of the value, for a parameter sent as a document.                                                     |

A response:

| Member        | Type              | Description                                                                                                                                                                                                |
| ------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`      | integer or string | REQUIRED. The status code (100 to 599), a range such as `4XX`, or `default`.                                                                                                                               |
| `outcomes`    | list of strings   | The errors, and the variants of a union output, that the response carries. Without it, it carries the output.                                                                                              |
| `description` | Markdown text     | What the response means. Without it, the description of the outcome is used.                                                                                                                               |
| `headers`     | map of strings    | Fields of the outcome carried as headers: field name to header name.                                                                                                                                       |
| `body`        | string            | The field of the outcome that is the whole body. Without it, the fields that are not headers form the body.                                                                                                |
| `mediaTypes`  | list of strings   | The media types of the body; `application/json` without it.                                                                                                                                                |
| `links`       | map of links      | Requests that can follow this response, by name: `operation` (REQUIRED, a reference to an operation), `parameters` (map of parameter name to a value or runtime expression), `requestBody`, `description`. |

Errors that no response carries are not written in HTTP formats.

### GraphQL

| Member   | Type      | Description                                                                                                 |
| -------- | --------- | ----------------------------------------------------------------------------------------------------------- |
| `root`   | string    | `query` (assumed without `root` and `parent`), `mutation` or `subscription`: the root type the field is on. |
| `parent` | reference | The object type the operation is a field of, instead of a root type. (`type`)                               |

The fields of the input are the arguments of the GraphQL field.

## Messages

Collection `messages`, entity type `message`. A message that travels on channels, such as an event
or a command. The `name` of a message is its [contract name](#contract-names).

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member          | Type              | Description                                                                                                                                               |
| --------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`         | string            | A name in English, as for every entity.                                                                                                                   |
| `deprecated`    | boolean or string | As for type expressions.                                                                                                                                  |
| `payload`       | type expression   | The content of the message.                                                                                                                               |
| `headers`       | type expression   | The headers: an object or a map.                                                                                                                          |
| `key`           | type expression   | The key of the message, for protocols that key messages, such as Kafka.                                                                                   |
| `contentType`   | string            | The media type of the payload, such as `application/json`.                                                                                                |
| `correlationId` | object            | Where the identifier that correlates messages is: `location`, REQUIRED, a runtime expression such as `$message.header#/correlationId`, and `description`. |
| `examples`      | list              | Example messages: `name`, `summary`, `headers`, `key` and `payload`.                                                                                      |

## Channels

Collection `channels`, entity type `channel`. Where messages travel, such as a topic, a queue or a
WebSocket path.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member       | Type               | Description                                                                                                                                                                                      |
| ------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`      | string             | A name in English, as for every entity.                                                                                                                                                          |
| `address`    | string             | The address, such as a topic name; names in braces are parameters, as in `orders.{region}`.                                                                                                      |
| `parameters` | list of parameters | The parameters of the address: `name` (REQUIRED), `description`, `enum` (strings), `default`, `examples` (strings), and `location`, a runtime expression saying where in a message the value is. |
| `messages`   | list of references | The messages that travel on the channel. (`message`)                                                                                                                                             |

## Security schemes

Collection `securitySchemes`, entity type `security-scheme`. A way for clients to authenticate.

Members: the [common members](../core.md#every-entity), and:

| Member             | Type   | Description                                                                                                                                                                                                                                                                                             |
| ------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`             | string | REQUIRED. `api-key`, `http`, `mutual-tls`, `oauth2`, `openid-connect`, `user-password`, `symmetric-encryption`, `asymmetric-encryption`, `plain`, `scram-sha256`, `scram-sha512` or `gssapi`.                                                                                                           |
| `in`               | string | Of an API key: where it is sent, `query`, `header`, `cookie`, `user` or `password`.                                                                                                                                                                                                                     |
| `parameter`        | string | Of an API key sent in a query, header or cookie: the name of that parameter.                                                                                                                                                                                                                            |
| `scheme`           | string | Of `http`: the authentication scheme, such as `basic` or `bearer`.                                                                                                                                                                                                                                      |
| `bearerFormat`     | string | Of `http` with `bearer`: the format of the token, such as `JWT`.                                                                                                                                                                                                                                        |
| `flows`            | object | Of `oauth2`: the flows, by name (`implicit`, `password`, `clientCredentials`, `authorizationCode`), each with `refreshUrl`, `scopes` (scope name to description) and the URLs it uses: `authorizationUrl` of `implicit`, `tokenUrl` of `password` and `clientCredentials`, both of `authorizationCode`. |
| `openIdConnectUrl` | URI    | Of `openid-connect`: the discovery URL.                                                                                                                                                                                                                                                                 |

### Security requirements

A list of alternatives, any of which is enough. Each alternative is a list of schemes that are all
needed, each `{ scheme, scopes }`: `scheme` (REQUIRED) references a security scheme
(`security-scheme`), `scopes` lists the scopes needed. An empty alternative means no
authentication.

```yaml
security:
  - [{ scheme: oauth, scopes: [orders.read] }]
  - [{ scheme: api-key }]
```

## Interfaces

The module adds these members to [interfaces](architecture.md#interfaces):

| Member           | Type                                            | Description                                                                                            |
| ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `package`        | string                                          | As for types: the dotted name that qualifies the names of the interface, such as its protobuf package. |
| `contact`        | object                                          | Who to contact about the interface: `name`, `url`, `email`.                                            |
| `license`        | object                                          | The license of the interface: `name` (REQUIRED), and an `identifier` (an SPDX expression) or a `url`.  |
| `termsOfService` | URI                                             | The terms of using the interface.                                                                      |
| `security`       | [security requirements](#security-requirements) | How clients authenticate, unless an operation says otherwise.                                          |
| `tagDefinitions` | list                                            | What the tags of the interface and its operations mean: `name` (REQUIRED), `description`, `links`.     |

The operations of an interface are those that name it. Its addresses are the endpoints of
deployments that name it ([deployment module](deployment.md)).

## Rules

Tools check these rules after the schema; each break is an error. The rules of type expressions
apply to those in format blocks too, such as the extensions of protobuf blocks and the arguments
of GraphQL directives.

- A type expression has at most one kind, and only the constraints that apply to its kind
  (`invalid-value`).
- Names that must differ (`duplicate-name`): the fields of an object, with those it extends; the
  named variants of a union; the names, and the values, of an enum's values; the errors of an
  operation; the operations of an interface; the types of a package (types without a package
  together); the statuses of an operation's HTTP responses; the parameters of a channel.
- Names that must name something (`unknown-name`): a `discriminator` names a field of every object
  variant; HTTP `parameters`, `body`, `encoding` and the names in braces of the `path` name input
  fields; `outcomes` name errors or variants of a union output; the `headers` and `body` of a
  response name fields of its outcomes; the `messages` of an operation are messages of its channel,
  and those of its reply messages of the reply's channel when it has one; the names in braces of a
  channel's `address` are its parameters, and each parameter is in braces in the address.
- `extends` names types whose kind is `fields`, and no type extends itself, directly or through
  others (`invalid-value`). A parameter `in: path` is in braces in the path, and a name in braces
  of the path is a parameter `in: path` where `parameters` has it; with `body`, the other input
  fields are parameters, and with the `body` of a response, the other fields of its outcomes are
  headers; a `callback` references a received request with an HTTP binding; the `headers` of a
  message are an object or a map (`invalid-value`).

Rules that need an entity the model does not have, as when a model is checked on its own
([composition](../composition.md)), are skipped.

## Example

```yaml
oecm: '1.0'
components:
  orders-api: { name: Orders API }
interfaces:
  orders-http:
    name: Orders HTTP API
    provider: orders-api
    protocol: https
    version: v1
    security: [[{ scheme: oauth, scopes: [orders.read] }]]
types:
  order:
    description: An order of a customer.
    fields:
      - { name: id, scalar: uuid, required: true, readOnly: true }
      - { name: status, type: order-status, required: true }
      - name: items
        list: { type: order-item }
        minItems: 1
  order-item:
    fields:
      - { name: sku, scalar: string, required: true, pattern: '^[A-Z0-9-]+$' }
      - { name: quantity, scalar: int32, required: true, minimum: 1 }
  order-status:
    enum: [{ name: placed }, { name: paid }, { name: shipped }]
  problem:
    fields:
      - { name: title, scalar: string, required: true }
operations:
  get-order:
    interface: orders-http
    summary: Gets an order.
    input:
      fields:
        - { name: id, scalar: uuid, required: true }
    output: { type: order }
    errors:
      - { name: not-found, type: problem, description: No order has the id. }
    bindings:
      http:
        method: get
        path: /orders/{id}
        responses:
          - { status: 200 }
          - { status: 404, outcomes: [not-found], mediaTypes: [application/problem+json] }
securitySchemes:
  oauth:
    kind: oauth2
    flows:
      clientCredentials:
        tokenUrl: https://auth.example.com/token
        scopes: { orders.read: Read orders }
```

## Export

How each format represents these entities is given in the coverage matrix of the
[format](../formats/README.md).
