# `createStore` in `@sozai/state`

Follows [createMachine](../completed/2026-12-24-state-machine.complete.md). It can ship as a compatible 0.1.x
release: a prototype compiled both primitives against the same `StateSource` and `StateChange`
types, and only the internal state holder needs a type parameter for the change.

## API

```ts
export type Reducer<State, Action> = (state: Readonly<State>, action: Action) => Readonly<State>

export type ActionChange<State, Action> = StateChange<State> & { readonly action: Action }

export type Store<in out State, in out Action> = {
  // getState, subscribe, events and readable, as in StateSource<State, ActionChange<State, Action>>
  dispatch(action: Action): boolean
  writable(): WritableStream<Action>
}

export function createStore<State, Action>(params: {
  state: State
  reducer: Reducer<State, Action>
  logger?: Logger
}): Store<State, Action>
```

- `State` may be any type; it needs no `status`.
- `dispatch` returns `true` if the state changed. Returning the same state is no change.
- `writable` dispatches each chunk it receives.
- Everything else behaves as in `createMachine`: ordered delivery, no changes inside the reducer,
  error logging and `readable()`.

## Points to cover

- Give `dispatch` its own type, invariant in `State` and `Action`, as `Transition` has. Otherwise a
  copy such as `{ ...store }` can be assigned to a store with more actions.
- Tests: the behaviour cases of `createMachine` through `dispatch`, actions piped through
  `writable`, and type tests for direct and copied stores.
- No transition tables and no React hook. `useSyncExternalStore` works with `subscribe` and
  `getState`.
