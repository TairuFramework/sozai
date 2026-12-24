# state -- typed stores changed by actions

**Status:** complete
**Date:** 2026-12-24
**Packages:** `@sozai/state` (compatible addition)
**Follows:** [createMachine](2026-12-24-state-machine.complete.md)

## Why

`createMachine` needs a state with a `status`. Other long-lived state has no status, but changes
through a known set of actions, as in React's `useReducer`. `createStore` covers it with the same
way to observe changes.

## What was built

`createStore({ state, reducer, logger? })` returns a store with `dispatch(action)` and
`writable()`, next to the `getState`, `subscribe`, `events` and `readable` of a machine. Its
`change` event also carries the action. Both primitives share the internal state holder, so
ordered delivery, error logging and the ban on changes during a computation are the same.

## Key design decisions

**`State` is inferred from the reducer only.** An initial value such as `{ open: [], active: null }`
would otherwise infer `never[]` and `null`, and ordinary reducers would not compile. The reducer's
state parameter is typed `State | Readonly<State>`, because inference through `Readonly<State>`
alone loses `null` and breaks primitive states.

**`Store` is invariant in `State` and `Action`.** A store, a copy of it or its `dispatch` function
cannot gain actions. A store or a copy cannot lose actions either, because its events may still
carry them. `Dispatch` needs no variance annotation for this.

**The action in a `change` event is readonly at the top level**, like the states, because every
listener receives the same object.

**`writable()` does not wait for listeners.** Each call gives a new stream. If the reducer throws,
only that stream fails.

## Known limits

- TypeScript does not check the chunk type of a `WritableStream` strictly, so a stream with other
  actions can be piped to `writable()`.
- A state cannot be a function itself, because `Readonly` drops its call signature.

There are no transition tables and no React hook: `useSyncExternalStore` works with `subscribe` and
`getState`.
