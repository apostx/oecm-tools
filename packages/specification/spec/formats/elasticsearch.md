# Elasticsearch

Identifier: `elasticsearch`. Status: **partial**. The exporter writes the structure of each search
[data store](../modules/data.md#data-stores) of Elasticsearch or OpenSearch as requests for the
Console of Kibana Dev Tools, which create an index for each table with the mapping of its fields,
and add its documents. The Console of OpenSearch Dashboards takes the same requests, and both are
free. Kibana shows the mappings and documents of each index. Elasticsearch has more than the model
holds: the settings and analyzers of indexes, aliases, dynamic templates, runtime fields and the
parameters of fields are not covered yet.

- **Version:** the mappings of
  [Elasticsearch 8](https://www.elastic.co/guide/en/elasticsearch/reference/8.17/mapping.html)
  and its [Console](https://www.elastic.co/guide/en/kibana/8.17/console-kibana.html). A store is
  written when its `engine` names Elasticsearch or OpenSearch, or when its `kind` is search and
  no engine is given.
- **Validator:** the search engine itself. When `OECM_ELASTICSEARCH_URL` names a server, the export
  tests send every request, each index under a name of its own, and read back that the server
  holds every index, mapping, `_meta` and document that the exporter does not report as left out
  ([Checks](https://github.com/oecm-org/oecm-tools/blob/main/CONTRIBUTING.md#checks)).
- **Viewer:** when `OECM_KIBANA_URL` names a Kibana, the export tests send the requests through its
  Console and check that a data view of each index lists every field and finds every document.
- **Output:** one file for each search store of Elasticsearch and one for each data snapshot of
  one, `<namespace>/<local identifier>.elasticsearch.txt`, or `<local identifier>.elasticsearch.txt`
  in the root namespace.

## Coverage matrix

### Requests

| Elasticsearch                                                                                  | Model                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A file                                                                                         | A search store of Elasticsearch, with its tables; or a [data snapshot](../modules/data.md#snapshots) of one, with its structure.                                                     |
| A comment at the start of a file                                                               | The `name` of the store or snapshot, else its local identifier, its `summary` and `description`; of a snapshot also its store, `origin`, `environment`, `capturedAt` and `revision`. |
| `PUT /<index>`                                                                                 | A [table](../modules/data.md#tables) of the store: its `name`, else its local identifier.                                                                                            |
| `mappings`                                                                                     | The `columns` of a table. A table without columns does not say what its documents hold, and its mapping has no `properties`.                                                         |
| `_meta`: `title`, `description`                                                                | `title` of the table; `description` of the table, else its `summary`.                                                                                                                |
| `_meta`: `fields`                                                                              | `title` and `description` of the columns, fields and items, by their dotted path, with `[]` for the items of an array; and the `enum` that the `type` of each names.                 |
| `_meta`: `enums`                                                                               | The enums of the store that fields use, by `name`: their `description`, and their `values` with `name` and `description`.                                                            |
| `settings`, `aliases`                                                                          | Not covered yet: the model has no shards, replicas, analyzers or other settings of indexes, and no aliases.                                                                          |
| `dynamic`, `dynamic_templates`, `runtime`, `date_detection`, `numeric_detection`, `subobjects` | Not covered yet: the model has no rules for the fields that documents add, and no fields that queries compute.                                                                       |
| `_source`, `_routing`, `_field_names`, `_size`, `_doc_count`, `_ignored`, `_index`, `_tier`    | Not covered yet: the model has no settings of the metadata fields of documents.                                                                                                      |

### Fields

| Elasticsearch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Model                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `properties`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `columns` of the table, and `fields` of a column, field or item whose `type` is `object` or `nested`, by `name`.                                                                |
| `type`: `binary`, `boolean`, `keyword`, `constant_keyword`, `wildcard`, `long`, `integer`, `short`, `byte`, `double`, `float`, `half_float`, `unsigned_long`, `date`, `date_nanos`, `object`, `flattened`, `nested`, `integer_range`, `float_range`, `long_range`, `double_range`, `date_range`, `ip_range`, `ip`, `version`, `histogram`, `text`, `match_only_text`, `completion`, `search_as_you_type`, `dense_vector`, `sparse_vector`, `rank_feature`, `rank_features`, `geo_point`, `geo_shape`, `point`, `shape`, `percolator` | `type` of a column, field or item that names a field type of Elasticsearch. A field of type `object` with fields is written with `properties` only, as Elasticsearch writes it. |
| `type`: `keyword` of an enum                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | The enum of the store that the `type` names, by `name` or by `schema` and `name`; its values are in `_meta`.                                                                    |
| An array                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | A column, field or item of type `array`, as the mapping of its `items`: every field of Elasticsearch holds one value or an array of them.                                       |
| `_id`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | A column `_id`: the identifier of each document, which is not a field of the mapping; its `title` and `description` are in `_meta`.                                             |
| `scaled_float`, `alias`, `join`, `token_count`, `aggregate_metric_double`, `semantic_text`                                                                                                                                                                                                                                                                                                                                                                                                                                           | Not covered yet: the model has no parameters of field types, such as the `scaling_factor` of a `scaled_float`, which these types need.                                          |
| `analyzer`, `search_analyzer`, `normalizer`, `coerce`, `copy_to`, `doc_values`, `eager_global_ordinals`, `enabled`, `fielddata`, `format`, `ignore_above`, `ignore_malformed`, `index`, `index_options`, `index_phrases`, `index_prefixes`, `meta`, `norms`, `null_value`, `position_increment_gap`, `similarity`, `store`, `term_vector`                                                                                                                                                                                            | Not covered yet: the model has no settings of how fields are indexed and stored.                                                                                                |
| `fields` of a field                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Not covered yet: the model has no fields that index a value in more than one way.                                                                                               |

### Documents

| Elasticsearch                | Model                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /<index>/_bulk`        | `records` that are not `example` rows: `rows`, by column name, in the order of the model. |
| `index` of a document        | A row; its `_id`, the value of the column `_id` of the row.                               |
| `create`, `update`, `delete` | Not model data: changes of the documents that an index holds.                             |

## Export

Indexes, fields and values are named as the model spells them. Bodies are JSON: a mapping on
several lines, and each line of a bulk request on one, with control characters, U+2028 and U+2029
escaped, so that no text can end a request or start another. Index names in paths are
percent-encoded.

- **Order:** the comment, then an index for each table by identifier, and the documents of the
  tables. The tables of a snapshot file are in the order of the snapshot.
- **Values:** a value of a row is written as JSON; Elasticsearch reads it by the type of its field.
- **Snapshots:** a snapshot file has the snapshot's enums and its table structures with columns,
  with the `name`, `schema`, `description` and `summary` of the model's table where it gives none.

The exporter reports:

- `export-left-out` for a search store whose engine is not Elasticsearch; a `type` that is not a
  field type of Elasticsearch, or one that needs parameters, and an array without items, which
  Elasticsearch then maps from the documents; `fields` of a field that is not an object, and
  `items` of one that is not an array; `nullable` false, `unique`, `checks`, `default`,
  `defaultExpression` and `autoIncrement` of columns; the `primaryKey`, unless it is the column
  `_id`, `uniqueKeys`, `checks`, `indexes` and `relations` of tables; an expression in a row and
  a row with a null `_id`; and an enum that no column, field or item uses;
- `export-invalid-name` for an index name with capital letters, one of `\/*?"<>| ,#:` or NUL, one
  that starts with `-`, `_`, `+` or `.`, or longer than 255 bytes, and for two tables of a store
  with the same name; the table is left out. Also for a field whose name has a `.`, which makes it
  a field of an object, or is blank, and for a column named as a metadata field, such as
  `_source`; the field is left out;
- `export-changed` for the `schema` of a table, as Elasticsearch has no schemas, and for a table
  of another `kind` than table, collection or index, which is written as an index.

### Not in the files

Elasticsearch has no place for the members of stores and tables other than those above, such as
the `kind`, `owner`, `lifecycle`, `tags`, `links`, `domain` and `properties` of tables, and the
`summary` of a table with a `description`; nor for the `schema` of tables, keys, constraints,
indexes and relations, the `lineage` of tables (in [DBML](dbml.md)), the `properties` and
extensions of columns, and example rows. The rows of the model hold no values of fields, so
documents have the values of their top-level fields only. The exporter leaves them out. Groups,
people, systems, components and the other entities that are not data, `reads` and `writes`
relationships, and the stores of other kinds, such as relational ones in [SQL DDL](sql.md), are in
other formats.
