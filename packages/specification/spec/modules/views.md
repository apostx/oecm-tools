# Views module

The views module holds presentation, optionally: hand-made views of the architecture, with what
they show, their layout and the order they reveal it in, and styles of what they show by tag
([ADR 0010](../../docs/adr/0010-optional-presentation.md)). A model without views and styles is as
complete as one with them: exporters generate the views and styles a format needs when the model
has none. It covers the views and styles of [Structurizr](https://docs.structurizr.com/dsl/language)
and the colours, sticky notes and diagram views of DBML.

Presentation never carries knowledge. A fact shown only in a view, such as a red that means
"deprecated", belongs in the model as a member, a tag or a lifecycle.

Schema: [`modules/views.schema.json`](../../schemas/1.1/modules/views.schema.json).

| Collection | Entity type | Description                                                        |
| ---------- | ----------- | ------------------------------------------------------------------ |
| `views`    | `view`      | Views of the architecture: what each shows and how it is laid out. |
| `styles`   | `style`     | How elements or relationships with a tag are drawn.                |

## Views

Collection `views`, entity type `view`. The identifier is the key of the view, its `name` the
title, and its `description` the text under it.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), `kind`, which is required, and the members
of its kind:

| Kind         | Shows                                           | Members                                                                               |
| ------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| `landscape`  | People and systems                              | the static members                                                                    |
| `context`    | A system with what it interacts with            | `scope` (required, `system`), the static members                                      |
| `container`  | The components of a system (C4 containers)      | `scope` (required, `system`), the static members                                      |
| `component`  | The inner components of a component             | `scope` (required, `component`), the static members                                   |
| `deployment` | The resources and deployments of an environment | `environment` (required), `scope` (`system`), the static members                      |
| `dynamic`    | A [flow](flows.md)                              | `flow` (required), `scope` (`system`, `component`), `layout`, `positions`, `vertices` |
| `filtered`   | Another view, with or without tags              | `base` (required, `view`), `filter` (required)                                        |
| `data`       | The tables of a data store (from version 1.1)   | `scope` (required, `data-store`), `include`, `notes`: see [data views](#data-views)   |

The static members:

| Member      | Type            | Description                                                                                                                              |
| ----------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `include`   | selection       | What the view shows. Without it, the view shows what its kind shows by default.                                                          |
| `exclude`   | selection       | What the view leaves out of what it includes.                                                                                            |
| `layout`    | object          | `automatic` (true by default), `direction` (`top-bottom`, `bottom-top`, `left-right`, `right-left`), `rankSeparation`, `nodeSeparation`. |
| `positions` | list of objects | Where elements go when the layout is not automatic: `element` (required), `x`, `y` (required), `width`, `height`.                        |
| `vertices`  | list of objects | Where lines bend: `relationship` (required, `interaction`, `relationship`), `points` (required, each `x`, `y`).                          |
| `animation` | list of lists   | The order the view reveals its elements in: each step lists the elements it adds.                                                        |

A selection has one member at least:

| Member             | Description                                                                                                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `all`              | (`include` only) What the kind shows by default: every person and system; a system and what it interacts with; the inside of the scope and what it interacts with; the resources of the environment. |
| `elements`         | Elements, by reference: actors, systems, components, environments, resources and deployments.                                                                                                        |
| `relationships`    | Interactions and relationships, by reference.                                                                                                                                                        |
| `elementTags`      | Elements with any of these tags, or of these kinds.                                                                                                                                                  |
| `relationshipTags` | Interactions and relationships with any of these tags.                                                                                                                                               |
| `around`           | Elements, with the elements they interact with and the interactions between them.                                                                                                                    |

A `filter` has a `mode`, `include` or `exclude`, and `tags`: the filtered view keeps, or drops, the
elements and relationships of its base view that have any of them.

### Data views

A view of kind `data` is a diagram of a data store, such as a DBML diagram view, from version 1.1.
Its `include` has these members, each `true` for all, or a list; without `include`, the view shows
all of them:

| Member    | Description                                                  |
| --------- | ------------------------------------------------------------ |
| `tables`  | Tables of the store, by reference.                           |
| `domains` | Domains of the tables, by reference: each groups its tables. |
| `schemas` | Names of schemas whose tables the view shows.                |
| `notes`   | Names of notes of the data views of the store.               |

Its `notes` are notes on the diagram that are not about one table, such as a reminder: each has a
`name` and a `text` (both required, the text Markdown), `tags`, which styles use, and
`properties`.

## Styles

Collection `styles`, entity type `style`. How elements or relationships with a tag are drawn.
Styles of the same tag add to each other, in the order of their identifiers.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member            | For           | Description                                                                                                                                                                                                                                   |
| ----------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `target`          | both          | `element` or `relationship`. Required.                                                                                                                                                                                                        |
| `tag`             | both          | The tag, or kind, of what the style is for, such as database. Required.                                                                                                                                                                       |
| `shape`           | elements      | `box`, `rounded-box`, `circle`, `ellipse`, `hexagon`, `diamond`, `cylinder`, `bucket`, `pipe`, `person`, `robot`, `folder`, `web-browser`, `window`, `terminal`, `shell`, `mobile-device-portrait`, `mobile-device-landscape` or `component`. |
| `icon`            | elements      | The URL of an icon.                                                                                                                                                                                                                           |
| `width`, `height` | elements      | The size.                                                                                                                                                                                                                                     |
| `background`      | elements      | The background colour, as `#rrggbb`, or `none` (from version 1.1); also the header colour of tables and the colour of groups and notes.                                                                                                       |
| `stroke`          | elements      | The colour of the border.                                                                                                                                                                                                                     |
| `strokeWidth`     | elements      | The width of the border.                                                                                                                                                                                                                      |
| `border`          | elements      | `solid`, `dashed` or `dotted`.                                                                                                                                                                                                                |
| `labelPosition`   | elements      | Where the name of a group is: `top`, the default, or `bottom` (from version 1.1).                                                                                                                                                             |
| `stacked`         | elements      | Whether a group is drawn as one card with two behind it, for copies of the same thing (from version 1.1).                                                                                                                                     |
| `showMetadata`    | elements      | Whether the type and technology show.                                                                                                                                                                                                         |
| `showDescription` | elements      | Whether the description shows.                                                                                                                                                                                                                |
| `line`            | relationships | `solid`, `dashed` or `dotted`.                                                                                                                                                                                                                |
| `thickness`       | relationships | The thickness of the line.                                                                                                                                                                                                                    |
| `routing`         | relationships | `direct`, `curved` or `orthogonal`.                                                                                                                                                                                                           |
| `position`        | relationships | Where along the line the text is, from 0 to 100.                                                                                                                                                                                              |
| `color`           | both          | The colour of text, and of lines.                                                                                                                                                                                                             |
| `fontSize`        | both          | The size of text.                                                                                                                                                                                                                             |
| `opacity`         | both          | From 0 to 100.                                                                                                                                                                                                                                |

## Rules

Tools check these rules after the schema; each break is an error.

- A view has only the members of its kind (`unknown-member`), and the required ones
  (`missing-member`).
- The `scope` of a context or container view is a system, of a component view a component, and of a
  deployment view a system (`wrong-reference-type`).
- A filtered view filters a static or deployment view (`invalid-value`); filters do not form a
  cycle (`containment-cycle`).
- A view gives the position of an element once (`duplicate-name`).
- A style has only the members of its target (`unknown-member`).
- The `scope` of a data view is a data store (`wrong-reference-type`); only data views have
  `notes` and the members of `include` for data, and data views have only those
  (`unknown-member`).
- The tables of a data view are tables of its store (`invalid-value`), and its notes are notes of
  the data views of the store (`unknown-name`); the notes of the data views of a store have
  different names (`duplicate-name`).

## Example

```yaml
oecm: '1.0'
views:
  shop-inside:
    kind: container
    name: Inside the shop
    scope: shop
    include: { all: true }
    exclude: { elementTags: [legacy] }
    layout: { direction: left-right }
    animation: [[web], [orders-api, orders-db]]
styles:
  databases: { target: element, tag: database, shape: cylinder, background: '#438dd5' }
  events: { target: relationship, tag: asynchronous, line: dashed }
```

## Export

When the model has views, exporters write those and generate none; when it has styles, they write
those, and their own for the tags that no style names.

| Format                                         | What it writes                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [Structurizr](../formats/structurizr.md#views) | Every kind of view but data views, and the styles                                                                                           |
| [ArchiMate](../formats/archimate.md#views)     | Every kind of view but data views as diagrams, with the colours and widths of the styles                                                    |
| [DBML](../formats/dbml.md)                     | Data views as diagram views, their notes as sticky notes, and the colours of tables, groups, references, lineage, notes, elements and links |
