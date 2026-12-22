---
status: accepted
date: 2026-12-10
---

# Identifiers, namespaces and typed relationships

## Context

Entities must keep their identity wherever they are stored, models maintained by different teams
must be aggregated without identifier collisions, and tools must find every relationship without
knowing every module in advance.

## Decision

- **Collections are maps.** Entities of one type live in a collection, a JSON object keyed by the
  entity's local identifier, such as `components: { orders-api: { ... } }`. The key is the
  identifier; there is no separate `id` member. Keys are unique by construction, and a JSON
  Pointer such as `#/components/orders-api` stays stable whatever the order of entries.
- **Local identifiers** are lowercase ASCII letters and digits, in groups separated by a single `-`,
  `_` or `.`, at most 63 characters, so that they fit DNS labels, Kubernetes names and Backstage
  names.
- **Namespaces.** A model may declare a `namespace` with the same syntax. A nested model without
  one inherits the namespace of its parent; the root model without one is in the root namespace.
  The qualified identifier of an entity is `namespace/local-id`, or just `local-id` in the root
  namespace. A qualified identifier names exactly one entity across all entity types: an entity is
  defined in one place, and defining it twice is an error.
- **References** are strings: `local-id` (looked up in the referring model's namespace, then in the
  root namespace), `namespace/local-id`, or `/local-id` (root namespace). Validators warn when a
  local identifier hides one of the root namespace.
- **Typed relationships** come in two forms:
  - reference members with a defined meaning, such as the `system` of a component;
  - relationship entities in typed collections: the generic `relationships` (with a `type` such as
    `depends-on`), and the specialised collections of modules, such as interactions and
    deployments.
- Semantic relationships may form cycles. Containment hierarchies (a `parent` chain) may not.
- **Schema annotations** make the structure machine-readable: `x-oecm-collection` names the entity
  type of a collection, and `x-oecm-ref` lists the entity types a reference may point to. Tools
  find entities and references from the schema, whatever module defines them.

## Consequences

- Good, because identity does not depend on file layout, and aggregation is safe across teams.
- Good, because validation of references, graph building and context selection are generic.
- Bad, because a referenced entity's type is not visible in the reference itself; tools look it up.
- Neutral: formats with other identifier rules (such as Backstage names with capital letters) are
  served through format blocks when the exact identifier matters.
