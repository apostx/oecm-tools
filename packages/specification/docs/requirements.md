# Requirements

The requirements of the Open Enterprise Context Model (OECM). This is the revised version of the
first draft; [what changed](#changes-from-the-first-draft) is listed at the end.

The key words MUST, SHOULD and MAY are used as described in RFC 2119 only where they are written
in capitals.

## 1. Problem statement

Enterprise IT knowledge is fragmented across repositories, source code, API contracts, database
schemas, infrastructure configurations and documentation. These sources use different formats
and rarely provide a unified, connected view of the system.

Developers and AI agents need reliable context to understand systems, implement changes, assess
dependencies, make architectural decisions and troubleshoot issues. Providing all available
information at once is inefficient and can overload the AI context window.

The goal is an open, unified and extensible data model that preserves detailed information,
connects knowledge across systems and can be consumed selectively by people, AI agents and other
tools. The data is assembled once; every supported format and viewer is fed from it. Viewers such
as DomainMap are consumers of the model, not its owners or dependencies.

## 2. What the model is, and what it is not

- **A superset.** For every officially supported format, every construct of that format can be
  expressed in the model. Shared concepts are not reduced to a lowest common denominator.
- **A source for export.** Formats are produced from the model. Importing a format into the model
  is not required: a single format holds only part of the knowledge, so the model cannot be
  restored from it.
- **Facts first, knowledge about them optional.** The model describes the systems; where a fact
  came from, how far it can be relied on and which sources disagree are optional knowledge about
  it, in one shared form ([ADR 0009](adr/0009-knowledge-about-the-model.md)).
- **Presentation is optional.** The model may hold views, styles and layouts
  ([ADR 0010](adr/0010-optional-presentation.md)); without them, exporters and viewers derive
  presentation from the facts.
- **Not a context-selection engine.** Selecting context for a task, ranking and AI-specific
  optimisation are done by separate tools on top of the model.

## 3. General requirements

### Specification and interoperability

- Open, publicly documented and freely implementable.
- Independent of vendors, programming languages, AI providers, storage systems and visualisation
  tools.
- Modular: individual knowledge areas can be used independently or together.
- Superset coverage of every officially supported format and version, including optional fields,
  references, extensions and format-specific semantics. Information that only one format needs
  is kept in a format block of that format.
- Complete and deterministic export: every piece of information in the model that the target
  format can express is written, and the same model always gives byte-identical output. Required
  target data that the model lacks is reported. Information outside the target format's scope
  stays in the model.
- Application-specific and technology-specific extensions that do not break compatibility with
  other consumers.
- Versioning, compatibility rules, migrations, and structural and semantic validation.
- Clear conformance requirements. A format becomes officially supported, for a specific version,
  only when it has a coverage matrix that maps every construct of the format to the model and
  automated export tests that pass, including a check of the output with the format's official
  validator or parser where one exists.

### Distributed storage and composition

- A complete model can be stored in a single document or split across multiple files,
  repositories and data sources.
- Any node can be replaced by an external fragment reference: objects, lists, individual list
  items and scalar values.
- References can point to entire documents and to specific nodes within documents.
- Each project can own its part of the model, and a central model can aggregate independently
  maintained models.
- The logical model is the same regardless of physical storage layout or fragmentation.
- Structural inclusion is separate from semantic relationships between entities.
- Entities have stable, location-independent identifiers. Identifiers can be namespaced, so that
  independently maintained models can be aggregated without collisions. Relationships are typed.
- Each entity is defined in exactly one place; other models refer to it.
- Reference resolution is deterministic. Remote fragments are pinned (by content integrity, kept
  in a lock file), conflicts are reported and cycles of structural includes are detected. Cyclic
  semantic relationships are valid.
- Validation applies to the resolved model. A fragment that is validated on its own states what
  it is.
- Partial loading, lazy loading, caching, and incremental updates and validation are possible.
- Local and offline use works without a central server.

### Ownership, lifecycle and sensitive information

- Business, application, data, implementation, infrastructure and security knowledge are
  connected through explicit relationships.
- Ownership, source code locations (repository and path), lifecycle (such as planned, active,
  deprecated and retired) and running versions are recorded as facts of the described systems.
- Unnecessary duplication is avoided; information that can be derived is derived by tools rather
  than stored.
- Confidentiality classification, restricted fragments and redacted exports are supported. Secrets
  are referenced, never stored.

### Context efficiency

- The model prioritises knowledge that is useful for understanding, developing, designing and
  troubleshooting IT systems.
- Canonical data is complete, without arbitrary text or token limits.
- Consumers are not required to load or process the entire model.
- The model supports concise overviews (short summaries next to full descriptions), searchable
  indexes, selective field projection and progressive access to detail.
- Tools can select task-specific context using entity relationships, relevance and configurable
  context budgets. Summaries stay traceable to detailed data, critical rules, constraints and
  dependencies are not silently omitted, and incomplete context is made explicit.
- Large, volatile or externally managed datasets are referenced rather than duplicated, where
  this does not compromise export completeness.
- Context selection and AI-specific optimisation are kept separate from the canonical model.

## 4. Knowledge areas and candidate formats

The scope proposed for the model over time. Formats are candidates; a format is officially
supported only as described above. The **v0.1** column marks the areas of the first version.

| #   | Knowledge area                                       | Candidate formats and specifications                                                                                       | v0.1   |
| --- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Business domains, capabilities and ownership         | ArchiMate Exchange XML, BACM, Backstage Catalog                                                                            | partly |
| 2   | Business terminology and semantics                   | SBVR, SKOS, RDF/OWL                                                                                                        | yes    |
| 3   | Business rules and decisions                         | DMN, SBVR, FEEL                                                                                                            |        |
| 4   | Requirements and constraints                         | ReqIF, SysML                                                                                                               |        |
| 5   | Processes, interactions and state machines           | BPMN, UML/XMI, SCXML, Arazzo                                                                                               | partly |
| 6   | Software and system architecture                     | CALM, Structurizr DSL/JSON, ArchiMate, Backstage Catalog                                                                   | yes    |
| 7   | Synchronous API contracts                            | OpenAPI, GraphQL SDL, Protocol Buffers/gRPC, OpenRPC, WSDL                                                                 | yes    |
| 8   | Asynchronous APIs and messaging                      | AsyncAPI, CloudEvents                                                                                                      | yes    |
| 9   | Data types and schemas                               | JSON Schema, Protocol Buffers, Avro, XSD, GraphQL type system                                                              | yes    |
| 10  | Databases and storage                                | DBML, SQL DDL (by dialect), Liquibase (a migration log: the schema is its replay), MongoDB schemas, Elasticsearch mappings | yes    |
| 11  | Data lineage, contracts and governance               | OpenLineage, ODCS, DCAT, PROV-O                                                                                            |        |
| 12  | Deployment and runtime topology                      | Kubernetes manifests, Compose Specification, TOSCA                                                                         | yes    |
| 13  | Infrastructure and cloud resources                   | TOSCA, OpenTofu/HCL, CloudFormation, Azure ARM templates                                                                   | partly |
| 14  | Network topology and connectivity                    | IETF YANG models, OpenConfig, Kubernetes Gateway API                                                                       |        |
| 15  | Network security, firewalls and allowlists           | IETF YANG ACL (RFC 8519), OpenConfig ACL, Kubernetes NetworkPolicy, cloud security group definitions                       |        |
| 16  | Identity, permissions and security policies          | OpenFGA, Cedar, OPA/Rego, XACML, OIDC Discovery, SPIFFE                                                                    |        |
| 17  | Security requirements and threat models              | OSCAL, Open Threat Model                                                                                                   |        |
| 18  | Source code structure and traceability               | SCIP, KDM, UML/XMI                                                                                                         | partly |
| 19  | Dependencies, technology stack and vulnerabilities   | SPDX, CycloneDX, Package URL, CSAF, OpenVEX                                                                                | partly |
| 20  | Configuration and feature flags                      | JSON Schema, CUE, OpenFeature flag definitions (flagd)                                                                     |        |
| 21  | Development conventions and agent instructions       | AGENTS.md, EditorConfig, Spectral rulesets                                                                                 |        |
| 22  | Testing and expected behaviour                       | Gherkin, Arazzo, SARIF, JUnit XML                                                                                          |        |
| 23  | Architecture decisions, known limitations, lifecycle | MADR, ArchiMate Implementation & Migration, CALM                                                                           | partly |
| 24  | CI/CD and release processes                          | Tekton, CDEvents, SLSA, in-toto                                                                                            |        |
| 25  | Observability, reliability and troubleshooting       | OpenTelemetry, OpenMetrics, OpenSLO, Grafana dashboard JSON                                                                | partly |
| 26  | Documentation and operational knowledge              | CommonMark, AsciiDoc                                                                                                       | partly |
| 27  | Provenance and evidence                              | W3C PROV-O, W3C DQV, in-toto, SLSA; sources and reliability of the model's own knowledge                                   |        |

Where existing formats do not cover useful knowledge (for example data ownership, side effects,
failure behaviour or architecture rationale), the model defines first-class concepts of its own.

## 5. Version 0.1

Version 0.1 covers the areas a system explorer such as DomainMap needs:

- business domains, terminology and owning teams;
- systems, components, their interactions and other relationships, technology and lifecycle;
- API and messaging contracts with their data types, in one protocol-independent model;
- data stores and their structure;
- business flows over the interactions;
- environments, infrastructure resources and deployments with running versions;
- log sources;
- repositories and source code locations.

Export targets of version 0.1: Backstage Catalog, FINOS CALM, Structurizr, DBML, JSON Schema,
OpenAPI, AsyncAPI, Protocol Buffers, GraphQL SDL and Apache Avro. The exact versions of each are
fixed in its coverage matrix. Later areas and formats are decided after version 0.1.

## 6. Technical foundations

- JSON and YAML 1.2 for data representation; JSON Schema (draft 2020-12) for structural
  validation.
- URI (RFC 3986) and JSON Pointer (RFC 6901) for document and fragment addressing.
- JSONPath (RFC 9535) for selective queries.
- JSON Patch (RFC 6902) for incremental changes and the JSON Canonicalization Scheme (RFC 8785) for
  deterministic comparison and hashing.
- A dedicated composition mechanism (`$include`) for arbitrary fragmentation, separate from the
  `$ref` of JSON Schema and other formats.
- Independent tooling for validation, resolution, bundling, export and context retrieval;
  optionally exposed through MCP.

These are recommendations; the requirements do not mandate a serialisation, an implementation
language, an AI integration or a viewer.

## Changes from the first draft

- **Knowledge quality is optional knowledge about the model.** Sources, the basis of each claim
  (which also tells intended from observed state), competing claims and reliability have one
  shared form ([ADR 0009](adr/0009-knowledge-about-the-model.md)), which replaced the first
  decision to leave them to the tools that assemble the model.
- **Superset and export only.** "Full coverage" and "lossless export" were made precise: the model
  can express every construct of a supported format, and export writes everything the target can
  express. Round trips through a format are not a goal.
- **Presentation is optional.** The first draft left views, styles and layouts to exporters and
  viewers; the model may now hold them ([ADR 0010](adr/0010-optional-presentation.md)), and
  exporters generate their own only when it has none.
- **Added:** identifier namespaces, the rule that each entity is defined in exactly one place,
  validation of the resolved model and of fragments on their own, and coverage matrices as the
  condition of official format support.
- **Format list corrections:** OFREP is a flag evaluation protocol, so the flag definition format
  (flagd) is listed instead. CSAF and OpenVEX describe vulnerabilities and moved next to the SBOM
  formats. Liquibase changelogs are migration logs, from which a schema is obtained by replay.
- **Scope:** version 0.1 covers the areas listed in section 5; the others follow later.
