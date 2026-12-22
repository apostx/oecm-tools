---
status: accepted; presentation superseded by 0010
date: 2026-12-10
---

# Shared concepts with format blocks, no presentation data

## Context

Formats of one knowledge area describe largely the same things in different ways: a component is a
Backstage `Component`, a C4 container in Structurizr and a `service` node in CALM. Some details
exist in one format only, such as Backstage annotations used by plugins or protobuf field numbers.
A model built only from what all formats share would lose those; a model that copies every format
side by side would duplicate the shared parts.

Several formats also carry presentation: Structurizr views and styles, DBML header colours.

## Decision

- Knowledge that more than one format can express is modelled once, as a **shared concept** of the
  model, with the union of what the formats can say about it.
- Knowledge that only one format needs is kept in a **format block**: the `formats` member of an
  entity (and of selected inner objects), keyed by the format's identifier, for example
  `formats: { backstage: { annotations: { ... } } }`. Each format block has a schema defined with
  the format's coverage matrix. Exporters read the shared concepts first and the format block of
  their own format.
- **Presentation data is not part of the model**: views, styles, layouts, colours and icons.
  Exporters generate the presentation a format needs (for example the default views of a
  Structurizr workspace), and viewers draw their own. Superseded by
  [ADR 0010](0010-optional-presentation.md): the model may hold presentation, optionally.

## Consequences

- Good, because shared knowledge is written once and every exporter benefits from it.
- Good, because format-specific details survive without leaking into the shared concepts.
- Bad, because deciding whether a detail is shared or format-specific needs judgement; the rule is
  that a detail moves into the shared concepts as soon as a second format needs it.
- Neutral: an export into a format with presentation (Structurizr) contains generated views rather
  than hand-made ones.
