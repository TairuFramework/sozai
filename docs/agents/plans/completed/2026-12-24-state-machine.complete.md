# state -- typed state machines for closure-held state

**Status:** complete (`createMachine`; `createStore` follows separately)
**Date:** 2026-12-24
**Packages:** `@sozai/state` (new, 0.1.0), `@sozai/event` (patch)
**Follow-on:** [createStore](../next/2026-12-24-state-store.md)

## Why

Long-lived objects across the stack keep their state in several `let` variables inside a closure.
TypeScript cannot say which combinations are valid or which change may follow which. A single union
variable rules out invalid combinations, but not invalid transitions, and its narrowed type stays
in force after an `await` although another call may have replaced the state.

## What was built

`createMachine<State, Edges>` holds one typed state. `transition(from, next)` applies only if the
current status is in `from`. Changes are observed through `subscribe`, `events` or `readable()`.
An internal holder owns the state and event delivery, so that `createStore` can share it.

`readable()` in `@sozai/event` no longer enqueues or filters events once its signal is aborted
during delivery.

## Key design decisions

**Edges are checked by the compiler only.** With several source statuses, a target must be allowed
from every one of them. Both type arguments are required, because leaving them out would allow
every transition. `Machine` and `Transition` are separately invariant in `State` and `Edges`, so
neither a machine, a copy of it nor its `transition` function can be assigned to a type with looser
rules.

**Transitions are synchronous.** Async work stays outside, and a transition follows it. Locks and
queues remain in `@sozai/async`. Effects run after a transition; changing state inside `next`
throws.

**A failed status carries typed failure data.** The package cannot make callers check a result:
handling only the successful outcome still compiles.

**A refused transition returns `false` and is logged at debug level**, without the state's data,
which may hold secrets.

**Listeners see changes in order.** A change made by a listener applies at once, but its event
waits until the current one has reached every listener. Listener failures are logged at error level
through `emit()`, because `fire()` logs a warning, which the default configuration drops.

**`readable()` gives the latest state, not every change**, so a slow reader accumulates nothing.
Handing one stream from reader to reader during a pending read can give one outdated state. Web
Streams do not tell the source that a read was abandoned, so this is documented, not fixed.

## Alternatives rejected

- Adding it to `@sozai/event`: every event user would get state concepts.
- Extending `@sozai/flow`: it runs workflows step by step, rejects concurrent steps and ends on a
  handler error.
- `@xstate/store`: it has no typed edges for closure state and would add a third-party dependency
  at the bottom of the stack.
- Transition tables and async transitions: a `switch` and the existing async primitives are enough.

## Release

`@sozai/state` goes out in the same Sozai release as the typed results work. Before that, a real
closure in a consumer should be ported through local stack links, so that a flaw in the API is
fixed before 0.1.0 is public.
