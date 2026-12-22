# Architecture module

The architecture module describes software systems: what they consist of, what they offer and who
and what uses them. It covers the static structure of the C4 model (people, software systems,
containers, components) and the nodes and relationships of architecture-as-code formats.

Schema: [`modules/architecture.schema.json`](../../schemas/1.1/modules/architecture.schema.json).

## Systems

Collection `systems`, entity type `system`. A software system: something that delivers value to its users and is owned, built and run as a whole.

Members: the [common members](../core.md#every-entity), the [members of owned entities](../core.md#owned-entities), and:

| Member         | Type               | Description                                                                             |
| -------------- | ------------------ | --------------------------------------------------------------------------------------- |
| `kind`         | string             | What kind of system it is, such as product, platform or saas. Other values are allowed. |
| `domain`       | reference          | The business domain the system belongs to. (`domain`)                                   |
| `parent`       | reference          | The system this one is part of, for a system of systems. (`system`) Containment.        |
| `repositories` | list of references | The repositories that hold the code of the system as a whole. (`repository`)            |
| `external`     | boolean            | Whether the element lies outside the organisation or scope the model describes.         |

Systems MAY nest through `parent`, for a system of systems. External systems (`external: true`) are systems the model describes only from the outside, such as a partner's service.

## Components

Collection `components`, entity type `component`. A part of a system: a deployable unit such as a service, application, data store or queue, or an inner module of one.

Members: the [common members](../core.md#every-entity), the [members of owned entities](../core.md#owned-entities), and:

| Member                | Type                                            | Description                                                                                                           |
| --------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `kind`                | string                                          | What kind of component it is, such as service, website, library, database, queue or module. Other values are allowed. |
| `system`              | reference                                       | The system the component is part of. Inner modules name their parent instead. (`system`) Containment.                 |
| `parent`              | reference                                       | The component this inner module is part of. (`component`) Containment.                                                |
| `technologies`        | list of [technologies](../core.md#technologies) | What the element is built with or runs on, such as languages, frameworks and products.                                |
| `source`              | [code location](source.md#code-locations)       | Where the component's code lives.                                                                                     |
| `responsibilities`    | list of strings                                 | What the component is responsible for, one short item each.                                                           |
| `infrastructureNames` | list of strings                                 | Names that infrastructure uses for the component, such as workload, resource or service account names.                |
| `peripheral`          | boolean                                         | Whether the component supports the system without being part of its architecture, such as a web analytics tool.       |
| `codenames`           | list of strings                                 | Internal code names of the component.                                                                                 |
| `domain`              | reference                                       | The business domain the component serves, when it serves one; else the domain of its system. (`domain`)               |
| `repositories`        | list of references                              | The repositories that hold the component's code or configuration, besides the one of its `source`. (`repository`)     |

A component names its `system`, or, as an inner module, its `parent` component: an inner module
belongs to the system of its parent. A component that names both lives in its parent and is part of
the system it names, such as a topic of a shared broker that belongs to the orders system.
Components that are deployed or run on their own (the containers of C4) name their system; their
inner modules (the components of C4) name their parent and MAY nest further.

`infrastructureNames` link a component to what infrastructure calls it, where deployments do not
say: the names that logs, metrics, cloud resources and access policies show. Viewers MAY leave
peripheral components off the map of a system unless asked, and show them where they take part.

## Actors

Collection `actors`, entity type `actor`. A role or kind of user that interacts with systems, such as a customer or an operator.

Members: the [common members](../core.md#every-entity), and:

| Member     | Type    | Description                                                                               |
| ---------- | ------- | ----------------------------------------------------------------------------------------- |
| `kind`     | string  | What kind of actor it is, such as person, role or organisation. Other values are allowed. |
| `external` | boolean | Whether the element lies outside the organisation or scope the model describes.           |

Actors are roles, such as customers or operators; the people of the [business module](business.md#people) are concrete persons.

## Interfaces

Collection `interfaces`, entity type `interface`. A way to use a system or component from outside: an API, an event stream, a user interface. Contracts describe its messages.

Members: the [common members](../core.md#every-entity), the [members of owned entities](../core.md#owned-entities), and:

| Member     | Type      | Description                                                                                                                            |
| ---------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `provider` | reference | REQUIRED. The system or component that offers the interface. (`system`, `component`) Containment.                                      |
| `protocol` | string    | The protocol, such as https, grpc, graphql, websocket, amqp, kafka, mqtt, jdbc, ldap or mcp (an MCP server). Other values are allowed. |
| `version`  | string    | The version of the interface, such as v2.                                                                                              |

An interface belongs to its provider. The [contracts module](contracts.md) describes its operations
and messages and adds members such as its security and license; deployments give its addresses.

## Interactions

Collection `interactions`, entity type `interaction`. One element using another: an actor using a system, a component calling an interface, a service publishing events.

Members: the [common members](../core.md#every-entity), and:

| Member           | Type                                            | Description                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`         | reference                                       | REQUIRED. The element that initiates the interaction. (`actor`, `system`, `component`)                                                                                                             |
| `target`         | reference                                       | REQUIRED. The element it interacts with. (`actor`, `system`, `component`, `interface`)                                                                                                             |
| `style`          | `synchronous` or `asynchronous`                 | Whether the source waits for the target.                                                                                                                                                           |
| `protocol`       | string                                          | The protocol used, such as https or amqp. Other values are allowed.                                                                                                                                |
| `technologies`   | list of [technologies](../core.md#technologies) | What the element is built with or runs on, such as languages, frameworks and products.                                                                                                             |
| `pattern`        | string                                          | How the communication works: `request-response`, `one-way` (a message without a response), `publish-subscribe`, `point-to-point` (through a queue), `streaming`, `batch`, `polling` or `callback`. |
| `dataFlow`       | string                                          | Which way data flows: `to-target`, `to-source`, such as a read, or `both`; left out when it is not known.                                                                                          |
| `uses`           | list of references                              | The operations, messages or channels of the [contracts](contracts.md) that the interaction uses. (`operation`, `message`, `channel`)                                                               |
| `correlatesWith` | reference                                       | The interaction this one answers, such as the request of a callback. (`interaction`)                                                                                                               |
| `dataAccess`     | list of data accesses                           | The tables that the interaction reads or writes, for an interaction with a data store.                                                                                                             |

An interaction that targets an interface interacts with the interface's provider through it.
Interactions MAY form cycles. The `summary` of an interaction says what the source does, read as
"source summary target", such as "Places orders".

An interaction points the way the request or message travels: from the caller to the callee, from
a producer to a channel, from a channel to a consumer. `dataFlow` says which way the data goes,
which differs for a read. `uses` names the operations and messages of the model's contracts;
`documentation` names places in [documents](documents.md) that describe them otherwise. An
interaction does not answer itself (`invalid-value`).

### Data accesses

| Member        | Type            | Description                                                                                               |
| ------------- | --------------- | --------------------------------------------------------------------------------------------------------- |
| `table`       | reference       | REQUIRED. The table. (`table`)                                                                            |
| `mode`        | string          | REQUIRED. Whether the interaction reads, writes, or both: `read`, `write`, `read-write`.                  |
| `columns`     | list of strings | The columns read or written; without it, the whole table. They are columns of the table (`unknown-name`). |
| `description` | Markdown        | What is read or written, when the names do not say.                                                       |

The [relationship types](data.md#reading-and-writing-data) `reads` and `writes` say the same of a
system or component as a whole; data accesses say it of one interaction.

## Example

```yaml
oecm: '1.0'
actors:
  customer: { name: Customer, kind: person, external: true }
systems:
  shop: { name: Example shop, summary: Where customers buy., domain: commerce, owner: web-team }
  payment-provider: { name: Payment provider, external: true }
components:
  storefront: { name: Storefront, kind: website, system: shop, technologies: [React] }
  orders-api:
    name: Orders API
    kind: service
    system: shop
    responsibilities: [Takes orders, Tracks their state]
    technologies: [TypeScript, Node.js]
  order-validation: { name: Order validation, kind: module, parent: orders-api }
interfaces:
  orders-http: { name: Orders HTTP API, provider: orders-api, protocol: https, version: v1 }
interactions:
  customer-uses-storefront: { summary: Browses and orders, source: customer, target: storefront }
  storefront-places-orders:
    summary: Places orders
    source: storefront
    target: orders-http
    style: synchronous
    protocol: https
    pattern: request-response
  orders-charge-payments:
    summary: Charges payments
    source: orders-api
    target: payment-provider
    style: synchronous
    protocol: https
```
