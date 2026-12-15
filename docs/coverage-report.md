# Coverage report

The coverage of each export format by the model of version 0.1, and how it is verified. The
[page of each format](../spec/formats/README.md) has the full matrix; this report sums them up. A
format is **supported** when the model holds every construct of the format's version; it is
**partial** when some construct is not covered yet, or is presentation or not model data, which the
model does not hold ([conformance](../spec/conformance.md#format-support)).

## Formats

| Format and version                                         | Official check of the output                                                                                        | Matrix checked against                                           | Status    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------- |
| [JSON Schema](../spec/formats/json-schema.md) 2020-12      | Meta-schema of 2020-12, Ajv 8.20 (`Ajv2020`, strict); sample values accepted and rejected                           | The 2020-12 meta-schema and its vocabularies                     | supported |
| [OpenAPI](../spec/formats/openapi.md) 3.1 (`3.1.1`)        | Schema of OpenAPI 3.1 (`@seriousme/openapi-schema-validator` 2.12); Schema Objects with Ajv 8                       | The schema of OpenAPI 3.1                                        | supported |
| [AsyncAPI](../spec/formats/asyncapi.md) 3.0 (`3.0.0`)      | `@asyncapi/parser` 3.6 with its rules; Schema Objects with Ajv 8; Avro and Protocol Buffers payloads with their own | The schema of AsyncAPI 3.0.0 (`@asyncapi/specs`)                 | supported |
| [Protocol Buffers](../spec/formats/protobuf.md) proto3     | buf 1.76 and protoc 33.2, which give the same descriptors; read back with `@bufbuild/protobuf` 2.17                 | `google/protobuf/descriptor.proto`                               | supported |
| [GraphQL](../spec/formats/graphql.md) September 2025       | graphql-js 17.1: parse, the type system rules, and read back                                                        | The AST kinds and directive locations of graphql-js              | supported |
| [Apache Avro](../spec/formats/avro.md) 1.12                | avro-js 1.12.2 and the Java library of Avro 1.12.2, which find the same definitions; values written and read        | The constructs of the Avro 1.12.0 specification                  | supported |
| [Backstage catalog](../spec/formats/backstage.md) v1alpha1 | The entity policies and kind validators of `@backstage/catalog-model` 1.10; read back against the model             | The entity schemas of `@backstage/catalog-model`                 | partial   |
| [FINOS CALM](../spec/formats/calm.md) 1.3                  | Schema of `@finos/calm-schema` 1.3.0 and the reference rules of the CALM validator; `calm validate --strict` (1.75) | The CALM 1.3 meta-schemas                                        | partial   |
| [Structurizr DSL](../spec/formats/structurizr.md) 6.2      | The parser of `structurizr-dsl` 6.2.4, read back against the model                                                  | The tokens of `structurizr-dsl` 6.2.4 and its language reference | partial   |
| [DBML](../spec/formats/dbml.md)                            | `@dbml/core` 13.1, read back table by table                                                                         | The constructs of the DBML documentation                         | partial   |
| [SKOS](../spec/formats/skos.md) 2009, in Turtle            | N3.js 2.13 parses the Turtle; the triples are read back                                                             | The classes and properties of the SKOS reference                 | partial   |

## What partial formats lack

| Format      | Not covered yet                                                                                                                                                                                                | Presentation or not model data                                                                             |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Backstage   | `AiResource`; the `spec.remotes` of APIs of type `mcp-server`                                                                                                                                                  | `Location`, which tells a catalog where to read catalog files                                              |
| CALM        | Decorators, timelines, evidence                                                                                                                                                                                | Patterns and the `options` relationship, which are rules for architectures                                 |
| Structurizr | Custom elements; deployment groups; `custom` and `image` views; element style `iconPosition` and `properties`; relationship style `jump`, `width`, `properties`; `light` and `dark` styles; the `default` view | Positions and vertices; `theme`, `themes`, `branding`, `terminology`; `configuration`; `!docs` and `!adrs` |
| DBML        | Architecture files (`diagram_type: arch`)                                                                                                                                                                      | `color` of tables, groups and dependencies; sticky notes; `DiagramView`                                    |
| SKOS        | `skos:note`; ordered collections; labels in further languages; SKOS-XL labels                                                                                                                                  |                                                                                                            |

## What the model holds and a format has no place for

The other direction: model data that a format cannot hold is left out, and the format's page names
it in its "Not in the …" section; SKOS writes such members as `oecm:` properties. Examples:
Backstage has no place for actors, environments, flows or relationships other than the dependencies
of components and resources; CALM for domains, groups and people; Protocol Buffers for the examples
and errors of operations. Where the exporter leaves out something that the format could hold, it
reports it in a diagnostic, and `oecm export --strict` fails on it.

## How the coverage is verified

- **Matrix against the official definition.** For each format, a test reads its official
  machine-readable definition (the schemas, the descriptor, the parser's tokens) or, where none
  exists, a list of the constructs of its specification, and fails when a construct or a keyword
  value is not named in the matrix, or when an exception that it allows is no longer needed
  (`spec-sources.test.ts`).
- **Every row written.** Every written row of every matrix is in the output of a test model, and a
  row that is not written gives one of a closed set of reasons (`coverage.test.ts`).
- **Values, not presence.** The output of every format is read back with the official parser or a
  library of the format, and compared with the values of the model: types, constraints, defaults,
  references, relationships and their ends, structure, owners, deployments and memberships
  (`read-back.test.ts` and the tests of each format). Every text of the test models is in the
  output, in a diagnostic, or named as having no place (`preservation.test.ts`).
- **Fragments and bundles.** A model split over files with includes and nested models, and its
  bundle loaded again, have the same normalized form, and every exporter writes the same files and
  reports the same problems for both (`composition.test.ts`).
- **Stable output.** Exporting a model twice gives the same bytes, and the output matches expected
  files.
- **Mutations.** Values dropped from exporters by hand, one at a time, made these tests fail.

## Test results

On 2026-12-15, with Node.js 22, Java 21, protoc 33.2, the Java library of Avro 1.12.2 and the
Structurizr DSL parser 6.2.4 at hand:

| Check                              | Result                          |
| ---------------------------------- | ------------------------------- |
| `npx vitest run`                   | 30 files, 374 tests, all passed |
| `npm run typecheck`                | no errors                       |
| `npm run format:check`             | no issues                       |
| `calm validate --strict` (example) | no errors, no warnings          |

Without protoc, the Avro Java library or the Structurizr parser, the tests that need them are
skipped; [Contributing](../CONTRIBUTING.md#checks) says how to get them.

## Remaining limitations

- The gaps of the partial formats above.
- One version of each format is supported: OpenAPI 3.0, AsyncAPI 2, Protocol Buffers editions and
  proto2, Avro IDL, GraphQL executable documents and DBML architecture files are not written.
- The matrices of Avro, DBML and SKOS are checked against lists of their constructs taken from
  their specifications, since these formats have no machine-readable definition.
- The data module is written only to DBML; Backstage and CALM do not write data stores and tables
  yet.
