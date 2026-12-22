# Protocol Buffers

Identifier: `protobuf`. Status: **supported**. Every construct of proto3 has a place in the model:
in the [types, interfaces, operations and messages](../modules/contracts.md) of the contracts
module, or in the format block of the model, a type, a message, an interface, an operation, a
field, a variant, an expression or an enum value.

- **Version:** proto3: files declare `syntax = "proto3"`. Files of editions are not written.
- **Validator:** the export tests compile every file with buf (`@bufbuild/buf`), which parses the
  files, resolves every name and checks the rules of proto3 as protoc does; when `OECM_PROTOC`
  names a protoc, they compile the files with protoc too, which must give the same descriptors.
  They read the descriptors back with `@bufbuild/protobuf`: every message, enum, field, oneof,
  service, method and extension has what the model gives it, with its options and comments; and
  they read JSON values of the model with the messages.
- **Output:** one file for each package, such as `acme/shop/v1/v1.proto` for `acme.shop.v1`, and
  `oecm.proto` for the definitions without a package: see [Files](#files).

## Coverage matrix

The block is the `protobuf` [format block](#format-block). Options that the model has no member
for, standard or custom, are written with `options` of the block.

### File

| Protocol Buffers               | Model                                                                                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `syntax`                       | Always `proto3`.                                                                                                                                                                |
| `name` of a file               | The path of the file: see [Files](#files).                                                                                                                                      |
| Several files of one package   | Another way of writing: the definitions of a package are in one file, with the same names.                                                                                      |
| `package`                      | The `package` of the types and interfaces in the file; for entities without one, and for messages, their namespace: see [Files](#files).                                        |
| `import`                       | The files that define the types and the custom options that the file uses; `imports` of the file's entry in `files` of the model's block, with the modifier `public` or `weak`. |
| `option`                       | `options` of the file's entry.                                                                                                                                                  |
| `message`, `enum`              | [Types](#message), messages of the model, and the values of requests and responses.                                                                                             |
| `service`                      | An [interface](#service-and-method) with gRPC requests.                                                                                                                         |
| `extend`                       | `extend` of the file's entry: see [Extend](#extend-and-custom-options).                                                                                                         |
| Comments                       | A comment before each definition, field, enum value, service and method, with the text that the model gives it, its parts separated by an empty line.                           |
| Trailing and detached comments | Another way of writing comments: the exporter writes each comment before what it is about.                                                                                      |

### Message

| Protocol Buffers             | Model                                                                                                                                                                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message`                    | A type whose expression is an object (`fields`) or a union. Objects, unions, lists and maps in the values of fields are messages nested in the message of the field: see [Types of values](#types-of-values).                                                                       |
| Name                         | The [contract name](../modules/contracts.md#contract-names) of the type; of a nested message, the name of the field in PascalCase, such as `Dimensions` for `dimensions`. See [Names](#names).                                                                                      |
| Fields                       | The fields of the object, after those of the types it `extends`.                                                                                                                                                                                                                    |
| `oneof`                      | A field whose value is a union: the oneof has the field's name and a field for each variant. A union type is a message with the oneof `value`.                                                                                                                                      |
| Nested `message` and `enum`  | `parent` of a type's block: the type whose message the type is nested in, such as `Order.Status`.                                                                                                                                                                                   |
| `reserved` numbers and names | `reserved` and `reservedNames` of the block.                                                                                                                                                                                                                                        |
| `option`                     | `options` of the block; `deprecated = true` for a deprecated type: one with `deprecated`, or whose `lifecycle` is `deprecated` or `retired`.                                                                                                                                        |
| `extend` in a message        | `extend` of the type's block.                                                                                                                                                                                                                                                       |
| A message of the model       | A message whose payload is not a message type is a message of its own: with the fields of an object or the oneof of a union, else with one field `value`; it has `reserved`, `reservedNames` and `options` of its block. A message whose payload is a message type is that message. |
| Comment                      | `title`, `summary` and `description` of the type or the message.                                                                                                                                                                                                                    |

### Field

| Protocol Buffers | Model                                                                                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name             | `name` of the field: see [Names](#names).                                                                                                                                    |
| Number           | `number` of the block; the next free number without it: see [Numbers](#numbers).                                                                                             |
| Type             | The value of the field: see [Types of values](#types-of-values). `type` of the block replaces it, with `import` naming the file that defines the type.                       |
| `optional`       | A field that is not `required`, or is `nullable`, and whose value is not a list or a map: the field tells absent from the default value.                                     |
| `repeated`       | A field whose value is a list.                                                                                                                                               |
| `map<K, V>`      | A field whose value is a map: `keys` give the type of the keys, `map` that of the values.                                                                                    |
| `json_name`      | `jsonName` of the block; without it, the field's name when protobuf cannot have the name, such as `id-code`.                                                                 |
| `deprecated`     | `deprecated` of the field.                                                                                                                                                   |
| Other options    | `options` of the block: `ctype`, `packed`, `jstype`, `lazy`, `unverified_lazy`, `weak`, `debug_redact`, `retention`, `targets` and custom options.                           |
| Oneof options    | `options` of the block of a field whose value is a union: the options of the oneof.                                                                                          |
| Variants         | The fields of a oneof: the `name` of each variant, else the contract name of the type it names; `number`, `jsonName`, `type`, `import` and `options` of the variant's block. |
| Comment          | `title` and `description` of the field or the variant.                                                                                                                       |

### Enum

| Protocol Buffers | Model                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `enum`           | A type whose expression is an `enum`. An enum in the value of a field is an enum nested in the message, named after the field. |
| Values           | The values of the `enum`, by `name`: see [Names](#names).                                                                      |
| Numbers          | `number` of the value's block; the next free number without it, from 0: see [Numbers](#numbers).                               |
| `allow_alias`    | Written when values have the same number.                                                                                      |
| `reserved`       | `reserved` and `reservedNames` of the type's block.                                                                            |
| `option`         | `options` of the type's block; `deprecated` as for messages.                                                                   |
| Value options    | `options` of the value's block: `debug_redact` and custom options; `deprecated` of the value.                                  |
| Comments         | Of the enum, as for messages; of a value, its `description`.                                                                   |

### Service and method

| Protocol Buffers     | Model                                                                                                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service`            | An interface with gRPC requests: operations with a gRPC binding, `bindings: { grpc: {} }`, that the provider receives. The service is in the file of the interface's package.                                               |
| Name                 | `service` of the interface's block; its local identifier in PascalCase without it.                                                                                                                                          |
| `option`             | `options` of the interface's block; `deprecated` as for messages.                                                                                                                                                           |
| Comment              | `name`, `summary` and `description` of the interface.                                                                                                                                                                       |
| `rpc`                | Each gRPC request of the interface.                                                                                                                                                                                         |
| Method name          | `name` of the operation; its local identifier in PascalCase without it, such as `RemoveItem` for `remove-item`.                                                                                                             |
| Request and response | `input` and `output`. A message type is used as it is; another value is written as the message `<method>Request` or `<method>Response`, as for a message of the model; `google.protobuf.Empty` when the operation has none. |
| `stream`             | `streaming`: `input` streams the requests, `output` the responses, `both` both.                                                                                                                                             |
| Method options       | `options` of the operation's block, such as `idempotency_level`; `deprecated` as for messages.                                                                                                                              |
| Comment of a method  | `title`, `summary` and `description` of the operation.                                                                                                                                                                      |

### Extend and custom options

| Protocol Buffers | Model                                                                                                                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extend`         | An entry of `extend` of a file's entry, or of a type's block, in the message of the type. `extendee` is an options message of `google/protobuf/descriptor.proto`, which the file imports. |
| Extensions       | `fields` of the entry: fields of the model, each with `number` in its block, written as the fields of messages are.                                                                       |
| Custom options   | `options` of a block, by the name of the option in parentheses, such as `(acme.options.v1.table)`, with the value as protobuf text: see [Options](#options).                              |

## Format block

Schema: [`formats/protobuf.schema.json`](../../schemas/1.1/formats/protobuf.schema.json). The
model has `files`; types have `type`, `import`, `parent`, `reserved`, `reservedNames`, `options`
and `extend`; messages have `reserved`, `reservedNames` and `options`; interfaces have `service`
and `options`; operations have `options`. Fields and variants have `number`, `jsonName`, `type`,
`import` and `options`; other expressions, such as the items of a list, `type` and `import`; enum
values `number` and `options`.

| Member          | Type                           | Description                                                                                                                                                                                                                                                               |
| --------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `files`         | map of package to file         | Of the model: the files of packages, by package; `""` for the file of the definitions without one. A file has `path`, the path that the exporter writes it at instead of its own; `imports`, each a `path` and a `modifier`, `public` or `weak`; `options`; and `extend`. |
| `type`          | protobuf type name             | The protobuf type that the value is written as, instead of the one the model gives, such as `sint64`, `fixed32`, `google.protobuf.StringValue` or `google.type.Money`. Of a type: references to the type are written as this type, and the type itself is not written.    |
| `import`        | path                           | The file that defines the type of `type`, such as `google/type/money.proto`. The files of the well-known types are known without it.                                                                                                                                      |
| `parent`        | reference                      | Of a type: the type whose message the type is nested in. (`type`)                                                                                                                                                                                                         |
| `reserved`      | list of numbers and ranges     | Numbers that the fields or enum values must not have: a number, or `{ from, to }`, where `to` may be `max`.                                                                                                                                                               |
| `reservedNames` | list of names                  | Names that the fields or enum values must not have.                                                                                                                                                                                                                       |
| `options`       | map of option name to value    | The options of the file, message, enum, service, method, field, oneof or enum value: the standard ones that the model has no member for, and custom ones. A list sets a repeated option once for each item.                                                               |
| `extend`        | list of `{ extendee, fields }` | Extensions of an options message, which are custom options.                                                                                                                                                                                                               |
| `service`       | identifier                     | Of an interface: the name of its service.                                                                                                                                                                                                                                 |
| `number`        | integer                        | The number of a field (1 to 536870911, but 19000 to 19999), of an extension, or of an enum value (a 32-bit integer).                                                                                                                                                      |
| `jsonName`      | string                         | The `json_name` of a field.                                                                                                                                                                                                                                               |

The model has no member for `deprecated` options: they come from `deprecated` and `lifecycle`. Nor
for `allow_alias`, which comes from enum values that share a number.

## Export

### Files

Each package has a file: the types and interfaces of the package, the messages of the model whose
namespace is the package, and the services, messages and enums that the requests need. The
package of a type or an interface is its `package`; without it, its namespace, with characters
that protobuf names cannot have written as `_`, such as `shop_admin` for `shop-admin`. Entities
without either are in a file without a package.

The path of a file is its package with `/` for `.`, and the last part of the package as the
file's name: `acme/shop/v1/v1.proto`. The file without a package is `oecm.proto`. `path` of the
file's entry replaces the path; a path that another file has, or that a file of the well-known
types has, such as `google/protobuf/any.proto`, is numbered: `acme/shop/v1/v1_2.proto`.

Definitions are written by name, after the services and before the extensions of the file;
fields in the order of the model.

### Names

The names of messages, enums, services and methods are those that the coverage matrix gives; the
names of fields, variants and enum values are those of the model. They are written as they are
unless protobuf cannot have them:

- a name with characters other than letters, digits and `_`, or that starts with a digit, is
  written with `_` for each of those characters, and `_` before a digit: `id-code` is `id_code`
  and `1st` is `_1st`. Such a field gets the model's name as its `json_name`, so that its JSON
  member stays the same, unless another field has that JSON name;
- an enum value named `option` or `reserved`, which start other statements of an enum, is written
  with `_` after the name;
- a name that is defined already in the scope, or that protoc would reject there, is numbered,
  `_2` and on: a name of a definition, a field, an enum value, a service or a method; the
  messages that protoc makes for the entries of map fields, such as `TagsEntry` for `tags`, and
  the oneofs it makes for `optional` fields, such as `_foo` for `foo`; a field whose JSON name,
  lowerCamelCase of its name, is that of another field of the message; an enum value whose name
  differs from another's only in case, in `_`, or in the name of the enum before it, such as
  `COLOR_RED` beside `RED` in `Color`; and a name in `reservedNames`. The values of an enum are
  defined beside the enum, so an enum value takes its name in the enum's scope.

The checks of JSON names are left out for a message with `deprecated_legacy_json_field_conflicts`
in its options, as protoc does.

Type names are written as short as protoc resolves them to the type from where they are used: the
name in an enclosing message, in the package, or the full name; a name that starts with a word of
the language, such as `stream`, is not used. When none of them resolves to the type, as when a
method takes a message that has the name of a method of its service, the full name is written with
a `.` before it.

### Numbers

A field without `number` gets the next number after that of the field before it that is free:
not the number of another field, not reserved, and not from 19000 to 19999, which protobuf keeps
for its implementations. The first field starts after 0. An enum value without `number` gets the
next free number after that of the value before it, starting from 0.

proto3 needs an enum to have the value 0, and first: the value with the number 0 is written first,
and an enum without one gets `<ENUM>_UNSPECIFIED`, such as `PRIORITY_UNSPECIFIED`, with the
number 0. A number that the block gives and that is reserved or, for fields, used twice, is
replaced with the next free one.

### Types of values

| Model                                                                        | Protocol Buffers                                                                                                                                                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `boolean`, `string`, `bytes`                                                 | `bool`, `string`, `bytes`.                                                                                                                                                     |
| `integer`, `int64`                                                           | `int64`.                                                                                                                                                                       |
| `int8`, `int16`, `int32`                                                     | `int32`.                                                                                                                                                                       |
| `uint8`, `uint16`, `uint32`, `uint64`                                        | `uint32`, and `uint64` for `uint64`.                                                                                                                                           |
| `number`, `float64`, `float32`                                               | `double`, and `float` for `float32`.                                                                                                                                           |
| `decimal`, `date`, `time`, `uuid`                                            | `string`.                                                                                                                                                                      |
| `date-time`                                                                  | `google.protobuf.Timestamp`.                                                                                                                                                   |
| `duration`                                                                   | `google.protobuf.Duration`.                                                                                                                                                    |
| `null`                                                                       | `google.protobuf.NullValue`.                                                                                                                                                   |
| A reference to a type                                                        | The type's message or enum; the type's `type` from its block; a type that is not an object, a union or an enum, such as a list, is written as its expression where it is used. |
| An object or a union in a field                                              | A message nested in the message of the field, named after the field.                                                                                                           |
| An enum in a field                                                           | An enum nested in the message of the field, named after the field.                                                                                                             |
| A list                                                                       | A `repeated` field of the items' type.                                                                                                                                         |
| A map                                                                        | A `map` field. Its keys are of the type that `keys` gives, which can be an integer, a boolean or a string type; other keys are strings.                                        |
| A list or a map in a list, a map or a variant                                | A message nested in the message of the field, named after the field, with one field `value` of the list or the map.                                                            |
| A constant                                                                   | The type of its JSON value: `string`, `int64` or `double`, `bool`, `google.protobuf.NullValue`, `google.protobuf.ListValue` or `google.protobuf.Struct`.                       |
| A tuple                                                                      | `google.protobuf.ListValue`.                                                                                                                                                   |
| An expression of no kind, and a type that holds itself through lists or maps | `google.protobuf.Value`.                                                                                                                                                       |

The block's `type` replaces the type of a field, a variant, the items of a list or the values of a
map, and the type of the keys of a map, such as `sfixed64`. The well-known types that the exporter
chooses are imported from their files, such as `google/protobuf/timestamp.proto`.

### JSON

Messages read the JSON of the model's values, with the [JSON mapping of
protobuf](https://protobuf.dev/programming-guides/json/). It differs from the model's in these
ways:

- protobuf writes JSON members by lowerCamelCase names, such as `inStock` for `in_stock`, unless
  `json_name` says otherwise, and reads both;
- 64-bit integers are strings in protobuf's JSON, which reads numbers too;
- `google.protobuf.Duration` is written as seconds, such as `1.5s`, where the model has an ISO
  8601 duration, such as `PT1.5S`;
- an enum value is its name, where the model's JSON has the `value` of the enum value if it has
  one;
- a oneof has the value under the name of its variant, in the message that has the oneof: the
  value of a union field `availability` is a member such as `inStock` of the object, and a union
  type is an object with one member;
- a list or a map in a list, a map or a variant is an object with the member `value`;
- protobuf does not tell `null` from an absent member, but in `google.protobuf.Value`.

### Imports

A file imports the files that define the types it uses and the extensions of its custom options,
and the files that `imports` of its entry names. protobuf files cannot import each other: when a
reference would make files import each other, directly or through other files, the reference is
undone and reported, in the order of the files' paths: a field or a method refers to
`google.protobuf.Any` instead of the type, and a custom option or an import that `imports` names
is left out.

### Options

Standard options are written as the schema gives them: strings quoted, booleans and enum values as
they are. A custom option has its value as protobuf text: a quoted string, such as `'"staff"'`,
strings next to each other, a number, `-` before a number, `inf` or `nan`, an identifier such as
an enum value, or a message in braces, such as `'{ post: "/v1/items:remove" body: "*" }'`. A
number or a boolean of the model is written as it is. `json_name`, `deprecated` and `allow_alias`
come first; the other options are sorted by name, so custom options come before standard ones.

protoc allows `packed` only on repeated fields of numbers, booleans and enums, `lazy` and
`unverified_lazy` only on fields of message types, and `jstype` only on fields of 64-bit
integers: other uses are left out. The extensions of the options messages need numbers from
1000 on.

### Diagnostics

The exporter reports:

- `export-changed` for names that it changes, as [Names](#names) says; namespaces that are not
  packages; numbers of fields that are reserved or used twice, and of enum values that are reserved,
  which are replaced; paths that another file has, which are numbered; a variant without a name,
  which is named after its oneof and its position, such as `value_4`; and an enum without the value
  0, which gets `<ENUM>_UNSPECIFIED`.
- `export-left-out` for a `jsonName` that another field has, or that starts with `[` and ends with
  `]`; reserved ranges outside the numbers that can be reserved, that start after they end, or that
  overlap others; extensions without a number, with a number below 1000, or with the number of
  another extension of the same options message; values of custom options that are not one value of
  the protobuf text format; a `parent` that is not a message, that would nest a type in itself, or
  whose package differs from the type's; keys of maps that protobuf cannot have, which are strings;
  a type that holds itself through lists or maps, which is `google.protobuf.Value`; references that
  would make files import each other; operations with a gRPC binding that the provider sends, which
  gRPC does not have; and custom options of extensions that are left out.
- `export-ignored-member` for members of the block that an entity does not have, or that do not
  apply: the members of the block of a type that is written with `type` or as its expression;
  `number`, `jsonName` and `import` of a union field, which is a oneof; `import` without `type`;
  options that protobuf does not have where the block is, or that protoc does not allow for the
  type of the field; `jsonName` of an extension; `extend` of an enum; the block of a message that
  is not written, of an operation without a gRPC binding, and of an interface without gRPC
  requests; and imports that a file declares of itself or twice.

### Not in the files

protobuf has no place for these, so the exporter leaves them out: the members of entities other than
those the coverage matrix names, such as `owner`, `domain`, `tags`, `aliases`, `properties` and
`links`, and the `lifecycle` other than `deprecated` and `retired`; the reason that a `deprecated`
string gives; of expressions, `default`, `examples`, `links`, `readOnly`, `writeOnly`, and the
constraints, such as `minLength`, `pattern` and `maximum`, which a validation library such as
protovalidate can have as custom options in `options`; the ranges of `int8`, `int16`, `uint8` and
`uint16`, and integers beyond 64 bits; the nullability of the items of lists and of the values of
maps; the `title`, `summary` and `description` of types written as no message or enum;
`additionalFields` of objects; `discriminator` of unions; the types of the items of tuples; and the
`value` of enum values. Of operations: `errors`, which gRPC reports with status codes, `examples`
and `security`; operations without a gRPC binding, and message exchanges, which the OpenAPI and
AsyncAPI exporters write. Of messages: the `summary` and `description` of one whose payload is a
type, which has its own; `headers`, `key`, `contentType`, `correlationId` and `examples`. Of
interfaces: `provider`, `version`, `contact`, `license`, `termsOfService`, `security` and
`tagDefinitions`, and their endpoints. Channels and security schemes have no protobuf form.
