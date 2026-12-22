# Business module

The business module describes what an organisation does and who it is: its business **domains**,
and the **groups** and **people** that own things. Other modules refer to these entities, for
example through the `owner` member of [owned entities](../core.md#owned-entities).

Schema: [`modules/business.schema.json`](../../schemas/1.1/modules/business.schema.json).

| Collection | Entity type | Description                                               |
| ---------- | ----------- | --------------------------------------------------------- |
| `domains`  | `domain`    | Business areas, such as payments or customer accounts.    |
| `groups`   | `group`     | Units of the organisation: teams, departments and so on.  |
| `people`   | `person`    | People of the organisation, such as owners and engineers. |

## Domains

A domain is an area of the business, at any level: a business domain, a subdomain, a product area
or a bounded context. Domains form a hierarchy through `parent`.

Members: the [common members](../core.md#every-entity), the
[members of owned entities](../core.md#owned-entities) (`owner`, `lifecycle`), and:

| Member   | Type      | Description                                                                                                         |
| -------- | --------- | ------------------------------------------------------------------------------------------------------------------- |
| `kind`   | string    | What kind of domain it is, such as `business-domain`, `subdomain`, `product-area` or `bounded-context`. Open set.   |
| `parent` | reference | The domain this one is part of (`domain`). A step of a containment hierarchy: a domain cannot end up inside itself. |

## Groups

A group is a unit of the organisation: a team, a department, a business unit, or the organisation
itself. Groups form a hierarchy through `parent`.

Members: the [common members](../core.md#every-entity) and:

| Member    | Type          | Description                                                                                                      |
| --------- | ------------- | ---------------------------------------------------------------------------------------------------------------- |
| `kind`    | string        | What kind of group it is. Known values: `team`, `department`, `business-unit`, `organization`. Open set.         |
| `parent`  | reference     | The group this one is part of (`group`). A step of a containment hierarchy: a group cannot end up inside itself. |
| `email`   | email address | The group's email address.                                                                                       |
| `picture` | URI           | An image that represents the group.                                                                              |

## People

A person is someone in the organisation, such as the owner of a component or a member of a team.
Models SHOULD hold only the facts about people that the organisation publishes internally anyway.

Members: the [common members](../core.md#every-entity) and:

| Member     | Type               | Description                                 |
| ---------- | ------------------ | ------------------------------------------- |
| `email`    | email address      | The person's email address.                 |
| `picture`  | URI                | An image of the person.                     |
| `memberOf` | list of references | The groups the person belongs to (`group`). |

## Example

```yaml
oecm: '1.0'
groups:
  example-corp:
    name: Example Corp
    kind: organization
  platform:
    name: Platform
    kind: department
    parent: example-corp
  payments-team:
    name: Payments team
    kind: team
    parent: platform
    email: payments@example.com
people:
  ada:
    name: Ada Example
    email: ada@example.com
    memberOf: [payments-team]
domains:
  commerce:
    name: Commerce
    kind: business-domain
    owner: platform
  payments:
    name: Payments
    kind: subdomain
    parent: commerce
    owner: payments-team
    lifecycle: active
```

## Export

How each format represents these entities is given in the coverage matrix of the
[format](../formats/README.md).
