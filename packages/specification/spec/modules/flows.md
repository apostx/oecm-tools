# Flows module

The flows module describes business flows: named scenarios, such as placing an order, told as steps
over the interactions of the [architecture](architecture.md). A flow says what the systems support:
the order of the calls, the decisions, the branches that run at the same time, the waits, the
retries and the paths taken on failure. It covers the concepts of
[BPMN](https://www.omg.org/spec/BPMN/2.0.2/) process models that tools can tell from the
architecture, the flows of [FINOS CALM](https://calm.finos.org/) and the dynamic views of
[Structurizr](https://docs.structurizr.com/dsl/language#dynamic-view).

Schema: [`modules/flows.schema.json`](../../schemas/1.1/modules/flows.schema.json).

## Flows

Collection `flows`, entity type `flow`. A business flow.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member      | Type                    | Description                                                                         |
| ----------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `domain`    | reference               | The business domain the flow belongs to. (`domain`)                                 |
| `trigger`   | Markdown                | What starts the flow, in one sentence.                                              |
| `startedBy` | list of references      | Who or what starts the flow. (`actor`, `system`, `component`)                       |
| `steps`     | list of [steps](#steps) | The steps, in order. Required, at least one.                                        |
| `phases`    | list of phases          | The main stages, in order: each starts with a step and lasts until the next starts. |

A phase has an `id`, unique among the phases of the flow, a `name`, an optional `title` and
`description`, and `start`: the id of the step it starts with, at any depth of the flow. A step
belongs to the last phase that starts at or before it, in the order the steps are written, branches
and failure paths included.

## Steps

Every step has a `kind` and may have:

| Member               | Type               | Description                                                                         |
| -------------------- | ------------------ | ----------------------------------------------------------------------------------- |
| `id`                 | local ID           | Identifies the step within the flow, for phases and readers.                        |
| `description`        | string             | What happens, in one sentence in business terms, such as The shop charges the card. |
| `environments`       | list of references | The environments the step happens in; by default all. (`environment`)               |
| `exceptEnvironments` | list of references | The environments the step does not happen in. (`environment`)                       |
| `properties`         | object             | Further facts, with values of any type.                                             |
| `x-…`                | any                | [Extensions](../core.md#extensions).                                                |

The other members depend on the kind:

| Kind          | Members                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------- |
| `interaction` | `interaction` (required, `interaction`), `leg`, `asyncBoundary`, `retry`, `onFailure`         |
| `action`      | `performer` (required; `actor`, `system`, `component`), `asyncBoundary`, `retry`, `onFailure` |
| `choice`      | `branches` (required, at least one: `condition` required, `default`, `steps`), `inclusive`    |
| `parallel`    | `branches` (required, at least two: `name`, `steps` required)                                 |
| `wait`        | `message` (`message`), `timeout`, `onTimeout`                                                 |
| `subflow`     | `flow` (required, `flow`); containment, so a flow does not run itself                         |
| `end`         | `outcome` (required): `success`, `failure` or `cancelled`                                     |

- An `interaction` step tells one [interaction](architecture.md#interactions). `leg` is `request`,
  the default, or `response`, for the answer of a request-response interaction.
- `asyncBoundary: true` says that the flow goes on asynchronously after the step: the caller does
  not wait for what follows.
- `retry` says how the step is tried again: `maxAttempts`, the first attempt included, `backoff`,
  such as exponential from 1 second, and `description`.
- `onFailure` and `onTimeout` are failure paths: `description`, when the path is taken, and `steps`,
  at least one. A path that does not end with an `end` step goes back to the steps after its step.
- A `choice` runs exactly one branch, the first whose `condition` holds, or the `default` one; with
  `inclusive: true` it runs every branch whose condition holds. A condition is a business decision;
  a technical failure is the `onFailure` of its step.
- After a choice or a parallel step, the flow goes on with the step after it, once its branches end.

## Rules

Tools check these rules after the schema; each break is an error.

- A step has only the members of its kind, and extensions (`unknown-member`).
- No two steps of a flow have the same `id`, at any depth (`duplicate-name`); nor two phases
  (`duplicate-name`).
- The `start` of a phase names a step of the flow (`unknown-name`), and phases start in the order of
  the steps (`invalid-value`).
- An `end` step is the last of its list (`invalid-value`).
- A choice has one `default` branch at most (`invalid-value`).

## Where the concepts come from

| OECM                     | BPMN                                 | CALM                                  | Structurizr              |
| ------------------------ | ------------------------------------ | ------------------------------------- | ------------------------ |
| `flow`                   | Process                              | Flow                                  | Dynamic view             |
| `trigger`, `startedBy`   | Start event                          |                                       |                          |
| `interaction` step       | Message flow, send and receive tasks | Transition (`relationship-unique-id`) | Relationship in the view |
| `leg: response`          | Message flow back                    | `direction: destination-to-source`    | Relationship in reverse  |
| `action` step            | Task in a lane                       |                                       |                          |
| `choice`, `inclusive`    | Exclusive and inclusive gateways     |                                       |                          |
| `parallel`               | Parallel gateway                     |                                       | Parallel sequences       |
| `wait`, `timeout`        | Intermediate catch events, timers    |                                       |                          |
| `subflow`                | Call activity                        |                                       |                          |
| `end`, `outcome`         | End events                           |                                       |                          |
| `onFailure`, `onTimeout` | Boundary error and timer events      |                                       |                          |
| `phases`                 | Sub-processes, milestones            |                                       |                          |
| step order               | Sequence flow                        | `sequence-number`                     | Order of the lines       |

## Example

```yaml
oecm: '1.0'
flows:
  place-order:
    name: Place order
    trigger: A customer submits the basket.
    startedBy: [customer]
    phases:
      - { id: ordering, name: Ordering, start: submit }
      - { id: payment, name: Payment, start: charge }
    steps:
      - kind: interaction
        id: submit
        interaction: web-calls-orders
        description: The web shop sends the order to the orders service.
      - kind: interaction
        id: charge
        interaction: orders-calls-payments
        description: The orders service asks the payment provider to charge the card.
        retry:
          maxAttempts: 3
          backoff: exponential, from 1 second
        onFailure:
          description: The card cannot be charged.
          steps:
            - { kind: end, outcome: failure }
      - kind: interaction
        interaction: orders-publishes-placed
        asyncBoundary: true
        description: The orders service tells the others that the order was placed.
      - { kind: end, outcome: success }
```

## Export

| Format                                         | What it writes                                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [BPMN](../formats/bpmn.md)                     | A process with a diagram for each flow, holding the flows that it calls                               |
| [CALM](../formats/calm.md#flows)               | A flow with a transition for each interaction step                                                    |
| [Structurizr](../formats/structurizr.md#flows) | A dynamic view for each flow, with parallel sequences for parallel steps                              |
| [ArchiMate](../formats/archimate.md#views)     | A business process for each flow, what takes part in it, and a diagram with its numbered interactions |
