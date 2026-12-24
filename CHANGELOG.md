# Changelog

All notable changes to the reference tooling of OECM. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/). Up to version 1.0.0, and for the exports that version 1.1
of the specification brings, see the
[changelog of the specification](https://github.com/oecm-org/open-enterprise-context-model/blob/main/CHANGELOG.md),
whose repository held the tooling until then.

## [Unreleased]

The repository is at [oecm-org/oecm-tools](https://github.com/oecm-org/oecm-tools).

### Added

- The ArchiMate export writes flows as business processes, with what starts them and takes part in
  them; the views of the model as diagrams, or generated ones: the landscape, and one for each
  domain, system, component with parts, environment and flow, with a layout that has room for the
  names of the lines; the relationship between a resource and what runs on it; and the properties
  that ArchiPulse groups and colours elements by. Archi and ArchiPulse show them as they are.

### Fixed

- The Structurizr export writes files that Structurizr takes for every model. A landscape that names
  components becomes the container or component view that can show them. Views of other kinds show
  the element that holds one that they cannot show, and leave out, with a report, what has no place
  in them at all, such as resources outside a deployment view. Before, Structurizr refused the whole
  file for one such view.
- The ArchiMate export lays out views with hundreds of connected elements so that programs can draw
  them ([#4](https://github.com/oecm-org/oecm-tools/issues/4)). What does not fit side by side is in
  several rows, and so are the names of the lines. A landscape of 483 elements and 833 lines has 4 %
  of the area that it had. Before, Archi refused such a view, and its report with it. Smaller views
  are as they were.
- The Structurizr export writes a resource inside another one once when it also names its
  environment. Before, it came twice under the same identifier, and Structurizr refused the file.

## [1.1.0] - 2026-12-22

The tooling of version 1.1 of the specification. It reads models of 1.0 and 1.1 and exports a model
of 1.0 as before.

### Added

- `oecm migrate` also takes a model of 1.0 to 1.1. Only the version changes: such a model means the
  same in both, and is read as it is without the migration too.

### Changed

- The tooling has a repository of its own, with its history. The commands, their options and the
  exports did not change; a checkout of this repository takes the place of one of the
  specification.
- `@oecm/specification` takes the place of `@oecm/schemas`: an unmodified copy of the specification,
  with its schemas in `packages/specification/schemas` instead of `schemas`. `npm run spec:sync`
  takes over a newer one.

### Fixed

- Without the Structurizr parser at hand, its test is left out instead of failing.
