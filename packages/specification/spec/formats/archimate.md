# ArchiMate

Identifier: `archimate`. Status: **partial**. The exporter writes the structure of the
architecture as ArchiMate elements and relationships: domains, teams, systems, components,
interfaces, data, environments, resources, deployments, repositories and documents; flows as
business processes; and the views of the model, or generated ones, as diagrams. ArchiMate has far
more element types than the model holds, such as motivation, strategy and application behaviour.

- **Version:** [ArchiMate 3.1 Model Exchange File Format](https://www.opengroup.org/xsd/archimate/)
  of The Open Group, which Archi and other ArchiMate tools import.
- **Validator:** the export tests read every model file back with fast-xml-parser and check that it
  holds every element and relationship that the model gives, and that each diagram connects what it
  shows. When `OECM_ARCHIMATE_SCHEMAS` names a
  directory with the exchange format's XML schemas and Archi's table of allowed relationships, they
  also validate the file against the schemas with xmllint and check that ArchiMate allows every
  relationship between the types of its ends ([Checks](https://github.com/oecm-org/oecm-tools/blob/main/CONTRIBUTING.md#checks)).
- **Output:** one file, `model.xml`.

## Identifiers

An entity's element or relationship has the identifier `id-` followed by the qualified identifier,
with `/` written as `--`, as an XML identifier cannot hold `/`: `orders/orders-api` becomes
`id-orders--orders-api`. As identifiers have no `--` and no `..`, these cannot clash.

A [technology](#technologies) has `tech-`, and its name with its version in lower case, with `-` for
every run of other characters than letters, digits and `.`: `tech-postgresql-16`. One that gives the
same, such as C++ after C#, ends with `..2`, `..3` and so on.

Relationships that the exporter derives from members, such as the composition of a system and its
components, have `rel-`, the relationship type in lower case, and the identifiers of the ends
without `id-`, separated by `..`: `rel-composition..shop..orders--orders-api`. A repeat between the
same ends ends with `..2`, `..3` and so on. The access of the `n`th entry of the `dataAccess` of an
interaction is the interaction's identifier followed by `..access..n`.

A diagram of a view of the model has the identifier of the view, as an element; a generated one has
`view-` and what it is about: `view-landscape`, or `view-domain`, `view-system`, `view-component`,
`view-environment` or `view-flow`, `..` and the identifier of the entity, such as
`view-flow..place-order`. Its nodes and connections have the identifier of the diagram, `..`, and
that of the element or relationship.

## Coverage matrix

### Model

| ArchiMate                                       | Model                                                                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `model`                                         | The model; its `identifier` is `model`.                                                                                  |
| `name` of the model                             | The model's `name`, else `Model`.                                                                                        |
| `documentation` of the model                    | The model's `description`.                                                                                               |
| `properties` of the model                       | The model's `title`, `links` and extensions, as [properties](#properties).                                               |
| `elements`                                      | See [Elements](#elements).                                                                                               |
| `relationships`                                 | See [Relationships](#relationships).                                                                                     |
| `propertyDefinitions`, `propertyDefinition`     | One definition for each key of the [properties](#properties), `propid-1`, `propid-2` and so on in the order of the keys. |
| `type` of a property definition: `string`       | Always `string`: values are written as text.                                                                             |
| `boolean`, `currency`, `date`, `time`, `number` | Another way of writing values that the properties write as text, such as `true` or `2026-11`.                            |
| `metadata`, `schema`, `schemaversion`           | Not model data: data about the file, such as the schema that its metadata follows.                                       |
| `organizations`, `item`, `label`                | Presentation: the folders in which a tool lists the elements; Archi puts imported elements in the folder of their layer. |
| `views`, `diagrams`, `view`                     | See [Views](#views).                                                                                                     |
| `viewpoint`, `viewpointRef`                     | Presentation: the viewpoint that a diagram follows; what a view shows follows from its `kind`.                           |

### Text

| ArchiMate                | Model                                                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `name` of an element     | `name`, else the local identifier, with `xml:lang` set to the entity's `language`, else `en`.                                     |
| A further `name` in `en` | The `title` of an entity whose `language` is not English; beside an English name, the title is a property.                        |
| `documentation`          | `description`, else `summary`; beside a description, the summary is a property. The text is in English, as every text of a model. |
| `xml:lang`               | The language of names and documentation, as the rows above give it.                                                               |

Text keeps its line breaks. XML 1.0 cannot hold most control characters: the exporter leaves them
out and reports it.

### Properties

| ArchiMate                                                                    | Model                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `property`, `propertyDefinitionRef`, `value`                                 | The members that ArchiMate has no place for, such as `kind`, `lifecycle`, `external`, `email`, `engine`, `columns` or `protocol`, by their names; `title` and `summary` as the rows of [Text](#text) give them; a `link` for each of the `links`; a `documentation` for each document of an interaction or a relationship, which ArchiMate cannot associate with it, as JSON; the entries of `properties`; and the extensions of the model. |
| Values                                                                       | Strings as they are, lists of strings joined with `, `, technologies as their names with their versions, such as `Kotlin, JVM 21`, a `source` as the URL where the code can be browsed, and other values as JSON. A `link` is its URL, or the link as JSON when it has a title or type.                                                                                                                                                     |
| `domain`, `business_owner`, `lifecycle_status`, `category`, `vendor` as keys | What the entity [belongs to](#properties-for-tools), for tools that group and colour elements by their properties.                                                                                                                                                                                                                                                                                                                          |

### Properties for tools

The format has no standard names for properties, and tools that group, filter and colour elements by
them look for names of their own. The exporter adds those that
[ArchiPulse](https://github.com/DisruptiveWorks/archipulse), an open-source ArchiMate viewer, reads,
so that its landscapes, matrices and catalogues are filled. They repeat what relationships and other
properties say. An entry of `properties` of the entity with the same key stays instead, and other
keys that a tool knows, such as `criticality`, can be given there.

| Key                | Elements                                                                       | Value                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain`           | Systems, components, interfaces and flows                                      | The name of the `domain` of the entity, else of what it is part of: its parent, system or provider.                                                                                |
| `business_owner`   | Systems, components, interfaces and flows                                      | The name of the `owner` of the entity, else of what it is part of.                                                                                                                 |
| `lifecycle_status` | Systems, components and interfaces                                             | `Planned`, `Pilot` for `experimental`, `Production` for `active` and without a `lifecycle`, `Retiring` for `deprecated`, `Decommissioned` for `retired`; other values as they are. |
| `category`         | Resources, technologies, deployments, repositories, documents and AI resources | The `kind` of a resource or technology, else what it is, such as `deployment`.                                                                                                     |
| `vendor`           | Resources                                                                      | The `provider`.                                                                                                                                                                    |

### Elements

| ArchiMate                                                                                                                                                                                              | Model                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `element`, `identifier`                                                                                                                                                                                | An entity of the collections below, with the identifier of [Identifiers](#identifiers).                                                                                                |
| `Grouping`                                                                                                                                                                                             | [Domains](../modules/business.md#domains) and [environments](../modules/deployment.md#environments).                                                                                   |
| `BusinessActor`                                                                                                                                                                                        | [Groups](../modules/business.md#groups), [people](../modules/business.md#people) and [actors](../modules/architecture.md#actors).                                                      |
| `BusinessProcess`                                                                                                                                                                                      | [Flows](../modules/flows.md#flows).                                                                                                                                                    |
| `ApplicationComponent`                                                                                                                                                                                 | [Systems](../modules/architecture.md#systems) and [components](../modules/architecture.md#components).                                                                                 |
| `ApplicationInterface`                                                                                                                                                                                 | [Interfaces](../modules/architecture.md#interfaces).                                                                                                                                   |
| `DataObject`                                                                                                                                                                                           | [Data stores](../modules/data.md#data-stores), [tables](../modules/data.md#tables), [snapshots](../modules/data.md#snapshots) and [log sources](../modules/operations.md#log-sources). |
| `Node`                                                                                                                                                                                                 | [Resources](../modules/deployment.md#resources).                                                                                                                                       |
| `SystemSoftware`                                                                                                                                                                                       | The [technologies](#technologies) of systems, components and resources.                                                                                                                |
| `Artifact`                                                                                                                                                                                             | [Deployments](../modules/deployment.md#deployments), [repositories](../modules/source.md#repositories) and [AI resources](../modules/ai.md).                                           |
| `Representation`                                                                                                                                                                                       | [Documents](../modules/documents.md), such as the contracts of APIs.                                                                                                                   |
| `BusinessRole`, `BusinessCollaboration`, `BusinessInterface`, `BusinessFunction`, `BusinessInteraction`, `BusinessEvent`, `BusinessService`, `BusinessObject`, `Contract`, `Product`                   | Not covered yet: the model has no business roles, services, objects or products.                                                                                                       |
| `ApplicationCollaboration`, `ApplicationFunction`, `ApplicationInteraction`, `ApplicationProcess`, `ApplicationEvent`, `ApplicationService`                                                            | Not covered yet: the model has no application behaviour beside interactions and the operations of contracts.                                                                           |
| `Device`, `TechnologyCollaboration`, `TechnologyInterface`, `Path`, `CommunicationNetwork`, `TechnologyFunction`, `TechnologyProcess`, `TechnologyInteraction`, `TechnologyEvent`, `TechnologyService` | Not covered yet: every resource is a node, whatever its `kind`, and the model has no technology behaviour.                                                                             |
| `Equipment`, `Facility`, `DistributionNetwork`, `Material`                                                                                                                                             | Not covered yet: the model has no physical elements.                                                                                                                                   |
| `Stakeholder`, `Driver`, `Assessment`, `Goal`, `Outcome`, `Principle`, `Requirement`, `Constraint`, `Meaning`, `Value`                                                                                 | Not covered yet: the model has no motivation elements.                                                                                                                                 |
| `Resource`, `Capability`, `CourseOfAction`, `ValueStream`                                                                                                                                              | Not covered yet: the model has no strategy elements.                                                                                                                                   |
| `WorkPackage`, `Deliverable`, `ImplementationEvent`, `Plateau`, `Gap`                                                                                                                                  | Not covered yet: the model has no implementation and migration elements beside the `lifecycle` of entities.                                                                            |
| `Location`                                                                                                                                                                                             | Not covered yet: the model has no places.                                                                                                                                              |
| `AndJunction`, `OrJunction`                                                                                                                                                                            | Another way of writing relationships that join or split: each relationship is written on its own.                                                                                      |

### Technologies

The model names [technologies](../core.md#technologies) with what is built with them. The exporter
writes one element for each name and version that systems, components and resources have, such as
`PostgreSQL 16`, so that ArchiMate tools show what uses a technology. Its `kind`, its `version` and its
extensions are properties; when entities give different ones, those of the first are written.

An interaction is a relationship, which nothing can serve: its technologies are only a property, and
so are, beside the relationships, those of the elements. Diagrams do not show technologies.

### Relationships

| ArchiMate                                            | Model                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relationship`, `identifier`, `source`, `target`     | A relationship of the model, an interaction, or one that the exporter derives from members, with the identifier of [Identifiers](#identifiers).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `name` of a relationship                             | The `name` of an interaction or relationship, else the `summary` of an interaction, else the type of a relationship; the names below for those that the exporter derives.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Composition`                                        | Containment: the `parent` of domains, groups, systems and resources; the `parent` of components, else their `system`; the `provider` of interfaces; the `store` of tables; the `environment` of resources without a parent.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Aggregation`                                        | The `domain` of systems, components, tables and flows; the flows that a flow runs; the groups that people are `memberOf`; the `system` of components that have a parent; the `environment` of resources that have a parent, of deployments and of snapshots; the `skills` of plugins and the `plugins` of marketplaces.                                                                                                                                                                                                                                                                                                                   |
| `Realization`                                        | A deployment realizes its `component`, else its `system`; and so does each of its `resources`, a relationship that ArchiMate derives from the assignment of the resource to the deployment. It is written once for a resource and what runs on it.                                                                                                                                                                                                                                                                                                                                                                                        |
| `Assignment`                                         | The `resources` of a deployment are assigned to it; and the actors that take part in a flow: those at an end of an interaction of its steps, and the performers of its actions.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Serving`                                            | An interaction that is a call: the target serves the source; the [technologies](#technologies) that an element is built with or runs on serve it; and the systems and components that take part in a flow serve it, the provider for an interface.                                                                                                                                                                                                                                                                                                                                                                                        |
| `Flow`                                               | An interaction whose `style` is `asynchronous`, or whose `pattern` is `one-way`, `publish-subscribe`, `point-to-point`, `streaming` or `batch`: from the source to the target.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Access`, `accessType`: `Read`, `Write`, `ReadWrite` | The `dataAccess` of interactions, by `mode`, from the source to the table, with the entry's `description` as documentation; relationships of type `reads` and `writes`; and the `writers` of log sources, which write, other than deployments.                                                                                                                                                                                                                                                                                                                                                                                            |
| `Association`, `isDirected`                          | Directed, and named: the `owner` of an entity (`owns`); `repositories` (`source code`); `documentation` (`documented by`, with the place in the document as properties); the `provider` of a data store (`provides`); the `system` of a resource (`runs on`); the `relations` of tables (the relation's `name`, else `references`, with its columns as properties); the `store` of a snapshot (`snapshot of`); the `system` of an AI resource (`part of`) and its `dependsOn` (`depends on`); deployments that write logs (`writes`); and relationships of the model of other types, with the `type` as a property when they have a name. |
| `Access` as `accessType`                             | Not covered yet: every access of the model says whether it reads or writes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Influence`, `modifier`                              | Not covered yet: the model has no influence between motivation elements.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Triggering`                                         | Who or what a flow is `startedBy` triggers it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Specialization`                                     | Not covered yet: the model has no element that is a kind of another.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### Views

When the model has [views](../modules/views.md), the exporter writes them, and generates none; data
views are in [DBML](dbml.md). [What views show](#what-views-show) says which elements and
relationships each kind of view has.

| ArchiMate                                                             | Model                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `view`                                                                | A view: its name, description and further members as for elements, its owner as a property. A generated one has the description, else the summary, of what it is about.                                                                                                                          |
| `node`, `elementRef`                                                  | An element that the view shows, inside the one that holds it when both are shown.                                                                                                                                                                                                                |
| `connection`, `relationshipRef`                                       | An interaction or relationship between two elements that the view shows.                                                                                                                                                                                                                         |
| Coordinates of nodes and connections: `x`, `y`, `w`, `h`, `bendpoint` | Of the exporter's own [layout](#layout), with the `direction` and separations of the view's `layout`; or, when the layout is not automatic, the `positions` and `vertices`.                                                                                                                      |
| `label` of a connection                                               | In a view of a flow, the numbers of the steps that tell the interaction, then its name, else its summary.                                                                                                                                                                                        |
| `style`, `lineColor`, `fillColor`, `font`, `lineWidth`                | The [styles](../modules/views.md#styles) of the tags: of an element, the `stroke`, `background`, `color` with `fontSize`, and `strokeWidth`; of a relationship, the `color` for its line and text, `fontSize` and `thickness`. The `opacity` is `a` of the colours, 0 for the background `none`. |
| `sourceAttachment`, `targetAttachment`                                | Another way of writing where a connection starts and ends: tools draw it from the border of the node.                                                                                                                                                                                            |
| `viewRef`                                                             | Not covered yet: views do not name views of what they show.                                                                                                                                                                                                                                      |

## Export

The exporter writes the elements of each collection by identifier, those of the technologies by name,
then the relationships by identifier, the property definitions by key, and the diagrams:
those of the model by identifier.

It reports:

- `export-changed` for a text with characters that XML 1.0 cannot hold, which it leaves out;
- `export-left-out` for a relationship of the model with an end that is no element, such as a term,
  and for a view that shows no element;
- `export-ignored-member` for the `animation` of a view, which a diagram cannot have.

### What views show

What the kinds of views show without `include`, and for `all`:

| Kind         | Shows                                                                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `landscape`  | Every actor and system, and the components that are in no system.                                                                                                             |
| `context`    | The scope and what it interacts with, or what is inside it does.                                                                                                              |
| `container`  | What is directly inside the scope, in a box for the scope, and what that interacts with.                                                                                      |
| `component`  | The same for a component.                                                                                                                                                     |
| `deployment` | The resources of the environment and the deployments on them, in a box for the environment and inside the resources that they are part of; with a `scope`, those of a system. |
| `dynamic`    | The process, and the elements that the interactions of the flow connect, those of the flows that it runs included; with a `scope`, others as what they are part of.           |
| `filtered`   | What its base view shows, with or without what has one of the tags.                                                                                                           |

A connection stands for one relationship of the model, between the elements that the model relates.
Where these are parts of an element of the view, such as a component of a system or an interface of
a component, they are drawn inside it; what happens inside one element of the view is not shown. A
view that selects relationships shows what they connect. In a view of a flow, the process is
connected with who starts it, the actors that take part, and the element that the first interaction
starts at, which leads to the others.

Without views, the exporter generates:

- the landscape, with the systems and components in the boxes of their domains;
- for each domain, its systems and components, and what they interact with;
- for each system and component with components inside, what a `container` or `component` view shows;
- for each environment, its deployment;
- for each flow, its process and interactions.

### Layout

Elements that interact are in layers from the top to the bottom, or in the `direction` of the view:
the caller, or the source of a flow of messages, comes before the target. What is inside an element
has a layout of its own; elements without interactions are in rows. In a manual layout, an element
without a position stays inside what holds it, or goes below the others, and a box grows around what
it holds.

### Not in the file

ArchiMate has no element for glossaries, topics and terms (in [SKOS](skos.md)) and the entities of
the [contracts module](../modules/contracts.md) other than interfaces, so the exporter leaves them
out; the members that the contracts module adds to interfaces are properties. The steps and phases of
flows are in [BPMN](bpmn.md): a process has what takes part in it. Of [styles](../modules/views.md#styles),
the members that a diagram has no place for are left out, such as shapes, icons and dashed lines, as
ArchiMate gives these a meaning; so are the styles that no element or relationship has. The `uses` and
`correlatesWith` of interactions are properties with the identifiers they name. Knowledge about the
model is in [PROV-O](prov.md), as for [every format](README.md).
