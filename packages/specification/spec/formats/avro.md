# Apache Avro

Identifier: `avro`. Status: **supported**. Every construct of Avro schemas and protocols has a
place in the model: in the [types, interfaces, operations and messages](../modules/contracts.md)
of the contracts module, or in the format block of a type, an interface, an operation, a field, a
variant or an expression.

- **Version:** the [Avro specification](https://avro.apache.org/docs/1.12.0/specification/) of
  Avro 1.12: schemas (`.avsc`) and protocols (`.avpr`) in JSON. Avro IDL, another way of writing
  protocols, is not written.
- **Validator:** the export tests parse every file with avro-js (`avro-js` 1.12.2), the JavaScript
  library of Avro. When `OECM_AVRO_CLASSPATH` names the Java library of Avro 1.12.2, they parse
  the files with it too: it checks names and defaults as the specification says, and must find
  the same definitions, and no logical type that it takes as invalid. The tests read each file
  back: every record, error, enum, fixed, field, symbol, default, protocol, message and parameter
  has what the model gives it, and the files have no other definitions. They write JSON values of
  the model in the JSON encoding of Avro, which both libraries read and write back the same,
  avro-js through the binary encoding too.
- **Output:** a schema file for each type, and for the payload and the key of each message, such
  as `orders/Order.avsc` for the type `order` in the namespace `orders`; and a protocol file for
  each interface with Avro requests, such as `orders/Orders.avpr`: see [Files](#files).

## Coverage matrix

The block is the `avro` [format block](#format-block). Attributes that Avro does not define, such
as `avro.java.string`, are written with `properties` of the block.

### Records

| Avro             | Model                                                                                                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record`         | A type whose expression is an object (`fields`). An object in a value is a record too, named after where it is: see [Types of values](#types-of-values).                                             |
| `name`           | The [contract name](../modules/contracts.md#contract-names) of the type; of a record made for a value, a name made from where it is: see [Names](#names).                                            |
| `namespace`      | The `package` of the type, else its namespace: see [Namespaces](#namespaces).                                                                                                                        |
| `doc`            | `title`, `summary` and `description` of the type, separated by an empty line; of a record made for a value, `title` and `description` of the expression, but in a field, where they are the field's. |
| `aliases`        | `aliases` of the type's block.                                                                                                                                                                       |
| `fields`         | The fields of the object, after those of the types it `extends`, in their order.                                                                                                                     |
| Attributes       | `properties` of the block.                                                                                                                                                                           |
| Name of a field  | `name` of the field: see [Names](#names).                                                                                                                                                            |
| Type of a field  | The value of the field, which also allows null when the field is not `required` and has no `default`: see [Types of values](#types-of-values).                                                       |
| `doc` of a field | `title` and `description` of the field.                                                                                                                                                              |
| `default`        | `default` of the field; `null` for a field that may be absent: see [Defaults](#defaults).                                                                                                            |
| `order`          | `order` of the field's block.                                                                                                                                                                        |
| Field `aliases`  | `aliases` of the field's block.                                                                                                                                                                      |
| Field attributes | `properties` of the field's block; `typeProperties` are the attributes of the schema of the field's value.                                                                                           |

### Enums and fixed

| Avro                       | Model                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `enum`                     | A type whose expression is an `enum`. An enum in a value is an enum too, named after where it is.                           |
| `symbols`                  | The `name` of each enum value, in their order: see [Names](#names).                                                         |
| `default` of an enum       | `default` of the type's block: the enum value that readers take for symbols that they do not know.                          |
| `fixed`                    | A type or a value whose block has `type: fixed`.                                                                            |
| `size`                     | `size` of the block: the number of bytes.                                                                                   |
| Logical type of a fixed    | The one of its scalar, or `logicalType` of the block: `decimal`, `uuid` or `duration`. See [Logical types](#logical-types). |
| `name`, `namespace`, `doc` | As for records; enum values have no `doc`.                                                                                  |
| `aliases`, attributes      | `aliases` and `properties` of the block, as for records.                                                                    |

### Other schemas

| Avro                                               | Model                                                                                                                                                                                                      |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primitive types: `type`                            | The scalars of the model: see [Types of values](#types-of-values). `type` of the block replaces the type, such as `int` for a `time`.                                                                      |
| Logical types: `logicalType`, `precision`, `scale` | The scalars that Avro has logical types for: `decimal`, `date`, `date-time` and `uuid`, and `time` and `duration` written as other types; `logicalType` of the block. See [Logical types](#logical-types). |
| `array`: `items`                                   | A list.                                                                                                                                                                                                    |
| `map`: `values`                                    | A map, whose keys are strings.                                                                                                                                                                             |
| Unions                                             | A union, and a value that also allows null, such as `["null", "string"]`.                                                                                                                                  |
| Attributes                                         | `properties` of the block of a value written as a primitive type, an array or a map.                                                                                                                       |
| Schema files                                       | A type, written as its definition or as the schema of its expression; the payload and the key of a message of the model: see [Files](#files).                                                              |

### Protocols

| Avro                    | Model                                                                                                                                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Protocol                | An interface with Avro requests: operations with an Avro binding, `bindings: { avro: {} }`, that the provider receives.                                                                                                                                                        |
| `protocol`              | `protocol` of the interface's block; its local identifier in PascalCase without it, such as `Orders` for `orders`.                                                                                                                                                             |
| `namespace`             | The `package` of the interface, else its namespace.                                                                                                                                                                                                                            |
| `doc`                   | `name`, `summary` and `description` of the interface.                                                                                                                                                                                                                          |
| `types`                 | The records, errors, enums and fixed that the messages use, in the order that they first use them: see [Files](#files).                                                                                                                                                        |
| Attributes              | `properties` of the interface's block.                                                                                                                                                                                                                                         |
| `messages`              | The Avro requests of the interface, by identifier, each by its contract name, such as `getOrder` for `get-order`.                                                                                                                                                              |
| `doc` of a message      | `title`, `summary` and `description` of the operation.                                                                                                                                                                                                                         |
| `request`               | The fields of the `input`, when it is an object or a reference to a type written as a record: those that are not `readOnly`, written as the fields of records are, but without `order`. Another input is one parameter, `input`. A request without an input has no parameters. |
| `response`              | The `output`; `null` without one.                                                                                                                                                                                                                                              |
| `errors`                | The `errors` of the operation, each an error type named `<Message><Error>`, such as `GetOrderNotFound` for the error `not-found` of `get-order`: with the fields of its content when that is an object or a type written as a record, else with one field `value`.             |
| `one-way`               | `oneWay` of the operation's block.                                                                                                                                                                                                                                             |
| Attributes of a message | `properties` of the operation's block.                                                                                                                                                                                                                                         |

## Format block

Schema: [`formats/avro.schema.json`](../../schemas/1.1/formats/avro.schema.json). Types have
`type`, `logicalType`, `size`, `aliases`, `default` and `properties`; interfaces have `protocol` and
`properties`; operations have `oneWay` and `properties`. Fields have `type`, `logicalType`, `size`,
`order`, `aliases`, `properties` and `typeProperties`; variants and other expressions, such as the
items of a list or the input of an operation, `type`, `logicalType`, `size` and `properties`.

| Member           | Type                                  | Description                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`           | primitive type or `fixed`             | The Avro type that the value is written as, instead of the one the exporter gives it: `null`, `boolean`, `int`, `long`, `float`, `double`, `bytes` or `string`, or `fixed` with `size`. Of a type: what references to the type are written as; a fixed has the type's name.        |
| `logicalType`    | string                                | The logical type of the value, instead of the one its scalar gives, such as `timestamp-millis` or `local-timestamp-micros` for a `date-time`: see [Logical types](#logical-types).                                                                                                 |
| `size`           | integer                               | With `type: fixed`: the number of bytes, 1 or more.                                                                                                                                                                                                                                |
| `aliases`        | list of names                         | Other names that readers take for the definition or the field, such as names it had before. Of a type written as a record, an enum or a fixed: full names, such as `com.example.Order`, those without a namespace in the type's. Of a field: names.                                |
| `default`        | symbol                                | Of a type written as an enum: the `name` of the enum value that readers take for symbols that they do not know.                                                                                                                                                                    |
| `order`          | `ascending`, `descending` or `ignore` | Of a field: how the field orders records; `ascending` without it.                                                                                                                                                                                                                  |
| `protocol`       | name                                  | Of an interface: the name of its protocol.                                                                                                                                                                                                                                         |
| `oneWay`         | boolean                               | Of an operation without an output and errors: whether its message is one-way, so that the client gets no response.                                                                                                                                                                 |
| `properties`     | map of name to value                  | Attributes that Avro does not define, with their JSON values: of the record, enum or fixed of a type, or of the schema of its expression; of a field; of the schema of a variant or an inner expression, or of the record, enum or fixed made for it; of a protocol; of a message. |
| `typeProperties` | map of name to value                  | Of a field: the attributes of the schema of its value, as `properties` of an inner expression.                                                                                                                                                                                     |

The attributes that Avro defines, such as `name`, `logicalType` and `one-way`, cannot be
`properties`. The model has no member of the block for names, namespaces and docs, which come
from the members that formats share.

## Export

### Files

Each type has a schema file: the definition of the type when it is written as a record, an enum or
a fixed, else the schema of its expression, such as `{"type": "string", "avro.java.string":
"String"}`. Each message of the model has a file for its payload, `<Message>.avsc`, and one for its
key, `<Message>Key.avsc`: a payload or a key that is an object, an enum or a fixed is a definition
with that name, such as the record `OrderShipped`; another is its schema, such as the record
`Order` in `OrderPlaced.avsc`, whose payload is the type `order`. Each interface with Avro requests
has a protocol file.

The path of a file is the namespace of what it is of, with `/` for `.`, and its name:
`orders/Order.avsc`, `orders/OrderPlacedKey.avsc`, `orders/Orders.avpr`; `Checksum.avsc` without
a namespace. A path that a file has already is numbered, such as `orders/Order_2.avsc`: the files
of types take their paths first, by identifier, then those of messages, then the protocols.

A file has every definition that it uses: a record, an error, an enum or a fixed is defined where
the file first uses it, and named by its full name after, such as `orders.Money`. So a definition
is in each file that uses it: `Money` is in `Money.avsc`, and in `Order.avsc`, as `Order` uses it.
A protocol defines the definitions that its messages use in `types`, in the order that they first
use them. Every definition writes its namespace, so that no name depends on the namespace around
it.

Fields, symbols and parameters are in the order of the model. The files are JSON with two spaces
of indentation; an array or an object of scalars is on one line when it fits in 100 columns. The
characters from U+007F to U+009F are escaped too, as the bytes in defaults are the characters of
their values.

### Names

The names of records, errors, enums, fixed, protocols and messages are those that the coverage
matrix gives; the names of fields, symbols and parameters are those of the model. The definitions
made for values that are not types of the model are named after where they are: the type, the
message or the request, followed by the name of the field in PascalCase, such as
`ProductDimensions` for the field `dimensions` of `Product`. The definition of the payload of a
message has the message's name, and that of its key `<Message>Key`; what is made for the input
and the output of a request is named `<Message>Input` and `<Message>Response`, with the message's
name in PascalCase, such as `SearchInputFilter` for the field `filter` of the input of `search`,
and what is made for the value of an error `<Message><Error>Value`. The definitions made for
variants are `<Union><Variant>`, such as `PaymentCard` for the variant `card` of `Payment`, with
the name of the variant, else of the type it names, else `Variant<n>` for the variant at position
n, such as `PaymentVariant5`.

Names are written as they are unless Avro cannot have them:

- a name with characters other than letters, digits and `_`, or that starts with a digit, is
  written with `_` for each of those characters, and `_` before a digit: `id-code` is `id_code`
  and `1st` is `_1st`. So is each part of a namespace: `shop-admin` is `shop_admin`;
- a name that the scope has already is numbered, `_2` and on. A record, an error, an enum or a
  fixed takes its name in its namespace, where the primitive types, such as `string`, are names
  already: the types first, by identifier, then the payloads of messages, then the definitions
  that the exporter makes, in the order that it makes them. A field takes its name in its record
  or error, a symbol in its enum, a protocol in its namespace, a message in its protocol and a
  parameter in its message, in their order;
- an alias is a name too: an alias of a definition that a definition or another alias has, in
  full, and an alias of a field that a field or another alias of its record has, is left out.

### Namespaces

The namespace of a type, a message or an interface is its `package`; without it, its namespace,
with characters that Avro names cannot have written as `_`. A definition made for a value is in
the namespace of the entity that has the value.

Avro reads a name without a dot in the namespace around it, and a definition without a namespace
takes the one around it: a definition in a namespace cannot use a definition without one. The
definitions without a namespace that definitions and protocols in a namespace use are written in
the namespace `oecm`, and so are the definitions that those use: `oecm.Money` for a type `money`
without a namespace that `Product` in `com.example.catalogue` uses.

### Types of values

| Model                                                                                    | Avro                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boolean`, `string`, `bytes`, `null`                                                     | `boolean`, `string`, `bytes`, `null`.                                                                                                                                                                                                                                                                                                          |
| `int8`, `int16`, `int32`, `uint8`, `uint16`                                              | `int`, which has 32 bits.                                                                                                                                                                                                                                                                                                                      |
| `integer`, `int64`, `uint32`, `uint64`                                                   | `long`, which has 64 bits.                                                                                                                                                                                                                                                                                                                     |
| `float32`; `number`, `float64`                                                           | `float`; `double`.                                                                                                                                                                                                                                                                                                                             |
| `decimal`                                                                                | `bytes` with the logical type `decimal`, with the `precision` and `scale` of the decimal; `big-decimal` without a precision.                                                                                                                                                                                                                   |
| `date`                                                                                   | `int` with `date`.                                                                                                                                                                                                                                                                                                                             |
| `date-time`                                                                              | `long` with `timestamp-micros`.                                                                                                                                                                                                                                                                                                                |
| `uuid`                                                                                   | `string` with `uuid`.                                                                                                                                                                                                                                                                                                                          |
| `time`, `duration`                                                                       | `string`.                                                                                                                                                                                                                                                                                                                                      |
| A reference to a type                                                                    | The type's record, enum or fixed; the type's `type` from its block; a type that is not an object, an enum or a fixed, such as a list, is written as its expression where it is used.                                                                                                                                                           |
| An object or an enum in a value                                                          | A record or an enum, named after where it is: see [Names](#names).                                                                                                                                                                                                                                                                             |
| A list                                                                                   | An `array` of the items' type.                                                                                                                                                                                                                                                                                                                 |
| A map                                                                                    | A `map` of the values' type.                                                                                                                                                                                                                                                                                                                   |
| A union                                                                                  | A union of the variants' types; a variant that is a union adds its branches. Avro allows one branch of each type in a union, and of records, enums and fixed one of each name: a variant of a type that the union has already, such as a second string, is a record with one field `value`, named after the variant, such as `PaymentVoucher`. |
| A value that allows null                                                                 | A union with `null` first, such as `["null", "string"]`; a union with `null` keeps its order.                                                                                                                                                                                                                                                  |
| A constant                                                                               | The type of its JSON value: `null`, `string`, `boolean`, `long` for integers of 64 bits, `double` for other numbers, and JSON text for an array or an object.                                                                                                                                                                                  |
| A tuple, an expression of no kind, and a type that holds itself without a record between | A `string` that holds the JSON text of the value.                                                                                                                                                                                                                                                                                              |

`type` of a block replaces the type of a value: the logical type is then the one that the scalar
has on that type, such as `time-millis` for a `time` written as `int`, `time-micros` for one
written as `long`, `uuid` for a `uuid` in a fixed of 16 bytes, `duration` for a `duration` in a
fixed of 12 bytes, and `decimal` for a `decimal` in a fixed. A type that holds itself through
lists, maps or unions, such as a tree of lists, has no Avro type, as only a named type can refer to
itself.

### Logical types

`logicalType` of a block gives the logical type of a value written as a primitive type or a fixed,
instead of the one of its scalar. Avro defines `decimal` and `big-decimal` on bytes, `decimal` on
fixed too, `uuid` on strings and fixed of 16 bytes, `date` and `time-millis` on int,
`time-micros`, `timestamp-millis`, `timestamp-micros`, `timestamp-nanos`,
`local-timestamp-millis`, `local-timestamp-micros` and `local-timestamp-nanos` on long, and
`duration` on fixed of 12 bytes: they are written only on those types, and `decimal` only for a
`decimal` with a precision. A logical type that Avro does not define is written as it is, as
readers that do not know it read the type under it.

A `decimal` has the logical type `decimal` with its precision, and its scale unless it is 0. The
scale is at most the precision. A decimal in a fixed needs a precision that the fixed holds: a
fixed of n bytes holds floor(log₁₀(2^(8n−1) − 1)) digits, such as 9 for 4 bytes. A decimal in
bytes without a precision, or with a scale greater than its precision, is `big-decimal`, which
has the scale in each value; a fixed has no logical type then.

### JSON

The values of Avro are those of the model in the JSON encoding of Avro, which differs from the
model's JSON in these ways:

- a value of a union that is not null is an object with one member, the name of its branch, such
  as `{"string": "Fragile."}` or `{"shop.Address": {…}}`;
- bytes are a string of the characters U+0000 to U+00FF, one for each byte, where the model has
  base64 for `bytes`; a string written as bytes is its UTF-8;
- a decimal is the two's complement of its unscaled value, big-endian, in the fewest bytes, or in
  the bytes of its fixed; a `big-decimal` is the number of those bytes, the bytes and the scale,
  the number and the scale as Avro writes `int` values in its binary encoding;
- a date is the number of days from 1970-01-01; a time of day the number of milliseconds or
  microseconds from midnight; a timestamp the number of milliseconds, microseconds or nanoseconds
  from 1970-01-01T00:00:00Z, and a local timestamp from 1970-01-01T00:00:00 for the time as it is
  written, without its offset;
- a `uuid` in a fixed is its 16 bytes; a `duration` in a fixed its months, days and milliseconds,
  each 4 bytes, the lowest first;
- an enum value is its symbol, where the model's JSON has the `value` of the enum value if it has
  one;
- a record made for a variant has the variant's value in its field `value`;
- a value written as JSON text is the string of its JSON;
- fields have the names that Avro writes, such as `id_code`.

### Defaults

The default of a field is its `default` as a value of its Avro type. A field that is not
`required` and has no `default` may be absent: its type allows null, and its default is `null`.
The default of a parameter is that of its field, or the `default` of an input that is one
parameter.

Avro reads the default of a union as a value of its first branch, written without the object
around it. In the unions of the field's own schema, the first branch that the default is a value
of comes first: a `nullable` field with the default `"EUR"` is `["string", "null"]`. A record is
shared by every value of it, and its unions are in the order that the defaults of its own fields
give: a value in a record of a default is a value of the first branch of each union. A record in a
default has the fields that the default gives, and the defaults of the others. A default that is
not a value of the field's Avro type is left out, as Avro would reject the schema.

### Protocols

A protocol has the Avro requests of its interface. Avro has no requests that the provider sends,
which are left out, and no streams: `streaming` of a request is left out. A one-way message has
neither a response nor errors: `oneWay` of an operation with an output or errors is left out.

### Diagnostics

The exporter reports:

- `export-changed` for names that it changes, as [Names](#names) says; namespaces that are not Avro
  namespaces; definitions without a namespace that are written in `oecm`, as
  [Namespaces](#namespaces) says; and a variant without a name that the exporter makes a definition
  for, which is named after its position, such as `PaymentVariant5`.
- `export-left-out` for types that hold themselves without a record between, which are JSON
  text; keys of maps that are not strings, which are strings; a decimal whose scale is greater
  than its precision, which is `big-decimal` in bytes; a decimal in a fixed without a precision,
  or with more digits than the fixed holds, where the fixed has no logical type; defaults that are
  not values of their Avro types; operations with an Avro binding that the provider sends; and
  `streaming` of Avro requests.
- `export-ignored-member` for members of the block that an entity does not have, or that do not
  apply: `aliases` of a type that is not written as a record, an enum or a fixed; `default` of a
  type that is not written as an enum, or that is not a symbol of the enum; `logicalType` of a
  type written as a record or an enum, of a reference to a fixed, of a value that is not written
  as a primitive type or a fixed, of a type that the logical type is not defined on, such as
  `date` on `long`, and `decimal` for a value that is not a decimal with a precision;
  `properties` of a union or of a reference to a definition; `logicalType` and `properties` of an
  input whose fields are parameters, and `logicalType` of an error whose fields are those of its
  error type; `order` of parameters; `oneWay` of an operation with an output or errors; the block
  of an operation without an Avro binding and of an interface without Avro requests; and aliases
  that a name or another alias has.

### Not in the files

Avro has no place for these, so the exporter leaves them out: the members of entities other than
those the coverage matrix names, such as `owner`, `domain`, `tags`, `properties`, `links` and
`aliases`, the names that people know an entity by, where Avro aliases come from the block; the
`lifecycle` and `deprecated` of anything; of expressions, `examples`, `links`, the constraints,
such as `minLength`, `pattern` and `maximum`, `readOnly` and `writeOnly` but for leaving read-only
fields out of requests, and `default` but that of fields and of an input that is one parameter;
the `title` and `description` of values that are not fields, types or definitions made for them;
the `title`, `summary` and `description` of types written as no record, enum or fixed, which have
no `doc`, and of messages whose payload is a type, which has its own; the names of variants that
are no records;
the ranges of `int8`, `int16`, `uint8` and `uint16`, which are `int`, and integers beyond those of
`long`; the offset of a time of day, and of a timestamp, which is an instant; the types of the
keys of maps; that a constant has its value, and not only its type; the types of the items of
tuples, and that a string of JSON text is JSON; `additionalFields` of objects; `discriminator` of
unions; and the `value` and `description` of enum values. Of operations: `streaming`, `security`,
`examples` and `tags`; requests that the provider sends; and operations without an Avro binding,
and message exchanges, which the OpenAPI and AsyncAPI exporters write. Of messages: `headers`,
`contentType`, `correlationId` and `examples`. Of interfaces: `provider`, `version`, `contact`,
`license`, `termsOfService`, `security` and `tagDefinitions`, and their endpoints. Channels and
security schemes have no Avro form.
