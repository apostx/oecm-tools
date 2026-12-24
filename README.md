# OECM tools

The reference tooling of the
[Open Enterprise Context Model](https://github.com/oecm-org/open-enterprise-context-model) (OECM): the
`oecm` command, which validates, resolves, bundles, migrates and exports models, and the library
behind it.

The model itself, its text, schemas and examples, is specified in that repository. This one
implements version 1.1 of it and reads models of 1.0 and 1.1; other implementations are welcome.

## Using the command

Requirements: Node.js 22.18 or newer and npm. The TypeScript sources run directly on Node.js; there
is no build step.

```sh
npm install
npm run oecm -- validate path/to/oecm.yaml   # report problems as file:line:column
npm run oecm -- resolve path/to/oecm.yaml    # print the normalized form
npm run oecm -- bundle path/to/oecm.yaml     # write one self-contained document
npm run oecm -- lock path/to/oecm.yaml       # pin included https content in oecm.lock.json
npm run oecm -- export path/to/oecm.yaml --format backstage -o out   # write catalog-info.yaml
npm run oecm -- export path/to/oecm.yaml --format structurizr        # print workspace.dsl
npm run oecm -- export path/to/oecm.yaml --format archimate -o out   # model.xml for Archi
npm run oecm -- export path/to/oecm.yaml --format bpmn -o out        # one .bpmn file a flow, for bpmn.io
npm run oecm -- export path/to/oecm.yaml --format dbml -o out        # one .dbml file a data store
npm run oecm -- export path/to/oecm.yaml --format sql -o out         # one .sql script a data store
npm run oecm -- export path/to/oecm.yaml --format dynamodb -o out    # one CloudFormation template a DynamoDB store, and its items
npm run oecm -- export path/to/oecm.yaml --format elasticsearch -o out # one file of Console requests a search store
npm run oecm -- export path/to/oecm.yaml --format mongodb -o out     # one .mongodb.js script a document store, for mongosh
npm run oecm -- export path/to/oecm.yaml --format json-schema -o out # one .schema.json file a type
npm run oecm -- export path/to/oecm.yaml --format documents -o out   # the content of each document, in its own format
npm run oecm -- export path/to/oecm.yaml --format openapi -o out     # one .openapi.yaml file an HTTP interface
npm run oecm -- export path/to/oecm.yaml --format asyncapi -o out    # one .asyncapi.yaml file a messaging interface
npm run oecm -- export path/to/oecm.yaml --format openlineage -o out # openlineage.json, the lineage for Marquez
npm run oecm -- export path/to/oecm.yaml --format protobuf -o out    # one .proto file a package
npm run oecm -- export path/to/oecm.yaml --format prov -o out        # provenance.ttl, the sources and knowledge about the model
npm run oecm -- export path/to/oecm.yaml --format graphql -o out     # one .graphql file a GraphQL interface
npm run oecm -- export path/to/oecm.yaml --format avro -o out        # one .avsc file a type, one .avpr file a protocol
npm run oecm -- export path/to/oecm.yaml --format skos               # print glossary.ttl, the glossary as SKOS
npm run oecm -- reliability path/to/oecm.yaml # how far entities can be relied on, and contradictions
npm run oecm -- index path/to/oecm.yaml -o path/to/oecm.index.json # where each entity is written
npm run oecm -- get path/to/oecm.index.json orders/orders-api --depth 1 # read some entities alone
npm run oecm -- get path/to/oecm.index.json orders/orders-api --select /description # a part of one
npm run oecm -- migrate path/to/oecm.yaml # rewrite a model of 0.1 or 1.0 for 1.1, in place
```

`oecm validate --partial` checks a team's model on its own, reporting references to entities that
other models define as warnings. Includes read local files only inside the model's directory, or
the directories that `--root` names, and remote content only when it is pinned, and only from the
hosts that `--allow-host` names when it is given. An export writes
what the format can hold, and warns about what it writes another way or leaves out; with
`--strict`, as in CI, it then writes nothing.
[`examples/platform`](packages/specification/examples/platform/README.md) shows a model split over several documents.
[`examples/online-boutique`](packages/specification/examples/online-boutique/README.md) models a real microservices demo,
with a model next to the code of each service.
The [formats](packages/specification/spec/formats/README.md) page lists the export formats.
[OECM Prism](https://github.com/oecm-org/oecm-prism) runs the viewers of these formats in Docker, and
exports the model for them again whenever it changes.

To use `oecm` in any directory, run `npm link --workspace @oecm/cli` once.

## Using the library

```ts
import { loadModel } from '@oecm/core';
import { EXPORTERS } from '@oecm/export';

const model = await loadModel('oecm.yaml'); // diagnostics, entities and the normalized form
if (model.valid) {
  const { files, diagnostics } = EXPORTERS['openapi']!.export(model);
}
```

The packages are not published to npm yet: use them from a checkout.

## Repository layout

| Path                                                           | Content                                                                       |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `packages/core`                                                | Parsing, composition, validation, normalized form                             |
| `packages/export`                                              | Exporters                                                                     |
| `packages/cli`                                                 | The `oecm` command                                                            |
| [`packages/specification`](packages/specification/origin.json) | An unmodified copy of the specification at a recorded commit; not edited here |
| [`docs/coverage-report.md`](docs/coverage-report.md)           | The coverage of each export format, and how it is verified                    |

## Development

```sh
npm test            # unit and fixture tests
npm run typecheck   # TypeScript checks
npm run format      # Prettier
npm run spec:sync   # take over a newer specification
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache License 2.0; see [LICENSE](LICENSE).
