---
status: accepted
date: 2026-12-15
supersedes: 0002 (presentation)
---

# Optional presentation in the model

## Context

[ADR 0002](0002-shared-concepts-and-format-blocks.md) kept presentation out of the model: exporters
generate views, and viewers draw their own. Teams, though, keep hand-made views of their systems,
such as the context of one service or the path of one flow, with their own layout and colours. A
model that cannot hold them loses them on every export, and each viewer would keep them in a format
of its own. Structurizr, the richest target, has views, filters, animations and styles by tag; DBML
has colours.

## Decision

- A **views module** adds the `views` and `styles` collections
  ([Views](../../spec/modules/views.md)): views of the architecture with what they include and
  exclude, their layout, element positions and animation, and styles of elements and relationships
  by tag.
- Presentation stays **optional**. An exporter writes the views and styles of the model when it has
  them, and generates its own when it has none, as before.
- Presentation never carries knowledge: a fact shown only in a view, such as a colour that means
  "deprecated", belongs in the model as a member, a tag or a lifecycle.

## Consequences

- Good, because hand-made views survive exports, and viewers can share them.
- Good, because a model without presentation exports as before.
- Bad, because views and layouts age as the architecture changes; the rules report what they name
  that the model does not have.
