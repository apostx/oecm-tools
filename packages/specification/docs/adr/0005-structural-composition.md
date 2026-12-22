---
status: accepted
date: 2026-12-10
---

# Structural composition with `$include` and aggregated models

## Context

A model must be storable in one document or split across files, repositories and sources, down to
single values. Each project should be able to own its part, and a central model should aggregate
the parts. The logical model must not depend on the layout, and resolution must be deterministic
and possible offline.

## Decision

Two mechanisms, both structural and separate from semantic relationships:

- **`$include` replaces any node.** An object whose only member is `$include` is replaced by the
  JSON or YAML value the URI reference points to: a whole document or, with a JSON Pointer
  fragment, one node of it. An object whose only member is `$includeText` is replaced by the text
  of a file, as a string. This works for objects, lists, list items and scalar values alike.
  - References are resolved against the URI of the document they appear in (RFC 3986).
  - An include object has no other members: there is no merging.
  - Included content may contain includes of its own; a cycle is an error.
  - Included nodes belong to the model of the including document.
- **`models` aggregates models.** A model may list other models in `models`; each item is a model
  object, usually written as an include (a string item is shorthand for one). The entities of all
  models form one logical model, and every entity is defined in exactly one of them.
- **Remote references are pinned.** Local files may be referenced freely. An `https` reference
  needs an entry in the lock file (`oecm.lock.json`) with the integrity hash of its content; tools
  refuse unpinned or changed content. Resolved content may be cached, so that a pinned model works
  offline.
- **Validation runs on the resolved model.** The published JSON Schema describes resolved
  documents.
- The **normalized form** of a model (all includes resolved, all models flattened, entities keyed by
  qualified identifiers, references qualified) is the layout-independent result. Two layouts of the
  same model have the same normalized form, compared with the JSON Canonicalization Scheme
  (RFC 8785).

## Consequences

- Good, because any split is possible, including one value per file, and every split resolves to
  the same logical model.
- Good, because remote parts are reproducible and offline-capable without a central server.
- Bad, because `$include` and `$includeText` are reserved member names everywhere in a document.
- Bad, because editors that validate unresolved documents against the published schema report
  include objects as errors; an authoring variant of the schema can follow.
