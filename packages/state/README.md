# @sozai/state

Typed state for long-lived objects: one state value, transitions checked by the compiler, and one way to observe changes.

## Installation

```sh
pnpm add @sozai/state
```

## Usage

```ts
import { createMachine } from '@sozai/state'

type PushFailure = 'refused' | 'unavailable'
type PushResult = { ok: true } | { ok: false; error: PushFailure }

declare function push(signal: AbortSignal): Promise<PushResult>

type SyncState =
  | { status: 'idle' }
  | { status: 'syncing'; controller: AbortController }
  | { status: 'failed'; failure: PushFailure }
  | { status: 'closed' }

type SyncEdges = {
  idle: 'syncing' | 'closed'
  syncing: 'idle' | 'failed' | 'closed'
  failed: 'syncing' | 'closed'
  closed: never
}

const machine = createMachine<SyncState, SyncEdges>({ state: { status: 'idle' } })

async function sync(): Promise<void> {
  const controller = new AbortController()
  if (!machine.transition(['idle', 'failed'], () => ({ status: 'syncing', controller }))) return
  if (controller.signal.aborted) return

  const finish = (next: Exclude<SyncState, { status: 'syncing' }>): void => {
    machine.transition('syncing', (state) => (state.controller === controller ? next : undefined))
  }

  try {
    const result = await push(controller.signal)
    finish(result.ok ? { status: 'idle' } : { status: 'failed', failure: result.error })
  } catch (error) {
    if (controller.signal.aborted) return
    finish({ status: 'idle' })
    throw error
  }
}

function close(): void {
  const previous = machine.getState()
  if (!machine.transition(['idle', 'syncing', 'failed'], () => ({ status: 'closed' }))) return
  if (previous.status === 'syncing') previous.controller.abort()
}
```

`SyncEdges` maps every status to the statuses that may follow it. `never` marks a final status.

Always write both type arguments. If one is missing, TypeScript reports that the argument is "not assignable to parameter of type 'never'".

## Rules

- **Do side effects after the transition, not in `next`.** `getState` followed by `transition` is safe because nothing else can run between them.
- **Check that the run is still current before starting work.** Listeners run inside `transition`, so one of them may already have closed the object.
- **Status alone does not identify a run.** Keep a controller or request ID in the state and compare it after an `await`.
- **Give a failed status a typed failure**, never `unknown`. An underlying error may be kept next to it as a `cause` for logs, but nothing should inspect it.
- **Handle both outcomes of an operation, and unexpected errors too.** Without the `catch` above, the machine would stay in `syncing` for good.

Async work and locks stay outside the machine. Use `createMutex` or `createKeyedQueue` from `@sozai/async` to run work one at a time.

## API

`createMachine<State, Edges>({ state, logger? })` returns a machine with:

| Member | Description |
| --- | --- |
| `transition(from, next)` | Calls `next` with the current state if its status is `from`, or one of them. Returns `true` only if the state changed |
| `getState()` | The current state, readonly at the top level |
| `subscribe(listener)` | Calls `listener` after each change and returns an unsubscribe function. Works with React's `useSyncExternalStore` |
| `events` | Emits `change` with `{ state, previous }` |
| `readable({ signal? })` | A `ReadableStream` of the latest state |

With several source statuses, `next` may only return a status that all of them can move to.

A machine can be passed as a read-only `StateSource<State>`.

## Behaviour

| Case | Behaviour |
| --- | --- |
| `next` returns `undefined` or the same state object | No change, no event |
| The current status is not in `from` | Returns `false` and logs the current status and `from` at debug level |
| `next` throws | State unchanged, the error reaches the caller |
| `transition` called inside `next` | Throws |
| Change made inside a listener | Applied at once. Its event waits until every listener has received the current one, so all listeners see changes in order |
| Listener added or removed during an event | Counts from the next event delivered |
| Same function subscribed twice | Two independent subscriptions |
| Listener throws or rejects | Other listeners still run. The failure is logged at error level once all listeners of that event have settled |
| `readable()` | The first read gives the state when the stream serves it, so a change made right after calling `read()` may already be included. Each later read waits for a change since the previous read and gives the latest state. Intermediate states are skipped |
| `readable()` cancelled or aborted | The stream closes and a pending read ends |

To receive every change instead of the latest state, use `events.readable('change')`, which buffers without limit.

## Limits

- Edges are checked by the compiler only, not at run time.
- States are neither frozen nor copied. Changes to nested objects are not observed.
- With several source statuses, `next` can return `state` unchanged only if each status may move to the others. Return `undefined` instead. To update data and keep the status, use one call per status.
- A helper that is generic over the source status does not compile. Type its parameter as a union instead, such as `(from: 'idle' | 'failed')`.
- Do not hand a `readable()` stream from one reader to another while a read is pending: the new reader may first get one outdated state. Cancel the stream and open a new one.
- TypeScript does not report an extra property in an object returned from `next`, or a missing case in a `switch` on `status` in a function that returns `void`.
