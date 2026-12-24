# @sozai/result — AsyncResult

Sibling references: `reference/result.md` (Result), `reference/result-option.md` (Option).

`AsyncResult<V, E>` is a `PromiseLike<Result<V, E>>` with the methods of `Result`, except `toOption`.
Await it to get the `Result`. It rejects only for unexpected errors.

### Exports

| Export                               | Kind   | Description                                                                                                          |
| ------------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------- |
| `AsyncResult.ok(value)`              | static | Create a success                                                                                                     |
| `AsyncResult.error(error)`           | static | Create a failure. Keeps the literal type of `error`                                                                  |
| `AsyncResult.attempt(fn, match)`     | static | Run a sync or async `fn`. `match` returns the failure for a thrown value, or `undefined` to reject with it unchanged |
| `new AsyncResult(promise, options?)` | class  | Wrap a `Promise<Result<V, E>>`. `options.lazy` keeps derived results lazy                                            |
| `.map(fn)`                           | method | Change the value. Whatever `fn` resolves to is the new value, even a `Result`                                        |
| `.andThen(fn)`                       | method | Continue with the `Result` that `fn` returns. Its failures join the type                                             |
| `.mapError(fn)`                      | method | Replace the failure                                                                                                  |
| `.recover(fn)`                       | method | Replace a failure with the `Result` that `fn` returns                                                                |
| `.or(fallback)`                      | method | A promise of the value, or of the fallback                                                                           |
| `.orThrow()`                         | method | A promise of the value. Rejects with the error. Compiles only if every failure is an `Error`                         |
| `.then(onfulfilled, onrejected)`     | method | Makes `await` work                                                                                                   |
| `AsyncResultOptions`                 | type   | `{ lazy?: boolean }`                                                                                                 |

The callbacks of `map`, `andThen`, `mapError` and `recover` may be async. A promise as the new value or failure is awaited, also in the type. An error that a callback throws rejects the result.

Check `value instanceof AsyncResult` to recognise one. It gives `AsyncResult<unknown, unknown>`.

### Example

```typescript
import { defineErrors, type RegistryError } from '@sozai/error'
import { AsyncResult, type Result } from '@sozai/result'

const StoreErrors = defineErrors('ST', { GONE: 'notFound', STALE: 'conflict' })
type StoreError = RegistryError<typeof StoreErrors, 'GONE' | 'STALE'>
type Doc = { title: string }

function load(read: () => Promise<Doc>): AsyncResult<Doc, StoreError> {
  return AsyncResult.attempt(read, (cause) => StoreErrors.match(cause, 'GONE', 'STALE'))
}

async function getTitle(read: () => Promise<Doc>): Promise<string> {
  const title = await load(read).map((doc) => doc.title)
  if (title.ok) return title.value
  switch (title.error.reason) {
    case 'GONE':
      return 'Deleted'
    case 'STALE':
      return 'Changed since you opened it'
  }
}

// Wait for several results. Each one is a success or a failure.
async function loadAll(reads: Array<() => Promise<Doc>>): Promise<Array<Result<Doc, StoreError>>> {
  return await Promise.all(reads.map(load))
}
```

### Rules

- The rules of `reference/result.md` for `or`, for declared return types and for failure types also apply here.
- The `match` callback of `AsyncResult.attempt` must be synchronous, unlike the callbacks of `map`, `andThen`, `mapError` and `recover`. An async one does not compile. If its return type hides the promise, such as `void` or `unknown`, `attempt` throws a `TypeError` with the original error as its `cause`. In a generic wrapper, give it the return type `Synchronous<E> | undefined`, and do not pass type arguments to `attempt`.
- `AsyncResult.attempt` starts `fn` without waiting for an `await`. `fn` runs in a microtask, so not before the current code gives up control.
- With `lazy: true`, `map`, `andThen`, `mapError` and `recover` do nothing until someone awaits their result. `or` and `orThrow` return a promise, so they start the work. An `Execution` is lazy in this way.

### State changed before an `await`

An `AsyncResult` still rejects for an unexpected error.
Code that only checks `result.ok` then skips everything after the `await`.
If you change state before the `await`, restore it with `try`/`finally`, or with a `catch` that throws again:

```ts
import type { AsyncResult } from '@sozai/result'

type SyncFailure = 'offline' | 'refused'
type SyncState = { status: 'idle' | 'syncing' } | { status: 'failed'; failure: SyncFailure }

async function sync(
  push: () => AsyncResult<void, SyncFailure>,
  setState: (state: SyncState) => void,
): Promise<void> {
  setState({ status: 'syncing' })
  try {
    const result = await push()
    setState(result.ok ? { status: 'idle' } : { status: 'failed', failure: result.error })
  } catch (error) {
    setState({ status: 'idle' })
    throw error
  }
}
```

The `catch` must not turn the unexpected error into a declared failure.
