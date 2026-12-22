# Architecture decision records

Decisions that shape the Open Enterprise Context Model, in the order they were made. Each record
states the context, the decision and its consequences.

| #                                                   | Decision                                               | Status                                                                       |
| --------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [0001](0001-superset-model-export-only.md)          | A superset model, used for export only                 | accepted                                                                     |
| [0002](0002-shared-concepts-and-format-blocks.md)   | Shared concepts with format blocks, no presentation    | presentation superseded by [0010](0010-optional-presentation.md)             |
| [0003](0003-one-contract-model.md)                  | One protocol-independent contract model                | accepted                                                                     |
| [0004](0004-identifiers-and-relationships.md)       | Identifiers, namespaces and typed relationships        | accepted                                                                     |
| [0005](0005-structural-composition.md)              | Structural composition with `$include` and models      | accepted                                                                     |
| [0006](0006-knowledge-quality-outside-the-model.md) | Knowledge quality stays outside the model              | superseded by [0009](0009-knowledge-about-the-model.md)                      |
| [0007](0007-extensions.md)                          | Extensions                                             | accepted                                                                     |
| [0008](0008-reference-tooling.md)                   | Reference tooling                                      | one repository superseded by [0011](0011-specification-and-tooling-apart.md) |
| [0009](0009-knowledge-about-the-model.md)           | Sources, reliability and contradictions in the model   | accepted                                                                     |
| [0010](0010-optional-presentation.md)               | Optional presentation in the model                     | accepted                                                                     |
| [0011](0011-specification-and-tooling-apart.md)     | Specification and tooling in repositories of their own | accepted                                                                     |

New records copy the structure of an existing one and take the next number.
