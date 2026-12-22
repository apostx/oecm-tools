# DBML

Identifier: `dbml`. Status: **supported** from version 1.1. Every construct of DBML has a place in
the model: the files that describe a database, with their colours, sticky notes and diagram views,
and architecture files (`diagram_type: arch`), with their elements, groups and links.

- **Version:** DBML, as `@dbml/core` 13 parses it.
- **Parser:** the export tests compare the output with expected files, parse every file with
  `@dbml/core` 13.1 and read it back: the store, its enums, and every table, column, key, index,
  check, row, relation, table group and lineage edge that the exporter does not report as left out,
  the structures of snapshots, the colours, sticky notes and diagram views, and the elements, groups
  and links of the architecture file.
- **Output:** one file for each data store and one for each data snapshot,
  `<namespace>/<local identifier>.dbml`, or `<local identifier>.dbml` in the root namespace; and,
  when the model has actors, systems or components, the architecture file `architecture.dbml`, or
  `_architecture.dbml` when a data store has that file.

## Coverage matrix

### Files and projects

| DBML                                                  | Model                                                                                                                      |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| A file                                                | A [data store](../modules/data.md#data-stores) with its tables.                                                            |
| Front matter: `key: value` lines                      | The members of the store that DBML has no field for, such as `kind`, `owner`, `provider` and `tags`, and its `properties`. |
| Front matter `diagram_type: arch`, architecture files | The actors, systems, components and data stores of the model: see [architecture files](#architecture-files).               |
| `Project` name                                        | The store's `name`, else its local identifier.                                                                             |
| `Project` `database_type`                             | `engine`.                                                                                                                  |
| `Project` `Note`                                      | `description`, else `summary`.                                                                                             |
| Schemas: `schema.table`, `schema.enum`                | `schema` of tables and enums. Without it, DBML reads `public`.                                                             |
| `enum` and its values                                 | `enums` of the store: `name`, `schema`, and `values` with `name`.                                                          |
| `note` of an enum value                               | `description` of the value.                                                                                                |

### Tables and columns

| DBML                                                              | Model                                                                                                                |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Table` name                                                      | A [table](../modules/data.md#tables) of the store: its `schema` and `name`, else its local identifier.               |
| `note` and `Note` of a table                                      | `description`, else `summary`.                                                                                       |
| Custom properties of a table                                      | Members that DBML has no setting for, such as `kind`, `owner`, `lifecycle`, `tags` and extensions, and `properties`. |
| Column name and type                                              | `columns`: `name` and `type`.                                                                                        |
| `pk`, `primary key`                                               | `primaryKey` with one column and no other member.                                                                    |
| `null`, `not null`                                                | `nullable`.                                                                                                          |
| `unique`                                                          | `unique`.                                                                                                            |
| `increment`                                                       | `autoIncrement`.                                                                                                     |
| `default`: a string, number, `true`, `false`, `null`              | `default`.                                                                                                           |
| `default`: an expression in backticks                             | `defaultExpression`.                                                                                                 |
| `check`                                                           | `checks` of the column without `name`.                                                                               |
| `note` of a column                                                | `description`.                                                                                                       |
| Custom properties of a column                                     | `properties`, extensions, and `fields` and `items` of the column, as JSON.                                           |
| Inline `ref`                                                      | `relations` of the table; the exporter writes `Ref` statements.                                                      |
| `indexes`: columns, expressions, `asc`, `desc`                    | `indexes`: `columns`, as column names, or `column` or `expression` with `order`.                                     |
| `indexes`: `pk`                                                   | `primaryKey`, with `name`, `type` and `description`.                                                                 |
| `indexes`: `unique`, `name`, `type`, `note`                       | `unique`, `name`, `type`, `description` of `indexes`; `uniqueKeys`, which DBML writes as unique indexes.             |
| `checks`: expression and `name`                                   | `checks` of the table, and the named `checks` of its columns.                                                        |
| `records`, in a table or outside it                               | `records`: `rows`, by column name.                                                                                   |
| `records` values: strings, numbers, booleans, `null`, expressions | Values of rows; an expression is an object with `expression`.                                                        |
| `records` `[example]`                                             | `example`.                                                                                                           |
| `headercolor`                                                     | The `background` of the element [styles](../modules/views.md#styles) whose tag is a tag or the kind of the table.    |
| `as` aliases, `TablePartial` and `~partial`                       | Another way of writing a file: the exporter writes every table and column in full.                                   |

### Snapshots

A [data snapshot](../modules/data.md#snapshots) becomes a file of its own, so that a viewer shows
the structure that one source gives, such as the database of one environment.

| DBML                       | Model                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file of a snapshot       | A data snapshot: the structure that one source gives of a data store.                                                                                                                        |
| Front matter of a snapshot | The members of the snapshot that DBML has no field for: `store`, `origin`, `environment`, `capturedAt`, `revision` and the others.                                                           |
| `Project` of a snapshot    | The snapshot's `name`, else its local identifier; the `engine` of its store as `database_type`; its `description`, else `summary`, as `Note`.                                                |
| `enum` of a snapshot       | `enums` of the snapshot.                                                                                                                                                                     |
| `Table` of a snapshot      | A table structure with `columns`, written as a table is: its own members, with the `name`, `schema`, `description`, `summary`, `domain` and `kind` of the model's table where it gives none. |

### Between tables

| DBML                                                                              | Model                                                                                                                               |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Ref`, in long, short or inline form                                              | A [relation](../modules/data.md#relations) of the referring table: `columns`, `table`, `targetColumns`.                             |
| `Ref` name                                                                        | `name`.                                                                                                                             |
| `>`, `<`                                                                          | `cardinality` many-to-one for `>`, one-to-many for `<`.                                                                             |
| `-`                                                                               | `cardinality` one-to-one; the referring end is the second.                                                                          |
| `<>`                                                                              | `cardinality` many-to-many.                                                                                                         |
| `?` at an end                                                                     | `optional`: `target` at the referenced end, `source` at the referring end, or `both`.                                               |
| Composite ends: `table.(a, b)`                                                    | Several `columns` and `targetColumns`.                                                                                              |
| `delete`, `update`: `cascade`, `restrict`, `set null`, `set default`, `no action` | `onDelete`, `onUpdate`: `cascade`, `restrict`, `set-null`, `set-default`, `no-action`.                                              |
| `note` of a `Ref`                                                                 | `description`.                                                                                                                      |
| Custom properties of a `Ref`                                                      | `properties`, `tags` and extensions of the relation.                                                                                |
| `color` of a `Ref`                                                                | The `color` of the relationship styles whose tag is a tag of the relation.                                                          |
| `inactive` of a `Ref`                                                             | `enforced: false`: a relation that the database does not enforce.                                                                   |
| `TableGroup` and its tables                                                       | The `domain` of the tables: the group has the domain's `name`, else its local identifier.                                           |
| `note` of a `TableGroup`                                                          | The domain's `description`, else its `summary`.                                                                                     |
| Custom properties of a `TableGroup`                                               | Members of the domain that DBML has no setting for, such as `kind`, `owner` and `parent`, and its `properties`.                     |
| `color` of a `TableGroup`                                                         | The `background` of the element styles whose tag is a tag or the kind of the domain.                                                |
| `Dep`, in block or short form                                                     | A step of the [lineage](../modules/data.md#lineage) of the downstream table: `name`, `description`, `properties`.                   |
| `Dep` edges: `a -> b`, `a.x -> b.y`                                               | Items of `from`: `table`, with `sourceColumns` for upstream columns and `columns` for downstream columns.                           |
| `color` of a `Dep`                                                                | The `color` of the relationship styles whose tag is a tag of the step.                                                              |
| `Metadata` blocks, imports                                                        | Another way of writing custom properties and of splitting files: the exporter writes custom properties inline, in one file a store. |

### Sticky notes and diagram views

A [data view](../modules/views.md#data-views) of a data store gives the sticky notes and a diagram
view of the store's file.

| DBML                                        | Model                                                                                                          |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Sticky note: `Note name { 'text' }`         | An item of `notes` of a data view of the store: `name` and `text`.                                             |
| `color` of a sticky note, `none`            | The `background` of the element styles whose tag is a tag of the note; `none` for a note without a background. |
| Custom properties of a sticky note          | `tags` and `properties` of the note.                                                                           |
| `DiagramView` and its name                  | A data view of the store, with its `name`, else its local identifier.                                          |
| `Tables`, `Notes`, `TableGroups`, `Schemas` | `tables`, `notes`, `domains` and `schemas` of `include`; a table group is the group of a domain.               |
| `{ * }`                                     | `true`; a view without `include` shows every category.                                                         |
| A list of names in a category               | A list of tables, notes, domains or schemas.                                                                   |
| An empty `DiagramView`                      | A view whose `include` gives no category, or only empty lists.                                                 |

### Architecture files

An architecture file shows the elements of the model and the links between them. The roles of
elements are the built-in roles of DBML: `Server`, `Function`, `Container`, `Service`, `Registry`,
`Database`, `Cache`, `Queue`, `Topic`, `Storage`, `Bucket`, `Warehouse`, `Search`,
`LoadBalancer`, `Proxy`, `VPN`, `Gateway`, `Firewall`, `Router`, `Secret`, `DNS`, `CDN`,
`Internet`, `User`, `Browser`, `Mobile`, `Team`, `CLI`, `Monitoring`, `Logging`, `Alerting`,
`Scheduler`, `Pipeline`, `Model`, `Agent`, `VectorStore`, `MCP`, `Connector` and `Skill`.

| DBML                                           | Model                                                                                                                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An element: `<role> <name>`                    | An [actor](../modules/architecture.md#actors), a [system](../modules/architecture.md#systems) without components or systems in it, a [component](../modules/architecture.md#components) or a data store. |
| The role of an element                         | `role` of the [format block](#format-block), else the role of the `kind`, else `User` for actors, `Service` for systems and components and `Database` for data stores.                                   |
| The name, `as` alias                           | `name`, else the local identifier; the alias is the identifier, with characters other than letters, digits and `_` turned into `_`.                                                                      |
| `type`                                         | `type` of the format block.                                                                                                                                                                              |
| `icon`, `color`, `style: dashed` of an element | `icon`, `color` and `border: dashed` of the element styles whose tag is a tag or the kind of the element.                                                                                                |
| `Note` of an element                           | `description`, else `summary`.                                                                                                                                                                           |
| Custom properties of an element                | Members that DBML has no setting for, such as `kind`, `owner`, `external` and `technologies`, and `properties`; a data store has them in its own file.                                                   |
| `Group` and its members                        | A system with components or systems in it: the components with the system as `system`, and the systems with it as `parent`.                                                                              |
| `color`, `style: dashed` of a `Group`          | `background` and `border: dashed` of the element styles of the system.                                                                                                                                   |
| `label: top`, `label: bottom`, `stacked`       | `labelPosition` and `stacked` of the element styles of the system.                                                                                                                                       |
| `Note`, custom properties of a `Group`         | As for an element.                                                                                                                                                                                       |
| `Link`: `>`, `<`                               | An [interaction](../modules/architecture.md#interactions), from its `source` to its `target`; an interface is its `provider`.                                                                            |
| `Link`: `<>`                                   | Interactions both ways between the same two ends.                                                                                                                                                        |
| `Link`: `-`                                    | A [relationship](../core.md#relationships) between two elements, such as `reads`.                                                                                                                        |
| `label` of a link                              | `name`, else `summary`, of the interaction; `name`, else `type`, of the relationship.                                                                                                                    |
| `proto` of a link                              | `protocol`.                                                                                                                                                                                              |
| `host` of a link                               | The host of the URLs of the endpoints of the interface that the interaction targets.                                                                                                                     |
| `color`, `style: dashed` of a link             | `color` and `line: dashed` of the relationship styles whose tag is a tag of the interaction, or a tag or the type of the relationship.                                                                   |
| Custom properties of a link                    | Members that DBML has no setting for, such as `pattern`, `tags` and `properties`; `style` is written as `interaction_style`.                                                                             |
| Inline links: `[link: > b]`                    | Another way of writing a link: the exporter writes each link on its own line.                                                                                                                            |

## Format block

The block `formats.dbml` of an actor, system, component or data store holds what only
architecture files need ([schema](../../schemas/1.1/formats/dbml.schema.json)):

| Member | Meaning                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------ |
| `role` | The role of the element, one of the built-in roles, in any case; without it, the exporter derives one from `kind`. |
| `type` | The product the element is, such as `postgres`, which gives its icon.                                              |

## Export

Names are written as they are when they are plain identifiers (letters, digits and `_`, not
starting with a digit) and not DBML keywords; others are written in double quotes. Strings are
written in single quotes, with `\'`, `\\`, `\n`, `\r`, `\t` and `\u` escapes. Expressions are
written in backticks. A column type is written as it is when DBML reads it unchanged, such as
`varchar(255)` or `int[]`, and in double quotes otherwise, such as `"double precision"`.

- **Front matter:** values that are not strings are written as text: lists of strings joined with
  `, `, other values as JSON. A value that is empty, has spaces at its ends or starts with a quote
  is written in double quotes.
- **Custom properties:** keys are written with characters other than letters, digits and `_`
  turned into `_`, and with `_` before a leading digit; DBML reads them in lower case. Values that
  are not strings, numbers or booleans are written as text, as in the front matter.
- **Primary keys** with one column and no other member are written on the column; others as an
  index with `pk`.
- **Named checks of columns** are written in the table's `checks`, as DBML has no names for checks
  on a column.
- **Records:** a table gets the columns that any of its rows gives. A row that does not give one of
  them has an empty value there, which DBML reads as null.
- **Lineage:** each source column becomes an edge to each computed column. A step whose sources
  compute both the whole table and some of its columns becomes two `Dep` blocks with the same name,
  as DBML needs one level of downstream in a block.
- **Order:** front matter, project, enums, tables by identifier, relations, table groups by domain
  identifier, lineage, sticky notes, diagram views by view identifier. The tables of a snapshot
  file are in the order of the snapshot.
- **Colours:** later styles of the same tag add to earlier ones, in the order of their identifiers.
- **Roles from kinds:** a kind is the role whose name it is without `-`, `_`, `.` and spaces, in
  any case, such as `load-balancer` for `LoadBalancer`; and `person` and `role` are `User`,
  `organisation`, `organization` and `department` are `Team`, `website`, `web-app`, `webapp`,
  `frontend` and `spa` are `Browser`, `mobile-app` is `Mobile`, `mcp-server` is `MCP`,
  `api-gateway` is `Gateway`, `broker` and `message-broker` are `Queue`, `object-storage` is
  `Bucket`, `data-warehouse` is `Warehouse`, `search-engine` is `Search`, `vault` and
  `secret-store` are `Secret`, `job` and `cron` are `Scheduler`, `ai-agent` is `Agent`, `llm` is
  `Model` and `vector-database` is `VectorStore`.
- **Aliases:** an element or group whose alias is its name is written without `as`; an alias that
  is a keyword or a role, or that another element has, gets `_` at its end.
- **Links:** the interactions and relationships between the same two ends become one link, as DBML
  links two ends once: its label, protocol and host join those of each with `; `, and its colour
  and line come from the styles of all of them. An interaction gives the direction, a relationship
  only when no interaction joins the ends. A URL template with variables gives no host.
- **Order of the architecture file:** front matter, elements (actors, systems, components, data
  stores, each by identifier), groups (a group after the groups in it), links (interactions, then
  relationships, by identifier).
- **Snapshots:** a relation of a structure points to the structure that the snapshot gives for the
  other table; a relation to a table that the snapshot does not give is left out.

The exporter reports:

- `export-invalid-name` for two tables or two enums of a store that DBML reads as the same, as a
  table without `schema` is in `public`; the second is left out.
- `export-left-out` for two domains of a file with the same name, whose tables are left ungrouped; a
  custom property whose key DBML reads as a setting, such as `note`, or as the key of another one; a
  front matter key with `:`, a line break or spaces at its ends, a key that starts with `---`, the
  key `diagram_type`, or a value with a line break; an expression with a backtick; a table or table
  structure without columns, which DBML cannot hold; a relation or lineage source with a table of
  another store, with a table left out, or with a table that the snapshot does not give; a relation
  between the same columns as one written before; and lineage edges that an earlier step has.
- `export-left-out` for a background `none` of a table or table group, a dotted border or line, a
  member of a data view that a diagram view has no place for, such as `description`, a table,
  domain or note of `include` that the file does not have, a `role` that DBML does not have, a
  format block of a system that is a group, an interaction whose end has no element, an
  interaction of an element with itself, and the members other than the label, protocol and tags
  of interactions and relationships that share a link with others.
- `export-invalid-name` for two data views of a store with the same name; the second is left out.

### Not in the files

DBML has no place for groups, people, interfaces other than as the end of a link, environments,
resources, deployments other than the hosts of their endpoints, log sources, glossaries, topics,
terms, documents, flows, views other than data views, members of styles other than those above,
repositories, relationships of other entities than elements, and the entities of the
[contracts module](../modules/contracts.md), so the exporter leaves them out; their identifiers can
appear in front matter and custom properties, such as `provider` and `owner`. It also leaves out
the `description` of enums, and extensions of enums, enum values, keys, indexes, checks and
records, which DBML has no custom properties for.
