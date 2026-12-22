# Knowledge module

The knowledge module records where the knowledge of a model comes from, and how far tools can rely
on it: the sources, the claims they support, the claims of sources that disagree, and the
reliability that follows. It follows W3C PROV for sources, the statement ranks of Wikidata for
claims that disagree, and the W3C Data Quality Vocabulary for reliability as a measure.

Schema: [`modules/knowledge.schema.json`](../../schemas/1.1/modules/knowledge.schema.json); the
members of entities are in [`core.schema.json`](../../schemas/1.1/core.schema.json).

| Collection | Entity type | Description                                                         |
| ---------- | ----------- | ------------------------------------------------------------------- |
| `sources`  | `source`    | Where knowledge comes from, such as a document, a person or a tool. |

## Sources

Collection `sources`, entity type `source`.

Members: the [common members](../core.md#every-entity), and:

| Member        | Type      | Description                                                                                                                   |
| ------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `kind`        | string    | What kind of source it is. Known values: `repository`, `document`, `person`, `tool`, `observation`. Other values are allowed. |
| `url`         | URI       | Where the source is read.                                                                                                     |
| `repository`  | reference | The repository the source is in. (`repository`)                                                                               |
| `path`        | string    | The file or directory of the source within its repository or URL.                                                             |
| `revision`    | string    | The commit or edition of the source that was read.                                                                            |
| `version`     | string    | The version of what was read, as its project names it, such as the release at the commit or the version in its build file.    |
| `document`    | reference | The document of the model that the source is, or that was taken from it. (`document`)                                         |
| `author`      | reference | Who wrote or gave the source, such as a person who was asked. (`group`, `person`)                                             |
| `capturedAt`  | date-time | When the source was read, such as `2026-05-04T10:00:00Z` ([Text](../core.md#text)).                                           |
| `derivedFrom` | reference | The source that this one was taken from, such as a wiki page copied from a design document. (`source`)                        |

The **underlying source** of a source is the end of its `derivedFrom` chain, which MUST NOT form a
cycle; a source without `derivedFrom` is its own.

## Knowledge about entities

Every entity has these members too ([common members](../core.md#every-entity)):

| Member         | Type                 | Description                                                              |
| -------------- | -------------------- | ------------------------------------------------------------------------ |
| `citations`    | list of citations    | The sources of the entity's claims.                                      |
| `alternatives` | list of alternatives | Other values that sources give members of the entity.                    |
| `reliability`  | number               | How far the entity can be relied on, from 0 to 1, as a person judges it. |
| `coverage`     | coverage             | How well the entity is known ([Coverage](#coverage)).                    |

They are knowledge about the entity, not facts of the entity itself: only the
[PROV-O](../formats/prov.md) exporter writes them.

### Citations

| Member       | Type                  | Description                                                                                                                                           |
| ------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`     | reference             | The source. (`source`) A citation gives a source, a basis, or both.                                                                                   |
| `basis`      | string                | How the source knows; see below.                                                                                                                      |
| `about`      | list of JSON Pointers | The members that the source gives, from the entity, such as `/columns/0/type`; the whole entity when left out. Each MUST name a member of the entity. |
| `capturedAt` | date-time             | When the source was read for this claim, when it differs from the source's `capturedAt`.                                                              |
| `note`       | string                | Where in the source, or anything else worth knowing about the claim.                                                                                  |

The basis of a citation:

- `observed`: seen in a running system, such as a schema read from a production database or traces;
- `declared`: stated by an artefact that the system runs on, such as code, a manifest or a
  migration;
- `documented`: written down for people, such as a wiki page or a design document;
- `asserted`: said by a person;
- `inferred`: concluded by analysis, such as by a tool or a language model.

A citation without a source says how a claim is known when the source is not recorded, such as
`{ basis: inferred, about: [/relations/0] }` for a relation inferred from the names of columns.

### Coverage

How well an entity is known, as the tool that assembled the model judges it:

| Member  | Type     | Description                                                                                                                                                                                           |
| ------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `level` | string   | `covered`: its own code or configuration was analysed; `partial`: it is known from indirect sources, such as its callers, contracts or documents; `uncovered`: it is known to exist, and little else. |
| `note`  | Markdown | What the coverage rests on, or what is missing, such as the host name a dependency was seen under.                                                                                                    |

### Alternatives

An alternative is a claim of a source that differs from the entity, such as another type of a
column. The entity holds the value that the model takes as true; alternatives hold the others.

| Member        | Type              | Description                                                                                                             |
| ------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `member`      | JSON Pointer      | REQUIRED. The member, from the entity, such as `/owner`. Not one of the members of this section.                        |
| `value`       | any               | The value that the source gives; left out, the source says that the member has none.                                    |
| `rank`        | string            | `normal` (assumed when left out): an open contradiction; `deprecated`: known to be wrong or outdated, kept for history. |
| `citations`   | list of citations | The sources of the claim.                                                                                               |
| `reliability` | number            | How far the claim can be relied on, from 0 to 1.                                                                        |
| `note`        | string            | Anything worth knowing about the claim.                                                                                 |

An alternative of rank `normal` whose value differs from the entity's is a **contradiction**.

## Reliability

A tool computes the reliability of an entity that does not give one, from its citations and
contradictions:

1. Each citation has the weight of its basis. When the rules give a half-life, the weight halves
   for every half-life of age, from the citation's `capturedAt`, or else its source's, to the time
   of the assessment: the model's `generatedAt`, or else the current time, unless the tool is
   given one.
2. The citations of one underlying source count once, with the strongest weight among them: a
   source cited for several members, or a copy cited with its original, is still one source. The
   citations of an entity without a source count as one source.
3. The underlying sources combine as independent evidence: the reliability is
   `1 − ∏(1 − weight)`, over the strongest weight of each.
4. Each contradiction multiplies it by the contradiction factor.

An entity without citations and without a `reliability` has none: nothing says how far it can be
relied on. The default weights are `observed` 0.9, `declared` 0.8, `documented` 0.7, `asserted`
0.6, `inferred` 0.5, and 0.5 for a citation without a basis; the contradiction factor is 0.5;
age does not count.

The root model MAY give other rules in `reliabilityRules`; nested models MUST NOT, as the rules
hold for the whole logical model:

| Member          | Type                  | Description                                                                 |
| --------------- | --------------------- | --------------------------------------------------------------------------- |
| `basis`         | map of basis → number | The weight of each basis, from 0 to 1; `unknown` for citations without one. |
| `halfLifeDays`  | number                | The age, in days, at which a citation counts half.                          |
| `contradiction` | number                | The factor of each contradiction, from 0 to 1.                              |

`oecm reliability` reports the reliability of each entity with citations, alternatives or a
`reliability`, the number of its citations and underlying sources, and the members that sources
disagree on; `--at` sets the time of the assessment.

## Example

```yaml
sources:
  billing-wiki:
    kind: document
    url: https://wiki.example.com/billing/data-model
    capturedAt: '2026-03-01T09:00:00Z'
  prod-scan:
    kind: tool
    capturedAt: '2026-06-01T02:00:00Z'
  onboarding-guide:
    kind: document
    derivedFrom: billing-wiki
tables:
  invoice:
    store: billing-db
    name: FACTURE
    title: Invoices
    language: fr
    columns:
      - { name: MONTANT, title: Amount, type: 'numeric(10,2)' }
    citations:
      - { source: prod-scan, basis: observed }
      - { source: billing-wiki, basis: documented, about: [/columns/0] }
      - { source: onboarding-guide, basis: documented }
    alternatives:
      - member: /columns/0/type
        value: integer
        citations: [{ source: billing-wiki, basis: documented }]
```

The wiki says that the amount is an integer, the scan of production that it is a decimal: the
model takes the scan's value, and the contradiction stays visible until someone deprecates it. The
onboarding guide copies the wiki, so the two count as one source: the reliability of the table is
`(1 − 0.1 × 0.3) × 0.5 = 0.485`.
