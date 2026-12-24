# Example platform

A small model split over several documents, to show [composition](../../spec/composition.md):

| Document                  | Shows                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `oecm.yaml`               | The central model: aggregates `orders/oecm.yaml`, includes the rest, and holds two views and a style |
| `meta.yaml`               | Scalar values included with a JSON Pointer                                                           |
| `docs/overview.md`        | Markdown included as text with `$includeText`                                                        |
| `org/*.yaml`              | Whole collections in their own documents                                                             |
| `domains.yaml`            | Entities included one by one; a pointer into the same document                                       |
| `links.yaml`, `tags.yaml` | List items included from other documents                                                             |
| `orders/oecm.yaml`        | A team's model in the `orders` namespace, with its own includes                                      |
| `orders/data.yaml`        | The team's data store and tables, included collection by collection                                  |
| `orders/contracts.yaml`   | The team's API and event contracts, included the same way                                            |

With the `oecm` command of the [reference tooling](https://github.com/oecm-org/oecm-tools), in this directory:

```sh
oecm validate oecm.yaml
oecm validate --partial --root . orders/oecm.yaml
oecm resolve oecm.yaml
```

The tests of the tooling check that this layout and the single document
[`platform.single.yaml`](https://github.com/oecm-org/oecm-tools/blob/main/packages/core/test/fixtures/platform.single.yaml)
have the same normalized form.
