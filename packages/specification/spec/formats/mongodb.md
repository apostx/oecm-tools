# MongoDB

Identifier: `mongodb`. Status: **partial**. The exporter writes the structure of each document
[data store](../modules/data.md#data-stores) of MongoDB as a script for mongosh, the MongoDB Shell,
which creates its collections, each with a `$jsonSchema` validator for the structure of its
documents, their indexes and their documents. A database that runs the script holds the structure,
and MongoDB Compass, which is free, shows the schema and indexes of each collection. MongoDB has
more than the model holds: views with their pipelines, capped and time series collections, limits
of values, partial and expiring indexes are not covered yet.

- **Version:** [MongoDB 8.0](https://www.mongodb.com/docs/v8.0/reference/operator/query/jsonSchema/)
  and [mongosh](https://www.mongodb.com/docs/mongodb-shell/) 2. A store is written when its
  `engine` names MongoDB or Amazon DocumentDB, or when its `kind` is document and no engine is
  given.
- **Validator:** the database itself. When `OECM_MONGODB_URL` names a server and `OECM_MONGOSH`
  the shell, the export tests run every script in a new database, read back that it holds every
  collection, validator, index and document that the exporter does not report as left out, and
  that it rejects documents that the validators do not allow
  ([Checks](https://github.com/oecm-org/oecm-tools/blob/main/CONTRIBUTING.md#checks)).
- **Output:** one script for each document store of MongoDB and one for each data snapshot of
  one, `<namespace>/<local identifier>.mongodb.js`, or `<local identifier>.mongodb.js` in the root
  namespace.

## Coverage matrix

### Scripts

| MongoDB                                                                                                                                                                                                          | Model                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A script                                                                                                                                                                                                         | A data store of MongoDB, with its tables; or a [data snapshot](../modules/data.md#snapshots) of one, with its structure.                                                             |
| A comment at the start of a script                                                                                                                                                                               | The `name` of the store or snapshot, else its local identifier, its `summary` and `description`; of a snapshot also its store, `origin`, `environment`, `capturedAt` and `revision`. |
| `db.getSiblingDB`                                                                                                                                                                                                | The `schema` of a table: the database of its collection. A table without `schema` is in the database that mongosh is connected to.                                                   |
| `db.createCollection`                                                                                                                                                                                            | A [table](../modules/data.md#tables) of the store: its `name`, else its local identifier.                                                                                            |
| `validator`, `$jsonSchema`                                                                                                                                                                                       | The `columns` of a table. A table without columns does not say what its documents hold: its validator takes any document, and has its `title` and `description` only.                |
| `validationLevel`, `validationAction`                                                                                                                                                                            | Not model data: how strictly MongoDB checks documents; the script keeps the defaults, which reject a document that the validator does not allow.                                     |
| `viewOn`, `pipeline`                                                                                                                                                                                             | Not covered yet: the model has no queries of views; a table of another `kind` than table or collection is written as a collection.                                                   |
| `capped`, `size`, `max`, `timeseries`, `expireAfterSeconds`, `clusteredIndex`, `changeStreamPreAndPostImages`, `collation`, `storageEngine`, `indexOptionDefaults`, `writeConcern`, `encryptedFields`, `comment` | Not covered yet: the model has no storage, expiry, collations or encryption of tables.                                                                                               |

### Schemas

| MongoDB                                                                                                                                                                            | Model                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `bsonType`: `object` of a document                                                                                                                                                 | Each document of a table with columns.                                                                       |
| `title`                                                                                                                                                                            | `title` of the table, and of a column, field or item.                                                        |
| `description`                                                                                                                                                                      | `description` of the table, else its `summary`; `description` of a column, field or item.                    |
| `required`                                                                                                                                                                         | The columns, and the fields of a column, field or item, whose `nullable` is false.                           |
| `properties`                                                                                                                                                                       | `columns` of the table, and `fields` of a column, field or item, by `name`.                                  |
| `bsonType`: `double`, `string`, `object`, `array`, `binData`, `objectId`, `bool`, `date`, `null`, `regex`, `javascript`, `int`, `timestamp`, `long`, `decimal`, `minKey`, `maxKey` | `type` of a column, field or item that names a BSON type, with `null` too when `nullable` is true.           |
| `enum`                                                                                                                                                                             | The enum of the store that the `type` names: the `name` of its `values`, and `null` when `nullable` is true. |
| `items`                                                                                                                                                                            | `items` of a column, field or item.                                                                          |
| `type`                                                                                                                                                                             | Another way of writing `bsonType`, with the types of JSON.                                                   |
| `additionalProperties`, `patternProperties`, `minProperties`, `maxProperties`, `dependencies`, `additionalItems`                                                                   | Not covered yet: the model has no rules for the fields that a document does not name.                        |
| `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `minLength`, `maxLength`, `pattern`, `minItems`, `maxItems`, `uniqueItems`                                           | Not covered yet: the model has checks as expressions of a database, not as limits of values.                 |
| `allOf`, `anyOf`, `oneOf`, `not`                                                                                                                                                   | Not covered yet: the model has no values of one of several types.                                            |

### Indexes

| MongoDB                                                                                                                                                             | Model                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createIndex`                                                                                                                                                       | A column whose `unique` is true, the `primaryKey`, `uniqueKeys` and `indexes` of the table, in this order.                                         |
| `_id`                                                                                                                                                               | A primary key of the column `_id`, the key that every collection has, which MongoDB creates.                                                       |
| Keys: `1`, `-1`                                                                                                                                                     | `columns` of keys and indexes: names of columns, or of fields as dotted paths through `fields` and `items`; `column` with `order` (`asc`, `desc`). |
| Keys: `"text"`, `"2dsphere"`, `"2d"`, `"hashed"`                                                                                                                    | `type` of an index. An index of type `btree` is written as other indexes are, since MongoDB keeps every index as a B-tree.                         |
| `name`                                                                                                                                                              | `name` of the primary key, of unique keys and of indexes.                                                                                          |
| `unique`                                                                                                                                                            | `unique` of a column or an index; a primary key and unique keys.                                                                                   |
| `"$**"`, `wildcardProjection`                                                                                                                                       | Not covered yet: the model has no indexes of every field.                                                                                          |
| `sparse`, `partialFilterExpression`, `hidden`, `weights`, `default_language`, `language_override`, `textIndexVersion`, `2dsphereIndexVersion`, `bits`, `min`, `max` | Not covered yet: the model has no partial or hidden indexes and no settings of the types of indexes.                                               |

### Documents

| MongoDB                                                                                              | Model                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `insertMany`                                                                                         | `records` that are not `example` rows: `rows`, by column name.                                                                                                                      |
| `EJSON.deserialize`: `$numberDecimal`, `$numberDouble`, `$numberLong`, `$numberInt`, `$date`, `$oid` | A value of a row in the type of its column: a number of a `decimal`, `double`, `long` or `int` column, a date of a `date` column and 24 hexadecimal digits of an `objectId` column. |

## Export

Collections, databases and fields are named as the model spells them. Names and values are
written as JSON, with U+2028 and U+2029 escaped too, so that a string cannot end the statement or
change the rest of the script.

- **Order:** the comment, then each table by identifier, with its collection and indexes, and the
  documents of the tables. The tables of a snapshot script are in the order of the snapshot.
- **Values:** a value of a row is written as Extended JSON of the type of its column, so that a
  decimal stays a decimal and a date a date, and the validator takes it. Other values are written
  as JSON reads them: a number of a column without a number type is a double or, when it is
  whole, an integer.
- **Snapshots:** a snapshot script has the snapshot's enums and its table structures with columns,
  with the `name`, `schema`, `description` and `summary` of the model's table where it
  gives none.

The exporter reports:

- `export-left-out` for a document store whose engine is not MongoDB; a `type` that is neither a
  BSON type nor an enum of the store, so that the value can have any type; `checks` of tables and
  columns, which MongoDB writes with query operators, not with expressions; the `type` of a
  primary key; an index of a type that MongoDB does not have, or with an expression; an index
  with the same keys as an earlier one, which MongoDB does not create; an expression in a row;
  and an enum that no column, field or item uses;
- `export-invalid-name` for a collection that MongoDB cannot name so: one with `$` or NUL, one
  that starts with `system.`, one longer than 200 bytes, or one with the same name as another
  table of the same database; and for a `schema` that is not the name of a database, with one of
  `/\. "$*<>:|?`, NUL, or more than 63 bytes; the table is left out;
- `export-changed` for a table of another `kind` than table or collection, which is written as a
  collection.

### Not in the files

MongoDB has no place for the members of stores and tables other than those above, such as the
`kind`, `owner`, `lifecycle`, `tags`, `links`, `domain` and `properties` of tables, and the
`summary` of a table with a `description`; nor for the `description` of enums and their values, the
`description` of keys and indexes, relations between tables, which MongoDB does not enforce, the
`default`, `defaultExpression` and `autoIncrement` of columns, the `lineage` of tables (in
[DBML](dbml.md)), the `properties` and extensions of columns, keys and indexes, and example rows.
The rows of the model hold no values of fields, so documents have the values of their top-level
fields only. The exporter leaves them out. Groups, people, systems, components and the other
entities that are not data, `reads` and `writes` relationships, and the stores of other kinds, such
as relational ones in [SQL DDL](sql.md), are in other formats.
