# OECM specification

The Open Enterprise Context Model (OECM) is an open, tool-independent data model of enterprise IT
knowledge. A model describes systems once, from business domains to deployments, and every
supported format and viewer is produced from it.

**Status:** stable, version 1.0.0. Within a major version, versions only add
([Compatibility](compatibility.md)).

## Documents of the specification

| Document                          | Content                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [Core](core.md)                   | Documents, models, versions, collections, identifiers, references, common members, relationships, format blocks and extensions |
| [Composition](composition.md)     | `$include`, aggregated models, remote content, the normalized form                                                             |
| [Conformance](conformance.md)     | What conforming documents and tools do, diagnostics, format support                                                            |
| [Compatibility](compatibility.md) | What stays the same between versions, and migration                                                                            |
| [Modules](modules/README.md)      | The knowledge areas: their collections and entity types                                                                        |
| [Formats](formats/README.md)      | Export targets, their coverage matrices and format blocks                                                                      |
| [Schemas](../schemas/1.1/)        | Normative JSON Schemas (draft 2020-12)                                                                                         |

The [requirements](../docs/requirements.md) and the
[architecture decision records](../docs/adr/README.md) explain why the specification is the way it
is.

## Notation

The key words MUST, MUST NOT, REQUIRED, SHOULD, SHOULD NOT, RECOMMENDED, MAY and OPTIONAL are to
be interpreted as described in BCP 14 (RFC 2119, RFC 8174) when, and only when, they appear in
capitals.

Examples are written in YAML; every example has an equivalent JSON form.

## Terminology

- **Document:** one JSON or YAML file.
- **Model:** a JSON object with the members of [Core](core.md#models). The **root model** is the
  object a tool starts from; **nested models** are listed in its `models`.
- **Collection:** a member of a model that holds entities of one type, keyed by local identifier.
- **Entity:** an object in a collection. Its **entity type** is given by the collection.
- **Local identifier**, **namespace**, **qualified identifier:** see [Identifiers](core.md#identifiers).
- **Reference:** a string that names an entity by identifier.
- **Include:** an object that is replaced by content of another document or node
  ([Composition](composition.md)).
- **Resolved model:** the root model with every include replaced.
- **Normalized form:** the layout-independent JSON form of a resolved model
  ([Composition](composition.md#normalized-form)).
- **Module:** the part of the specification for one knowledge area; it defines collections and
  entity types.
- **Format block:** data that only one export format needs, kept under `formats`.
- **Extension:** a member whose name starts with `x-`, defined by an application, not by this
  specification.
