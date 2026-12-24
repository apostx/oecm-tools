---
status: accepted
date: 2026-12-22
supersedes: 0008 (one repository)
---

# Specification and tooling in repositories of their own

## Context

[ADR 0008](0008-reference-tooling.md) kept the specification and its reference tooling in one
repository, an npm workspace. That suited the time when both changed together every day. Since
version 1.0 the specification is read by people who implement or use it without that tooling, and
other projects build on it, such as a builder of models and viewers. In one repository:

- the specification looks like the documentation of one implementation, although any language can
  implement it;
- a fix of an exporter and a change of the standard share one history, changelog and version;
- projects that need only the schemas or only the `oecm` command depend on everything.

## Decision

- **This repository is the specification**: `spec/`, `schemas/`, `examples/`, the requirements and
  the decision records. It has no packages, scripts or dependencies.
- **The schemas stay here.** They are normative, and as much a part of the standard as its text.
- **The reference tooling moves to [oecm-tools](https://github.com/oecm-org/oecm-tools)**, with its
  history: parsing, validation, the exporters, the `oecm` command, their tests, and the coverage
  report, which says what those tests found.
- **The tooling holds an unmodified copy** of `spec/`, `schemas/` and `examples/`, and records the
  commit it was taken from. A script takes a newer commit, and a test fails when the copy was
  edited. The packages need the schemas at run time and the tests need the rest, and a plain copy
  works in every checkout, archive and container image, which a Git submodule does not.
- The other decisions of ADR 0008, on the schemas and the technology of the tooling, stand.

## Consequences

- Good, because the standard can be read, cited and versioned on its own.
- Good, because the tooling can release fixes without a version of the specification.
- Good, because the tests still check the text, the schemas and the examples of the specification.
- Bad, because a change of the model takes two pull requests, one in each repository, and a check
  of the specification needs a checkout of the tooling.
