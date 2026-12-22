# AI module

The AI module describes the context that AI coding tools take in: skills, rules, and the plugins
and marketplaces that distribute them, as the `AiResource` kind of the
[Backstage catalog](../formats/backstage.md) has them. Version 1.1 adds the module.

Schema: [`modules/ai.schema.json`](../../schemas/1.1/modules/ai.schema.json).

## AI resources

Collection `aiResources`, entity type `ai-resource`. Context that AI coding tools take in, such
as a skill, a rule, or a plugin or marketplace that distributes them.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities), and:

| Member          | Type               | Description                                                                                                                                                                                                                    |
| --------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kind`          | string             | What it is: `skill` (instructions and files that a tool loads for a task), `rule` (a constraint that tools follow), `plugin` (skills distributed together) or `marketplace` (a registry of plugins). Other values are allowed. |
| `system`        | reference          | The system it belongs to. (`system`)                                                                                                                                                                                           |
| `version`       | string             | Its version, such as 1.2.0.                                                                                                                                                                                                    |
| `source`        | code location      | Where its files live ([Code locations](source.md#code-locations)).                                                                                                                                                             |
| `disciplines`   | list of strings    | The fields of engineering it applies to, such as web or backend.                                                                                                                                                               |
| `agents`        | list of strings    | The AI coding tools it is made for.                                                                                                                                                                                            |
| `license`       | string             | The license of its content: an SPDX identifier, such as Apache-2.0, or a text.                                                                                                                                                 |
| `dependsOn`     | list of references | Other AI resources it needs. (`ai-resource`)                                                                                                                                                                                   |
| `categories`    | list of strings    | Skills: what they are about, such as testing.                                                                                                                                                                                  |
| `allowedTools`  | string             | Skills: the tools the skill may use without asking, separated by spaces, as the [Agent Skills](https://agentskills.io/specification) specification writes them, such as `Read Bash(git:*)`.                                    |
| `compatibility` | string             | Skills: what they need, such as a product, system packages or network access; at most 500 characters.                                                                                                                          |
| `category`      | string             | Rules: what the rule is about, such as security, architecture or style.                                                                                                                                                        |
| `rationale`     | Markdown           | Rules: why the rule exists.                                                                                                                                                                                                    |
| `skills`        | list of references | Plugins: the skills the plugin holds. (`ai-resource`)                                                                                                                                                                          |
| `plugins`       | list of references | Marketplaces: the plugins the marketplace offers. (`ai-resource`)                                                                                                                                                              |

The MCP servers that AI tools call are [interfaces](architecture.md#interfaces) with the
`protocol` `mcp`; the [endpoints](deployment.md#endpoints) of their deployments give the URL or
the command of each, and its `transport`.

## Example

```yaml
oecm: '1.1'
groups:
  ai-team: { name: AI team, kind: team }
systems:
  tooling: { name: AI tooling, owner: ai-team }
aiResources:
  review-skill:
    name: Code review
    kind: skill
    system: tooling
    agents: [claude-code]
    allowedTools: Read Bash(git:*)
    dependsOn: [style-rule]
  style-rule:
    kind: rule
    system: tooling
    category: style
    rationale: One style everywhere.
  review-plugin: { kind: plugin, system: tooling, skills: [review-skill] }
```

## Export

[Backstage](../formats/backstage.md) writes AI resources as `AiResource` entities, and
[ArchiMate](../formats/archimate.md) as artifacts.
