# Moving a model from 1.0 to 1.1

A plan for a model of 1.0 that is complete and in use. The rules behind it are in
[Compatibility](../spec/compatibility.md); a workspace of
[oecm-builder-mcp](https://github.com/apostx/oecm-builder-mcp) has steps of its own, in its
[migration plan](https://github.com/apostx/oecm-builder-mcp/blob/main/MIGRATION.md).

## In short

- **Nothing has to be analysed again.** Version 1.1 only adds. A model of 1.0 is also a model of
  1.1, with the same meaning, and every export of it stays the same.
- **The migration changes one line**, the version, in the root model and in each nested model that
  states one. `oecm migrate` does it.
- **What takes work is optional**: looking for the facts that 1.0 had no place for. The
  [table below](#what-to-look-for) limits that to a few questions.
- **The readers decide when.** A tool that implements only 1.0 refuses a model that states 1.1
  (`unsupported-version`), even if the model uses nothing new.

## When to move

| Situation                                                      | What to do                                                                                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| The model needs nothing that 1.1 adds                          | Stay on 1.0. Tools for 1.1 read it as it is.                                                                                         |
| A tool that reads the model implements only 1.0                | Stay on 1.0 until that tool reads 1.1.                                                                                               |
| 1.1 is not released yet ([changelog](../CHANGELOG.md))         | Try the move on a copy. The schemas of 1.1 can still change until the release; if you move before it, pin the commit of the tooling. |
| 1.1 is released, every reader takes it, and the model needs it | Move, with the steps below.                                                                                                          |

Teams move together: a nested model that states a version states that of the root model. A nested
model without a version follows the root.

## Steps

1. **List the readers.** Every viewer, pipeline and script that reads the model itself, rather than
   an export of it, has to take 1.1. Files in other formats, such as OpenAPI or Backstage, do not
   show the version, so their readers are not affected.
2. **Keep a baseline.** Commit the model, then write its normalized form:

   ```sh
   oecm validate oecm.yaml
   oecm resolve oecm.yaml --format yaml -o before.yaml
   ```

3. **Migrate**, in place. Comments and layout stay:

   ```sh
   oecm migrate oecm.yaml
   ```

   Remote documents are not changed: each that states a version is reported (`migrate-remote`).
   Migrate it where it is kept, then lock it again.

4. **Compare.** The version is the only line that may differ:

   ```sh
   oecm validate oecm.yaml
   oecm resolve oecm.yaml --format yaml -o after.yaml
   diff before.yaml after.yaml
   ```

5. **Commit the migration on its own**, before anything new is added. Until the model uses a member
   of 1.1, reverting this commit is the way back.
6. **Add what 1.1 has a place for**, one area at a time, from the table below. Leave out the areas
   that do not concern you: an absent member says that the model does not state it, which is no error.

## What to look for

Each row is a question to the systems that the model describes, not a duty. The second column says
where a model of 1.0 may hold the answer already; move it from there rather than keep it twice.

| Question                                                                     | In a model of 1.0, perhaps in                   | In 1.1                                                                                                  |
| ---------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Do repositories hold skills, rules or plugins for AI coding tools?           | `documents`, or a component made for them       | [`aiResources`](../spec/modules/ai.md)                                                                  |
| Do systems offer MCP servers?                                                | An interface with a protocol of your own naming | The `protocol` `mcp` of an [interface](../spec/modules/architecture.md#interfaces)                      |
| Is a server started by a command, instead of having a URL?                   | The `description` of its deployment             | `command` and `transport` of an [endpoint](../spec/modules/deployment.md#endpoints)                     |
| Are terms, topics or glossaries named in several languages?                  | `aliases`, or a glossary for each language      | [`translations`](../spec/modules/glossary.md)                                                           |
| Do terms have remarks that are neither definition, usage nor history?        | `description`                                   | [`notes`](../spec/modules/glossary.md)                                                                  |
| Do the members of a topic have an order, such as the stages of a process?    | Numbers in the names                            | [`memberOrder`](../spec/modules/glossary.md) of the topic                                               |
| Are there diagrams of a data store worth keeping, with groups and notes?     | Images or DBML files next to the model          | [Data views](../spec/modules/views.md#data-views)                                                       |
| Do relations between tables, or lineage steps, need marks such as `nightly`? | `description`                                   | `tags` of [relations and lineage steps](../spec/modules/data.md)                                        |
| Does the Backstage catalog read further catalog files?                       | A file kept by hand                             | `locations` of the model's [`backstage` block](../spec/formats/backstage.md)                            |
| Is the architecture shown in dbdiagram, with icons?                          | Nothing                                         | The [`dbml` block](../spec/formats/dbml.md#format-block) of actors, systems, components and data stores |
| Do glossary labels have IRIs or notes of their own in SKOS?                  | Nothing                                         | `labels` of the [`skos` block](../spec/formats/skos.md)                                                 |

A member that you kept under a name of your own, such as `x-translations`
([Extensions](../spec/core.md#extensions)), stays valid. Move its data where 1.1 has a member for it,
so that exports write it.

## The way back

Before the model uses anything of 1.1, change the version back to `'1.0'`. After that, a tool for
1.0 reports what it does not know: remove those members, or go back to the commit of the migration.
