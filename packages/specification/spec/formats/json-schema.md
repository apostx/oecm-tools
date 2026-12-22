# JSON Schema

Identifier: `json-schema`. Status: **supported**. Every keyword of JSON Schema 2020-12 has a place in
the model: in the [type expressions](../modules/contracts.md#type-expressions) of the contracts
module, or in the format block of an expression.

- **Version:** JSON Schema 2020-12.
- **Validator:** the export tests check every file against the 2020-12 meta-schema and compile it
  with Ajv 8 (`Ajv2020`, strict about keywords), validate sample values that the model accepts and
  rejects, and read every file back: every type, in its own file and in `$defs`, has what the model
  gives it.
- **Output:** one file for each [type](../modules/contracts.md#types),
  `<namespace>/<local identifier>.schema.json`, or `<local identifier>.schema.json` in the root
  namespace. The OpenAPI exporter writes type expressions as this page says too, and the AsyncAPI
  exporter in draft-07, as [its page](asyncapi.md#schemas) says.

## Coverage matrix

The block is the `json-schema` [format block](#format-block) of an expression.

### Core

| JSON Schema                                                        | Model                                                                                                                                        |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `$schema`                                                          | Always `https://json-schema.org/draft/2020-12/schema`, at the root of a file.                                                                |
| `$id`                                                              | `id` of the block of a type, at the root of the type's own file.                                                                             |
| `$vocabulary`                                                      | `vocabulary` of the block of a type, at the root of the type's own file.                                                                     |
| `$ref`                                                             | An expression with `type`, and each type of `extends`: `#` for the type of the file, `#/$defs/<key>` for other types.                        |
| `$defs`                                                            | The types that the file's type refers to, directly or through other types, by [key](#files).                                                 |
| `$anchor`                                                          | `anchor` of the block.                                                                                                                       |
| `$dynamicAnchor`                                                   | `dynamicAnchor` of the block.                                                                                                                |
| `$dynamicRef`                                                      | `dynamicRef` of the block.                                                                                                                   |
| `definitions`, `dependencies`, `$recursiveAnchor`, `$recursiveRef` | Deprecated by JSON Schema 2020-12: `$defs`, `dependentSchemas` and `dependentRequired`, `$dynamicAnchor` and `$dynamicRef` take their place. |
| `$comment`                                                         | `comment` of the block.                                                                                                                      |
| A `$ref` to a schema of another document                           | The schema, as a type of the model: the exporter writes it in `$defs`.                                                                       |

### Applicators

| JSON Schema                 | Model                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| `properties`                | `fields`: one property for each field, by `name`, in order.                                              |
| `additionalProperties`      | The values of a `map`; `additionalFields` of an object.                                                  |
| `propertyNames`             | `keys` of a map; `propertyNames` of the block.                                                           |
| `patternProperties`         | `patternProperties` of the block.                                                                        |
| `items`                     | The items of a `list`; the `rest` of a tuple.                                                            |
| `prefixItems`               | `tuple`.                                                                                                 |
| `contains`                  | `contains` of the block.                                                                                 |
| `oneOf`                     | `union`, one subschema for each variant; the values of an `enum` that have more than a name and a value. |
| `anyOf`                     | `union` with `union: anyOf` in its block; `anyOf` of the block.                                          |
| `allOf`                     | `extends`, a `$ref` for each type; `allOf` of the block.                                                 |
| `not`, `if`, `then`, `else` | The members of the block with these names.                                                               |
| `dependentSchemas`          | `dependentSchemas` of the block.                                                                         |
| `unevaluatedProperties`     | `additionalFields` of an object that extends others; `unevaluatedProperties` of the block.               |
| `unevaluatedItems`          | `unevaluatedItems` of the block.                                                                         |
| A schema that is `true`     | An expression without a kind, written `{}`.                                                              |
| A schema that is `false`    | An expression whose block has `not` with an expression without a kind.                                   |

### Validation

| JSON Schema                                                                | Model                                                                              |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `type`                                                                     | The kind and the [scalar](#scalars); `null` too when the expression is `nullable`. |
| `type` with several types                                                  | A `union` of expressions of these types.                                           |
| `enum`                                                                     | `enum`: the `value` of each value, else its `name`.                                |
| `const`                                                                    | `const`.                                                                           |
| `minLength`, `maxLength`, `pattern`                                        | The constraints of the `string` scalar.                                            |
| `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` | The constraints of numeric scalars other than `decimal`.                           |
| `minItems`, `maxItems`, `uniqueItems`                                      | The constraints of lists and tuples.                                               |
| `required`                                                                 | The fields with `required: true`.                                                  |
| `minContains`, `maxContains`, `minProperties`, `maxProperties`             | The members of the block with these names.                                         |
| `dependentRequired`                                                        | `dependentRequired` of the block.                                                  |

### Formats, content and annotations

| JSON Schema             | Model                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`                | `format` of a string; the [scalar](#scalars), such as `int32` or `date-time`.                                                                 |
| `contentEncoding`       | `base64` for the `bytes` scalar; `contentEncoding` of the block, instead.                                                                     |
| `contentMediaType`      | `contentMediaType` of the block.                                                                                                              |
| `contentSchema`         | `contentSchema` of the block.                                                                                                                 |
| `title`                 | `title`; of a type without one, its [contract name](../modules/contracts.md#contract-names); of an enum value, see [enums](#types-of-values). |
| `description`           | `description`; of a type, its `summary` and `description`, with an empty line between them.                                                   |
| `default`               | `default`.                                                                                                                                    |
| `examples`              | `examples`.                                                                                                                                   |
| `deprecated`            | `deprecated`, `true` when it gives a reason; of a type without it, `true` when its `lifecycle` is `deprecated` or `retired`.                  |
| `readOnly`, `writeOnly` | `readOnly` and `writeOnly` of fields.                                                                                                         |
| Other keywords          | [Extensions](../core.md#extensions) of expressions, fields, variants and enum values, with their `x-` names.                                  |

## Format block

Schema: [`formats/json-schema.schema.json`](../../schemas/1.1/formats/json-schema.schema.json).
Expressions, fields and variants have the block; so do types, which also have `id` and
`vocabulary`. Subschemas in it are type expressions of the model, with blocks of their own.

| Member                                                                    | Type                                    | Description                                                                              |
| ------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `id`                                                                      | URI                                     | Of a type: the `$id` of its file.                                                        |
| `vocabulary`                                                              | map of URI to boolean                   | Of a type: the `$vocabulary` of its file, for a meta-schema.                             |
| `comment`                                                                 | string                                  | `$comment`.                                                                              |
| `anchor`, `dynamicAnchor`                                                 | string                                  | `$anchor` and `$dynamicAnchor`: a letter or `_`, then letters, digits, `-`, `.` and `_`. |
| `dynamicRef`                                                              | URI reference                           | `$dynamicRef`.                                                                           |
| `union`                                                                   | `oneOf` or `anyOf`                      | Of a union: the keyword it is written with; `oneOf` without it.                          |
| `not`, `if`, `then`, `else`, `contains`, `propertyNames`, `contentSchema` | type expression                         | The keywords with these names.                                                           |
| `allOf`, `anyOf`                                                          | list of type expressions                | The keywords with these names; `allOf` follows the types of `extends`.                   |
| `patternProperties`                                                       | map of regular expression to expression | `patternProperties`.                                                                     |
| `dependentSchemas`                                                        | map of member name to type expression   | `dependentSchemas`.                                                                      |
| `dependentRequired`                                                       | map of member name to list of names     | `dependentRequired`.                                                                     |
| `unevaluatedItems`, `unevaluatedProperties`                               | boolean or type expression              | The keywords with these names.                                                           |
| `minContains`, `maxContains`, `minProperties`, `maxProperties`            | integer ≥ 0                             | The keywords with these names.                                                           |
| `contentEncoding`, `contentMediaType`                                     | string                                  | The keywords with these names, such as `base64url` and `application/json`.               |

## Export

### Files

A type's file has its schema at the root and, in `$defs`, the schemas of the types it refers to,
directly or through other types, so each file stands alone. The key of a type in `$defs` is its
contract name; where two types of the file have the same name, it is the type's package and name,
such as `acme.billing.v1.Money`. A `$ref` writes the key as a JSON Pointer token in a URI fragment:
`~` and `/` as `~0` and `~1`, and characters that a fragment cannot hold percent-encoded. `$id` and
`$vocabulary` are written only in the type's own file: in `$defs`, `$id` would change what the
references inside the schema mean.

### Scalars

| Scalar                                           | Schema                                                |
| ------------------------------------------------ | ----------------------------------------------------- |
| `boolean`, `string`, `integer`, `number`, `null` | `type` with the same name.                            |
| `bytes`                                          | `type: string`, `contentEncoding: base64`.            |
| `int8` … `int64`, `uint8` … `uint64`             | `type: integer`, `format` with the scalar's name.     |
| `float32`, `float64`                             | `type: number`, `format: float` and `format: double`. |
| `decimal`                                        | `type: string`, `format: decimal`.                    |
| `date`, `time`, `date-time`, `duration`, `uuid`  | `type: string`, `format` with the scalar's name.      |

The integer and number formats are those of the OpenAPI format registry; JSON Schema validators
treat formats they do not know as annotations.

### Types of values

- **Nullable:** `null` is added to `type`, and to `enum`; a constant becomes an `enum` of it and
  `null`; a union gets a `{ "type": "null" }` variant; a reference becomes an `anyOf` of the `$ref`
  and `{ "type": "null" }`.
- **Objects:** the properties of the fields, in order, and `required`. An object that extends
  other types is an `allOf` of a `$ref` to each of them, with its own properties, and its
  `additionalFields` is written as `unevaluatedProperties`, which sees the properties of the types
  it extends. A schema that forbids other members cannot be extended this way, so when a type it
  extends, or a type that one extends, has `additionalFields` other than `true` or
  `unevaluatedProperties` in its block other than `true`, the object gets the fields of the types
  it extends as properties of its own, before its own fields, and no `allOf` for them.
- **Unions:** `oneOf`, or `anyOf` when the block says so, with a subschema for each variant. With a
  `discriminator`, each variant that is an object gets the discriminator field as required, with
  the variant's name as its `const`, unless the field has a `const` already.
- **Enums:** an `enum` of the values when each value has only a `name`, or a `value` equal to it.
  Otherwise, `oneOf` with a `const` subschema for each value: with `title`, the name, when it
  differs from the value, and the value's `description`, `deprecated` and extensions. `type` is
  written when all values have the same JSON type.
- **Tuples:** `prefixItems`, and `items: false` without `rest`; with `rest: true`, no `items`.
- **Maps:** `additionalProperties` describes the values. JSON writes keys as strings: `keys` whose
  values are strings, or that allow any value, are written as `propertyNames`; integer keys as a
  string `pattern` of decimal digits, with `-` for signed integers; boolean keys as `"false"` and
  `"true"`.

### Keywords of the block

The keywords of the block are written next to those the expression gives. Where both give one:
`allOf` gets the block's subschemas after those of `extends`; the block's `anyOf` or
`propertyNames` is written in a subschema of `allOf` of its own, so that both apply; the block's
`contentEncoding` replaces the `base64` of `bytes`.

### Order

Keywords are written in a fixed order: identifiers and anchors, annotations, `$ref`, `type` and
the validation keywords by the kind of value they apply to, applicators, `default` and `examples`,
then extensions, sorted; `$defs` last, with its keys sorted. Properties follow the order of the
fields.

### Diagnostics

The exporter reports:

- `export-left-out` for an anchor that another schema of the same file has already, as anchors must
  differ within a document; the keys of a map that are not strings, integers or booleans, which JSON
  object members cannot have; and `unevaluatedProperties` in the block of an object whose
  `additionalFields` is written as `unevaluatedProperties` already.
- `export-ignored-member` for members of the block of entities other than types, of the model, and
  `union` in the block of an expression that is not a union.

### Not in the files

JSON Schema has no place for these, so the exporter leaves them out: the members of types as
entities, such as `owner`, `domain`, `package` (other than in `$defs` keys), `tags`, `aliases`,
`properties` and `links`; the `links` of expressions; the reason that a `deprecated` string gives;
the names of variants without a discriminator; the lengths of `bytes`, which count bytes and not
the characters of the base64 text; and `precision`, `scale` and the bounds of `decimal` numbers,
which JSON holds as strings. Operations, messages, channels and security schemes are written by
the OpenAPI and AsyncAPI exporters; the entities of the other modules have no JSON Schema form.
