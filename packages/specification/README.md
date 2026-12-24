# Open Enterprise Context Model (OECM)

An open, tool-independent data model of enterprise IT knowledge. This repository is the
specification: its text, its normative schemas, example models and the reasons behind it. It holds
no software; the [implementations](#implementations) are projects of their own.

> **Status:** stable, version 1.1.0 ([changelog](CHANGELOG.md)). Within 1.x, versions only add: see
> [Compatibility](spec/compatibility.md).

## Abstract

Knowledge about a system is spread over catalogs, diagrams, API contracts, database schemas and
deployment files, each in its own format. None of them holds the whole picture, and keeping them
consistent is manual work.

OECM describes that knowledge once: business domains and teams, systems and components, their
interactions, contracts, data stores, flows and deployments. Every supported format and viewer is
then produced from that one model. A model is JSON or YAML, can be one file or be split over many
repositories, and is read the same way by people, tools and AI agents.

## Principles

- **Superset, export only.** Every construct of every supported format can be expressed in the
  model. Formats are generated from the model; the model is not restored from them.
  ([ADR 0001](docs/adr/0001-superset-model-export-only.md))
- **Shared concepts, format blocks.** What several formats can say is modelled once; what only one
  format needs lives in that format's block.
  ([ADR 0002](docs/adr/0002-shared-concepts-and-format-blocks.md))
- **Presentation is optional.** A model may hold views and styles; without them, exporters generate
  their own. ([ADR 0010](docs/adr/0010-optional-presentation.md))
- **One contract model.** Types, operations, messages and channels are described independently of
  protocols; OpenAPI, AsyncAPI, protobuf, GraphQL, JSON Schema and Avro are generated from them.
  ([ADR 0003](docs/adr/0003-one-contract-model.md))
- **Stable identity, any layout.** Entities have location-independent identifiers, optionally
  namespaced. A model can be one file or split down to single values with `$include`, and teams
  can own their parts. ([ADR 0004](docs/adr/0004-identifiers-and-relationships.md),
  [ADR 0005](docs/adr/0005-structural-composition.md))
- **Facts first.** The model describes the systems; where a fact came from, how far it can be
  relied on and which sources disagree are optional knowledge about it.
  ([ADR 0009](docs/adr/0009-knowledge-about-the-model.md))

## A first model

```yaml
# oecm.yaml
oecm: '1.0'
name: Example shop
groups:
  checkout-team:
    name: Checkout team
    kind: team
domains:
  sales:
    name: Sales
    owner: checkout-team
  checkout:
    name: Checkout
    parent: sales
    owner: checkout-team
    description: { $includeText: ./docs/checkout.md }
```

[`examples/platform`](examples/platform/README.md) shows a model split over several documents, and
[`examples/online-boutique`](examples/online-boutique/README.md) models a real microservices demo,
with a model next to the code of each service.

## Reading the specification

| To learn                                  | Read                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| What OECM is for, and what it leaves out  | [Requirements](docs/requirements.md)                                          |
| How a model is written                    | [Core](spec/core.md), then [Composition](spec/composition.md)                 |
| What can be described                     | [Modules](spec/modules/README.md), one page for each knowledge area           |
| What a model becomes in each format       | [Formats](spec/formats/README.md), with a coverage matrix for each            |
| What a conforming model or tool has to do | [Conformance](spec/conformance.md) and [Compatibility](spec/compatibility.md) |
| How to move a model from 1.0 to 1.1       | [Migration plan](docs/migrating-to-1.1.md)                                    |
| Why it is the way it is                   | [Architecture decision records](docs/adr/README.md)                           |

The normative parts are [`spec/`](spec/README.md) and [`schemas/`](schemas/1.1/) (JSON Schema draft
2020-12, a directory for each version). Everything else explains them.

## Implementations

| Project                                                          | What it does                                                                                                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [oecm-tools](https://github.com/oecm-org/oecm-tools)             | The reference tooling: the `oecm` command, which validates, resolves, bundles, migrates and exports models                                |
| [oecm-builder-mcp](https://github.com/oecm-org/oecm-builder-mcp) | An MCP server with which AI agents build and maintain models                                                                              |
| [DomainMap](https://github.com/oecm-org/domain-map)              | An offline explorer of the architecture, flows, contracts and data of a model, with a [demo](https://oecm-org.github.io/domain-map-demo/) |
| [OECM Prism](https://github.com/oecm-org/oecm-prism)             | Runs DomainMap and the viewers of the export formats in Docker, on one model that it follows                                              |
| [oecm-examples](https://github.com/oecm-org/oecm-examples)       | Example models, from a town library to a marketplace, to try a tool with                                                                  |

The specification can be implemented in any language from its text and schemas. The reference
tooling checks both: its tests run against a copy of this repository at a recorded commit
([ADR 0011](docs/adr/0011-specification-and-tooling-apart.md)).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache License 2.0; see [LICENSE](LICENSE).
