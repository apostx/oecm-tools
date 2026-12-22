---
status: superseded by 0009
date: 2026-12-10
---

# Knowledge quality stays outside the model

## Context

The first draft of the requirements asked the model to record sources, provenance and verification
status, to distinguish verified, inferred, unknown and conflicting information, and intended from
observed state. These say how well the assembler knows something, not what the described system
is. Different producers judge them differently, and recording them per fact multiplies the size
and the effort of every model.

## Decision

- The model records **facts about the described systems only**.
- **Not in the model:** coverage or completeness of knowledge, sources of facts, verification
  status, confidence, conflicting claims, and the distinction of intended and observed state.
  These belong to the tools that assemble the model; they may keep them in their own stores or in
  their own extensions ([ADR 0007](0007-extensions.md)).
- **In the model**, because they are facts of the system: ownership, repositories and source code
  locations, lifecycle (such as planned, active, deprecated and retired) and the versions running
  in each environment.
- Information that is not known is left out. The model does not mark values as unknown.

## Consequences

- Good, because the model stays small, and every producer writes the same kind of data.
- Good, because consumers do not have to interpret confidence levels of different producers.
- Bad, because a consumer cannot tell from the model alone how complete it is; that has to come
  from the producer.
