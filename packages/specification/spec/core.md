# Core

The core defines how models are written and how their entities are identified and related. The
[modules](modules/README.md) define the entity types.

## Documents

A document is a JSON text (RFC 8259) or a YAML 1.2 stream with exactly one document, whose root is
an object. YAML documents MUST stay within what JSON can express:

- every mapping key is a string (a plain scalar key such as `123` is read as the string `"123"`);
- no mapping has the same key twice;
- only the tags of the YAML 1.2 core schema are used, and only implicitly;
- anchors and aliases are not used;
- the special floating-point values `.inf`, `-.inf` and `.nan` are not used.

Files SHOULD be encoded in UTF-8. JSON documents SHOULD use the extension `.json`, YAML documents
`.yaml` or `.yml`. A model meant to be found by tools SHOULD be named `oecm.yaml` or
`<name>.oecm.yaml`.

## Models

A model is an object with these members:

| Member             | Type            | Description                                                                                                      |
| ------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `$schema`          | string          | OPTIONAL. URI of the JSON Schema, for editors. Tools do not fetch it.                                            |
| `oecm`             | string          | The version of the specification the model is written for. REQUIRED in the root model.                           |
| `id`               | local id        | OPTIONAL. A stable identifier of the model, never changed, which tools keep data by, such as saved views.        |
| `name`             | string          | OPTIONAL. The name of the model, such as the system or organisation it describes.                                |
| `title`            | string          | OPTIONAL. Its name in English ([Names and languages](#names-and-languages)).                                     |
| `language`         | language tag    | OPTIONAL. The language of the names in the model ([Names and languages](#names-and-languages)).                  |
| `description`      | Markdown text   | OPTIONAL. What the model covers.                                                                                 |
| `links`            | list of links   | OPTIONAL. Where to read more about the model ([Links](#links)), such as its decision records.                    |
| `formats`          | format blocks   | OPTIONAL. Data about the whole model that only one export format needs ([Format blocks](#format-blocks)).        |
| `revision`         | string          | OPTIONAL. The revision of the model, such as a version number or a commit; it changes with every change.         |
| `generatedAt`      | date-time       | OPTIONAL. When the model was produced ([Text](#text)).                                                           |
| `generator`        | object          | OPTIONAL. The tool that produced the model: its `name` (REQUIRED) and `version`.                                 |
| `reliabilityRules` | object          | OPTIONAL, in the root model only. How tools compute reliability ([Knowledge](modules/knowledge.md#reliability)). |
| `namespace`        | namespace       | OPTIONAL. The namespace of the entities this model defines ([Namespaces](#namespaces)).                          |
| `models`           | list of models  | OPTIONAL. Nested models aggregated into this one ([Composition](composition.md#aggregated-models)).              |
| collections        | map of entities | One member per collection of the [modules](modules/README.md), such as `components`.                             |
| `x-*`              | any             | [Extensions](#extensions).                                                                                       |

No other members are allowed. Collections that would be empty MAY be left out.

## Versions

The `oecm` member holds `MAJOR.MINOR`, such as `"1.0"`; in YAML it SHOULD be quoted so that it is
read as a string.

- A minor version only adds to the specification; a major version can change it. A tool reads
  models of its version and of the earlier minor versions of the same major version:
  [Compatibility](compatibility.md).
- A nested model MAY state `oecm`; if it does, the version MUST be the same as the root model's.

## Collections and entities

A collection is a model member whose value is an object that maps local identifiers to entities:

```yaml
oecm: '1.0'
domains:
  payments:
    name: Payments
  card-payments:
    name: Card payments
    parent: payments
```

- Each collection holds entities of one entity type, named in the singular (`domains` holds
  `domain` entities). The modules define the collections, their entity types and their members.
- The key is the entity's local identifier; an entity has no separate identifier member.
- Every entity type has the [common members](#common-members); modules add their own.
- Entities are objects with a fixed set of members, plus [extensions](#extensions).

## Identifiers

### Local identifiers

A local identifier is a string of lowercase ASCII letters and digits, in groups separated by a
single `-`, `_` or `.`, at most 100 characters long: it matches `^[a-z0-9]+([._-][a-z0-9]+)*$`.
Identifiers SHOULD NOT change; an entity that is renamed keeps its identifier. When an identifier
changes nonetheless, the entity lists the identifiers it had in `formerIds`, written as references
in its model's namespace, such as `old-name` or `billing/old-name`:

- A reference that names no entity but a former identifier resolves to the entity, with a warning.
- A former identifier MUST NOT be the identifier of an entity, nor a former identifier of another.
- The normalized form writes former identifiers in qualified form.

### Namespaces

A namespace has the same syntax as a local identifier, at most 63 characters long.

- A model with a `namespace` member defines its entities in that namespace.
- A nested model without `namespace` uses the namespace of the model it is nested in.
- A root model without `namespace` defines its entities in the **root namespace**.

The **qualified identifier** of an entity is `namespace/local-id`, or just `local-id` in the root
namespace. A qualified identifier names exactly one entity, across all entity types: every entity
is defined in exactly one place, and other models refer to it.

### References

A reference is a string that names an entity:

| Form                 | Meaning                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `local-id`           | The entity in the namespace of the referring model; if there is none, the one in the root namespace. |
| `namespace/local-id` | The entity in that namespace.                                                                        |
| `/local-id`          | The entity in the root namespace.                                                                    |

A reference is resolved in the namespace of the model whose entity contains it, after includes are
resolved ([Composition](composition.md)). Every member that holds a reference says which entity
types it may refer to; a reference to a missing entity, or to one of another type, is an error.
When a `local-id` reference resolves in the referring model's namespace while the root namespace
also has an entity with that local identifier, validators report a warning; writing `/local-id` or
`namespace/local-id` removes it.

## Common members

### Every entity

| Member               | Type                                            | Description                                                                                     |
| -------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `name`               | string                                          | The name people use for the entity. Tools fall back to the local identifier.                    |
| `title`              | string                                          | A human-friendly name in English ([Names and languages](#names-and-languages)).                 |
| `language`           | language tag                                    | The language of the entity's names ([Names and languages](#names-and-languages)).               |
| `summary`            | string                                          | One sentence, plain text, saying what the entity is or does. Used for overviews.                |
| `description`        | Markdown text                                   | Everything else worth reading about the entity.                                                 |
| `aliases`            | list of strings                                 | Other names the entity is known by, such as abbreviations and former names.                     |
| `tags`               | list of strings                                 | Free labels for grouping and selection.                                                         |
| `properties`         | map of string → scalar                          | Further facts as key-value pairs; values are strings, numbers or booleans.                      |
| `links`              | list of [links](#links)                         | Where to read more about the entity.                                                            |
| `documentation`      | list of [document locators](#document-locators) | Documents of the model, or places in them, that describe the entity.                            |
| `formats`            | [format blocks](#format-blocks)                 | Data that only one export format needs.                                                         |
| `citations`          | list of citations                               | Where the entity's claims come from ([Knowledge](modules/knowledge.md)).                        |
| `alternatives`       | list of alternatives                            | Other values that sources give its members ([Knowledge](modules/knowledge.md)).                 |
| `reliability`        | number                                          | How far the entity can be relied on, from 0 to 1 ([Knowledge](modules/knowledge.md)).           |
| `formerIds`          | list of strings                                 | Identifiers that the entity had before ([Local identifiers](#local-identifiers)).               |
| `environments`       | list of references                              | The only environments the entity is in ([Presence in environments](#presence-in-environments)). |
| `exceptEnvironments` | list of references                              | The environments the entity is not in ([Presence in environments](#presence-in-environments)).  |
| `x-*`                | any                                             | [Extensions](#extensions).                                                                      |

All of them are OPTIONAL. Lists MUST NOT contain the same item twice.

### Names and languages

English is the base language of models. Names are kept as the systems that a model describes have
them, in whatever language, such as the French names of a legacy database; `title` gives the
English name beside them, and is never a translation of English names into other languages.

- `title` is a human-friendly name in English, for displays, such as `title: Customer addresses`
  for the table `CLI_ADRESSES`. Tools display `title`, then `name`, then the local identifier.
  Exporters write it where the format has a display name or a title.
- `language` is the language of the names of an object and of the objects it holds, as a BCP 47
  language tag, such as `fr` or `fr-CA`. It is inherited: an object without one has the language
  of the object it is in, an entity that of its model, a nested model that of the model it is
  nested in, and the root model English. Names in another language than their surroundings, such
  as one English column of a French table, state their own.

Models, entities, type expressions (with fields, variants and errors), and the **named inner
objects** have both. The named inner objects are the enums and their values, columns, primary
keys, indexes, checks, relations and derivations of the data module, and the enum values and
channel parameters of the contracts module.

Glossaries, topics and terms MAY also give their names and texts in further languages, as a
multilingual vocabulary does, in `translations` from version 1.1 on
([Translations](modules/glossary.md#translations)).

### Presence in environments

Something that exists only in some environments, such as a table that is not in production yet,
or a column that only the test database has, says where:

| Member               | Type               | Description                                             |
| -------------------- | ------------------ | ------------------------------------------------------- |
| `environments`       | list of references | Present only in these environments. (`environment`)     |
| `exceptEnvironments` | list of references | Present in every environment but these. (`environment`) |

- An object has at most one of them; without either, it is present wherever what holds it is.
- Entities, type expressions and the named inner objects have them. An inner object is present
  only where its entity is too.
- They state the intended presence. Where a deployment says that a component runs in an
  environment, the deployment is the record of it; `environments` summarises it.

### Owned entities

Entity types that describe things people build, run or are responsible for also have:

| Member      | Type      | Description                                                                                                                            |
| ----------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `owner`     | reference | The group or person responsible for the entity (`group`, `person`).                                                                    |
| `lifecycle` | string    | Where the entity is in its life. Known values: `planned`, `experimental`, `active`, `deprecated`, `retired`. Other values are allowed. |

Known lifecycle values:

- `planned`: decided or proposed, not built yet;
- `experimental`: built, not yet relied upon;
- `active`: in use (assumed when `lifecycle` is left out);
- `deprecated`: still in use, being phased out;
- `retired`: no longer exists; kept for history.

### Links

| Member    | Type          | Description                                                                                                              |
| --------- | ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `url`     | URI           | REQUIRED. Absolute URI of the resource.                                                                                  |
| `title`   | string        | What the link opens.                                                                                                     |
| `type`    | string        | What kind of resource it is, such as `documentation`, `runbook`, `dashboard`; `adr` for an architecture decision record. |
| `formats` | format blocks | Data of the link that only one export format needs ([Format blocks](#format-blocks)).                                    |

### Technologies

Components, resources and interactions list the `technologies` they are built with or run on. Each
item is the name of a technology, such as `Kotlin`, or an object:

| Member    | Type   | Description                                                                                                                                  |
| --------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`    | string | REQUIRED. The name, such as `Kotlin` or `PostgreSQL`.                                                                                        |
| `kind`    | string | What kind of technology it is. Known values: `language`, `runtime`, `framework`, `library`, `product`, `platform`. Other values are allowed. |
| `version` | string | The version, such as `21`.                                                                                                                   |

```yaml
technologies:
  - { name: Kotlin, kind: language }
  - { name: JVM, kind: runtime, version: '21' }
  - { name: Spring Boot, kind: framework }
```

### Document locators

A document locator names a [document](modules/documents.md) of the model, or a place in it. It
names the place one way at most: by `operationId`, by `method` with `path`, by `channel` (with
`message`), or by `pointer` (`invalid-value`).

| Member        | Type         | Description                                                                      |
| ------------- | ------------ | -------------------------------------------------------------------------------- |
| `document`    | reference    | REQUIRED. The document. (`document`)                                             |
| `operationId` | string       | The operation, by its operationId in an OpenAPI or AsyncAPI document.            |
| `method`      | string       | The HTTP method of an OpenAPI operation, in lowercase; needs `path`.             |
| `path`        | string       | The path template of an OpenAPI operation, such as /orders/{id}; needs `method`. |
| `channel`     | string       | The channel of an AsyncAPI document.                                             |
| `message`     | string       | A message of the channel; needs `channel`.                                       |
| `pointer`     | JSON Pointer | A place in the document, such as /components/schemas/Order.                      |
| `label`       | string       | What the place is called, for readers, such as a gRPC method of a protobuf file. |

### Text

- Members documented as **Markdown text** hold CommonMark. Consumers SHOULD NOT render raw HTML in
  it and SHOULD NOT load remote resources it refers to without a user's action.
- Other strings are plain text.
- Members documented as **date-time** hold a date, such as `2026-05-04`, or a date and time with
  its offset as in RFC 3339, such as `2026-05-04T10:00:00Z`; the seconds may be left out, as in
  `2026-05-04T10:00Z`. A date alone stands for its start in UTC where a time is needed.

## Relationships

Relationships that no specialised collection covers are entities of the `relationships`
collection (entity type `relationship`):

| Member   | Type      | Description                                                                                                                                                                                                   |
| -------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`   | string    | REQUIRED. The kind of relationship, read as "source type target". Known values: `depends-on`, `replaces`, `related-to`; modules add more. Other values are allowed and have the syntax of a local identifier. |
| `source` | reference | REQUIRED. The entity the relationship starts at (any entity type).                                                                                                                                            |
| `target` | reference | REQUIRED. The entity it points to (any entity type).                                                                                                                                                          |

and the [common members](#every-entity).

```yaml
relationships:
  billing-replaces-invoicing:
    type: replaces
    source: billing
    target: legacy-invoicing
```

Relationships, including those expressed by reference members such as a component's `system`, MAY
form cycles. Containment hierarchies, such as a chain of `parent` references, MUST NOT.

## Format blocks

The `formats` member of a model, of an entity, and of inner objects where a module allows it, maps
format identifiers to format blocks: data that only that export format needs, such as tool-specific
annotations of a catalog. Each [format](formats/README.md) defines its identifier and the schema
of its block. Keys that are not identifiers of a format of this version are errors. The blocks of
aggregated models are merged into those of the logical model
([Aggregated models](composition.md#aggregated-models)). Presentation (views, styles, layouts,
colours) has no format block: the optional [views module](modules/views.md) holds it.

## Extensions

Every object with a fixed set of members (models, entities and their inner objects) accepts
members whose names start with `x-`. Their values are any JSON. Names SHOULD have the form
`x-<vendor>-<name>`. Maps whose keys are data (collections, `properties`, `formats`) do not take
extensions, nor do format blocks, which follow the schemas of their formats.

Tools MUST preserve extensions when they resolve and bundle models, and in the normalized form
wherever it keeps the object that holds them; they MUST ignore extensions they do not know.

## Schema annotations

The JSON Schemas in [`schemas/`](../schemas/1.1/) use two annotation keywords, so that tools can
find entities and references without knowing the modules:

- `x-oecm-collection` on the schema of a collection: the entity type of its entities;
- `x-oecm-ref` on the schema of a reference: an object whose `types` lists the entity types the
  reference may point to (an empty list means any), and whose `containment`, when `true`, marks the
  reference as a step of a containment hierarchy, which must not form a cycle.
