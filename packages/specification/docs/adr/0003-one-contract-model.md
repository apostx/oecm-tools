---
status: accepted
date: 2026-12-10
---

# One protocol-independent contract model

## Context

API and messaging contracts are written in OpenAPI, AsyncAPI, Protocol Buffers, GraphQL SDL, JSON
Schema and Avro. Two approaches were considered:

1. Keep each contract in its native format, unchanged, and point into it from the model.
2. Describe contracts in the model itself and generate the native formats from it.

The first keeps native documents byte for byte, but a contract written as OpenAPI could never be
exported as protobuf or GraphQL, and the model would not know its operations, messages and types
as data of its own. The second is what makes the model a single source.

## Decision

- Contracts are part of the model, in one **protocol-independent** form:
  - a **type system** that can express the data types of all supported formats (records, unions,
    enums, lists, maps, primitives with their constraints);
  - **operations** with input, output and errors;
  - **messages** and the **channels** they travel on.
- How a contract is carried by a protocol is described by **bindings**: HTTP (method, path,
  parameters, status codes, media types), gRPC, GraphQL, and messaging protocols such as Kafka,
  AMQP, MQTT and WebSocket.
- Native formats are **generated**: JSON Schema from types, OpenAPI from HTTP bindings, AsyncAPI
  from channels and messages, protobuf from gRPC bindings, GraphQL SDL from GraphQL bindings, Avro
  from types. Details that only one of them needs (such as protobuf field numbers) live in format
  blocks ([ADR 0002](0002-shared-concepts-and-format-blocks.md)).
- Prior art: TypeSpec and Smithy separate a protocol-independent API model from protocol traits in
  the same way.

## Consequences

- Good, because one contract can be exported to every format whose bindings it has, and the model
  knows each operation, message and type, so interactions can refer to them precisely.
- Bad, because this is the largest part of version 0.1: the type system is designed against all
  six formats at once, through their coverage matrices, and exporters follow one by one.
- Bad, because hand-written native documents have to be described in the model by whoever
  assembles it; the model does not keep them verbatim.
