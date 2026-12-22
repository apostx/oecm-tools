# PROV-O

Identifier: `prov`. Status: **partial**. The exporter writes the knowledge about a model
([Knowledge](../modules/knowledge.md)) as [PROV-O](https://www.w3.org/TR/prov-o/): its sources,
the citations of its entities as derivations from the sources, the values that sources disagree
on, reliabilities, coverage and former identifiers, and what the models say about how they were
made. It is the one format with the knowledge about a model; every other format writes the
knowledge of it. PROV-O has more than the model holds: the activities that read sources and made
the model, and bundles, collections, revisions and quotations of entities, are not covered yet.

- **Version:** [PROV-O](https://www.w3.org/TR/prov-o/), W3C Recommendation of 2013, with the
  [Data Quality Vocabulary](https://www.w3.org/TR/vocab-dqv/) (DQV, W3C Working Group Note of 2016)
  for reliabilities, in [RDF 1.1 Turtle](https://www.w3.org/TR/turtle/).
- **Parser:** the export tests compare the output with expected files, read it with N3.js, check
  that every term of PROV-O and DQV that it uses is a class or property of the W3C namespace
  documents and that the subject and object of each statement are in the domain and range of its
  property, and read every source, citation, alternative, reliability, coverage, former identifier
  and model record back.
- **Output:** one file, `provenance.ttl`, when the model has sources, entities with knowledge
  about them or former identifiers, or a model with an `id`, `revision`, `generatedAt`,
  `generator` or `reliabilityRules`.

## Identifiers

Each entity becomes a resource whose IRI is the `base` of the model's `prov` block followed by the
qualified identifier, such as `https://models.example.com/shop/billing/ledger`; without a base,
`urn:oecm:` followed by the qualified identifier, as in [SKOS](skos.md), so that the two files
describe the same resources. An entity's `prov` block gives its IRI in `iri` instead.

A model is the base followed by `_model/` and its `id`, or `_model` for a root model without an
`id`; no qualified identifier starts with `_`. A nested model without an `id` is a blank node.

What PROV-O and DQV have no property for is written with properties of the OECM vocabulary,
`https://apostx.github.io/open-enterprise-context-model/vocab/1/` (prefix `oecm`), named after
the member. Values that are not strings are typed: `xsd:boolean`, `xsd:integer`, `xsd:double`, or
`rdf:JSON` for objects and lists. Names have the language tag of the entity's `language`, else
`en`; the other texts are in English, as every text of a model.

## Times

The times of PROV-O are of type `xsd:dateTime`, which has seconds. A date-time of the model with
seconds is written as one: the `generatedAt` of a model as `prov:generatedAtTime`, the
`capturedAt` of a citation as the `prov:atTime` of a usage. A date, written as an `xsd:date`, or a
time without seconds, written as a plain literal, is not an `xsd:dateTime`: it is written as
`oecm:generatedAt` or `oecm:capturedAt` instead. The `capturedAt` of a source is
`oecm:capturedAt`, as PROV-O has no time at which an entity was read.

## Coverage matrix

### Entities and agents

| PROV-O                                                      | Model                                                                                                                                              |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file                                                      | The knowledge about the model: its sources, the knowledge about its entities, and what its models say about how they were made.                    |
| `prov:Entity`                                               | A [source](../modules/knowledge.md#sources); an entity with knowledge about it; a model; an alternative; the source of a citation that gives none. |
| `prov:Location`, `prov:atLocation`                          | The `url` of a source.                                                                                                                             |
| `prov:Person`, `prov:Organization`                          | The `author` of a source: a person, or a group.                                                                                                    |
| `prov:SoftwareAgent`                                        | The `generator` of a model: its `name` as the label, and its `version`.                                                                            |
| `prov:wasAttributedTo`                                      | The `author` of a source; the `generator` of a model.                                                                                              |
| `prov:generatedAtTime`                                      | The `generatedAt` of a model, when it is an `xsd:dateTime` ([Times](#times)).                                                                      |
| `prov:value`                                                | The `value` of an alternative.                                                                                                                     |
| `prov:alternateOf`, `prov:specializationOf`                 | Not covered yet: the model has no entities that are aspects of other entities.                                                                     |
| `prov:Bundle`                                               | Not covered yet: the file is not named as a bundle of provenance, whose own provenance could be given.                                             |
| `prov:Collection`, `prov:EmptyCollection`, `prov:hadMember` | Not covered yet: models are not written as collections of their entities; the nested models are parts of the root model.                           |

### Derivations

| PROV-O                                                                       | Model                                                                                                                                    |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `prov:wasDerivedFrom`                                                        | The `source` of a [citation](../modules/knowledge.md#citations); the `derivedFrom` of a source.                                          |
| `prov:qualifiedDerivation`, `prov:Derivation`, `prov:entity`                 | A citation: its `source`, else an entity of no name; its `basis` as `oecm:basis`, `about` as `oecm:about`, and `note` as `rdfs:comment`. |
| `prov:hadUsage`, `prov:Usage`, `prov:atTime`                                 | The `capturedAt` of a citation, when it is an `xsd:dateTime` ([Times](#times)): the usage of the source at that time.                    |
| `prov:hadPrimarySource`, `prov:PrimarySource`, `prov:qualifiedPrimarySource` | Not covered yet: the model does not say which sources are primary.                                                                       |
| `prov:wasQuotedFrom`, `prov:Quotation`, `prov:qualifiedQuotation`            | Not covered yet: `derivedFrom` does not say whether a source repeats the other word for word.                                            |
| `prov:wasRevisionOf`, `prov:Revision`, `prov:qualifiedRevision`              | Not covered yet: a source has the `revision` that was read, not the source of the revision before.                                       |
| `prov:hadGeneration`, `prov:hadActivity`, `prov:activity`                    | Not covered yet: the model has no activities that made the derived entities.                                                             |
| `prov:qualifiedAttribution`, `prov:Attribution`, `prov:agent`                | Another way of writing `prov:wasAttributedTo`: the model has no role or time of an author.                                               |

### Activities

| PROV-O                                                                                                                                                                                                                                             | Model                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `prov:Activity`, `prov:startedAtTime`, `prov:endedAtTime`, `prov:used`, `prov:wasGeneratedBy`, `prov:generated`, `prov:wasInformedBy`, `prov:wasAssociatedWith`, `prov:actedOnBehalfOf`                                                            | Not covered yet: the model records when its sources were read, not the activities that read them or made the model.                        |
| `prov:wasStartedBy`, `prov:wasEndedBy`, `prov:wasInvalidatedBy`, `prov:invalidated`, `prov:invalidatedAtTime`                                                                                                                                      | Not covered yet: the same; the model has no starts and ends of activities, and no times at which entities stopped to hold.                 |
| `prov:qualifiedUsage`, `prov:qualifiedGeneration`, `prov:Generation`, `prov:qualifiedStart`, `prov:Start`, `prov:qualifiedEnd`, `prov:End`, `prov:qualifiedInvalidation`, `prov:Invalidation`, `prov:qualifiedCommunication`, `prov:Communication` | Not covered yet: the same, in detail.                                                                                                      |
| `prov:qualifiedAssociation`, `prov:Association`, `prov:qualifiedDelegation`, `prov:Delegation`, `prov:Plan`, `prov:hadPlan`, `prov:Role`, `prov:hadRole`                                                                                           | Not covered yet: the agents of activities, their roles and plans.                                                                          |
| `prov:Agent`, `prov:Influence`, `prov:EntityInfluence`, `prov:AgentInfluence`, `prov:ActivityInfluence`, `prov:InstantaneousEvent`, `prov:wasInfluencedBy`, `prov:influenced`, `prov:qualifiedInfluence`, `prov:influencer`                        | Derived by a tool: the classes and properties that those of the other rows are kinds of, and their inverses, which an RDF reasoner infers. |

### Other vocabularies

| RDF                                                                                       | Model                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dqv:hasQualityMeasurement`, `dqv:QualityMeasurement`, `dqv:isMeasurementOf`, `dqv:value` | The `reliability` of an entity or an alternative: a measurement of `oecm:reliability`, as an `xsd:double`.                                                                                                                                                                                                         |
| `dqv:Metric`, `dqv:expectedDataType`                                                      | The metric `oecm:reliability`, in a file with reliabilities.                                                                                                                                                                                                                                                       |
| `oecm:alternative`, `oecm:member`, `oecm:rank`                                            | An [alternative](../modules/knowledge.md#alternatives): its `member`, `rank`, `note` as `rdfs:comment`, citations and reliability.                                                                                                                                                                                 |
| `oecm:coverage`, `oecm:level`                                                             | The [coverage](../modules/knowledge.md#coverage) of an entity: its `level`, and `note` as `rdfs:comment`.                                                                                                                                                                                                          |
| `oecm:formerId`                                                                           | The `formerIds` of an entity.                                                                                                                                                                                                                                                                                      |
| `dct:identifier`, `oecm:revision`, `oecm:generatedAt`, `oecm:reliabilityRules`            | The `id` and `revision` of a model, its `generatedAt` when it is not an `xsd:dateTime`, and the `reliabilityRules` of the root model.                                                                                                                                                                              |
| `dct:hasPart`                                                                             | The nested models of the root model.                                                                                                                                                                                                                                                                               |
| `dct:title`, `dct:abstract`, `dct:description`                                            | The `title`, `summary` and `description` of a source; the `title` and `description` of a model.                                                                                                                                                                                                                    |
| `rdfs:seeAlso`, `dct:type`                                                                | The `links` of a source: `url`, and the `title` and `type` of the link as statements about the URL.                                                                                                                                                                                                                |
| `rdfs:label`, `oecm:entityType`                                                           | The name, else the local identifier, and the entity type of each entity in the file, such as the authors and repositories of sources; the name of a model.                                                                                                                                                         |
| `oecm:*`                                                                                  | The other members of sources: `kind`, `repository`, `document`, `path`, `revision`, `version`, `capturedAt`, `tags` as `oecm:tag`, `aliases` as `oecm:alias`, `environments`, `exceptEnvironments`, `properties` and extensions; the `version` of a generator; extensions of citations, alternatives and coverage. |

## Diagnostics

- `export-ignored-member` (warning): a member of a `prov` block that does not apply: `base`
  anywhere but the model, `iri` on the model.
