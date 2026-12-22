---
status: accepted
date: 2026-12-10
---

# Extensions

## Context

Applications and technologies need to attach data the specification does not define, without
breaking other consumers and without waiting for a new version of the specification.

## Decision

- Every object of the model with a fixed set of members accepts **extension members** whose names
  start with `x-`, such as `x-acme-cost-centre`. Their values are any JSON. Names should carry a
  vendor or application prefix (`x-<vendor>-<name>`) to avoid clashes.
- Maps whose keys are data (collections, `properties`) do not take extensions: a key such as
  `x-ray` there is an identifier or a property name.
- Tools preserve extensions when they resolve, bundle and normalize a model. Exporters ignore
  extensions they do not know.
- Data needed by an officially supported format belongs in that format's block (`formats`), not in
  an extension ([ADR 0002](0002-shared-concepts-and-format-blocks.md)).
- An extension that proves generally useful is a candidate for a shared concept in a later version.

## Consequences

- Good, because anyone can extend the model today, and other consumers are not affected.
- Bad, because extension data is not validated by the specification's schemas.
