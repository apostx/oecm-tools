# Operations module

The operations module holds what people need to run systems. Version 1.0 covers log sources.

Schema: [`modules/operations.schema.json`](../../schemas/1.1/modules/operations.schema.json).

## Log sources

Collection `logSources`, entity type `log-source`. A place in a log platform where systems,
components, deployments or resources write their logs, such as an index that several services
share, told apart by a field.

Members: the [common members](../core.md#every-entity), and:

| Member      | Type              | Description                                                                                                                             |
| ----------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `writers`   | list of writers   | REQUIRED, at least one. What writes the logs.                                                                                           |
| `kind`      | string            | What the logs record, such as application, access or audit. Other values are allowed.                                                   |
| `format`    | string            | How entries are written, such as json, logfmt or text. Other values are allowed.                                                        |
| `platform`  | string            | The log platform, such as elasticsearch, opensearch, loki, cloudwatch, splunk or datadog. Other values are allowed.                     |
| `storage`   | string            | What the place is in the platform, such as index, index-pattern, data-stream, data-view, log-group or stream. Other values are allowed. |
| `field`     | string            | The field that tells the writers apart when they share the place, such as service.name.                                                 |
| `locations` | list of locations | What the place is called in each environment: one location without environments when it is called the same everywhere.                  |

### Writers

| Member    | Type      | Description                                                                                 |
| --------- | --------- | ------------------------------------------------------------------------------------------- |
| `subject` | reference | REQUIRED. What writes the logs. (`system`, `component`, `deployment`, `resource`)           |
| `value`   | string    | The value of the log source's `field` for this writer, such as orders-api for service.name. |

When the log source has a `field`, each writer gives its `value` (`missing-member`).

### Locations

| Member               | Type               | Description                                                                                  |
| -------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| `name`               | string             | REQUIRED. What to pick or type in the log platform, such as an index pattern or a log group. |
| `url`                | URI                | Where to read the logs, such as a search page.                                               |
| `environments`       | list of references | The environments the name applies to ([Presence](../core.md#presence-in-environments)).      |
| `exceptEnvironments` | list of references | The environments it does not apply to.                                                       |

Links of a log source point to its search pages, dashboards or runbooks.

## Example

```yaml
oecm: '1.0'
environments:
  production: { name: Production }
components:
  orders-api: { name: Orders API }
  payments-api: { name: Payments API }
logSources:
  app-logs:
    name: Application logs
    writers:
      - { subject: orders-api, value: orders-api }
      - { subject: payments-api, value: payments-api }
    kind: application
    format: json
    platform: opensearch
    storage: data-stream
    field: service.name
    locations:
      - name: logs-app-production
        environments: [production]
        url: https://logs.example.com/app/discover
      - { name: logs-app-default, exceptEnvironments: [production] }
```
