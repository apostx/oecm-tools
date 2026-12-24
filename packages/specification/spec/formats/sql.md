# SQL DDL

Identifier: `sql`. Status: **partial**. The exporter writes the structure of each relational
[data store](../modules/data.md#data-stores) as a script of SQL statements for PostgreSQL or MySQL,
which creates its schemas, enums, tables, keys, checks, indexes and foreign keys, inserts its rows
and comments on what it creates. A database that runs the script holds the structure, and tools
such as DBeaver or SchemaSpy show it as a diagram. SQL has more than the model holds: views with
their queries, generated columns, partitions, sequences, functions, triggers and permissions are
not covered yet.

- **Version:** the SQL of [PostgreSQL 16](https://www.postgresql.org/docs/16/sql-commands.html)
  and of [MySQL 8.0](https://dev.mysql.com/doc/refman/8.0/en/sql-data-definition-statements.html).
  A store is written for MySQL when its `engine` names MySQL or MariaDB, and for PostgreSQL when it
  names PostgreSQL or no engine is given.
- **Validator:** the database itself. When `OECM_POSTGRES_URL` and `OECM_MYSQL_URL` name a server,
  the export tests run every script in a new database and read back from the database's catalog
  that it holds every table, column, key, check, index, row, foreign key, enum and comment that the
  exporter does not report as left out ([Checks](https://github.com/oecm-org/oecm-tools/blob/main/CONTRIBUTING.md#checks)).
- **Output:** one script for each relational data store and one for each data snapshot of one,
  `<namespace>/<local identifier>.sql`, or `<local identifier>.sql` in the root namespace.

## Coverage matrix

### Scripts

| SQL                                                     | Model                                                                                                                                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A script                                                | A data store whose `kind` is relational or not given, with its tables; or a [data snapshot](../modules/data.md#snapshots) of one, with its structure.                                                               |
| A comment at the start of a script                      | The `name` of the store or snapshot, else its local identifier, its `summary` and `description`; of a snapshot also its store, `origin`, `environment`, `capturedAt` and `revision`; and the dialect of the script. |
| `SET standard_conforming_strings`                       | Not model data: a setting that makes PostgreSQL read strings as the script writes them.                                                                                                                             |
| `CREATE SCHEMA`, `CREATE DATABASE`                      | The `schema` of tables and enums: a schema in PostgreSQL, a database in MySQL.                                                                                                                                      |
| `CREATE TYPE … AS ENUM`                                 | `enums` of the store or snapshot: `name`, `schema`, and `values` with `name`, in PostgreSQL.                                                                                                                        |
| `ENUM` of a column                                      | In MySQL, which has enums only as column types: an enum of the store that the `type` of a column names, by `name` or by `schema` and `name`.                                                                        |
| `COMMENT ON TYPE`                                       | `description` of an enum, in PostgreSQL.                                                                                                                                                                            |
| `CREATE DOMAIN`, `CREATE TYPE … AS`, `CREATE SEQUENCE`  | Not covered yet: the model has no types of a database other than enums, and no sequences other than those of `autoIncrement`.                                                                                       |
| `CREATE FUNCTION`, `CREATE PROCEDURE`, `CREATE TRIGGER` | Not covered yet: the model holds the structure of data, not the code of a database.                                                                                                                                 |
| `CREATE EXTENSION`, `GRANT`, `REVOKE`, `CREATE ROLE`    | Not covered yet: the model has no extensions of a database and no permissions on it.                                                                                                                                |
| `CREATE POLICY`, `ENABLE ROW LEVEL SECURITY`            | Not covered yet: the model has no access rules of rows.                                                                                                                                                             |

### Tables and columns

| SQL                                                                                                                       | Model                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `CREATE TABLE`                                                                                                            | A [table](../modules/data.md#tables) of the store: its `schema` and `name`, else its local identifier.                          |
| `COMMENT ON TABLE`, `COMMENT =`                                                                                           | `description` of the table, else its `summary`.                                                                                 |
| Column name and data type                                                                                                 | `columns`: `name` and `type`, as the model writes it, or the enum that it names.                                                |
| `NOT NULL`, `NULL`                                                                                                        | `nullable`.                                                                                                                     |
| `DEFAULT`: a string, number, `TRUE`, `FALSE`, `NULL`                                                                      | `default`.                                                                                                                      |
| `DEFAULT`: an expression                                                                                                  | `defaultExpression`, in parentheses in MySQL.                                                                                   |
| `GENERATED BY DEFAULT AS IDENTITY`, `AUTO_INCREMENT`                                                                      | `autoIncrement`: an identity column in PostgreSQL.                                                                              |
| `UNIQUE` of a column                                                                                                      | `unique`.                                                                                                                       |
| `CHECK` of a column, `CONSTRAINT`                                                                                         | `checks` of the column: `expression`, and `name` as the name of the constraint.                                                 |
| `COMMENT ON COLUMN`, `COMMENT` of a column                                                                                | `description` of the column.                                                                                                    |
| `PRIMARY KEY`                                                                                                             | `primaryKey`: `columns`, `name` as the name of its constraint in PostgreSQL, `type` with `USING` in MySQL.                      |
| `UNIQUE` of a table                                                                                                       | `uniqueKeys`: `columns`, and `name` as the name of the constraint.                                                              |
| `COMMENT ON CONSTRAINT`, `COMMENT` of a key                                                                               | `description` of the primary key and of unique keys.                                                                            |
| `CHECK` of a table                                                                                                        | `checks` of the table: `expression` and `name`.                                                                                 |
| `CREATE INDEX`, `INDEX` of a table                                                                                        | `indexes`: `name`, `unique`, and `columns`, as column names, or `column` or `expression` with `order` (`ASC`, `DESC`).          |
| `USING`, `FULLTEXT`, `SPATIAL`                                                                                            | `type` of an index: `USING` with the method in PostgreSQL; `BTREE` or `HASH` with `USING`, or `FULLTEXT` or `SPATIAL` in MySQL. |
| `COMMENT ON INDEX`, `COMMENT` of an index                                                                                 | `description` of an index.                                                                                                      |
| `INSERT INTO … VALUES`                                                                                                    | `records` that are not `example` rows: `rows`, by column name; `DEFAULT` where a row does not give a column that another gives. |
| `DEFAULT VALUES`, `() VALUES ()`                                                                                          | A row that gives no column.                                                                                                     |
| `CREATE VIEW`, `CREATE MATERIALIZED VIEW`                                                                                 | Not covered yet: the model has no queries of views; a table of another `kind` than table is written as a table.                 |
| `GENERATED ALWAYS AS`, `STORED`, `VIRTUAL`, `COLLATE`, `CHARACTER SET`                                                    | Not covered yet: the model has no generated columns, collations or character sets.                                              |
| `PARTITION BY`, `INHERITS`, `TABLESPACE`, `UNLOGGED`, `TEMPORARY`, `ENGINE`, `WITH`                                       | Not covered yet: the model has no partitions and no storage of tables.                                                          |
| `INCLUDE`, `WHERE` of an index, `NULLS FIRST`, `NULLS LAST`, `NULLS NOT DISTINCT`, `INVISIBLE`, `CONCURRENTLY`, `EXCLUDE` | Not covered yet: the model has no partial indexes, included columns, order of nulls or exclusion constraints.                   |

### Between tables

| SQL                                                                                            | Model                                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALTER TABLE … ADD … FOREIGN KEY … REFERENCES`                                                 | A [relation](../modules/data.md#relations) that the database enforces: `columns`, `table`, and `targetColumns`, else the primary key of that table. |
| `CONSTRAINT` of a foreign key                                                                  | `name`.                                                                                                                                             |
| `ON DELETE`, `ON UPDATE`: `CASCADE`, `RESTRICT`, `SET NULL`, `SET DEFAULT`, `NO ACTION`        | `onDelete`, `onUpdate`: `cascade`, `restrict`, `set-null`, `set-default`, `no-action`.                                                              |
| `COMMENT ON CONSTRAINT` of a foreign key                                                       | `description` of the relation, in PostgreSQL.                                                                                                       |
| `MATCH FULL`, `MATCH PARTIAL`, `MATCH SIMPLE`, `DEFERRABLE`, `INITIALLY DEFERRED`, `NOT VALID` | Not covered yet: the model has no matching of composite keys and no deferred checks.                                                                |

## Export

Names are written in quotes, `"name"` in PostgreSQL and `` `name` `` in MySQL, so that the database
keeps them as the model spells them, keywords and case included. Strings are written in single
quotes with `'` doubled; in MySQL, which reads backslashes as escapes, `\` is doubled too. Types,
expressions, defaults and conditions are written as the model has them, in the language of the
database.

- **Statements:** each statement ends with `;`. An expression or a type is written only when its
  quotes and parentheses close and it has no `;`, no comment (`--`, `/*` and, in MySQL, `#`), no
  dollar quotes in PostgreSQL, and no backslash before a quote or a backslash inside its quotes,
  so that it cannot end the statement or change the rest of the script.
- **Order:** the comment, settings, schemas, enums, then each table by identifier with its
  indexes and comments, the rows of the tables, and the foreign keys, so that rows go in before
  the keys that check them and tables can refer to each other in any order. The tables of a
  snapshot script are in the order of the snapshot.
- **Snapshots:** a snapshot script has the snapshot's enums and its table structures with columns,
  with the `name`, `schema`, `description` and `summary` of the model's table where it gives none.
  A relation points to the structure that the snapshot gives for the other table.

The exporter reports:

- `export-left-out` for a relational store whose engine is not PostgreSQL or MySQL; a table
  without columns, which the model does not know; an expression or type that is not one part of a
  statement, with the table of the type and the index of the expression; a default of a column
  that the database numbers; a primary key or index type that the dialect has no such thing as; the
  `name` of a MySQL primary key, which MySQL calls PRIMARY; in PostgreSQL, the `description` of a
  key, index or relation without a name; in MySQL, an enum that no column uses and `set-default`,
  which MySQL does not take; and a relation to a table of another store, to a table left out, or,
  in a snapshot, to a table that the snapshot does not give;
- `export-invalid-name` for a name longer than the database keeps (63 bytes in PostgreSQL, 64
  characters in MySQL) or with a NUL character, and for two tables of a store that the database
  reads as the same one, as a table without `schema` is in `public` in PostgreSQL; the table is left
  out;
- `export-changed` for a table of another `kind` than table, which is written as a table, and for
  a PostgreSQL string with NUL characters, which are left out.

### Not in the files

SQL has no place for the members of stores and tables other than those above, such as the `title`,
`kind`, `owner`, `lifecycle`, `tags`, `links`, `domain` and `properties` of tables, and the
`summary` of a table with a `description`; nor for the `description` of enum values, the `name` and
`description` of enums in MySQL and the `description` of relations in MySQL; nor for relations that
the database does not enforce, the `cardinality` and `optional` ends of relations, the `lineage` of
tables (in [DBML](dbml.md)), the `fields` and `items` of columns, the `properties` and extensions of
columns, keys, indexes and relations, and example rows. The exporter leaves them out. Groups,
people, systems, components and the other entities that are not data, and `reads` and `writes`
relationships, are in other formats.
