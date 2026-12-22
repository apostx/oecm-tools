# Source module

The source module describes where code lives: repositories, and places in them.

Schema: [`modules/source.schema.json`](../../schemas/1.1/modules/source.schema.json).

## Repositories

Collection `repositories`, entity type `repository`. A source code repository.

Members: the [common members](../core.md#every-entity), the [members of owned entities](../core.md#owned-entities), and:

| Member          | Type   | Description                                                                             |
| --------------- | ------ | --------------------------------------------------------------------------------------- |
| `url`           | URI    | Where the repository is browsed or cloned, such as https://git.example.com/shop/orders. |
| `kind`          | string | The version control system, such as git. Other values are allowed.                      |
| `defaultBranch` | string | The branch that holds the current state, such as main.                                  |

## Code locations

A code location is an object that names a place in a repository; components use it in `source`.

| Member       | Type      | Description                                                                      |
| ------------ | --------- | -------------------------------------------------------------------------------- |
| `repository` | reference | REQUIRED. The repository. (`repository`)                                         |
| `path`       | string    | The directory or file within the repository; the whole repository when left out. |
| `revision`   | string    | A branch, tag or commit; the default branch when left out.                       |

## Example

```yaml
oecm: '1.0'
repositories:
  orders-repo:
    name: orders
    url: https://git.example.com/shop/orders
    kind: git
    defaultBranch: main
components:
  orders-api:
    name: Orders API
    kind: service
    source: { repository: orders-repo, path: services/api, revision: main }
```
