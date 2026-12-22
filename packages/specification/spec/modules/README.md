# Modules

Each module covers one knowledge area. It defines collections, the entity types they hold, their
members, and the rules beyond the schema. A model may use any combination of modules.

| Module                           | Collections                                                      | Status |
| -------------------------------- | ---------------------------------------------------------------- | ------ |
| [Core](../core.md#relationships) | `relationships`                                                  | stable |
| [Business](business.md)          | `domains`, `groups`, `people`                                    | stable |
| [Architecture](architecture.md)  | `systems`, `components`, `actors`, `interfaces`, `interactions`  | stable |
| [Deployment](deployment.md)      | `environments`, `resources`, `deployments`                       | stable |
| [Operations](operations.md)      | `logSources`                                                     | stable |
| [Source](source.md)              | `repositories`                                                   | stable |
| [Data](data.md)                  | `dataStores`, `tables`, `dataSnapshots`                          | stable |
| [Contracts](contracts.md)        | `types`, `operations`, `messages`, `channels`, `securitySchemes` | stable |
| [Knowledge](knowledge.md)        | `sources`                                                        | stable |
| [Glossary](glossary.md)          | `glossaries`, `topics`, `terms`                                  | stable |
| [Documents](documents.md)        | `documents`                                                      | stable |
| [Flows](flows.md)                | `flows`                                                          | stable |
| [Views](views.md)                | `views`, `styles`                                                | stable |
| [AI](ai.md)                      | `aiResources` (from version 1.1)                                 | stable |

Every module starts from the coverage matrices of the [formats](../formats/README.md) that export
its knowledge, so that each construct of those formats has a place in the model.
