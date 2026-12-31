---

name: discover
description: Use when exploring sozai capabilities - progressive discovery of this repo's domain skills.
---

# Sozai capability discovery

Sozai (素材 - "raw material") is the core-utilities layer of the stack: stable,
environment-agnostic packages that everything else depends on downward. One exception,
`@sozai/lock`, is filesystem-based. 26 packages across 5 domains.

## By domain

- **Dataflow** - streaming, async, events, generators, stateful flow. Web Streams creation and
  transformation, deferred promises and disposers, typed event emitters, typed state machines,
  timers with one owner, async-generator workflows, persistent JSON flow graphs, emitter and stream adapters, lazy cancellable execution with typed retries. → `/sozai:dataflow`
- **Validation** - JSON Schema with compile-time type generation (`FromSchema`), message encoding
  and decoding, canonical JSON and hardened parsing, plus CEL expressions over JSON values. → `/sozai:validation`
- **Runtime** - environment-agnostic `fetch` and randomness via `createRuntime`, the Expo /
  React Native binding, policy-checked outbound HTTP, and a filesystem-based cross-process mutex. → `/sozai:runtime`
- **Observability** - LogTape-based namespaced loggers, and OpenTelemetry tracing with W3C
  context propagation and baggage. → `/sozai:observability`
- **Primitives** - coded errors, `Option`, `Result`, and `AsyncResult` for explicit success and failure, plus
  JSON-patch diff and apply, byte-array helpers, unsigned varints and hybrid logical clocks.
  → `/sozai:primitives`

## By use case

- **Moving framed data over a transport** - `@sozai/stream` for JSON Lines framing, `@sozai/codec`
  for the payload. `@sozai/bytes` provides byte-array helpers and unsigned varints.
  `/sozai:dataflow` + `/sozai:validation` + `/sozai:primitives`.
- **Checking thrown errors** - `@sozai/error` provides `hasCategory` across namespaces.
  A registry limits `hasCategory` and exact reason checks with `is` to its namespace.
  Peers can see the message and data of public errors.
- **Declaring expected failures in the type** - `Result` and `AsyncResult` from `@sozai/result`.
  `@sozai/execution` adds retries, timeouts and cancellation. `/sozai:primitives` + `/sozai:dataflow`.
- **Instrumenting a request path** - `@sozai/otel` for the span, `@sozai/log` for the record,
  the bridge to correlate them. `/sozai:observability`.
- **Writing library code portable across Node, browsers, and workers** - `@sozai/runtime`'s
  `createRuntime` for `fetch` and randomness. `/sozai:runtime`.
- **Targeting Expo or React Native specifically** - `@sozai/runtime-expo`'s `polyfill()` for the
  `crypto` shim, layered on `@sozai/runtime`'s `Runtime` shape. `/sozai:runtime`.
- **Serialising work across processes** - `@sozai/lock`, semantics file first. `/sozai:runtime`.
- **Evaluating an expression over JSON values** - `@sozai/expression`, see its README. Run untrusted
  expressions in a child process that you can stop. A worker thread's memory limit does not protect the process from a single large allocation.
- **Signing or content-addressing a payload** - `@sozai/json` for byte-identical serialisation,
  `@sozai/codec` for the base64url envelope. `/sozai:validation`.

## Packages

**Dataflow** - `@sozai/stream`, `@sozai/async`, `@sozai/event`, `@sozai/state`, `@sozai/scheduler`, `@sozai/flow`,
`@sozai/flow-graph`, `@sozai/generator`, `@sozai/execution`. `flow-graph` executes JSON node kinds directly and does not
depend on `flow`.

**Validation** - `@sozai/schema`, `@sozai/codec`, `@sozai/json`, `@sozai/expression`

**Runtime** - `@sozai/runtime`, `@sozai/runtime-expo`, `@sozai/http-client`,
`@sozai/http-server`, `@sozai/http-util`, `@sozai/lock`

**Observability** - `@sozai/log`, `@sozai/otel`

**Primitives** - `@sozai/bytes`, `@sozai/hlc`, `@sozai/error`, `@sozai/result`, `@sozai/patch`

## Conventions

This repo follows the shared stack conventions - see the `kigu:conventions` skill. Packages here
ossify: consumers depend on published `^` ranges, never `workspace:`, and versions move
per-package via changesets.

Sozai is the bottom of the stack and depends on no sibling repo. Consumers live upstream. The
`kigu:stack-map` skill navigates there.
