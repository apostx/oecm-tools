---
status: one repository superseded by 0011
date: 2026-12-10
---

# Reference tooling

## Context

The specification needs tooling that validates, resolves, bundles and exports models, so that the
rules are tested in practice and producers and consumers have something to start from. Other
implementations must remain possible.

## Decision

- **Normative schemas** are JSON Schema draft 2020-12, written directly as JSON in `schemas/`, with
  the annotation keywords of [ADR 0004](0004-identifiers-and-relationships.md).
- **Reference tooling** is TypeScript on Node.js 22.18 or newer, which runs TypeScript directly
  without a build step. The repository is an npm workspace:
  - `@oecm/schemas`: the schemas;
  - `@oecm/core`: parsing, composition, validation and the normalized model;
  - `@oecm/cli`: the `oecm` command;
  - export packages per format family, as they are added.
- Libraries: `yaml` (YAML 1.2 core schema, with source positions), Ajv (JSON Schema 2020-12),
  Vitest and Prettier.
- Every problem the tooling reports has a stable code and a location (`file:line:column`).
- YAML is restricted to what JSON can express: one document per file, string keys, no custom tags,
  no anchors and aliases.

## Consequences

- Good, because the tooling uses the same stack as the people who start the project.
- Good, because the specification can be implemented in any language from the schemas and the
  specification text.
- Bad, because the TypeScript types of the model are written next to the schemas; tests keep them
  aligned.
