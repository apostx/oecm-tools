# Structurizr DSL

Identifier: `structurizr`. Status: **partial**. Every construct of a workspace's model has a
place in the model, except custom elements and deployment groups; custom and image views, some
settings of styles, and the settings of workspaces, tools and themes have none yet.
Each [flow](../modules/flows.md) becomes a dynamic view.

- **Version:** the Structurizr DSL, as `structurizr-dsl` 6.2 parses it.
- **Parser:** the export tests compare the output with expected files. With the official parser at
  hand (see [Contributing](https://github.com/oecm-org/oecm-tools/blob/main/CONTRIBUTING.md#checks)), they also parse every workspace with
  `structurizr-dsl` 6.2.4 and read it back: every actor, system, component, resource, interaction,
  relationship and deployment that the exporter does not report as left out is in the workspace,
  with its name, description and ends.
- **Output:** one file, `workspace.dsl`.

## Coverage matrix

### Workspace

| Structurizr                                                                                                                                                                                                                                                                                                                                                                             | Model                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `workspace` name and description                                                                                                                                                                                                                                                                                                                                                        | The model's `name` and `description`.                                                             |
| `model`                                                                                                                                                                                                                                                                                                                                                                                 | See [Elements](#elements), [Relationships](#relationships) and [Deployment](#deployment).         |
| `views`                                                                                                                                                                                                                                                                                                                                                                                 | The [views and styles](../modules/views.md) of the model, or generated ones: see [Views](#views). |
| `configuration`: `users`, `visibility`, `scope`                                                                                                                                                                                                                                                                                                                                         | Not model data: settings of a hosted workspace.                                                   |
| `!docs`, `!adrs`                                                                                                                                                                                                                                                                                                                                                                        | Not model data: documentation files that a workspace imports. Links stay properties.              |
| `!identifiers`, `!impliedRelationships`, `!include`, `!const`, `!constant`, `!var`, `!script`, `!plugin`, `!extend`, `!ref`, `!element`, `!elements`, `!relationship`, `!relationships`, `!components` (`classes`, `source`, `filter`, `strategy`, `matcher`, `supportingTypes`, `forEach`), `archetypes`, `extends`, `instanceOf`, `this`, `-/>`, `autolayout`, `colour`, `!decisions` | Another way of writing a workspace: the exporter uses the DSL's defaults.                         |
| `enterprise`; `dashed` of relationship styles                                                                                                                                                                                                                                                                                                                                           | Deprecated by Structurizr: groups take the place of the enterprise, and `style` that of `dashed`. |

### Elements

| Structurizr                                           | Model                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `person`                                              | Actors.                                                                                                                                                                                                                                                                                                  |
| `softwareSystem`                                      | Systems. A system inside another (`parent`) is written beside it, with `parent` as a property. Components outside any system: neither they nor the components they are in have a `system`; their `technologies` and `domain` are properties.                                                             |
| `container`                                           | Components with a `system`, and the components directly inside a component outside any system.                                                                                                                                                                                                           |
| `component`                                           | Inner modules: the components inside a container, in that container. Modules inside other modules keep `parent` as a property.                                                                                                                                                                           |
| `group`                                               | Domains: the systems of a domain, or of the nearest parent system that has one, and the components outside any system with that `domain`, in a group named after the domain. Subdomains are nested groups, separated by `/` (the `structurizr.groupSeparator` property, written only when domains nest). |
| `element` (custom elements)                           | Not covered yet: elements outside the C4 model come in a later version.                                                                                                                                                                                                                                  |
| identifier                                            | The qualified identifier, with `/` written as `__` and `.` as `_`.                                                                                                                                                                                                                                       |
| name                                                  | `name`, else the local identifier. Names must differ among siblings, so a repeated name gets the qualified identifier in parentheses.                                                                                                                                                                    |
| `description`                                         | `summary`, else `description`. A `description` beside a `summary` stays a property.                                                                                                                                                                                                                      |
| `technology`                                          | The names of the `technologies` of components, with their versions, joined with `, `.                                                                                                                                                                                                                    |
| `tags`                                                | `kind`, `External` for external elements, then `tags`. Structurizr adds its own, such as `Element` and `Container`.                                                                                                                                                                                      |
| `url`                                                 | The URL of the first link.                                                                                                                                                                                                                                                                               |
| `properties`                                          | The members that Structurizr has no field for, as text: lists joined with `, `, other values as JSON. Such as `owner`, `lifecycle`, `source` (the URL of the code), or `links` when there is more than a URL. Then the entries of `properties`, which win over members of the same name.                 |
| `perspectives`: `perspective`, `description`, `value` | `formats.structurizr.perspectives`                                                                                                                                                                                                                                                                       |

### Relationships

| Structurizr                                     | Model                                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `->` between elements                           | Interactions, and relationships between actors, systems and components. An interface at an end stands for its provider; the member that names it stays a property. |
| `->` between deployment or infrastructure nodes | Relationships between resources.                                                                                                                                   |
| identifier                                      | The qualified identifier, written as for elements.                                                                                                                 |
| description                                     | `name`, else `summary`, else `description`, else the relationship `type` with `-` written as spaces.                                                               |
| technology                                      | `protocol`, then the names of the `technologies`, with their versions, joined with `, `.                                                                           |
| `tags`                                          | `Synchronous` or `Asynchronous` for the `style`, the relationship `type`, then `tags`.                                                                             |
| `url`, `properties`, `perspectives`             | As for elements.                                                                                                                                                   |
| implied relationships                           | Derived by Structurizr from the written relationships. The exporter writes relationships between higher levels first, so that the derived ones do not clash.       |
| relationships of instances                      | Derived by Structurizr from the relationships of their containers.                                                                                                 |

### Deployment

| Structurizr                                 | Model                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploymentEnvironment`                     | Environments. Structurizr merges environments of the same name, so a repeated name gets the qualified identifier in parentheses.            |
| `deploymentNode`                            | The [resources of an environment](#resources-of-an-environment), those with a `parent` inside it.                                           |
| `infrastructureNode`                        | Resources with `formats.structurizr.infrastructureNode`, when they are inside another resource and hold no resources or deployments.        |
| `instances` of a deployment node            | `instances` of the resource. Infrastructure nodes have none: the member stays a property.                                                   |
| `containerInstance`                         | A deployment of a component with a `system`, in each of its resources, in the environment that it names, else that of the resource.         |
| `softwareSystemInstance`                    | A deployment of a system, or of a component outside any system, likewise.                                                                   |
| `healthCheck`                               | `healthChecks`: `name`, `url`, `interval` and `timeout`. A `timeout` without an `interval` gets Structurizr's default interval, 60 seconds. |
| `description` of an instance                | `name`, else `summary`, else `description`.                                                                                                 |
| `tags`, `url`, `properties`, `perspectives` | As for elements. `version`, `instances` and `endpoints` of deployments are properties.                                                      |
| `deploymentGroup`                           | Not covered yet: groups of instances that relate only among themselves come in a later version.                                             |

#### Resources of an environment

An environment has:

- the resources that name it, and what is inside them;
- the resources on which something is deployed in it: a deployment often names its environment, and
  its resources do not;
- the resources that these are in, such as the account and the network of a cluster, and what is in
  these without belonging to an environment, such as a VPN.

A resource that several environments have is in each of them, with what belongs to it there. Its
identifier is then followed by `--` and that of the environment: `cloud-account--production`; so is
that of a relationship between such resources. A resource that has no environment in this way is left
out.

### Views

When the model has [views](../modules/views.md), the exporter writes them, and generates none.
Without them, it generates, each with `include *` and `autoLayout`:

- `systemLandscape` `landscape`;
- `systemContext` `<identifier>-context` for each system that is not external, and `container`
  `<identifier>-containers` for each one with containers;
- `component` `<identifier>-components` for each container with components;
- `deployment * <environment>` `<identifier>-deployment` for each environment with resources;
- `dynamic` `<identifier>` for each flow: see [Flows](#flows).

The views of the model:

| Structurizr                                                        | Model                                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `systemLandscape`                                                  | A `landscape` view, unless it names elements inside systems: see below.                                                                                                                                                 |
| `systemContext`, `container`                                       | A `context` or `container` view; its scope is a software system.                                                                                                                                                        |
| `component`                                                        | A `component` view; its scope is a container: a component with a `system`.                                                                                                                                              |
| `deployment`                                                       | A `deployment` view: its `scope`, else `*`, and its `environment`.                                                                                                                                                      |
| `dynamic`                                                          | A `dynamic` view: its `flow`, written as in [Flows](#flows), with its `scope` when it has one.                                                                                                                          |
| `filtered`                                                         | A `filtered` view: its `base`, its `filter` mode, and the tags, separated by `,`. Structurizr filters only views without automatic layout.                                                                              |
| key, description, `title`                                          | The identifier, `description`, and `title`, else `name`.                                                                                                                                                                |
| `include`, `exclude`                                               | `all` as `*`, `elements` and `relationships` by identifier, `elementTags` and `relationshipTags` as `element.tag==` and `relationship.tag==` expressions, `around` as `->identifier->`. Without `include`, `include *`. |
| `autoLayout`                                                       | Unless `layout.automatic` is false: `direction` as `tb`, `bt`, `lr` or `rl`, then `rankSeparation` and `nodeSeparation`.                                                                                                |
| `animation`                                                        | `animation`, a line for each step.                                                                                                                                                                                      |
| `properties`                                                       | The members that the DSL has no place for, such as `owner`.                                                                                                                                                             |
| element positions, vertices                                        | Presentation: `positions` and `vertices`, which Structurizr keeps in the JSON workspace and the DSL does not write.                                                                                                     |
| `custom` and `image` views, with `plantuml`, `mermaid` and `kroki` | Not covered yet: custom elements and images come in a later version.                                                                                                                                                    |

Structurizr refuses a view that names an element with no place in views of its kind. The exporter
writes what such a view can show:

- A `landscape` view whose `include` names containers or components, in `elements` or `around` and
  without `all`, becomes a `container` or `component` view, which can show them with people and
  systems. Its scope is the element that holds most of the deepest ones.
- In every other view, an element that is too deep for it becomes the nearest one around it that the
  view can show, as in [Flows](#flows): a component its container, and a container its system in a
  context view, or in a landscape with `all`. In a deployment view, this is the nearest one deployed
  in the environment, and a deployment stands for what it deploys.
- When a container or component view names an element and others inside it, it shows those inside,
  within the boundary of the element.
- A step of an `animation` holds only elements that the view shows and no earlier step has. A
  resource stands for what is in it.
- The scope of a context view stays, whatever `exclude` selects.

`styles` hold the [styles](../modules/views.md#styles) of the model, and the exporter's own shapes
for the tags `Person`, `database`, `queue` and `website` when no element style names them:

| Structurizr                                                                                                                                                       | Model                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `element "<tag>"`: `shape`, `icon`, `width`, `height`, `background`, `color`, `stroke`, `strokeWidth`, `border`, `opacity`, `fontSize`, `metadata`, `description` | An element style; `shape` without `-`, `metadata` and `description` from `showMetadata` and `showDescription`. |
| `relationship "<tag>"`: `thickness`, `color`, `style`, `routing`, `position`, `opacity`, `fontSize`                                                               | A relationship style; `style` from `line`.                                                                     |
| `theme`, `themes`, `branding`, `terminology`                                                                                                                      | Not model data: settings of how a tool draws every workspace.                                                  |
| Element style `iconPosition` and `properties`; relationship style `jump`, `width` and `properties`; `light` and `dark` styles; the `default` view                 | Not covered yet: these settings of styles and views come in a later version.                                   |

### Flows

A flow becomes `dynamic <scope> "<identifier>" "<summary>"`, with its `name` as the `title` and
`autoLayout`; a dynamic view of the model has its own key and description, or else the summary
of its flow:

| Structurizr       | Model                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| scope             | The one software system whose containers or components the flow's interactions connect, unless an interaction connects the system itself; else `*`.                                                    |
| `a -> b "text"`   | Each interaction step, in the order the steps are written: the branches of choices, failure paths and the steps of subflows in line. The text is the step's `description`, else the interaction's.     |
| elements          | People stay people. In a scoped view, the elements of the scope are containers, a component as its container, and other elements their software system; in an unscoped view, all are software systems. |
| `b -> a`          | An interaction step with `leg: response`, which Structurizr shows as a response.                                                                                                                       |
| `{ { … } { … } }` | Parallel branches with interaction steps, as parallel sequences.                                                                                                                                       |

Structurizr derives the relationships between the containing elements from the ones written, so
every line names a relationship. An interaction step is left out of the view when its interaction is
not written, or when both of its ends become the same element; actions, conditions, waits, phases,
outcomes, the descriptions of failure paths and the names of branches have no place in a dynamic
view. A view of the model that shows a flow has its own name.

## Format block

Schema: [`formats/structurizr.schema.json`](../../schemas/1.1/formats/structurizr.schema.json).

| Member               | Applies to                                                                       | Description                                                                         |
| -------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `perspectives`       | actors, systems, components, resources, deployments, interactions, relationships | Perspectives, such as security or operations: a `name`, a `description`, a `value`. |
| `infrastructureNode` | resources                                                                        | Write the resource as an infrastructure node, such as a load balancer or firewall.  |

```yaml
resources:
  gateway:
    kind: load-balancer
    parent: prod-cluster
    formats:
      structurizr:
        infrastructureNode: true
        perspectives:
          - { name: Security, description: Terminates TLS, value: high }
```

## Export

Text is written in double quotes, with `\"` for quotes and `\n` for line breaks. The DSL has no
escape for a backslash: a backslash before an `n` in the text reads as a line break in Structurizr,
and text that ends with `\` gets a space after it.

The exporter reports:

- `export-invalid-name` when two qualified identifiers become the same identifier, or when a domain
  name holds a `/` while domains nest;
- `export-ignored-member` for each member of a format block that does not apply, such as
  `perspectives` of a domain, or `infrastructureNode` of a resource that holds other resources;
- `export-left-out` for a tag that holds a `,`, which separates tags; a resource without an
  environment, a deployment without resources or of an inner component, a relationship between an
  element and an element inside it, a relationship with the same ends and description as one written
  before, and a flow without interactions between elements, which gets no dynamic view; a view whose
  scope Structurizr cannot take, or whose environment has no deployment nodes; a filtered view whose
  base is not written or has automatic layout; the interactions of a dynamic view with its scope;
  what a view names but cannot show, such as a resource outside a deployment view, and the whole
  view when nothing is left of what it includes; the elements of an animation that the view does not
  show; the scope of a context view that `exclude` selects; and a style `background: none`, which
  Structurizr has no value for;
- `export-changed` when a view shows the elements that hold the ones it names;
- `export-ignored-member` also for `positions` and `vertices` of views, and for members of filtered
  views other than their key, description, base and filter.

### Not in the workspace

Structurizr has no place for groups, people, repositories, interfaces, log sources, data snapshots,
glossaries, topics, terms and documents, nor for domains other than as groups, so the exporter
leaves them out; their identifiers can appear in properties, such as `owner`. It also leaves out
relationships with any of them at an end, relationships between a resource and an element, and
relationships with a deployment at an end, data views, which [DBML](dbml.md) writes, and the style
members `labelPosition` and `stacked`. The exporter does not write data stores and tables yet,
nor relationships with them at an end, nor the entities of the [contracts
module](../modules/contracts.md). The `kind` of technologies has no place either: the `technology`
of an element is one text.
