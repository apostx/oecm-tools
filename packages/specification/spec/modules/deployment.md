# Deployment module

The deployment module describes where systems run: environments, the infrastructure resources in
them, and the deployments of systems and components onto those resources, with the versions that
run.

Schema: [`modules/deployment.schema.json`](../../schemas/1.1/modules/deployment.schema.json).

## Environments

Collection `environments`, entity type `environment`. A deployment environment, such as production or staging.

Members: the [common members](../core.md#every-entity), and:

| Member | Type   | Description                                                                                                 |
| ------ | ------ | ----------------------------------------------------------------------------------------------------------- |
| `kind` | string | What kind of environment it is, such as production, staging, test or development. Other values are allowed. |

## Resources

Collection `resources`, entity type `resource`. An infrastructure resource: a cluster, a namespace, a virtual machine, a managed database, a bucket, a load balancer, a network.

Members: the [common members](../core.md#every-entity), the [members of owned entities](../core.md#owned-entities), and:

| Member                | Type                                            | Description                                                                                                                                                       |
| --------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`                | string                                          | What kind of resource it is, such as kubernetes-cluster, namespace, virtual-machine, database-server, bucket, load-balancer or network. Other values are allowed. |
| `environment`         | reference                                       | The environment the resource is in. Nested resources name their parent instead. (`environment`) Containment.                                                      |
| `parent`              | reference                                       | The resource this one is part of or runs in. (`resource`) Containment.                                                                                            |
| `system`              | reference                                       | The system the resource belongs to, when it serves one system. (`system`)                                                                                         |
| `technologies`        | list of [technologies](../core.md#technologies) | What the element is built with or runs on, such as languages, frameworks and products.                                                                            |
| `provider`            | string                                          | Who operates the resource, such as `aws`, `azure`, `gcp` or `on-premise`. Other values are allowed.                                                               |
| `infrastructureNames` | list of strings                                 | Names that infrastructure uses for the resource, such as account numbers or resource names.                                                                       |
| `instances`           | integer                                         | How many identical instances of the resource there are.                                                                                                           |

A resource names its `environment`, or, when it is part of or runs in another resource, its
`parent`: it is then in the environment of its parent. A resource that names both is in its parent
and in the environment it names, such as a namespace for staging in a cluster that serves several
environments.

## Deployments

Collection `deployments`, entity type `deployment`. A system or component deployed to an environment, on resources.

Members: the [common members](../core.md#every-entity), the [members of owned entities](../core.md#owned-entities), and:

| Member         | Type                 | Description                                                                              |
| -------------- | -------------------- | ---------------------------------------------------------------------------------------- |
| `component`    | reference            | The component that is deployed. (`component`)                                            |
| `system`       | reference            | The system that is deployed, when it is deployed as a whole. (`system`)                  |
| `environment`  | reference            | The environment. Tools derive it from the resources when it is left out. (`environment`) |
| `resources`    | list of references   | The resources the deployment runs on. (`resource`)                                       |
| `version`      | string               | The version that runs, such as a release number or a commit.                             |
| `instances`    | integer              | How many instances run, on each resource.                                                |
| `endpoints`    | list of endpoints    | Where the deployment can be reached.                                                     |
| `healthChecks` | list of healthChecks | How the health of the deployment is checked.                                             |

A deployment names exactly one of `component` and `system`. When `environment` is left out, it is
the environment of the resources; a deployment SHOULD NOT name resources of other environments
than its own.

### Endpoints

| Member      | Type      | Description                                                                                                                                                                  |
| ----------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`       | URI       | The URL, such as https://api.example.com/orders.                                                                                                                             |
| `command`   | string    | From version 1.1 on, instead of a URL: the command line that starts a local server and talks to it over its standard input and output, such as `npx -y @example/mcp-server`. |
| `interface` | reference | The interface reached at this address. (`interface`)                                                                                                                         |
| `transport` | string    | From version 1.1 on: how clients talk to the server here, such as streamable-http, sse or stdio for MCP servers. Other values are allowed.                                   |
| `variables` | map       | The variables of a URL template, by name.                                                                                                                                    |

An endpoint has a `url` or a `command`, not both (`missing-member`, `invalid-value`).

With `variables`, the URL is a template (RFC 6570) whose names in braces are the variables, such as
`https://{region}.api.example.com`: one address for each value. Each name in braces is a variable,
and each variable is in braces in the URL (`unknown-name`); an endpoint without a URL has none. A variable has a `default` (REQUIRED),
the value used when no other is chosen, `enum`, the values it may take, and a `description`.

### Health checks

| Member     | Type    | Description                             |
| ---------- | ------- | --------------------------------------- |
| `name`     | string  | REQUIRED.                               |
| `url`      | URI     | REQUIRED. The URL that is checked.      |
| `interval` | integer | Seconds between checks.                 |
| `timeout`  | integer | Milliseconds after which a check fails. |

## Example

```yaml
oecm: '1.0'
environments:
  production: { name: Production, kind: production }
resources:
  prod-cluster:
    name: Production cluster
    kind: kubernetes-cluster
    environment: production
    technologies: [Kubernetes]
  orders-namespace: { name: orders, kind: namespace, parent: prod-cluster }
deployments:
  orders-api-production:
    component: orders-api
    environment: production
    resources: [orders-namespace]
    version: 1.4.2
    instances: 3
    endpoints:
      - { url: https://api.example.com/orders, interface: orders-http }
    healthChecks:
      - { name: Liveness, url: https://api.example.com/orders/health, interval: 60, timeout: 1000 }
```
