# Composition

A model can live in one document or be split across many: down to single values, across
repositories and remote locations. Composition is structural; it is independent of the semantic
relationships between entities.

## Includes

An **include** is an object with exactly one member, `$include` or `$includeText`, whose value is a
URI reference (RFC 3986). Wherever it appears, it is replaced by what it points to:

| Member         | Replaced by                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| `$include`     | The value of a JSON or YAML document; with a fragment, the node the fragment's JSON Pointer selects in it. |
| `$includeText` | The content of a file, as a string. The reference has no fragment.                                         |

```yaml
oecm: '1.0'
description: { $includeText: ./docs/overview.md } # a scalar value
domains:
  payments: { $include: ./domains/payments.yaml } # a whole object
  cards: { $include: ./catalog.yaml#/domains/cards } # one node of another document
relationships: { $include: ./relationships.yaml } # a whole collection
```

Rules:

- An include object has no other members, and its value is a non-empty string. There is no merging
  of an include with sibling members.
- `$include` and `$includeText` are reserved: they MUST NOT appear as member names anywhere else.
- The reference is resolved against the URI of the document that contains the include. Relative
  references are the usual case.
- The fragment of an `$include` reference is a JSON Pointer (RFC 6901) in its URI fragment form:
  characters outside the fragment syntax are percent-encoded, so `/a b` is written `#/a%20b`. An
  empty fragment, or none, selects the whole document. A fragment that refers to the same document
  (`#/...`) selects a node of the including document.
- The included value may contain includes of its own; they are resolved against the URI of the
  document they are written in. When a JSON Pointer passes through an include, that include is
  resolved first.
- Resolving an include that is already being resolved, directly or through other includes, is a
  cycle and an error.
- The same content may be included in several places.
- Included nodes belong to the model of the including document: their entities are in that model's
  namespace, and their references are resolved there.

### Supported references

- **Local files:** relative references and `file:` URIs, inside the
  [allowed directories](#safe-resolution).
- **Remote content:** `https:` URIs, pinned in the [lock file](#remote-content-and-the-lock-file).
- Other schemes, including `http:`, are errors.

### Safe resolution

Models come from many hands, so resolving one MUST NOT read or fetch more than the user allows:

- **Allowed directories.** Local documents MUST be inside the allowed directories: by default the
  directory of a local root document, or the directories the user names (`oecm --root`). The check
  applies to the reference after `.` and `..` segments are removed, and again after symbolic
  links are followed. A local file elsewhere is an error (`include-not-allowed`).
- **Remote content stays remote.** A document read from an `https:` URI MUST NOT include local
  files (`include-not-allowed`); it may include other pinned remote content.
- **Allowed hosts.** A tool lets the user name the hosts that remote content may come from, such as
  `schemas.example.com`, or `*.example.com` for its subdomains (`oecm --allow-host`). Content from
  another host is then an error (`include-not-allowed`), even when the lock file pins it. Without
  such a list, any host whose content is pinned is allowed.
- **Redirects.** A tool follows a redirect only to an `https:` URI of the same origin (scheme, host
  and port), and at most a few times, five by default; another redirect is an error
  (`include-not-allowed`). The lock file pins the URI that was asked for.
- **Limits.** A tool limits the size of each document (`include-too-large`; 16 MiB by default),
  the size of all documents together and the number of nodes of the resolved model
  (`model-too-large`; 256 MiB and 1,000,000 nodes by default), and the time it waits for remote
  content (30 seconds by default). The user can change the limits.
- Tools never execute content, never fetch the `$schema` of a document, and treat everything they
  read as data.

### Content types

- `$include` reads JSON for files ending in `.json` and YAML otherwise, with the rules of
  [Documents](core.md#documents).
- `$includeText` reads UTF-8 text. A leading byte order mark is removed, and line endings are
  normalized to LF, so that the result does not depend on how a file was checked out.

## Aggregated models

A model lists other models in `models`. Each item is a model object, usually an include; a string
item is shorthand for `{ $include: <string> }`:

```yaml
# The central model of an organisation.
oecm: '1.0'
name: Example platform
models:
  - ./shared.oecm.yaml
  - ../orders-service/oecm.yaml
  - https://git.example.com/stock/raw/3f2a9c1/oecm.yaml
environments:
  production: { name: Production }
```

```yaml
# ../orders-service/oecm.yaml, owned by the orders team.
oecm: '1.0'
namespace: orders
components:
  orders-api:
    name: Orders API
    environments: [production] # the root namespace's production
```

- The entities of all models form one logical model. Every qualified identifier is defined once.
- Nested models MAY nest models of their own.
- A nested model's namespace is its own `namespace`, or that of its parent.
- When the same model is reached more than once (the same include target), it is aggregated once.
  Reaching it under different namespaces is an error.
- The format blocks of the models (`formats`) hold for the whole logical model: they are merged
  member by member, so that each model can give the format data of its own entities, such as the
  files of its protobuf packages. Two models that give different values to the same member are an
  error; a list is one value.
- A model can be validated on its own: references to entities that only other models define are
  then reported as unresolved, which a tool MAY report as warnings for a model checked alone
  (`oecm validate --partial`).

## Remote content and the lock file

Every `https:` reference MUST be pinned in the lock file, `oecm.lock.json` next to the root
document unless a tool is told otherwise:

```json
{
  "lockfileVersion": 1,
  "resources": {
    "https://git.example.com/stock/raw/3f2a9c1/oecm.yaml": {
      "integrity": "sha256-mZ3bYV1bJ9oxhH9Hk7Yh0m8c7oJm2m2q2Z8n2R1K0xI="
    }
  }
}
```

- `integrity` follows the Subresource Integrity syntax: `sha256-`, `sha384-` or `sha512-`, then the
  base64 digest of the exact bytes of the content.
- A tool MUST refuse remote content that is not pinned or whose digest differs.
- A tool MAY cache pinned content by digest and use the cache instead of the network, so that a
  pinned model can be resolved offline.
- Tools offer a way to create and update lock entries, which fetches the content and records its
  digest (`oecm lock`).

## Limits

Besides the limits of [Safe resolution](#safe-resolution), the number of nodes of the resolved
model is counted with repetitions: including the same content many times otherwise lets a small
set of documents expand without bound.

## Index

A large model can be read in part through its **index**: a JSON document, `oecm.index.json` next
to the root document by default, that says where each entity is written. A tool that needs a few
entities, and perhaps those they refer to, reads only the documents that hold them, and gets them
as the [normalized form](#normalized-form) has them. Schema:
[`index.schema.json`](../schemas/1.1/index.schema.json).

| Member         | Type                 | Description                                                                          |
| -------------- | -------------------- | ------------------------------------------------------------------------------------ |
| `indexVersion` | integer              | REQUIRED. `1`.                                                                       |
| `model`        | URI reference        | REQUIRED. The root document.                                                         |
| `documents`    | map of URI reference | REQUIRED. The SHA-256 integrity of every document of the model, as in the lock file. |
| `entities`     | map of index entries | REQUIRED. The entities, by qualified identifier, in document order.                  |

URI references are relative to the index for local documents. An index entry:

| Member       | Type                | Description                                                                                                                                        |
| ------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`       | string              | REQUIRED. The entity type, such as `component`.                                                                                                    |
| `collection` | string              | REQUIRED. The collection, such as `components`.                                                                                                    |
| `at`         | URI reference       | REQUIRED. The node of the entity, with a JSON Pointer as its fragment, such as `orders/oecm.yaml#/components/orders-api`.                          |
| `references` | map of JSON Pointer | The references of the entity in qualified form, by JSON Pointer from the entity, such as `/owner`.                                                 |
| `set`        | map of member       | Members that the normalized form gives otherwise than the document, by the pointer of the member: the inherited `language`, qualified `formerIds`. |

To read an entity, a tool resolves `at` as an [include](#includes) of that URI, with the same
[safe resolution](#safe-resolution), writes its references in qualified form and sets the members
of `set`. To read a **part** of an entity, such as its `description`, a tool resolves `at` with the
JSON Pointer of the part appended to its fragment: it reads only the documents on the way to the
part and those the part includes. The part's references are written in qualified form, and a part
under a member of `set` comes from `set`. A part that an entity does not have is left out.

An index is untrusted input, like a model. A tool reading through an index:

- MUST refuse an index that is not one of this version or does not follow its schema, whose `model`,
  `documents` or `at` are absolute paths or URIs other than `https:`, or whose `at` has no JSON
  Pointer as its fragment (`index-invalid`);
- MUST read only inside the allowed directories, by default the directory of the index, and refuse
  an index whose `model` is outside them (`index-invalid`); a document outside them is refused as
  for includes (`include-not-allowed`);
- MUST write the qualified references of an entry only into members that the entity has;
- MUST report an identifier that the index does not have (`index-unknown-entity`);
- MUST report a document that it reads whose integrity differs from the index's, or that the index
  does not list (`index-stale`): the model changed since the index was made.

The CLI writes the index with `oecm index`, and reads entities with
`oecm get oecm.index.json <id>... [--depth <n>] [--select <pointer>]...`. It writes them by
collection, as in the normalized form, with those they refer to up to `n` steps away. With
`--select`, it writes only the selected parts of each entity, by JSON Pointer, and follows only the
references in them.

## Normalized form

The normalized form is the layout-independent JSON form of a resolved model:

- the members of the root model except `$schema`, `namespace`, `models` and `formats`, and except
  `language` when the root model has no `name`;
- `nestedModels`, what the nested models say about themselves, when any of them does: for each
  nested model with a `name`, `title`, `description`, `links`, `revision`, `generatedAt`,
  `generator` or extensions, an object with these members, its `namespace` unless it is the root
  namespace, and, with a `name`, the `language` of the name, stated or inherited; in the order of
  their canonical forms;
- `formats`, the format blocks of all models merged, when any model has them;
- the `language` of the models given to each entity without its own, the language it inherits from
  its model;
- one member per collection that has entities in any model, holding the entities of all models,
  keyed by **qualified identifier**;
- every reference written in qualified form: `namespace/local-id`, or `local-id` for an entity of
  the root namespace;
- everything else as it is in the resolved model.

Two layouts of the same model MUST have the same normalized form. Normalized forms are compared,
and hashed, in the JSON Canonicalization Scheme (RFC 8785).
