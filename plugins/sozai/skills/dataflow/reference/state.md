# @sozai/state

One typed state for a long-lived object, with observable changes: a state machine with transitions checked by the compiler, or a store changed by actions through a reducer. Full behaviour and limits: `packages/state/README.md`.

## Exports

| Export | Kind | Description |
| --- | --- | --- |
| `createMachine` | function | `createMachine<State, Edges>({ state, logger? })`. Both type arguments are required |
| `createStore` | function | `createStore({ state, reducer, logger? })`. `State` and `Action` are inferred from the reducer |
| `Machine` | type | `transition`, `getState`, `subscribe`, `events`, `readable` |
| `Store` | type | `dispatch`, `writable`, `getState`, `subscribe`, `events`, `readable` |
| `Reducer` | type | `(state, action) => state` |
| `StateSource` | type | The read-only part of a machine or store, for code that only observes |
| `StateChange` | type | `{ state, previous }`, the payload of the `change` event |
| `ActionChange` | type | `{ state, previous, action }`, the payload of the `change` event of a store |
| `AnyState`, `Dispatch`, `MachineParams`, `SharedTarget`, `StateIn`, `StoreParams`, `Transition` | type | Building blocks of the signatures above |

## When to use

- A closure keeps several `let` variables, and one status explains which combinations are valid.
- An update after an `await` must apply only if the status is still the expected one.
- A state without a status changes through a known set of actions. Use `createStore`.
- Other code observes the state through listeners, `useSyncExternalStore` or a stream.

## When not to use

- Variables that change independently of one status. Keep them as they are.
- Async transitions or locks. Do the work outside, then make a synchronous transition; run work one at a time with `createMutex` or `createKeyedQueue` from `@sozai/async`.
- Workflows that run step by step. Use `@sozai/flow`, or `@sozai/flow-graph` to persist them.

## Example

```typescript
import { createMachine } from '@sozai/state'

type LoadState =
  | { status: 'idle' }
  | { status: 'loading'; id: string }
  | { status: 'loaded'; id: string; text: string }

type LoadEdges = {
  idle: 'loading'
  loading: 'loaded' | 'idle'
  loaded: 'loading'
}

const machine = createMachine<LoadState, LoadEdges>({ state: { status: 'idle' } })

machine.transition(['idle', 'loaded'], () => ({ status: 'loading', id: 'a' }))

// Applies only if this load is still the current one; returns false otherwise
machine.transition('loading', (state) =>
  state.id === 'a' ? { status: 'loaded', id: 'a', text: 'Hello' } : undefined,
)
```
