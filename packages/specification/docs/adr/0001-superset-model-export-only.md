---
status: accepted
date: 2026-12-10
---

# A superset model, used for export only

## Context

Knowledge about one system is spread over many formats: a catalog in Backstage, diagrams in
Structurizr, contracts in OpenAPI and AsyncAPI, schemas in DBML, and so on. Each format holds part
of the picture. The goal is to assemble the data once and feed every format and viewer from it.

Two readings of "lossless" were possible: a round trip through each format (format → model →
format), or a model that can express everything each format can.

## Decision

- The model is a **superset**: for every officially supported format and version, every construct
  of the format can be expressed in the model.
- The model is the **source**; formats are produced from it by exporters. Importing formats is not
  part of the specification. A single format holds only part of the knowledge (a database schema
  says nothing about the services that use it), so a model cannot be restored from one format.
  Producing models is the job of other tools, which may of course read existing formats.
- An export is **complete** (it writes everything in the model that the target can express) and
  **deterministic** (the same model gives byte-identical output). When the target requires data
  the model does not have, the exporter reports it.
- A format is **officially supported**, for a given version, only when it has a coverage matrix that
  maps every construct of the format to the model, and export tests that exercise every row of the
  matrix and check the output with the format's official validator or parser where one exists.

## Consequences

- Good, because "complete" can be checked mechanically, per format and version.
- Good, because the model is free to hold knowledge that no single format has.
- Bad, because every new format can require new concepts or format blocks in the model; the
  coverage matrix makes that work visible before a format is declared supported.
- Neutral: tools that build models from existing formats are possible but outside the
  specification.
