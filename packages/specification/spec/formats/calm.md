# FINOS CALM

Identifier: `calm`. Status: **partial**. Every construct of architecture documents has a place in
the model, flows included, except the options of patterns; decorators, timelines, evidence and
patterns have none yet, and the exporter does not write data stores, tables and contracts.

- **Version:** CALM 1.3 architecture documents.
- **Validator:** the export tests check every architecture with the schema of `@finos/calm-schema`
  1.3.0 and with the reference rules of the CALM validator: unique identifiers, relationships that
  name existing nodes and interfaces, and nodes that some relationship names. The example's
  architecture also passes `calm validate --strict` of `@finos/calm-cli`.
- **Viewer:** when `OECM_CALM` names the CALM command line, the export tests run
  `calm validate --strict` and check that `calm docify` writes a page for each node,
  relationship and flow.
- **Output:** one file, `architecture.json`.

## Coverage matrix

### Architecture

| CALM            | Model                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `$schema`       | Always `https://calm.finos.org/release/1.3/meta/calm.json`.                                                           |
| `nodes`         | Actors, systems, components, environments and resources: see [Nodes](#nodes).                                         |
| `relationships` | Interactions, `depends-on` relationships, containment and deployments: see [Relationships](#relationships).           |
| `metadata`      | The model's `name`, `description`, `links` other than decision records, and extensions, plus `formats.calm.metadata`. |
| `controls`      | The model's `formats.calm.controls`.                                                                                  |
| `flows`         | [Flows](../modules/flows.md): see [Flows](#flows).                                                                    |
| `adrs`          | The URLs of the model's `links` of type `adr`.                                                                        |

### Nodes

| CALM                            | Model                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `unique-id`                     | The qualified identifier.                                                                                                       |
| `node-type`                     | See [Node types](#node-types).                                                                                                  |
| `name`                          | `name`, else the local identifier.                                                                                              |
| `description`                   | `summary`, else `description`, else the name.                                                                                   |
| `details.detailed-architecture` | `formats.calm.detailedArchitecture`                                                                                             |
| `details.required-pattern`      | `formats.calm.requiredPattern`                                                                                                  |
| `interfaces`                    | The interfaces that the node provides: see [Interfaces](#interfaces).                                                           |
| `controls`                      | `formats.calm.controls`                                                                                                         |
| `metadata`                      | The members that CALM has no field for, such as `owner`, `lifecycle`, `technologies` or `domain`, plus `formats.calm.metadata`. |

### Node types

`formats.calm.nodeType`, when set, is the node type. Otherwise:

| CALM node type                                         | Model                                                                   |
| ------------------------------------------------------ | ----------------------------------------------------------------------- |
| `actor`                                                | Actors. Their `kind` stays in the metadata.                             |
| `system`                                               | Systems. Their `kind` stays in the metadata.                            |
| `ecosystem`                                            | `formats.calm.nodeType`, such as on a system that groups other systems. |
| `service`, `database`, `network`, `ldap`, `data-asset` | Components and resources whose `kind` is that value.                    |
| `webclient`                                            | Components whose `kind` is `website` or `webclient`.                    |
| other node types                                       | The `kind` of components and resources; `environment` for environments. |

### Interfaces

| CALM                                             | Model                                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `unique-id`                                      | The interface's qualified identifier.                                                                                                           |
| Interface type: further members                  | `name`; `description` from `summary`, else `description`; `protocol`; `version`; `metadata` with the other members and `formats.calm.metadata`. |
| Interface definition: `definition-url`, `config` | `formats.calm.definitionUrl` and `formats.calm.config`.                                                                                         |

### Relationships

| CALM                                                                                                              | Model                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unique-id`                                                                                                       | The qualified identifier of the interaction, relationship or deployment; `<container>:composed-of` and `<container>:deployed-in` for containment; `<deployment>:<resource>` when a deployment has several resources. |
| `description`                                                                                                     | `summary`, else `description`, else `name`.                                                                                                                                                                          |
| `relationship-type.interacts`                                                                                     | Interactions whose source is an actor: the actor, and the target as the node (the provider of a target interface, which stays in the metadata).                                                                      |
| `relationship-type.connects`: `source`, `destination`, each a `node` with its `interfaces`                        | Other interactions, and `depends-on` relationships between nodes and interfaces: `source` and `destination`, with `interfaces` when an end is an interface.                                                          |
| `relationship-type.composed-of`: `container`, `nodes`                                                             | Systems with the systems (`parent`) and components (`system`) inside them; components with their inner modules (`parent`).                                                                                           |
| `relationship-type.deployed-in`: `container`, `nodes`                                                             | Environments with their resources (`environment`); resources with the resources inside them (`parent`); deployments in each of their resources, or else in their environment.                                        |
| `relationship-type.options`                                                                                       | Not model data: choices between alternatives, which CALM patterns offer.                                                                                                                                             |
| `protocol`: `HTTP`, `HTTPS`, `FTP`, `SFTP`, `JDBC`, `WebSocket`, `SocketIO`, `LDAP`, `AMQP`, `TLS`, `mTLS`, `TCP` | The `protocol` of an interaction when it is one of CALM's protocols, compared without case; other protocols stay in the metadata.                                                                                    |
| `controls`                                                                                                        | `formats.calm.controls`                                                                                                                                                                                              |
| `metadata`                                                                                                        | The members that CALM has no field for, such as `style`, `technologies`, or the `version`, `instances`, `endpoints` and `healthChecks` of deployments, plus `formats.calm.metadata`.                                 |

### Flows

| CALM                                   | Model                                                                                                                                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unique-id`                            | The qualified identifier of the flow.                                                                                                                                               |
| `name`                                 | `name`, else the local identifier.                                                                                                                                                  |
| `description`                          | `summary`, else `description`, else the name.                                                                                                                                       |
| `requirement-url`                      | The URL of the first of the flow's `links` of type `requirement`.                                                                                                                   |
| `transitions`                          | The interaction steps, depth first in the order they are written: branches, failure paths and the steps of subflows included.                                                       |
| `transitions[].relationship-unique-id` | The `interaction` of the step.                                                                                                                                                      |
| `transitions[].sequence-number`        | 1, 2, 3… in that order.                                                                                                                                                             |
| `transitions[].description`            | The `description` of the step, else the description of the interaction, else its identifier.                                                                                        |
| `transitions[].direction`              | `destination-to-source` for `leg: response`; otherwise left out, which means `source-to-destination`.                                                                               |
| `controls`                             | `formats.calm.controls`                                                                                                                                                             |
| `metadata`                             | The members that CALM has no field for, such as `trigger`, `phases`, the other `links` and all the `steps`, so that choices, waits and outcomes stay, plus `formats.calm.metadata`. |

### Controls

| CALM                                                      | Model                                                    |
| --------------------------------------------------------- | -------------------------------------------------------- |
| Control identifiers, `description`                        | The keys and `description` of `formats.calm.controls`.   |
| `requirements`: `requirement-url`, `config-url`, `config` | The `requirements` of each control, as they are written. |

### Other CALM documents

| CALM                 | Model                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| Patterns             | Not model data: rules that architectures must follow. A node names its pattern in `details.required-pattern`. |
| Control requirements | Documents that controls name by URL.                                                                          |
| Decorators           | Not covered yet: supplementary data for several nodes and relationships comes in a later version.             |
| Timelines            | Not covered yet: architecture states over time come in a later version.                                       |
| Evidence             | Not covered yet: evidence that controls are met comes in a later version.                                     |

## Format block

Schema: [`formats/calm.schema.json`](../../schemas/1.1/formats/calm.schema.json). Which members
apply depends on what the entity, or the model, becomes:

| Member                 | Applies to                                         | Description                                                                     |
| ---------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `nodeType`             | nodes                                              | The node type, instead of the derived one.                                      |
| `detailedArchitecture` | nodes                                              | Where the CALM architecture that details the node is.                           |
| `requiredPattern`      | nodes                                              | Where the CALM pattern is that the detailed architecture must follow.           |
| `definitionUrl`        | interfaces                                         | Where the schema is that the interface's configuration follows. Needs `config`. |
| `config`               | interfaces                                         | The interface's configuration. Needs `definitionUrl`.                           |
| `controls`             | nodes, relationships, flows, the model             | Controls, as CALM writes them.                                                  |
| `metadata`             | nodes, relationships, interfaces, flows, the model | Entries of the metadata. They win over the ones the exporter writes.            |

Nodes are actors, systems, components, environments and resources; relationships are
interactions, relationships and deployments.

```yaml
components:
  ledger:
    name: Ledger
    kind: service
    formats:
      calm:
        controls:
          audit:
            description: Every change is audited
            requirements:
              - requirement-url: https://controls.example.com/audit.json
                config: { retention-days: 90 }
```

## Export

The exporter reports:

- `export-missing-member` when a component or resource has no `kind` and no
  `formats.calm.nodeType`, as CALM needs a node type;
- `export-ignored-member` for each member of a format block that does not apply, such as
  `nodeType` of an interaction, or `metadata` of an interface with `definitionUrl`;
- `export-left-out` for a deployment with neither resources nor environment, which CALM cannot
  place, and for a flow without interaction steps, as a CALM flow needs transitions.

### Not in the architecture

CALM has no place for domains, groups, people, repositories, log sources, data snapshots,
glossaries, topics, terms, documents, views and styles, so the exporter leaves them out; their
identifiers can appear in the metadata, such as `owner` or `source`. It also leaves out
relationships of other types than `depends-on`, and relationships between entities that are not
nodes or interfaces. The exporter does not write data stores and tables yet, nor the entities of the
[contracts module](../modules/contracts.md) (types, operations, messages, channels and security
schemes); the members that module adds to interfaces stay in their metadata.
