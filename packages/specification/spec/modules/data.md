# Data module

The data module describes where data is kept and how it is structured: data stores, their tables
and columns, keys, indexes, checks, relations between tables, lineage, and rows of data. It also
defines the relationship types that say which systems and components read and write the data.

Schema: [`modules/data.schema.json`](../../schemas/1.1/modules/data.schema.json).

| Collection      | Entity type     | Description                                                                    |
| --------------- | --------------- | ------------------------------------------------------------------------------ |
| `dataStores`    | `data-store`    | Databases and other stores of data, such as a PostgreSQL database or a bucket. |
| `tables`        | `table`         | Tables, views and collections of a data store.                                 |
| `dataSnapshots` | `data-snapshot` | The structure of a data store as one source knows it at one time.              |

Names of tables, columns, enums, constraints and indexes are their names in the database, as the
database spells them. The model does not change their case or quote them; exporters do what their
format needs. `title` gives a name in English beside them, and `language` the language they are
in, on every object here that has a `name` ([Names and languages](../core.md#names-and-languages));
those objects also say in which environments they are
([Presence in environments](../core.md#presence-in-environments)).

## Data stores

Collection `dataStores`, entity type `data-store`. A database or another store of data, such as a
PostgreSQL database, a document store or a bucket.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member          | Type          | Description                                                                                                                                           |
| --------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`          | string        | What kind of store it is, such as relational, document, key-value, wide-column, graph, search, time-series, object or file. Other values are allowed. |
| `engine`        | string        | The database product, such as PostgreSQL or MySQL.                                                                                                    |
| `engineVersion` | string        | The version of the engine, such as 16 or 8.4.                                                                                                         |
| `provider`      | reference     | The system or component that runs or offers the store. (`system`, `component`)                                                                        |
| `enums`         | list of enums | Types with a fixed list of values that the store defines.                                                                                             |

### Enums

| Member        | Type           | Description                                                               |
| ------------- | -------------- | ------------------------------------------------------------------------- |
| `name`        | string         | REQUIRED. The name in the database.                                       |
| `schema`      | string         | The schema of the database that holds the type.                           |
| `description` | Markdown       |                                                                           |
| `values`      | list of values | REQUIRED, at least one. Each has a `name` (REQUIRED) and a `description`. |

## Tables

Collection `tables`, entity type `table`. A table, view or collection of a data store. Its `name`
is its name in the database; without it, the local identifier is.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member       | Type                | Description                                                                                               |
| ------------ | ------------------- | --------------------------------------------------------------------------------------------------------- |
| `store`      | reference           | REQUIRED. The data store that holds the table. (`data-store`) Containment.                                |
| `schema`     | string              | The schema of the database that holds the table, such as public.                                          |
| `kind`       | string              | What kind of table it is, such as table, view, materialized-view or collection. Other values are allowed. |
| `domain`     | reference           | The business domain the data belongs to. (`domain`)                                                       |
| `columns`    | list of columns     | The columns or fields, in their order.                                                                    |
| `primaryKey` | primary key         | The columns that identify a row.                                                                          |
| `uniqueKeys` | list of unique keys | The unique constraints: columns whose values no two rows share.                                           |
| `indexes`    | list of indexes     | Indexes, and unique constraints on several columns.                                                       |
| `checks`     | list of checks      | Check constraints on several columns.                                                                     |
| `relations`  | list of relations   | Relations to other tables, such as foreign keys.                                                          |
| `lineage`    | list of derivations | How the table, or some of its columns, are computed from other tables.                                    |
| `records`    | records             | Rows of the table: its data, such as the values of a lookup table, or examples.                           |

### Columns

| Member              | Type                            | Description                                                                                                         |
| ------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `name`              | string                          | REQUIRED. The name in the database.                                                                                 |
| `type`              | string                          | REQUIRED. The type in the database, such as varchar(255), numeric(10,2), uuid, or the name of an enum of the store. |
| `description`       | Markdown                        |                                                                                                                     |
| `nullable`          | boolean                         | Whether the column can hold null.                                                                                   |
| `unique`            | boolean                         | Whether no two rows have the same value.                                                                            |
| `autoIncrement`     | boolean                         | Whether the database numbers new rows.                                                                              |
| `default`           | string, number, boolean or null | The value when a row does not give one.                                                                             |
| `defaultExpression` | string                          | An expression that computes the value when a row does not give one, such as now().                                  |
| `checks`            | list of checks                  | Check constraints on the column.                                                                                    |
| `fields`            | list of columns                 | The fields of a value that is a document, object or map, in their order: each a column, with these members.         |
| `items`             | item                            | Each value of a column that is an array or a list.                                                                  |
| `properties`        | object                          | Further facts as key-value pairs, as for [every entity](../core.md#every-entity).                                   |

A column has at most one of `default` and `defaultExpression`.

Columns of document stores and search indexes, and columns of other databases that hold JSON,
describe the structure of their values with `fields` and `items`, at any depth. A field is a column
of its own; its `type` is the type in the database, such as object, nested or M for a document and
array or L for a list. Indexes name a field by its path, the names from the column down joined with
`.`, such as `customer.address.city`; a path goes through the items of a list, as `lines.sku` names
the `sku` of each line.

### Items

| Member        | Type            | Description                                                       |
| ------------- | --------------- | ----------------------------------------------------------------- |
| `type`        | string          | REQUIRED. The type of each value in the database, such as string. |
| `description` | Markdown        |                                                                   |
| `nullable`    | boolean         | Whether a value can be null.                                      |
| `fields`      | list of columns | The fields of each value that is a document, object or map.       |
| `items`       | item            | Each value of a value that is itself an array or a list.          |
| `properties`  | object          | Further facts as key-value pairs.                                 |

### Primary keys

| Member        | Type            | Description                                              |
| ------------- | --------------- | -------------------------------------------------------- |
| `columns`     | list of strings | REQUIRED. The columns of the key, in their order.        |
| `name`        | string          | The name of the constraint, such as orders_pkey.         |
| `type`        | string          | The kind of index behind the key, such as btree or hash. |
| `description` | Markdown        |                                                          |

### Unique keys

A unique key is a constraint of the table. A unique index, which a database may use to enforce
one, is an [index](#indexes) with `unique: true`.

| Member        | Type            | Description                                            |
| ------------- | --------------- | ------------------------------------------------------ |
| `columns`     | list of strings | REQUIRED. The columns of the key, in their order.      |
| `name`        | string          | The name of the constraint, such as orders_number_key. |
| `description` | Markdown        |                                                        |

### Indexes

| Member        | Type     | Description                                                                                                                      |
| ------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `columns`     | list     | REQUIRED. The indexed parts, in their order: a column name, or an object with `column` or `expression`, and `order` (asc, desc). |
| `name`        | string   |                                                                                                                                  |
| `unique`      | boolean  | Whether the index is a unique index or constraint.                                                                               |
| `type`        | string   | The kind of index, such as btree, hash, gin or gist.                                                                             |
| `description` | Markdown |                                                                                                                                  |

### Checks

| Member       | Type   | Description                                                            |
| ------------ | ------ | ---------------------------------------------------------------------- |
| `expression` | string | REQUIRED. The condition, as the database writes it, such as price > 0. |
| `name`       | string | The name of the constraint.                                            |

### Relations

A relation is written on the table that holds the referring columns, such as the foreign key.

| Member          | Type               | Description                                                                                                                                                                                  |
| --------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columns`       | list of strings    | REQUIRED. The columns of this table.                                                                                                                                                         |
| `table`         | reference          | REQUIRED. The table the relation points to. (`table`)                                                                                                                                        |
| `targetColumns` | list of strings    | The columns of that table, in the order of `columns`. Without it, the primary key of that table.                                                                                             |
| `name`          | string             | The name in the database, such as the name of the foreign key constraint.                                                                                                                    |
| `description`   | Markdown           |                                                                                                                                                                                              |
| `cardinality`   | string             | How many rows of each table relate: `many-to-one` (the default: many rows of this table to one of the other), `one-to-many`, `one-to-one` or `many-to-many`.                                 |
| `optional`      | string             | Which end may have no row: `target` (a row of this table may have no row of that table), `source` (a row of that table may have no rows of this table), or `both`.                           |
| `enforced`      | boolean            | Whether the database enforces the relation, as a foreign key: `true`, the default, or `false` for a relation that only the data follows, such as one known from code or inferred from names. |
| `onDelete`      | referential action | What the database does to the rows of this table when the row they point to is deleted: cascade, restrict, set-null, set-default or no-action.                                               |
| `onUpdate`      | referential action | The same when it is updated.                                                                                                                                                                 |
| `tags`          | list of strings    | Free labels, which [styles](views.md#styles) use (from version 1.1).                                                                                                                         |
| `properties`    | object             | Further facts as key-value pairs.                                                                                                                                                            |

### Lineage

Each derivation is one step that computes the table, or some of its columns, from other tables:
a view, a dbt model or an ETL job.

| Member        | Type            | Description                                       |
| ------------- | --------------- | ------------------------------------------------- |
| `from`        | list            | REQUIRED, at least one. The data the step reads.  |
| `name`        | string          |                                                   |
| `description` | Markdown        |                                                   |
| `tags`        | list of strings | Free labels, which styles use (from version 1.1). |
| `properties`  | object          | Further facts as key-value pairs.                 |

Each item of `from` has:

| Member          | Type            | Description                                                                 |
| --------------- | --------------- | --------------------------------------------------------------------------- |
| `table`         | reference       | REQUIRED. The table the data comes from. (`table`)                          |
| `sourceColumns` | list of strings | The columns of that table the data comes from; without it, the whole table. |
| `columns`       | list of strings | The columns of this table that are computed; without it, the whole table.   |

Each of `columns` is computed from each of `sourceColumns`.

### Records

| Member    | Type         | Description                                                                                                                                     |
| --------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `rows`    | list of rows | REQUIRED, at least one. Each row gives values by column name: a string, number, boolean or null, or an object with `expression`, such as now(). |
| `example` | boolean      | Whether the rows are examples rather than the table's data.                                                                                     |

A row that does not give a column leaves it to the database, as an insert that does not name it.

## Snapshots

Collection `dataSnapshots`, entity type `data-snapshot`. The structure of a data store as one
source knows it at one time: the state that migrations expect, the state captured from the database
of an environment, what documentation says, or what was inferred from code.

The tables of the model give the structure as the model holds it, merged from what is known, with
[presence in environments](../core.md#presence-in-environments) where environments differ.
Snapshots keep what each source says on its own, so that tools can show where sources and
environments differ from each other and from the model. [Citations](knowledge.md) say where a
snapshot comes from.

Members: the [common members](../core.md#every-entity), and:

| Member        | Type                     | Description                                                                                                                                                          |
| ------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `store`       | reference                | REQUIRED. The data store described. (`data-store`)                                                                                                                   |
| `origin`      | string                   | REQUIRED. Where the structure comes from: `expected` (what migrations or schema code expect), `captured` (read from a running database), `documented` or `inferred`. |
| `environment` | reference                | The environment whose database the structure was captured from. (`environment`)                                                                                      |
| `capturedAt`  | date-time                | When the structure was captured or read.                                                                                                                             |
| `revision`    | string                   | The revision of the structure, such as the last migration applied.                                                                                                   |
| `enums`       | list of [enums](#enums)  | The enums of the store, as the source knows them.                                                                                                                    |
| `tables`      | list of table structures | The structure of each table the source describes.                                                                                                                    |

A table structure describes one table. It names the table of the model in `table`, or gives the
`name` (and `schema`) of a table the model does not have; it gives `name` beside `table` when the
database names the table otherwise than the model. Its other members are those of [tables](#tables):
`kind`, `columns`, `primaryKey`, `uniqueKeys`, `indexes`, `checks` and `relations`. A structure
without `columns` does not list them: they are unknown, not missing. Relations point to tables of
the model.

## Reading and writing data

The module adds two [relationship](../core.md#relationships) types:

| Type     | Source                  | Target                  | Meaning                                |
| -------- | ----------------------- | ----------------------- | -------------------------------------- |
| `reads`  | a system or a component | a data store or a table | The source reads data from the target. |
| `writes` | a system or a component | a data store or a table | The source writes data to the target.  |

A relationship of these types whose ends are of other types is invalid (`wrong-reference-type`).

## Rules

Tools check these rules after the schema; each break is an error.

- Names that must differ (`duplicate-name`): the columns of a table, and the fields of each value;
  the tables of a data store, by schema and name; the enums of a data store, by schema and name; the
  values of an enum.
- Column names that must name a column (`unknown-name`): those of the primary key, of indexes, which
  can also name a field by its path, of relations, of lineage and of records name columns of the
  table; `targetColumns` and `sourceColumns` name columns of the other table. A table without
  `columns` does not list them, so its column names are not checked.
- A snapshot describes tables of its own data store (`invalid-value`), each once, by schema and name
  (`duplicate-name`). Its table structures follow the rules of tables; a relation is checked against
  the structure the snapshot gives for the other table, else against the table.
- A relation pairs up its columns with those of the other table: `columns` and `targetColumns` have
  the same number of columns (`invalid-value`). Without `targetColumns`, the other table has a
  primary key (`missing-member`) with as many columns.

Rules that need a table the model does not have, as when a model is checked on its own
([composition](../composition.md)), are skipped.

## Example

```yaml
oecm: '1.0'
components:
  orders-api: { name: Orders API }
domains:
  sales: { name: Sales }
dataStores:
  orders-db:
    name: Orders database
    kind: relational
    engine: PostgreSQL 16
    provider: orders-api
    enums:
      - name: order_status
        values: [{ name: pending }, { name: paid }, { name: shipped }]
tables:
  orders:
    store: orders-db
    domain: sales
    columns:
      - { name: id, type: bigint, autoIncrement: true }
      - { name: status, type: order_status, nullable: false, default: pending }
      - { name: created_at, type: timestamptz, defaultExpression: now() }
    primaryKey: { columns: [id] }
    indexes:
      - { columns: [status, { column: created_at, order: desc }] }
  order-items:
    store: orders-db
    domain: sales
    columns:
      - { name: order_id, type: bigint }
      - { name: line, type: integer }
      - { name: quantity, type: integer, checks: [{ expression: quantity > 0 }] }
    primaryKey: { columns: [order_id, line] }
    relations:
      - { columns: [order_id], table: orders, onDelete: cascade }
dataSnapshots:
  orders-db-migrations:
    store: orders-db
    origin: expected
    revision: V42__add_order_note
    tables:
      - table: orders
        columns:
          - { name: id, type: bigint, autoIncrement: true }
          - { name: status, type: order_status, nullable: false, default: pending }
          - { name: created_at, type: timestamptz, defaultExpression: now() }
          - { name: note, type: text }
        primaryKey: { columns: [id] }
relationships:
  orders-api-writes-orders:
    type: writes
    source: orders-api
    target: orders-db
```

## Export

How each format represents these entities is given in the coverage matrix of the
[format](../formats/README.md).
