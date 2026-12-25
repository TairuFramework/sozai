---

name: dataflow
description: Use when working with Web Streams, async utilities, typed events, generators, state machines, stores, timers, or cancellable execution in sozai.
---

# Sozai dataflow

Streaming, async, events, generators, and stateful flow — Web Streams creation and
transformation, deferred promises and disposers, typed event emitters, typed state machines,
async-generator workflows, emitter and stream adapters, timers with one owner, and lazy, cancellable execution with typed
retries.

## Packages

- **@sozai/stream** — Web Streams creation, transformation, JSON Lines. → `reference/stream.md`
- **@sozai/async** — deferred promises, lazy evaluation, `Disposer`, interruptions. → `reference/async.md`
- **@sozai/event** — typed event emitter with stream bridging. → `reference/event.md`
- **@sozai/state** — typed state machine or reducer store with observable changes. → `reference/state.md`
- **@sozai/scheduler** — timers with one owner: delays, repeats, alarms, deadlines, scopes and a test clock. → `reference/scheduler.md`
- **@sozai/flow** — async-generator workflow runner. → `reference/flow.md`
- **@sozai/flow-graph** — independent JSON flow definitions with resumable state and retries. → `reference/flow-graph.md`
- **@sozai/generator** — emitter/stream → async generator adapters. → `reference/generator.md`
- **@sozai/execution** — lazy, cancellable async steps with declared failures, timeouts and typed retries. → `reference/execution.md`
  - Outcomes, timeouts, and when to use a `Result`, an `Execution` or a thrown error. → `reference/execution-outcomes.md`
  - Retry rules and `retryByCategory`. → `reference/execution-retry.md`

## Pick this when

- Building a data transformation pipeline on the Web Streams API, or encoding/decoding NDJSON →
  `@sozai/stream`
- Resolving a promise from outside its executor, running a one-time lazy async init, or wiring
  `await using` resource cleanup with structured cancellation/timeout → `@sozai/async`
- Doing type-safe pub/sub within a module, or bridging events to/from a `ReadableStream` →
  `@sozai/event`
- Holding state in a closure whose valid changes depend on its current status, or that changes through typed actions → `@sozai/state`
- Starting timers that must all stop when a module is disposed, or testing timed code without real waiting → `@sozai/scheduler`
- Running a multi-step workflow where each step can dispatch the next action, with typed
  state transitions → `@sozai/flow`
- Persisting an inspectable flow definition and resuming it in another process → `@sozai/flow-graph`
- Consuming an event channel or `ReadableStream` with `for await`, or driving an `AsyncIterator`
  to completion with a callback → `@sozai/generator`
- Running I/O that has declared failures and needs a retry, a timeout or cancellation, or that may
  not be needed at all → `@sozai/execution`

## Related

- `/sozai:primitives` — the steps of `@sozai/execution` return a `Result`.
- `/sozai:validation` — `@sozai/flow` builds on `@sozai/schema`.
- `/sozai:observability` — `@sozai/event` depends on `@sozai/log`.
