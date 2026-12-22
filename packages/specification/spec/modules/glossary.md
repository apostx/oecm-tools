# Glossary module

The glossary module describes the words of the business: what the terms used in names,
descriptions and flows mean, how they relate to each other, who uses them, and which elements of
the model they are about. It covers the concepts of W3C
[SKOS](https://www.w3.org/TR/skos-reference/) and of the business glossaries of data catalogs, such
as OpenMetadata, DataHub and Apache Atlas.

Schema: [`modules/glossary.schema.json`](../../schemas/1.1/modules/glossary.schema.json).

| Collection   | Entity type | Description                                                    |
| ------------ | ----------- | -------------------------------------------------------------- |
| `glossaries` | `glossary`  | Sets of terms kept together, such as the glossary of a domain. |
| `topics`     | `topic`     | Subject areas that group terms, such as payments or risk.      |
| `terms`      | `term`      | Business terms: a word or phrase and what it means here.       |

## Glossaries

Collection `glossaries`, entity type `glossary`. A set of business terms kept together, such as the
glossary of a domain.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member      | Type               | Description                                                    |
| ----------- | ------------------ | -------------------------------------------------------------- |
| `domain`    | reference          | The business domain the glossary belongs to. (`domain`)        |
| `reviewers` | list of references | Who approves its terms. (`group`, `person`)                    |
| `exclusive` | boolean            | Whether an element can be about only one term of the glossary. |

Glossaries, topics and terms also have, from version 1.1 on:

| Member         | Type                 | Description                                                            |
| -------------- | -------------------- | ---------------------------------------------------------------------- |
| `notes`        | list of Markdown     | Notes of no particular kind, such as `skos:note`.                      |
| `translations` | list of translations | Its names and texts in further languages, one entry for each language. |

## Topics

Collection `topics`, entity type `topic`. A subject area that groups terms, such as payments or
risk, so that readers can list the terms of one area.

Members: the [common members](../core.md#every-entity), and:

| Member     | Type      | Description                                                  |
| ---------- | --------- | ------------------------------------------------------------ |
| `glossary` | reference | The glossary the topic belongs to. (`glossary`) Containment. |
| `parent`   | reference | The topic this one is part of. (`topic`) Containment.        |

From version 1.1 on, a topic also has:

| Member        | Type               | Description                                                                                                                    |
| ------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `memberOrder` | list of references | Its members in order: the terms that name it in `topics` and the topics that name it as `parent`, once each. (`term`, `topic`) |

A topic with an order is an ordered collection, such as the steps of a procedure.

## Terms

Collection `terms`, entity type `term`. A business term: a word or phrase and what it means in this
business. Its `name` is the term as people use it; its `aliases` are its synonyms.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member          | Type               | Description                                                                                                   |
| --------------- | ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `glossary`      | reference          | The glossary the term belongs to. (`glossary`) Containment.                                                   |
| `definition`    | Markdown           | What the term means in this business.                                                                         |
| `abbreviation`  | string             | The short form of the term, such as KYC.                                                                      |
| `notation`      | string             | A code that identifies the term within its glossary, such as a classification code.                           |
| `hiddenLabels`  | list of strings    | Spellings that search finds but readers are not shown, such as misspellings.                                  |
| `history`       | Markdown           | How the meaning or the use of the term changed over time.                                                     |
| `editorialNote` | Markdown           | A note for the people who keep the glossary, such as what is still to be checked.                             |
| `usage`         | Markdown           | How and where the term is used, and where it is not.                                                          |
| `examples`      | list of strings    | Examples of the term in use, or of things it names.                                                           |
| `topics`        | list of references | The subject areas the term belongs to. (`topic`)                                                              |
| `scope`         | string             | Who uses the term with this meaning: `common`, `industry` or `company`.                                       |
| `level`         | string             | How much prior knowledge the term takes: `basic`, `intermediate`, `advanced` or `expert`.                     |
| `status`        | string             | Where the term is in its approval: `draft`, `in-review`, `approved`, `deprecated` or `rejected`.              |
| `reviewers`     | list of references | Who approves the term, besides the reviewers of its glossary. (`group`, `person`)                             |
| `broader`       | list of references | More general terms this one is a kind or a part of. (`term`) Containment.                                     |
| `related`       | list of references | Terms associated with this one, without one being broader. (`term`)                                           |
| `parts`         | list of references | Terms for the parts that what this term names has. (`term`)                                                   |
| `validValues`   | list of references | Terms for the values that what this term names can take, such as the currencies of Currency. (`term`)         |
| `antonyms`      | list of references | Terms with the opposite meaning. (`term`)                                                                     |
| `replacedBy`    | list of references | Terms to use instead of this one. (`term`)                                                                    |
| `matches`       | list of matches    | The same or similar concepts in other vocabularies, such as an industry ontology.                             |
| `about`         | list of references | Elements the term is about, such as the tables, components and flows that hold or handle what it names. (any) |

The scopes:

- `common`: everyone uses the term with this meaning, in everyday language.
- `industry`: the trade or profession uses it, the same in any company of it.
- `company`: only this organisation uses it, such as its jargon, product names and abbreviations.

The levels:

- `basic`: general knowledge.
- `intermediate`: known to anyone who works in business or IT.
- `advanced`: known to people who work in this field.
- `expert`: narrow specialist knowledge.

A term MAY have several broader terms. Terms form no cycle through `broader`
(`containment-cycle`).

### Matches

| Member       | Type   | Description                                                                                   |
| ------------ | ------ | --------------------------------------------------------------------------------------------- |
| `uri`        | URI    | REQUIRED. The concept in the other vocabulary.                                                |
| `kind`       | string | How close the concept is: `exact` (the default), `close`, `broader`, `narrower` or `related`. |
| `vocabulary` | string | The name of the other vocabulary, such as FIBO.                                               |

`broader` says that the other concept is more general than the term; `narrower`, that it is more
specific.

### Translations

A translation gives the names and texts of a glossary, a topic or a term in one further language
([Names and languages](../core.md#names-and-languages)). Each member is the same as the member of
the entity with that name, in the language of the translation; glossaries and topics translate
`name`, `aliases`, `summary`, `description` and `notes` only.

| Member                                                                                           | Type   | Description                                                     |
| ------------------------------------------------------------------------------------------------ | ------ | --------------------------------------------------------------- |
| `language`                                                                                       | string | REQUIRED. The language, as a BCP 47 language tag, such as `de`. |
| `name`, `aliases`, `hiddenLabels`, `abbreviation`                                                |        | The names in the language.                                      |
| `summary`, `description`, `definition`, `usage`, `history`, `editorialNote`, `examples`, `notes` |        | The texts in the language.                                      |

As the texts of a model are in English, a translation into the language of the names holds texts
only, and a translation into English holds names only; with a `title`, which is the English name,
it holds no `name`.

## Rules

Tools check these rules after the schema; each break is an error.

- A term does not name itself in `related`, `parts`, `validValues`, `antonyms` or `replacedBy`
  (`invalid-value`).
- A term does not name a term in `related` that it names in `broader` (`invalid-value`).
- The topics of a term that belongs to a glossary are in that glossary, if they belong to one
  (`invalid-value`).
- The `memberOrder` of a topic lists each of its members, and nothing else (`invalid-value`).
- An entity has one translation for each language, compared without case. A translation holds no
  names in the language of the entity's names, no texts in English, and no `name` in English when
  the entity has a `title` (`invalid-value`).

## Where the concepts come from

| OECM                       | SKOS                                 | OpenMetadata              | DataHub                  | Apache Atlas                |
| -------------------------- | ------------------------------------ | ------------------------- | ------------------------ | --------------------------- |
| `glossary`                 | `ConceptScheme`                      | Glossary                  | (root of glossary nodes) | Glossary                    |
| `topic`                    | `Collection`                         |                           | Glossary node            | Glossary category           |
| `term`                     | `Concept`                            | Glossary term             | Glossary term            | Glossary term               |
| `name`, `aliases`          | `prefLabel`, `altLabel`              | `displayName`, `synonyms` | `name`                   | `name`, synonyms            |
| `hiddenLabels`, `notation` | `hiddenLabel`, `notation`            |                           |                          |                             |
| `definition`, `usage`      | `definition`, `scopeNote`            | `description`             | `definition`             | `longDescription`, `usage`  |
| `examples`, `abbreviation` | `example`                            |                           |                          | `examples`, `abbreviation`  |
| `broader`, `related`       | `broader`, `related`                 | `parent`, `relatedTerms`  | is a, related terms      | is a, see also              |
| `parts`, `validValues`     |                                      |                           | has a, values            | valid values                |
| `antonyms`, `replacedBy`   |                                      |                           |                          | antonyms, replacement terms |
| `matches`                  | `exactMatch`, `closeMatch` and so on |                           | term source, source URL  |                             |
| `notes`, `translations`    | `note`, labels with language tags    |                           |                          |                             |
| `memberOrder`              | `OrderedCollection`, `memberList`    |                           |                          |                             |
| `status`, `reviewers`      |                                      | `status`, `reviewers`     |                          |                             |
| `exclusive`                |                                      | `mutuallyExclusive`       |                          |                             |
| `about`                    |                                      | terms of assets           | terms of entities        | assigned entities           |

## Example

```yaml
oecm: '1.0'
groups:
  finance: { name: Finance }
domains:
  payments: { name: Payments }
glossaries:
  payments-glossary: { name: Payments glossary, domain: payments, owner: finance }
topics:
  money: { name: Money, glossary: payments-glossary }
terms:
  currency:
    name: Currency
    glossary: payments-glossary
    definition: A system of money in use in a country, such as the euro.
    topics: [money]
    scope: common
    level: basic
    validValues: [eur]
  eur: { name: Euro, abbreviation: EUR, notation: '978', broader: [currency] }
  wallet:
    name: Wallet
    aliases: [Account balance]
    glossary: payments-glossary
    definition: The money a customer keeps with us, in one currency.
    usage: Not a payment card or a physical wallet.
    topics: [money]
    scope: company
    level: intermediate
    status: approved
    related: [currency]
```

## Export

The [SKOS](../formats/skos.md) exporter writes glossaries, topics and terms as RDF. How each format
represents these entities is given in the coverage matrix of the [format](../formats/README.md).
