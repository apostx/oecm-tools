# OpenAPI

Identifier: `openapi`. Status: **supported**. Every object of OpenAPI 3.1 has a place in the model:
in the [interfaces, operations, types and security schemes](../modules/contracts.md) of the
contracts module, in the endpoints of [deployments](../modules/deployment.md), or in the format
block of an interface or a type expression.

- **Version:** OpenAPI 3.1; documents declare `3.1.1`.
- **Validator:** the export tests check every document against the schema of the OpenAPI 3.1
  specification (`@seriousme/openapi-schema-validator`), check every Schema Object against the
  JSON Schema 2020-12 meta-schema and compile it with Ajv 8 (strict about keywords other than
  those OpenAPI adds), validate sample values that the model accepts and rejects, and read every
  document back: every request, parameter, body, response, callback, webhook, security scheme and
  schema has what the model gives it.
- **Viewer:** with `OECM_BROWSER=1`, the export tests render every document in Swagger UI and
  check that it shows every operation, webhook and schema without an error.
- **Output:** one document for each [interface](../modules/architecture.md) that has requests with
  an HTTP binding, `<namespace>/<local identifier>.openapi.yaml`, or
  `<local identifier>.openapi.yaml` in the root namespace.

## Coverage matrix

The block is the `openapi` [format block](#format-block). Objects that the model has no member for,
such as the `summary` of a path item, are written with `add` of the interface's block.

### OpenAPI Object

| OpenAPI             | Model                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| `openapi`           | Always `3.1.1`.                                                                                     |
| `info`              | The interface: see [Info](#info-contact-and-license).                                               |
| `jsonSchemaDialect` | `jsonSchemaDialect` of the interface's block.                                                       |
| `servers`           | The endpoints of deployments that reach the interface: see [Server](#server-and-server-variable).   |
| `paths`             | The received requests of the interface that have an HTTP binding, by path.                          |
| `webhooks`          | The sent requests of the interface that have an HTTP binding without `callback`, by contract name.  |
| `components`        | See [Components](#components).                                                                      |
| `security`          | `security` of the interface: see [Security Requirement](#security-scheme-and-security-requirement). |
| `tags`              | `tagDefinitions` of the interface: see [Tag](#tag-and-external-documentation).                      |
| `externalDocs`      | The first of the interface's `links`.                                                               |
| Extensions          | [Extensions](../core.md#extensions) of the interface.                                               |

### Info, Contact and License

| OpenAPI                                                    | Model                                                      |
| ---------------------------------------------------------- | ---------------------------------------------------------- |
| Info `title`                                               | `name` of the interface; its local identifier without one. |
| Info `summary`, `description`, `termsOfService`, `version` | The members of the interface with these names.             |
| Info `contact`: `name`, `url`, `email`                     | `contact` of the interface.                                |
| Info `license`: `name`, `identifier`, `url`                | `license` of the interface.                                |
| Extensions of Contact and License                          | Extensions of `contact` and `license`.                     |
| Extensions of Info                                         | `add` of the block, at `/info`.                            |

### Server and Server Variable

| OpenAPI                                              | Model                                                     |
| ---------------------------------------------------- | --------------------------------------------------------- |
| Server `url`                                         | `url` of an endpoint whose `interface` is the document's. |
| Server `description`                                 | The name of the deployment's environment.                 |
| Server `variables`: `enum`, `default`, `description` | `variables` of the endpoint.                              |
| Extensions                                           | Extensions of the endpoint and of its variables.          |
| `servers` of a path item or an operation             | `add` of the block.                                       |

### Paths and Path Item

| OpenAPI                                                               | Model                                                                                         |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A path                                                                | `path` of the request's HTTP binding, with the names of its parameters on the wire in braces. |
| `get`, `put`, `post`, `delete`, `options`, `head`, `patch`, `trace`   | The request whose binding has that `method`.                                                  |
| `summary`, `description`, `servers`, `parameters`, `$ref`, extensions | `add` of the block. Each operation has its own parameters, or refers to shared ones.          |

### Operation

| OpenAPI        | Model                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------ |
| `tags`         | `tags` of the operation.                                                                                           |
| `summary`      | `summary`; `title` without it.                                                                                     |
| `description`  | `description`.                                                                                                     |
| `externalDocs` | The first of its `links`.                                                                                          |
| `operationId`  | Its [contract name](../modules/contracts.md#contract-names).                                                       |
| `parameters`   | The input fields that are [parameters](#parameter).                                                                |
| `requestBody`  | The other input fields: see [Request Body](#request-body-media-type-and-encoding).                                 |
| `responses`    | `responses` of the binding: see [Responses](#responses-response-header-link-and-example).                          |
| `callbacks`    | The sent requests whose `callback` is this request, by contract name, each at its `path` with its `method`.        |
| `deprecated`   | `deprecated`, `true` when it gives a reason; without it, `true` when the `lifecycle` is `deprecated` or `retired`. |
| `security`     | `security` of the operation.                                                                                       |
| `servers`      | `add` of the block.                                                                                                |
| Extensions     | Extensions of the operation, then of its HTTP binding.                                                             |

### Parameter

| OpenAPI                                                | Model                                                                                                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `name`                                                 | `name` of the parameter in the binding; the field's name without it.                                      |
| `in`                                                   | `in` of the parameter; `path` for a field in braces of the path that `parameters` lacks.                  |
| `description`, `deprecated`                            | Of the field.                                                                                             |
| `required`                                             | `true` for path parameters and for required fields.                                                       |
| `allowEmptyValue`, `style`, `explode`, `allowReserved` | Of the parameter.                                                                                         |
| `schema`                                               | The field.                                                                                                |
| `content`                                              | With `mediaType` of the parameter: the field, for that media type.                                        |
| `examples`                                             | The field's value in the `input` of each [operation example](../modules/contracts.md#operation-examples). |
| `example`                                              | Another way of writing: `examples` holds the examples.                                                    |
| Extensions                                             | Extensions of the parameter.                                                                              |

### Request Body, Media Type and Encoding

| OpenAPI                                                       | Model                                                                                                    |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Request Body `description`                                    | The description of the `body` field.                                                                     |
| Request Body `content`                                        | A media type for each of `mediaTypes` of the binding; `application/json` without it.                     |
| Request Body `required`                                       | `true` when the body field, or a field of the body, is required, and for an input that is not an object. |
| Media Type `schema`                                           | The [body](#parameters-and-bodies).                                                                      |
| Media Type `examples`                                         | The body in the `input` of each operation example.                                                       |
| Media Type `encoding`                                         | `encoding` of the binding, for multipart and `application/x-www-form-urlencoded` media types.            |
| Encoding `contentType`, `style`, `explode`, `allowReserved`   | The members of the encoding with these names.                                                            |
| Encoding `headers`; extensions of Request Body and Media Type | `add` of the block.                                                                                      |

### Responses, Response, Header, Link and Example

| OpenAPI                                                  | Model                                                                                                                                                             |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A status code, a range, `default`                        | `status` of each response of the binding; without responses, `200` with the output, or `204` without one.                                                         |
| Response `description`                                   | `description` of the response; the description of its outcome when it has one outcome; else the reason phrase of the status, such as `Not Found`.                 |
| Response `headers`                                       | The fields of the outcomes that `headers` names, by header name.                                                                                                  |
| Header `description`, `required`, `deprecated`, `schema` | Of the field.                                                                                                                                                     |
| Header `examples`                                        | The field's value in the `output` of each operation example that the response carries.                                                                            |
| Header `style`, `explode`, `content`                     | `add` of the block.                                                                                                                                               |
| Response `content`                                       | A media type for each of `mediaTypes` of the response; `application/json` without it. Its schema is the [outcome](#responses).                                    |
| Response `links`                                         | `links` of the response, by name.                                                                                                                                 |
| Link `operationId`                                       | The contract name of `operation`, when the document has it.                                                                                                       |
| Link `operationRef`                                      | Of an operation of another document: the relative path of that document and the JSON Pointer of the operation, such as `../shop.openapi.yaml#/paths/~1items/get`. |
| Link `parameters`, `requestBody`, `description`          | The members of the link with these names.                                                                                                                         |
| Link `server`                                            | `add` of the block.                                                                                                                                               |
| Example `summary`, `description`, `value`                | Of an operation example; `value` is the part of its `input` or `output` that the parameter, body, header or response carries.                                     |
| Example `externalValue`                                  | `add` of the block.                                                                                                                                               |
| Extensions                                               | Extensions of the response, the link and the operation example.                                                                                                   |

### Components

| OpenAPI                                                                   | Model                                                                                                                                                                                              |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemas`                                                                 | The named types that the document refers to, and those that `types` of the interface's block adds, directly or through other types, by [key](#documents).                                          |
| `securitySchemes`                                                         | The security schemes that the document's requirements use, by key: the local identifier, or the namespace and the local identifier, such as `admin.key`, where two have the same local identifier. |
| `responses`, `parameters`                                                 | The parameters, and the responses with content or headers, that two or more operations of the document have alike: see [Shared parameters and responses](#shared-parameters-and-responses).        |
| `examples`, `requestBodies`, `headers`, `links`, `callbacks`, `pathItems` | Written in place, where the model has them; `add` of the block, at `/components`, for more.                                                                                                        |
| Reference Object `$ref`                                                   | Of shared parameters and responses, and of the types in `components/schemas`.                                                                                                                      |
| Reference Object `description`                                            | The description of a shared parameter or response where it differs from the shared one: see [Shared parameters and responses](#shared-parameters-and-responses).                                   |
| Reference Object `summary`                                                | Another way of writing: it overrides the summary of an example or a path item, which the exporter writes in place with its own summary.                                                            |

### Security Scheme and Security Requirement

| OpenAPI                                                                   | Model                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                                                                    | `kind` of the [security scheme](../modules/contracts.md#security-schemes): `api-key` as `apiKey`, `http`, `mutual-tls` as `mutualTLS`, `oauth2`, `openid-connect` as `openIdConnect`. |
| `description`                                                             | `summary` and `description`, with an empty line between them.                                                                                                                         |
| `name`, `in`                                                              | `parameter` and `in` of an API key.                                                                                                                                                   |
| `scheme`, `bearerFormat`                                                  | Of `http`.                                                                                                                                                                            |
| `flows`: `implicit`, `password`, `clientCredentials`, `authorizationCode` | `flows`, each with `authorizationUrl`, `tokenUrl`, `refreshUrl` and `scopes`.                                                                                                         |
| `openIdConnectUrl`                                                        | Of `openid-connect`.                                                                                                                                                                  |
| Extensions                                                                | Extensions of the scheme, of `flows` and of each flow.                                                                                                                                |
| Security Requirement                                                      | An alternative of `security`: the key of each scheme, with its `scopes`. An empty alternative is `{}`, and no alternatives at all are `[]`.                                           |

### Tag and External Documentation

| OpenAPI                                     | Model                                             |
| ------------------------------------------- | ------------------------------------------------- |
| Tag `name`, `description`                   | Of a tag definition of the interface.             |
| Tag `externalDocs`                          | The first of its `links`.                         |
| External Documentation `url`, `description` | `url` and `title` of a [link](../core.md#links).  |
| Extensions                                  | Extensions of the tag definition and of the link. |

### Schema, Discriminator and XML

| OpenAPI                                                      | Model                                                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Schema Object                                                | A type expression, as for [JSON Schema](json-schema.md), with the `json-schema` block.                               |
| `discriminator`: `propertyName`, `mapping`                   | `discriminator` of a union; `mapping` has the variants that name types, by their names, with the `$ref` of the type. |
| `xml`: `name`, `namespace`, `prefix`, `attribute`, `wrapped` | `xml` of the block of a type or an expression.                                                                       |
| `externalDocs`                                               | The first of the `links` of a type or an expression.                                                                 |
| `example`                                                    | Another way of writing: `examples` holds the examples.                                                               |

## Format block

Schema: [`formats/openapi.schema.json`](../../schemas/1.1/formats/openapi.schema.json). Interfaces
have `jsonSchemaDialect`, `types` and `add`; types, expressions, fields and variants have `xml`.

| Member              | Type                          | Description                                                                                                                                                                                                                                                                                                       |
| ------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types`             | list of references            | Of an interface: types that its document has besides those that it refers to.                                                                                                                                                                                                                                     |
| `jsonSchemaDialect` | URI                           | Of an interface: the `jsonSchemaDialect` of its document.                                                                                                                                                                                                                                                         |
| `add`               | map of JSON Pointer to object | Of an interface: members to add to objects of its document, by the JSON Pointer of the object, such as `/paths/~1items~1{id}` for a path item. A member that the object has already is left out, but for components of a kind that the document has, such as `parameters`, which get those that they do not have. |
| `xml`               | object                        | The XML Object of the schema: `name`, `namespace` (URI), `prefix`, `attribute`, `wrapped` and extensions.                                                                                                                                                                                                         |

## Export

### Documents

An interface has a document when it has a received request with an HTTP binding, or a webhook.
The key of a type in `components/schemas` is its contract name; where two types of the document
have the same name, its package and name, such as `acme.billing.v1.Money`. OpenAPI allows only
letters, digits, `.`, `-` and `_` in these keys: other characters are written as `_`. Members are
written in the order of the OpenAPI Specification, then extensions, then the members that `add`
gives; paths are sorted, and so are webhooks, callbacks, schemas and security schemes by key.

### Paths and operations

A received request is written at its path and method. The names in braces of the path are those of
input fields; the document has the names of the parameters on the wire instead. OpenAPI takes
paths that differ only in the names of their parameters for the same path: of two requests of a
document on such paths, the second, in the order of their identifiers, is left out, as is a second
request with the same method and path. A sent request with `callback` is written in the callbacks
of the request it answers, whose document may be of another interface; a sent request without it
is a webhook.

### Parameters and bodies

The input fields in braces of the path, and those in `parameters`, are parameters; the other input
fields form the body. The body is:

- the `body` field, when the binding names one;
- the input, when it is not an object, or when none of its fields is a parameter;
- otherwise an object of the fields that are not parameters, with the `additionalFields` of the
  input.

### Responses

A response carries outcomes: the errors and the variants of a union output that `outcomes` names,
or the output. Its body is the `body` field of each outcome, or, when the response has `headers`,
an object of the fields that are not headers, with the outcome's `additionalFields`, or the whole
outcome; with several outcomes, the body is a `oneOf` of them. An operation example goes to the
first response that carries its error, or that carries the output when it has none.

### Shared parameters and responses

A parameter that two or more operations of the document have alike, and a response with content or
headers that they have alike, are written once, in `components/parameters` and
`components/responses`, and the operations refer to them. Their descriptions may differ: the
shared object has the description that most of them have, or none when one of them has none, and a
reference whose object has another description gives it beside `$ref`, as OpenAPI lets a Reference
Object override the description of what it refers to. A shared parameter has the key of its name
on the wire, such as `page`, or of its name and location, such as `id.path`, where another shared
parameter has that name; a response, the names of its outcomes, such as `not-found`, or else its
status. A response shared by objects of other outcomes or statuses has the key of its schema, such
as `Order`, when all its content has that one. Keys are numbered where they would be the same, in the order of the paths, then
the webhooks, each operation before its callbacks.

### Diagnostics

The exporter reports:

- `export-missing-member` for an interface without `version`, which Info needs, and a security
  scheme without what its type needs: `parameter` of an API key, `scheme` of `http`, `flows` of
  `oauth2`, `openIdConnectUrl` of `openid-connect`. The document is written without them.
- `export-changed` for a schema key with characters that OpenAPI does not allow, which are written
  with `_`.
- `export-left-out` for a request whose path does not start with `/`, or that OpenAPI reads as
  another path of the document with other names of parameters; an operation ID that another
  operation of the document has; a callback without `path`, or with the name of another callback of
  the same request; a second request with the same method and path, and the callbacks of a request
  that is left out; a link to a request that no document has in its paths; an alternative of
  security requirements that needs a scheme of a kind that OpenAPI does not have, such as
  `scram-sha256`, or an API key sent as a user name or password; `streaming`; the keywords of the
  JSON Schema block of an input or an outcome that parameters, headers or a `body` field split,
  which are of the whole object; an `encoding` without a multipart or form media type; and an `add`
  member that its object has already, or a pointer that names no object.
- `export-ignored-member` for members of the block of entities other than interfaces and types.

### Not in the files

OpenAPI has no place for these, so the exporter leaves them out: of interfaces, `provider`,
`protocol`, `owner`, `lifecycle`, `package`, `tags`, `aliases` and `properties`; of operations,
`owner`, `aliases` and `properties`, and the `title` of one with a `summary`; the links after the
first; the reason that a `deprecated` string gives; the `name` of security schemes and the
extensions of security requirements; the `name` of errors, whose responses have their status; the
names of variants without a discriminator; the names of fields that a binding names otherwise, such
as a header; the names of deployments, and the endpoints of other interfaces. Of an input or an
outcome that parameters, headers or a `body` field split, the object itself (its title, description,
default, examples and extensions) is not written: its fields are. Errors that no response carries
are not written, as the [contracts module](../modules/contracts.md#http) says, nor the outputs of
their examples. Requests without an HTTP binding, message exchanges, messages and channels are
written by the other exporters, such as AsyncAPI; so are the types that no request of a document
refers to and `types` does not add, which the JSON Schema exporter writes.
