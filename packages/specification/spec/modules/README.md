# Modules

Each module covers one knowledge area. It defines collections, the entity types they hold, their
members, and the rules beyond the schema. A model may use any combination of modules.

| Module                           | Collections                                                      | Status |
| -------------------------------- | ---------------------------------------------------------------- | ------ |
| [Core](../core.md#relationships) | `relationships`                                                  | draft  |
| [Business](business.md)          | `domains`, `groups`, `people`                                    | draft  |
| [Architecture](architecture.md)  | `systems`, `components`, `actors`, `interfaces`, `interactions`  | draft  |
| [Deployment](deployment.md)      | `environments`, `resources`, `deployments`                       | draft  |
| [Operations](operations.md)      | `logSources`                                                     | draft  |
| [Source](source.md)              | `repositories`                                                   | draft  |
| [Data](data.md)                  | `dataStores`, `tables`, `dataSnapshots`                          | draft  |
| [Contracts](contracts.md)        | `types`, `operations`, `messages`, `channels`, `securitySchemes` | draft  |
| [Knowledge](knowledge.md)        | `sources`                                                        | draft  |
| [Glossary](glossary.md)          | `glossaries`, `topics`, `terms`                                  | draft  |
| [Documents](documents.md)        | `documents`                                                      | draft  |
| [Flows](flows.md)                | `flows`                                                          | draft  |
| [Views](views.md)                | `views`, `styles`                                                | draft  |
| [AI](ai.md)                      | `aiResources` (from version 1.1)                                 | draft  |

Every module starts from the coverage matrices of the [formats](../formats/README.md) that export
its knowledge, so that each construct of those formats has a place in the model.
