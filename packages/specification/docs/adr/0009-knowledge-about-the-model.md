---
status: accepted
date: 2026-12-14
supersedes: 0006
---

# Sources, reliability and contradictions in the model

## Context

[ADR 0006](0006-knowledge-quality-outside-the-model.md) kept knowledge quality out of the model.
Models are assembled from many sources, though: code, documents, people and scans of running
systems, which disagree and age. A consumer that cannot see where a claim comes from, or that
another source contradicts it, cannot judge it, and each assembling tool would record this in a
format of its own. Open vocabularies for it exist: W3C PROV for sources, the statement ranks of
Wikidata for competing claims, and the W3C Data Quality Vocabulary for quality measures.

## Decision

- A **knowledge module** adds the `sources` collection, and every entity takes `citations`,
  `alternatives` and `reliability` ([Knowledge](../../spec/modules/knowledge.md)).
- A citation names a source and its **basis**: observed, declared, documented, asserted or
  inferred. The basis also tells intended state (declared, documented) from observed state.
- The entity holds the value that the model takes as true; **alternatives** hold the other claims,
  ranked normal (an open contradiction) or deprecated (kept for history).
- **Reliability** is given by a person, or computed by tools from the citations, their age and the
  contradictions, with weights that the root model can change.
- All of it is optional; a model without it is as complete as before. Exporters do not write it,
  except the PROV-O exporter, which was added for it later.

## Consequences

- Good, because producers record provenance in one shared form, and consumers can weigh claims
  and find contradictions.
- Good, because the computation is specified, so tools agree on reliabilities.
- Bad, because models that record it grow, and producers have to keep citations current.
