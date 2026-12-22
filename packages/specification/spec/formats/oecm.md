# OECM

Identifier: `oecm`. Status: **supported**. The exporter writes the
[normalized form](../composition.md#normalized-form) of a model in one JSON file: the knowledge of
all its models as one document of the OECM structure, with every include resolved and every
reference qualified. Browser-based viewers and other tools read the file as it is, without the
reference tooling. A **query** keeps only the members that a tool needs, so that it reads a file
much smaller than the whole model, of the same structure.

- **Version:** the normalized form of the version of the model, which is stable within a major
  version ([Compatibility](../compatibility.md)).
- **Validator:** the export tests check that the file is the normalized form of the model, member
  for member, and that a query keeps what it selects and nothing else.
- **Output:** one file, `oecm.json`: compact JSON, with the members of every object in the order
  of their code points, and a line break at its end.

## Coverage matrix

| OECM                                                                | Model                                                                                                    |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A file                                                              | The normalized form of the model, or what a query keeps of it.                                           |
| `oecm`                                                              | The version of the model, which a query always keeps.                                                    |
| A collection, such as `systems` or `components`                     | The entities of the collection in all models, by qualified identifier, such as `billing/invoices`.       |
| A reference                                                         | The qualified identifier of the entity it refers to, such as `shop` for an entity of the root namespace. |
| `nestedModels`: `name`, `namespace`                                 | What the nested models say about themselves.                                                             |
| `formats`                                                           | The format blocks of all models, merged.                                                                 |
| `name`, `title`, `revision` and the other members of the root model | The members of the root model, as they are, except `$schema`, `namespace` and `models`.                  |
| Extensions, such as `x-example-review`                              | The extensions of the root model and of its entities, as they are.                                       |

## Query

A query is a selection set in the style of GraphQL: names of members in braces, each followed by
a selection set of its own, which keeps only those members of it, or by none, which keeps all of
it.

```graphql
{
  systems {
    name
    owner
  }
  components {
    name
    system
  }
  tables {
    name
    columns {
      name
      type
    }
  }
  nestedModels
}
```

- **Root:** the members of the root are collections, members of the normalized form, such as
  `name`, `formats` and `nestedModels`, and extensions. A name that the version of the model does
  not have is an error; one that the model does not use is left out of the file.
- **Collections:** the selection set of a collection applies to each of its entities, which are
  all kept, by identifier.
- **Lists:** the selection set of a list applies to each of its items; that of a value that is not
  an object or a list keeps it as it is.
- **Syntax:** names are separated by spaces, line breaks or commas, and `#` starts a comment up to
  the end of the line. A name that is not made of letters, digits, `_`, `$`, `.` and `-`, or starts
  with a digit, is written in double quotes, as a JSON string. A name cannot be selected twice in
  one selection set. Arguments, aliases, fragments and variables of GraphQL are not part of it.

The command line takes the query with `--query`, as text that starts with `{` or as a file that
holds it:

```sh
oecm export oecm.yaml --format oecm --query '{ systems { name owner } }' -o out
```

## Export

- **References:** a reference to an entity that the query leaves out stays as it is, so that a
  tool can tell that the entity exists.
- **Determinism:** the same model and query give the same bytes.

## Diagnostics

The exporter reports nothing: it writes the model as it is. A query with errors is refused before
the export, with where each error is.
