# GraphQL

Identifier: `graphql`. Status: **supported**. Every construct of the type system of GraphQL has a
place in the model: in the [types, interfaces and operations](../modules/contracts.md) of the
contracts module, or in the format block of the model, a type, an interface, an operation, a
field, a variant, an expression or an enum value.

- **Version:** the [GraphQL specification](https://spec.graphql.org/September2025/) of September
  2025, with input objects that are `@oneOf`. The files are schemas in SDL; queries, which are
  executable documents, are not written.
- **Validator:** the export tests build every file with graphql-js (`graphql` 17), which parses it
  and checks it with the validation rules of the type system. They read each schema back: every
  root type, field, argument, type, enum value, directive, default, description and deprecation
  has what the model gives it, and the schema has no other definitions. They read JSON values of
  the model as input values of the schema, and check that graphql-js prints a schema without
  uses of directives as the exporter writes it.
- **Output:** one file for each interface with GraphQL requests, such as `storefront.graphql` for
  `storefront`, and `admin/admin.graphql` for `admin` in the namespace `admin`: see
  [Files](#files).

## Coverage matrix

The block is the `graphql` [format block](#format-block).

### Schema

| GraphQL               | Model                                                                                                                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema                | An interface with GraphQL requests: operations with a GraphQL binding, `bindings: { graphql: {} }`, that the provider receives.                                                                                        |
| Description           | `name`, `summary` and `description` of the interface.                                                                                                                                                                  |
| Root operation types  | `query`, `mutation` and `subscription` of the interface's block name them; `Query`, `Mutation` and `Subscription` without them. The query type is always written; the others when the interface has requests for them. |
| Schema definition     | Written when the schema has a description or uses directives, when a root type does not have its default name, or when a type that is not a root type has the default name of one, such as a type `Mutation`.          |
| Directives            | `directives` of the interface's block, at `SCHEMA`.                                                                                                                                                                    |
| Directive definitions | `directiveDefinitions` of the model's block: every schema defines them. See [Directives](#directives).                                                                                                                 |
| Type extensions       | Another way of writing: a schema is written whole, and `extend` writes a definition in parts.                                                                                                                          |
| Types of no request   | `types` of the interface's block: types that the schema has besides those that its requests reach. See [Files](#files).                                                                                                |

### Fields of requests

| GraphQL       | Model                                                                                                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Field         | A GraphQL request of the interface: in the root type of its binding's `root`, `query` without it; or, with `parent`, in the object type of that type and of the types that extend it.                                                                       |
| Name          | The [contract name](../modules/contracts.md#contract-names) of the operation, such as `getOrder` for `get-order`.                                                                                                                                           |
| Arguments     | The fields of the `input`, when it is an object or a reference to a type written as an object type: those that are not `readOnly`, written as the fields of input object types are. Another input is one argument, `input`, non-null unless it allows null. |
| Type          | The `output`, non-null unless it allows null; the type of `null`, `Void`, without one.                                                                                                                                                                      |
| Description   | `title`, `summary` and `description` of the operation.                                                                                                                                                                                                      |
| `@deprecated` | `deprecated` of the operation, with its reason, or a `lifecycle` of `deprecated` or `retired`.                                                                                                                                                              |
| Directives    | `directives` of the operation's block, at `FIELD_DEFINITION`.                                                                                                                                                                                               |
| Subscription  | `root: subscription`. A subscription streams its results: `streaming: output` says the same.                                                                                                                                                                |

### Object types and interfaces

| GraphQL        | Model                                                                                                                                                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`         | A type whose expression is an object (`fields`), where values are output: the outputs of requests and the fields of object types. An object in the value of a field is an object type too: see [Types of values](#types-of-values). |
| `interface`    | A type with `kind: interface` in its block.                                                                                                                                                                                         |
| Name           | The contract name of the type.                                                                                                                                                                                                      |
| `implements`   | The types it `extends`, and those they extend, that are written as interfaces, those of the types it extends first. The object types of the model that extend an interface of the schema are in the schema.                         |
| Fields         | The fields of the object, after those of the types it `extends`, but `writeOnly` ones; then the requests whose `parent` is the type or an object type it extends, by identifier.                                                    |
| Type of fields | The value of the field: non-null when it is `required` and does not allow null.                                                                                                                                                     |
| Descriptions   | Of the type, `title`, `summary` and `description`; of a field, `title` and `description`.                                                                                                                                           |
| `@deprecated`  | `deprecated` of the field.                                                                                                                                                                                                          |
| Directives     | `directives` of the type's block, at `OBJECT` or `INTERFACE`; of the field's block, at `FIELD_DEFINITION`.                                                                                                                          |

### Input object types and arguments

| GraphQL       | Model                                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`       | A type whose expression is an object, where values are input: the arguments of requests and of directives, and the fields of input object types.     |
| Name          | `inputName` of the type's block; without it, the type's name followed by `Input`, unless it ends with `Input`.                                       |
| Fields        | The fields of the object, after those of the types it `extends`, but `readOnly` ones.                                                                |
| Default       | `default` of the field: see [Values](#values).                                                                                                       |
| `@deprecated` | `deprecated` of the field, unless the field has to be given: non-null and without a default.                                                         |
| Descriptions  | Of the type, as for object types; of a field or an argument, `title` and `description`.                                                              |
| Directives    | `directives` of the type's block, at `INPUT_OBJECT`; of the field's block, at `INPUT_FIELD_DEFINITION`, or at `ARGUMENT_DEFINITION` for an argument. |
| `@oneOf`      | A union, where values are input: see [Unions](#unions).                                                                                              |

### Unions

| GraphQL       | Model                                                                                                                                                                                                                                                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `union`       | A type whose expression is a union, or a union in a value, where values are output. Its members: the object types that variants name, each named once; the other variants are object types of their own, named after the union and the variant: an object as it is, such as `ItemAvailabilityPreorder`, another value in the field `value`, such as `PaymentPoints`. |
| Input object  | Where values are input: an input object type that is `@oneOf`, named as input object types are, with a nullable field for each variant: the variant's `name`, else the contract name of the type it names.                                                                                                                                                           |
| Null          | A variant that allows only null is not a member; the value of the union then allows null. A union of only null is the type of `null`.                                                                                                                                                                                                                                |
| Descriptions  | Of the type, as for object types; of a variant, its `title` and `description`, on its field of the input object type and on its object type of its own.                                                                                                                                                                                                              |
| `@deprecated` | `deprecated` of a variant, on its field of the input object type.                                                                                                                                                                                                                                                                                                    |
| Directives    | `directives` of the type's block, at `UNION` and at `INPUT_OBJECT`; of a variant's block, at `INPUT_FIELD_DEFINITION`.                                                                                                                                                                                                                                               |

### Enums

| GraphQL       | Model                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `enum`        | A type whose expression is an `enum`, or an enum in a value, named after where it is. One enum type is for input and for output. |
| Values        | The values of the enum, by `name`: see [Names](#names).                                                                          |
| Descriptions  | Of the type, as for object types; of a value, its `description`.                                                                 |
| `@deprecated` | `deprecated` of the value.                                                                                                       |
| Directives    | `directives` of the type's block, at `ENUM`; of the value's block, at `ENUM_VALUE`.                                              |

### Scalars

| GraphQL            | Model                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scalars of GraphQL | `Boolean`, `String`, `Int` and `Float` for scalars of the model: see [Types of values](#types-of-values). `ID`, and any of them, as `type` of a block.                                                                    |
| Custom scalars     | The scalars of the model that GraphQL has none for, such as `DateTime` for `date-time`, with a description; a type with `kind: scalar` in its block, with its contract name; a name that `type` of a block gives; `JSON`. |
| Description        | Of a type written as a custom scalar, as for object types.                                                                                                                                                                |
| `@specifiedBy`     | `specifiedBy` of the block of a type written as a custom scalar.                                                                                                                                                          |
| Directives         | `directives` of the type's block, at `SCALAR`.                                                                                                                                                                            |

### Directives

| GraphQL                                 | Model                                                                                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `directive`                             | An entry of `directiveDefinitions` of the model's block, by its name.                                                                                                                                         |
| Description                             | `description` of the entry.                                                                                                                                                                                   |
| Arguments                               | `arguments` of the entry: fields of the model, written as arguments are, with their types, defaults, descriptions, deprecations and directives. Their types are named after the directive.                    |
| `repeatable`                            | `repeatable` of the entry.                                                                                                                                                                                    |
| Locations                               | `locations` of the entry: those of the type system and those of queries, `QUERY`, `MUTATION`, `SUBSCRIPTION`, `FIELD`, `FRAGMENT_DEFINITION`, `FRAGMENT_SPREAD`, `INLINE_FRAGMENT` and `VARIABLE_DEFINITION`. |
| Uses                                    | `directives` of a block: each use has `name` and `arguments`, the values by argument name, as JSON values of the model. See [Values](#values).                                                                |
| `@deprecated`, `@specifiedBy`, `@oneOf` | `deprecated` of the model; `specifiedBy` of a block; a union where values are input.                                                                                                                          |
| `@include`, `@skip`                     | Outside the document: directives of queries, which every schema has without defining them.                                                                                                                    |

## Format block

Schema: [`formats/graphql.schema.json`](../../schemas/1.1/formats/graphql.schema.json). The model
has `directiveDefinitions` and `scalars`; types have `kind`, `type`, `inputName`, `specifiedBy` and
`directives`; interfaces have `query`, `mutation`, `subscription`, `directives` and `types`;
operations have `directives`. Fields and variants have `type` and `directives`; other expressions,
such as the items of a list, `type`; enum values `directives`.

| Member                              | Type                       | Description                                                                                                                                                                                                     |
| ----------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `directiveDefinitions`              | map of name to directive   | Of the model: the directives that every schema defines, by name. A directive has `description`, `arguments`, `repeatable` and `locations` (REQUIRED). The directives of GraphQL itself cannot be defined again. |
| `scalars`                           | map of scalar to reference | Of the model: the type that a scalar of the model is written as, instead of the GraphQL scalar that the exporter gives it, such as a type written as the custom scalar `Timestamp` for `date-time`. (`type`)    |
| `kind`                              | `scalar` or `interface`    | Of a type: `scalar` writes it as a custom scalar; `interface` writes a type whose expression is an object as an interface.                                                                                      |
| `type`                              | name                       | The scalar that the value is written as, such as `ID`. Of a type: references to the type are written as this scalar, and the type itself is not written.                                                        |
| `inputName`                         | name                       | Of a type written as an object type or a union: the name of its input object type.                                                                                                                              |
| `specifiedBy`                       | URL                        | Of a type written as a custom scalar: the URL of the specification of the scalar.                                                                                                                               |
| `types`                             | list of references         | Of an interface: types that its schema has besides those that its requests reach.                                                                                                                               |
| `query`, `mutation`, `subscription` | name                       | Of an interface: the names of its root types.                                                                                                                                                                   |
| `directives`                        | list of uses               | The directives used where the block is, in order, each `{ name, arguments }`.                                                                                                                                   |

## Export

### Files

Each interface with GraphQL requests has a file, at its namespace and its local identifier:
`storefront.graphql`, `admin/admin.graphql`. A schema has the types that its requests reach: through
their arguments and outputs, the fields of the types they reach, the interfaces that object types
implement, and the object types of the model that implement its interfaces; and the types of the
arguments of the model's directives; and the types that `types` of the interface's block adds, and
what they reach. A request with a `parent` is a field of the parent's object type, once a request
reaches it.

A file has the schema definition, when it needs one; the directive definitions, by name; the root
types, query, mutation and subscription; then the other definitions, by name. Fields, arguments
and enum values are in the order of the model. The files are formatted as graphql-js prints
schemas: descriptions are block strings, or quoted strings when a block string would not read
back as the description, and arguments are on one line unless one has a description.

### Names

The names of definitions, fields, arguments and enum values are those that the coverage matrix
gives. The definitions made for values that are not types of the model are named after where they
are: the type or the request, followed by the name of the field in PascalCase, such as
`OrderLines` for the field `lines` of `Order` and `SearchItemsSort` for the argument `sort` of
`searchItems`. The output of a request is `<Request>Output`, and its input `<Request>Input` when
it is one argument; the entries of a map are named after it, followed by `Entry`, such as
`ItemStockEntry`; the object types of variants are `<Union><Variant>`, and what is made for their
value `<Union><Variant>Value`; the types made for the arguments of a directive start with the
directive's name, such as `CostLimitsEntryInput` for the map `limits` of `@cost`. Input object
types end with `Input`.

Names are written as they are unless GraphQL cannot have them:

- a name with characters other than letters, digits and `_`, or that starts with a digit, is
  written with `_` for each of those characters, and `_` before a digit: `id-code` is `id_code`
  and `1st` is `_1st`;
- a name that starts with `__`, which GraphQL keeps for introspection, starts with one `_`;
- an enum value named `true`, `false` or `null`, which GraphQL reads as values, is written with
  `_` after the name, such as `true_`;
- a name that the scope has already is numbered, `_2` and on: a definition takes its name after
  the scalars of GraphQL, then the root types, then the types of the model with the names they
  give, then the definitions that the exporter names; fields, arguments and enum values take
  theirs in their order.

### Types of values

| Model                                                                         | GraphQL                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boolean`, `string`                                                           | `Boolean`, `String`.                                                                                                                                                                                      |
| `int8`, `int16`, `int32`, `uint8`, `uint16`                                   | `Int`, which has 32 bits.                                                                                                                                                                                 |
| `number`, `float32`, `float64`                                                | `Float`.                                                                                                                                                                                                  |
| `integer`, `int64`, `uint32`, `uint64`                                        | The custom scalars `BigInt`, `Int64`, `UInt32` and `UInt64`.                                                                                                                                              |
| `decimal`, `bytes`                                                            | The custom scalars `Decimal`, a string, and `Bytes`, a base64 string.                                                                                                                                     |
| `date`, `time`, `date-time`, `duration`, `uuid`                               | The custom scalars `Date`, `Time`, `DateTime`, `Duration` and `UUID`, strings.                                                                                                                            |
| `null`                                                                        | The custom scalar `Void`, which takes only null.                                                                                                                                                          |
| A reference to a type                                                         | The type's definition, in the form where the value is; the type's `type` from its block; a type that is not an object, a union or an enum, such as a list, is written as its expression where it is used. |
| An object, a union or an enum in a value                                      | An object type, a union or an input object type, or an enum, named after where it is: see [Names](#names).                                                                                                |
| A list                                                                        | A list of the items' type: `[String!]`, `[String]` for nullable items.                                                                                                                                    |
| A map                                                                         | A list of entries, `[TagsEntry!]`: an object type, or an input object type, with `key`, of the type of `keys`, and `value`.                                                                               |
| A constant                                                                    | The type of its JSON value: `String`, `Boolean`, `Int` for integers of 32 bits, `BigInt` for other integers, `Float`, `Void` for null, `[JSON]` for an array, `JSON` for an object.                       |
| A tuple                                                                       | `[JSON]`.                                                                                                                                                                                                 |
| An expression of no kind, and a type that holds itself through its expression | The custom scalar `JSON`, which takes any value.                                                                                                                                                          |

`scalars` of the model's block replaces the type that a scalar of the model is written as. `type`
of a block replaces the type of a field, a variant, the items of a list or the values of a map.
A value is non-null where it does not allow null: one that is not `nullable`, not `null`, and
not a union with a variant of only null; a field, too, only when it is `required`. The items of a
list are non-null unless they allow null; the key of an entry always is.

### JSON

Input types take the JSON values of the model, as variables of requests do, with these
differences:

- a map is a list of entries, `[{ key: "gift", value: { text: "Wrap it." } }]`, its keys of the
  type of `keys`;
- an enum value is its name, where the model's JSON has the `value` of the enum value if it has
  one;
- a value of a union is an object with one member, the variant it is a value of, such as
  `{ points: 7 }`;
- fields whose names GraphQL cannot have have the names that GraphQL writes, such as `id_code`.

Output types give the same values, but a value of a union is one of its members: a variant that
is not an object type has the value in the field `value`. Custom scalars take and give JSON
values as they are.

### Values

Defaults and the values of the arguments of directives are written as GraphQL values of their
types, as [JSON](#json) says: a value of a union in the first variant that the value is a value of
in the model, an enum value by its name, a map as a list of entries. A value that is not one of
its type is left out, as GraphQL would reject the schema. Custom scalars take the JSON values of
the scalar of the model that they are written for, such as strings for `Decimal`, and any value
otherwise; GraphQL writes an object only with keys that are names.

A use of a directive is written where its block is when the directive's `locations` include the
location there, once in a place unless the directive is `repeatable`, and only when its required
arguments have values. The values of arguments that the directive does not have are left out.

### What GraphQL needs

- Object types, interfaces and input object types have fields: one without any, such as an
  object of only `writeOnly` fields, gets the field `_` of type `Boolean`. So does the query type
  of an interface without queries, as every schema has one.
- An input object type needs values that do not hold themselves: a required field that holds its
  input object type, directly or through other required fields, is written as nullable; a field
  of a `@oneOf` input object type whose variants all hold it is written as `JSON`.
- GraphQL has no arguments of fields in other types than object types and interfaces: a request
  whose `parent` is not written as an object type is left out.

### Diagnostics

The exporter reports:

- `export-changed` for names that it changes, as [Names](#names) says; a variant without a name,
  which is named after its position, such as `variant5`; and object types and input object types
  without fields, and a query type without requests, which get the field `_`.
- `export-left-out` for a use of a directive without a value for a required argument; operations
  with a GraphQL binding that the provider sends, which GraphQL does not have; requests whose
  `parent` is not an object type, or that no request reaches; `streaming` other than the output of a
  subscription; uses of directives that `directiveDefinitions` does not have; types that hold
  themselves through their expressions, which are `JSON`; required fields of input object types that
  hold themselves, which are nullable, and the first field of a `@oneOf` input object type whose
  variants all hold it, which is `JSON`; defaults and values of arguments that are not values of
  their types; and the deprecation of arguments and input fields that have to be given.
- `export-ignored-member` for members of the block that an entity does not have, or that do not
  apply: those of the block of a type written with `type` or as its expression, `inputName` of a
  custom scalar or an enum, `specifiedBy` of a type that is not a custom scalar, and `kind:
interface` of a type that is not an object; the block of an operation without a GraphQL binding
  and of an interface without GraphQL requests; uses of directives where their locations do not
  allow them, or on the variants of unions that are only output; uses of a directive that is not
  repeatable after the first; and values of arguments that a directive does not have.

### Not in the files

GraphQL has no place for these, so the exporter leaves them out: the members of entities other
than those the coverage matrix names, such as `owner`, `domain`, `tags`, `aliases`, `properties`
and `links`, and the `lifecycle` of types and interfaces; the `title`, `summary` and `description`
of types written as no GraphQL type, such as a list; the deprecation of types, of the
outputs of requests, and of the members of unions; the description of a variant that names an
object type, where values are output; of expressions, `default` where values are
output, `examples`, `links`, and the constraints, such as `minLength`, `pattern` and `maximum`;
`readOnly` and `writeOnly` but for leaving fields out of input and output types; the ranges of
`int8`, `int16`, `uint8` and `uint16`, which are `Int`; whether an input value is absent or null;
`additionalFields` of objects; `discriminator` of unions; the types of the items of tuples; and
the `value` of enum values. Of operations: `errors`, which GraphQL reports in the `errors` of
responses, `examples`, `security` and `tags`; operations without a GraphQL binding, and message
exchanges, which the OpenAPI and AsyncAPI exporters write. Of interfaces: `provider`, `protocol`,
`version`, `contact`, `license`, `termsOfService`, `security` and `tagDefinitions`, and their
endpoints. Messages, channels and security schemes have no GraphQL form.
