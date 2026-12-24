# Compatibility

What stays the same from one version of the specification to the next, so that models, tools and
the files they write keep working together.

## Versions

The `oecm` member of a model holds the version of the specification, `MAJOR.MINOR`, such as
`"1.0"`. Version 1.0 is the first stable version.

- A minor version only adds: optional members, collections and entity types, values of
  enumerations, modules, formats and rows of coverage matrices. It does not remove or rename
  anything, make an optional member required, narrow the values a member allows, or change what a
  model means. A model of a minor version is thus a model of every later minor version of the same
  major version, with the same meaning.
- A major version MAY change anything. Its changelog lists every change, and
  [`oecm migrate`](#migration) rewrites models of the version before it.
- What a major version removes is marked deprecated first, for at least one minor version: the
  schema gives it `deprecated: true`, and its page says what replaces it.
- A correction of the text that does not change what conforming models and tools do needs no new
  version.

## Tools

- A tool reads models of the version it implements and of the earlier minor versions of the same
  major version.
- A tool refuses models of a later minor version, whose members it cannot check, and of other major
  versions (`unsupported-version`). It MAY [migrate](#migration) models of an earlier major
  version.
- A nested model that states a version states that of the root model
  ([Versions](core.md#versions)).

## Schemas and vocabularies

- Each minor version has its own directory of schemas, `schemas/MAJOR.MINOR`. The schemas of a
  released version, and their `$id`, do not change; a correction gets a new minor version. The one
  exception is an error that makes a schema refuse the models of its own version, such as a wrong
  version in `oecm`: it is corrected in place, and the change log says so.
- The vocabulary that the RDF and XML exports use for terms of their own, such as
  `https://apostx.github.io/open-enterprise-context-model/vocab/1/`, is named after the major
  version: a minor version only adds terms.

## Files of the tools

- The lock file and the index state their own version, `lockfileVersion` and `indexVersion`
  ([Composition](composition.md)). A tool refuses a version it does not know; a new version of
  these files comes only with a new major version of the specification.
- Diagnostic codes ([Conformance](conformance.md#diagnostics)) keep their meaning and severity
  within a major version; a minor version can add codes.
- The normalized form of a model stays the same within a major version, but for members that a
  minor version adds.

## Exports

An export writes what the [coverage matrix](formats/README.md) of its format says. Within a major
version, a row of a matrix that an export writes is not dropped, and the model member it holds
keeps its place in the format. How an export writes it can change, such as the order of
definitions or a fix of a mistake: the format's page and the changelog say so. A new version of a
target format, such as OpenAPI 3.2, is a new format or a new option of the export, so that the
files written for the earlier one stay the same.

## The reference tools

The packages of the [reference tools](https://github.com/oecm-org/oecm-tools) follow [Semantic Versioning](https://semver.org/): their major
version is the major version of the specification they implement; a minor version adds features,
such as an export or a command; a patch version fixes mistakes. The commands and options of
`oecm` keep working within a major version.

## Migration

`oecm migrate <file>` rewrites a model of an earlier version for the current one, in place: each
local document of the model that needs a change, keeping its comments and layout where it can.
Remote documents are not changed: each that needs a change is reported (`migrate-remote`), to be
migrated where it is kept and locked again. A model that is not valid is not changed.

From 0.1, the draft, to 1.0 and later:

| Change                                                    | What `oecm migrate` writes                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| The version                                               | The version of the tool, such as `oecm: '1.1'`, in the root model and in every nested model that states a version. |
| `dataFlow` of an interaction: `to-target` was the default | `dataFlow: to-target` on each interaction without one: in 1.0, none is unknown.                                    |

Everything else that changed from 0.1 to 1.0 only adds; the [changelog](../CHANGELOG.md) lists it.

From 1.0 to 1.1, only the version changes, in the root model and in every nested model that states
one: `oecm: '1.1'`. The migration is needed only to use what 1.1 adds, since a tool for 1.1 reads a
model of 1.0 as it is. [Moving a model from 1.0 to 1.1](../docs/migrating-to-1.1.md) is a plan for a
model in use.
