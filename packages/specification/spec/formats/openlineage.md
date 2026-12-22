# OpenLineage

Identifier: `openlineage`. Status: **partial**. The exporter writes the static lineage of a model
as [OpenLineage](https://openlineage.io/) events: a dataset event for each
[data store](../modules/data.md#data-stores) and [table](../modules/data.md#tables), with its
schema, documentation, owner and tags, and a job event for each
[derivation](../modules/data.md#lineage) of a table and for each system or component that
[reads or writes data](../modules/data.md#reading-and-writing-data). Marquez, which is free, loads
the events and draws the lineage graph. OpenLineage has more than the model holds: runs and their
facets, the queries and code of jobs, statistics, data quality and the transformations of columns
are not covered yet.

- **Version:** the events of
  [OpenLineage 2-0-2](https://openlineage.io/docs/spec/object-model), static lineage with
  `DatasetEvent` and `JobEvent`, and the dataset and job facets of OpenLineage 1.56.
- **Validator:** the JSON Schemas of OpenLineage 1.56, which the export tests validate every event
  and every facet with, and read the lineage back from the events.
- **Viewer:** when `OECM_MARQUEZ_URL` names a Marquez server, the export tests send it the events
  and check the fields of every dataset and the inputs and outputs of every job in its lineage
  graph.
- **Output:** one file, `openlineage.json`: a JSON array of the events, datasets first, which
  can be sent to the lineage endpoint of Marquez one by one. A model without data stores, tables
  or data accesses has no file.

## Coverage matrix

### Events

| OpenLineage                                                                                       | Model                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file                                                                                            | The model: its data stores, tables, derivations and data accesses.                                                                                                          |
| `DatasetEvent`, `dataset`                                                                         | A data store or a table.                                                                                                                                                    |
| `JobEvent`, `job`, `inputs`, `outputs`                                                            | A derivation, or a system or component that reads or writes data: the datasets it reads and those it writes.                                                                |
| `eventTime`                                                                                       | Not model data: when the event happened, which static lineage does not have. Every event has the start of 1970.                                                             |
| `producer`, `schemaURL`, `_producer`, `_schemaURL`                                                | Not model data: the tool that wrote the event, OECM, and the schemas of the event and its facets.                                                                           |
| `namespace`, `name` of a dataset                                                                  | A table: its store's identifier as the namespace, and its `name`, else its local identifier, after its `schema` and a dot. A store: its identifier, in the namespace of it. |
| `namespace`, `name` of a job                                                                      | The identifier of the system or component, in the namespace of it; or of the table, `/lineage/`, and the `name` of the derivation, else its number from 1.                  |
| `facets`                                                                                          | The members of datasets and jobs below.                                                                                                                                     |
| `RunEvent`, `eventType`, `run`, `runId`, `START`, `RUNNING`, `COMPLETE`, `ABORT`, `FAIL`, `OTHER` | Not model data: the runs of jobs, which happen when the jobs run.                                                                                                           |
| `inputFacets`, `outputFacets`, `_deleted`                                                         | Not covered yet: the model has no facts of one run of a job, and no facets that it removes.                                                                                 |

### Datasets

| OpenLineage                                                                                                                                                                                                                                                                                                                                              | Model                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `documentation`: `description`, `contentType`                                                                                                                                                                                                                                                                                                            | The `description` of a store or table, else its `summary`, as Markdown.                                                                                                                      |
| `dataSource`: `name`                                                                                                                                                                                                                                                                                                                                     | The `name` of the store, else its local identifier: of a table, the store it is in.                                                                                                          |
| `datasetType`: `datasetType`, `subType`                                                                                                                                                                                                                                                                                                                  | `DATABASE` for a store, with its `kind`; for a table its `kind`, else table, in capitals.                                                                                                    |
| `schema`: `fields`, with `name`, `type`, `description` and `fields`                                                                                                                                                                                                                                                                                      | The `columns` of a table: `name`, `type` and `description`, with their `fields` and, as a field named `_element`, their `items`, at any depth.                                               |
| `ownership`: `owners`, `name`                                                                                                                                                                                                                                                                                                                            | The `owner` of a store, table, system or component, by its type and identifier, such as `group:orders/team`.                                                                                 |
| `tags`: `tags`, `key`, `value`, `source`                                                                                                                                                                                                                                                                                                                 | The `tags` of a store, table, system or component: each as `key`, with `value` `true` and `source` OECM.                                                                                     |
| `columnLineage`: `fields`, `inputFields`, `field`, `dataset`                                                                                                                                                                                                                                                                                             | The `from` of a derivation, on the dataset that it writes: each of `columns` from each of `sourceColumns` of the table; `sourceColumns` without `columns` affect every column, in `dataset`. |
| `ownership`: `type`                                                                                                                                                                                                                                                                                                                                      | Not covered yet: the model names the type of an owner in `name`.                                                                                                                             |
| `dataSource`: `uri`                                                                                                                                                                                                                                                                                                                                      | `urn:oecm:` and the identifier of the store, the IRI that PROV-O and SKOS give it, since the model has no addresses of data stores and Marquez needs a URI.                                  |
| `transformations`, `masking`, `subtype`, `transformationDescription`, `transformationType`                                                                                                                                                                                                                                                               | Not covered yet: the model has no kinds of transformation of columns.                                                                                                                        |
| `ordinal_position`                                                                                                                                                                                                                                                                                                                                       | Not covered yet: the model has the columns in order, not their numbers.                                                                                                                      |
| `symlinks`, `identifiers`, `catalog`, `framework`, `metadataUri`, `warehouseUri`, `catalogProperties`, `hierarchy`                                                                                                                                                                                                                                       | Not covered yet: the model has no other names of a dataset in catalogs.                                                                                                                      |
| `storage`, `storageLayer`, `fileFormat`, `version`, `datasetVersion`                                                                                                                                                                                                                                                                                     | Not covered yet: the model has no storage layers or versions of datasets.                                                                                                                    |
| `lifecycleStateChange`, `previousIdentifier`, `ALTER`, `CREATE`, `DROP`, `OVERWRITE`, `RENAME`, `TRUNCATE`                                                                                                                                                                                                                                               | Not covered yet: the model has the structure of a table, not the changes that a job makes to it.                                                                                             |
| `dataQualityAssertions`, `assertions`, `assertion`, `success`, `column`, `severity`, `expected`, `actual`, `content`, `params`, `status`, `dataQualityMetrics`, `columnMetrics`, `rowCount`, `bytes`, `fileCount`, `lastUpdated`, `nullCount`, `distinctCount`, `sum`, `count`, `min`, `max`, `quantiles`, `outputStatistics`, `inputStatistics`, `size` | Not covered yet: the model has no statistics and data quality of datasets.                                                                                                                   |

### Jobs

| OpenLineage                                                                                                         | Model                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `documentation` of a job                                                                                            | The `description` of the derivation, system or component, else its `summary`.                                  |
| `ownership`, `tags` of a job                                                                                        | The `owner` and `tags` of the system or component.                                                             |
| `jobType`, `processingType`, `integration`, `emissionPattern`, `eventTrigger`, `eventContentMode`, `windowDuration` | Not covered yet: the model has no kinds of jobs and the tools that run them.                                   |
| `sql`, `query`, `dialect`, `sourceCode`, `language`                                                                 | Not covered yet: the model has no queries and code of derivations.                                             |
| `sourceCodeLocation`, `url`, `repoUrl`, `path`, `tag`, `branch`, `pullRequestNumber`                                | Not covered yet: the model has the repositories of systems and components, not the place of the code of a job. |

## Export

- **Order:** the events of the stores, then of the tables, then of the derivations, each by
  identifier, and of the systems and components that read or write data, by identifier.
- **Reading and writing:** a system or component is a job that reads the datasets of its `reads`
  relationships and of the data accesses of its interactions whose `mode` is read or read-write,
  and writes those of its `writes` relationships and of the accesses whose mode is write or
  read-write. A relationship to a data store points to the dataset of the store.
- **Values:** texts are written as JSON strings.

The exporter reports:

- `export-left-out` for `columns` of a source of a derivation without `sourceColumns`, as
  OpenLineage has the lineage of columns only from columns; the `name`, `summary` and
  `description` of a `reads` or `writes` relationship; and the `columns` and `description` of a
  data access.

### Not in the files

OpenLineage has no place for the members of stores, tables and columns other than those above,
such as the `title` of tables and columns, the `engine` of stores, keys, indexes, checks,
relations, enums and rows, the `nullable`, `default` and `properties` of columns, the `title` and
`properties` of derivations, and the `lifecycle`, `domain`, `links` and `properties` of stores and
tables. The exporter leaves them out. They are in [SQL DDL](sql.md), [DBML](dbml.md) and the other
formats of data stores. The snapshots of data stores, and the entities that are not data or do not
read or write it, are in other formats.
