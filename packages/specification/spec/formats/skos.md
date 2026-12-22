# SKOS

Identifier: `skos`. Status: **supported**. Every construct of the SKOS core vocabulary and of
SKOS-XL has a place in the model, from version 1.1 on.

- **Version:** [SKOS](https://www.w3.org/TR/skos-reference/), W3C Recommendation of 2009, in
  [RDF 1.1 Turtle](https://www.w3.org/TR/turtle/).
- **Parser:** the export tests compare the output with expected files, read it with N3.js and
  check that it holds every glossary, topic and term with its labels in each language, notes,
  relations and member lists, one preferred label for each language, no term related to a broader
  one, and SKOS-XL labels whose literal forms are labels of the concept.
- **Output:** one file, `glossary.ttl`, when the model has glossaries, topics or terms.

## Identifiers

Each entity becomes a resource whose IRI is the `base` of the model's `skos` block followed by the
qualified identifier, such as `https://glossary.example.com/payments/wallet`. Without a base, the
IRI is `urn:oecm:` followed by the qualified identifier. An entity's `skos` block gives its IRI in
`iri` instead, such as the IRI under which a term is published already.

What SKOS has no property for is written with properties of the OECM vocabulary,
`https://apostx.github.io/open-enterprise-context-model/vocab/1/` (prefix `oecm`), named after
the member: `oecm:scope`, `oecm:level` and so on. Values that are not strings are typed:
`xsd:boolean`, `xsd:integer`, `xsd:double`, or `rdf:JSON` for objects and lists.

## Languages

Names are written with the language tag of the entity's `language`, else `en`: preferred labels,
alternative labels, hidden labels and abbreviations. A `title` is a preferred label in English
beside a name in another language, and `oecm:title` beside an English name. Definitions, notes and
examples are in English, as every text of a model
([Names and languages](../core.md#names-and-languages)). The names and texts of `translations`
are written with the language tag of the translation, with the same properties.

## SKOS-XL

The `labels` of the `skos` block of a glossary, a topic or a term give some of its labels as
resources of SKOS-XL (`skosxl:Label`), for the notes and relations that only such a label has.

| Member      | Type             | Description                                                                                                       |
| ----------- | ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `kind`      | string           | REQUIRED. `pref` (`skosxl:prefLabel`), `alt` (`skosxl:altLabel`) or `hidden` (`skosxl:hiddenLabel`).              |
| `form`      | string           | REQUIRED. The text, `skosxl:literalForm`.                                                                         |
| `language`  | string           | The language of the text; without it, that of the entity's names.                                                 |
| `iri`       | URI              | The IRI of the label; without it, the IRI of the entity followed by `/label/` and the number of the label from 1. |
| `notes`     | list of Markdown | `skos:note` about the label.                                                                                      |
| `relations` | list             | `label`, the IRI of another label, and `property`, a kind of `skosxl:labelRelation`; without it, that property.   |

Each is a label of the entity of that kind in that language, as SKOS-XL makes the literal form of
an `skosxl:prefLabel` an `skos:prefLabel` of the concept, and so on: its name or `title`, an alias,
an abbreviation, a hidden label, or one of those of a translation. The exporter writes the plain
labels too.

## Coverage matrix

### Concept schemes and collections

| SKOS                                        | Model                                                                                                                                  |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `skos:ConceptScheme`                        | A [glossary](../modules/glossary.md#glossaries).                                                                                       |
| `skos:hasTopConcept`, `skos:topConceptOf`   | The terms of a glossary that have no broader term in the same glossary.                                                                |
| `skos:inScheme`                             | `glossary` of terms and topics.                                                                                                        |
| `skos:Collection`, `skos:member`            | A [topic](../modules/glossary.md#topics); its members are the terms that name it in `topics`, and the topics that name it as `parent`. |
| `skos:OrderedCollection`, `skos:memberList` | A topic with a `memberOrder`; the list is an RDF list of the members in that order, and each is a `skos:member` too.                   |

### Concepts

| SKOS                                                       | Model                                                                                    |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `skos:Concept`                                             | A [term](../modules/glossary.md#terms).                                                  |
| `skos:prefLabel`                                           | `name`, else the local identifier; `title` in English.                                   |
| `skos:altLabel`                                            | `aliases`, and `abbreviation`, which is also `oecm:abbreviation`.                        |
| `skos:hiddenLabel`                                         | `hiddenLabels`.                                                                          |
| `skos:notation`                                            | `notation`, without a datatype.                                                          |
| `skos:definition`                                          | `definition`.                                                                            |
| `skos:scopeNote`                                           | `usage`.                                                                                 |
| `skos:historyNote`, `skos:changeNote`                      | `history`; the exporter writes `skos:historyNote`.                                       |
| `skos:editorialNote`                                       | `editorialNote`.                                                                         |
| `skos:example`                                             | `examples`.                                                                              |
| `skos:note`                                                | `notes`; `description` is written as `dct:description`.                                  |
| `skos:broader`, `skos:narrower`                            | `broader`; the exporter writes `skos:narrower` on the broader term too.                  |
| `skos:broaderTransitive`, `skos:narrowerTransitive`        | Derived by SKOS from `broader`.                                                          |
| `skos:semanticRelation`, `skos:mappingRelation`            | Derived by SKOS: the properties that the relations and the matches written are kinds of. |
| `skos:related`                                             | `related`.                                                                               |
| `skos:exactMatch`, `skos:closeMatch`                       | `matches` of `kind` `exact` (the default) and `close`.                                   |
| `skos:broadMatch`, `skos:narrowMatch`, `skos:relatedMatch` | `matches` of `kind` `broader`, `narrower` and `related`.                                 |
| Labels in further languages                                | `translations`: each label and note with the language tag of the translation.            |

### SKOS-XL

| SKOS-XL                                                     | Model                                                           |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| `skosxl:Label`, `skosxl:literalForm`                        | `labels` of the `skos` block: `form` and `language`.            |
| `skosxl:prefLabel`, `skosxl:altLabel`, `skosxl:hiddenLabel` | `kind` of a label: `pref`, `alt` and `hidden`.                  |
| `skosxl:labelRelation`                                      | `relations` of a label, with `property` for its sub-properties. |

### Other vocabularies

| RDF                                     | Model                                                                                                                                                                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dct:abstract`                          | `summary`.                                                                                                                                                                                                              |
| `dct:description`                       | `description`.                                                                                                                                                                                                          |
| `dct:isReplacedBy`                      | `replacedBy`.                                                                                                                                                                                                           |
| `dct:subject`                           | `about`: the element is the subject, the term the object.                                                                                                                                                               |
| `owl:deprecated`                        | `status: deprecated`.                                                                                                                                                                                                   |
| `rdfs:seeAlso`, `dct:title`, `dct:type` | `links`: `url`, and the `title` and `type` of the link as statements about the URL.                                                                                                                                     |
| `oecm:translation`, `dct:language`      | The extensions of a translation, with its language.                                                                                                                                                                     |
| `rdfs:label`, `oecm:entityType`         | The name and the entity type of elements that are not glossaries, topics or terms, such as owners.                                                                                                                      |
| `oecm:*`                                | The other members: `scope`, `level`, `status`, `reviewers`, `parts`, `validValues`, `antonyms`, `owner`, `lifecycle`, `domain`, `exclusive`, `tags`, `environments`, `exceptEnvironments`, `properties` and extensions. |

Knowledge about the model is in [PROV-O](prov.md), as for [every format](README.md).

## Diagnostics

- `export-ignored-member` (warning): a member of a `skos` block that does not apply: `base`
  anywhere but the model, `iri` on the model, `labels` on other entities than glossaries, topics
  and terms.
- `export-left-out` (warning): a SKOS-XL label that is not a label of the entity of that kind and
  language.
