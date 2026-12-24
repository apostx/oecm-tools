# Conformance

## Conforming models

A model conforms to this specification when, after its includes are resolved:

1. every document follows the rules of [Documents](core.md#documents);
2. its includes follow the rules of [Composition](composition.md);
3. the root model and every nested model are valid against the
   [model schema](../schemas/1.1/model.schema.json);
4. no qualified identifier is defined twice;
5. every reference resolves to an entity of a type the referring member allows;
6. no containment hierarchy forms a cycle;
7. the rules of each module are met.

## Conforming tools

- A **validator** reports every violation of the rules above.
- A **resolver** produces the [normalized form](composition.md#normalized-form) of a conforming
  model. Two resolvers produce the same normalized form for the same model.
- An **exporter** produces a format from a conforming model, as the format's page in
  [Formats](formats/README.md) describes: everything the model holds that the format can express,
  and the same output for the same model. What the format cannot hold at all, such as a kind of
  entity it has no place for, the format's page lists. What the format could hold, but not as the
  model gives it, the exporter writes another way and reports with `export-changed`, or leaves out
  and reports with `export-left-out`. These are warnings, as the output is still valid in the
  format; tools SHOULD offer a way to treat them as errors and write nothing, such as
  `oecm export --strict`.

## Format support

A format is officially supported, for a version of it, when:

1. its page has a **coverage matrix**: every construct of the format, as its official definition
   names it, mapped to the shared concept or format block that holds it, or to a reason why the
   model need not hold it, such as being derived from other constructs or outside the document;
2. its **format block**, if any, has a schema;
3. **export tests** exercise every row of the matrix, compare the output with expected files, and
   check it with the format's official validator or parser where one exists;
4. a row that is not written gives one of the reasons that the
   [list of formats](formats/README.md#page-of-a-format) fixes, and each text of the test models,
   such as a name or a description, is in the output, in a diagnostic, or among what the format's
   page says it has no place for;
5. exporting the same model twice gives byte-identical output, and a model split over files gives
   the same output as its bundle.

A format whose matrix has constructs that the model does not cover yet, or does not hold because
they are presentation or not model data, is **partial**: its page and the
[list of formats](formats/README.md) say which. The [coverage report](https://github.com/oecm-org/oecm-tools/blob/main/docs/coverage-report.md)
sums up every format.

## Diagnostics

The [reference tooling](https://github.com/oecm-org/oecm-tools) reports problems with the following codes. Other tools MAY use them.

| Code                         | Severity | Meaning                                                                                                                                             |
| ---------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parse-error`                | error    | The document is not well-formed JSON or YAML.                                                                                                       |
| `duplicate-key`              | error    | A mapping has the same key twice.                                                                                                                   |
| `unsupported-yaml`           | error    | A YAML feature that JSON cannot express: tags, anchors, aliases, several documents, non-scalar keys, `.inf` or `.nan`.                              |
| `include-invalid`            | error    | An include has other members, a value that is not a non-empty string, or a fragment in `$includeText`.                                              |
| `include-not-found`          | error    | The included document cannot be read.                                                                                                               |
| `include-pointer-not-found`  | error    | The JSON Pointer of an include selects nothing.                                                                                                     |
| `include-cycle`              | error    | An include depends on itself.                                                                                                                       |
| `include-unsupported-scheme` | error    | The reference uses a scheme other than `file:` or `https:`.                                                                                         |
| `include-unpinned`           | error    | Remote content has no entry in the lock file.                                                                                                       |
| `include-integrity-mismatch` | error    | Remote content differs from its lock entry.                                                                                                         |
| `include-not-allowed`        | error    | The reference reaches a local file outside the allowed directories, a local file from remote content, or a redirect to another origin.              |
| `include-too-large`          | error    | A document is larger than the tool's size limit.                                                                                                    |
| `model-too-large`            | error    | The documents of the model together, or the resolved model, exceed the tool's size limit.                                                           |
| `index-invalid`              | error    | An index is not JSON, not an index of this version, breaks its schema, or points outside the allowed directories.                                   |
| `index-unknown-entity`       | error    | An entity is asked for that the index does not have.                                                                                                |
| `index-stale`                | error    | A document read through an index differs from the one the index was made of, or is not in it.                                                       |
| `missing-version`            | error    | The root model has no `oecm` member.                                                                                                                |
| `unsupported-version`        | error    | The tool does not support the model's version.                                                                                                      |
| `version-mismatch`           | error    | A nested model states another version than the root model.                                                                                          |
| `model-namespace-conflict`   | error    | The same model is aggregated under different namespaces.                                                                                            |
| `format-block-conflict`      | error    | Two models give different values to the same member of their format blocks.                                                                         |
| `unknown-member`             | error    | A member that the schema does not allow.                                                                                                            |
| `missing-member`             | error    | A required member is missing.                                                                                                                       |
| `invalid-type`               | error    | A value has the wrong JSON type.                                                                                                                    |
| `invalid-value`              | error    | A value breaks a constraint of the schema, such as a pattern or an allowed value.                                                                   |
| `invalid-identifier`         | error    | A collection key is not a valid local identifier.                                                                                                   |
| `duplicate-id`               | error    | A qualified identifier is defined more than once.                                                                                                   |
| `unknown-reference`          | error    | A reference names no entity.                                                                                                                        |
| `wrong-reference-type`       | error    | A reference names an entity of a type the member does not allow.                                                                                    |
| `ambiguous-reference`        | warning  | A `local-id` reference resolves in the model's namespace while the root namespace has an entity of the same local identifier.                       |
| `former-identifier`          | warning  | A reference names an entity by a former identifier.                                                                                                 |
| `migrate-remote`             | warning  | `oecm migrate`: a remote document needs changes, which are not made.                                                                                |
| `containment-cycle`          | error    | A containment hierarchy, such as a `parent` chain, or a `derivedFrom` chain forms a cycle.                                                          |
| `duplicate-name`             | error    | Two things that need different names have the same name, such as two columns of a table.                                                            |
| `unknown-name`               | error    | A name that must name something, such as a column of a key, names nothing.                                                                          |
| `export-missing-member`      | error    | An exporter needs a member that the entity does not have, such as the owner a format requires.                                                      |
| `export-invalid-name`        | error    | Two identifiers become the same in the export format, or one cannot be written there, and the exporter cannot write them another way.               |
| `export-changed`             | warning  | The format cannot hold a name, number or path as the model gives it, or needs one the model lacks; the exporter writes another one, which it names. |
| `export-ignored-member`      | warning  | A member of a format block does not apply to what the entity becomes in the format; the exporter leaves it out.                                     |
| `export-left-out`            | warning  | The format cannot hold an entity, a relationship or a value as the model gives it; the exporter leaves it out.                                      |
