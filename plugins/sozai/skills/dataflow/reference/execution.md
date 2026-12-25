# @sozai/execution

Sibling references: `reference/execution-outcomes.md` (results, timeouts and when to use it), `reference/execution-retry.md` (retry).

Lazy, cancellable async steps with declared failures, timeouts and typed retries. `Execution<V, E>` extends `AsyncResult<V, E | Interruption>` and implements `AbortController`, `AsyncDisposable`, and `AsyncIterable`.

An `Execution` is a step or a chain of steps:

- It does nothing until someone awaits it or calls `.execute()`.
- It runs once and shares its result, however often it is awaited.
- It can be cancelled and given a timeout.

## Exports

| Export                                                      | Kind     | Description                                                                           |
| ----------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| `Execution`                                                 | class    | `new Execution(executable, options?)`. The options cover the whole chain              |
| `ExecutionOptions`                                          | type     | `{ runtime?, signal?, timeout? }`                                                     |
| `Executable`                                                | type     | An `ExecuteFn`, an `ExecuteContext`, or a promise of one                              |
| `ExecuteFn`                                                 | type     | `(signal: AbortSignal) => Result<V, E \| Interruption>`, or a promise of that result  |
| `ExecuteContext`                                            | type     | A step object: `{ execute, cleanup?, signal?, timeout?, retry? }`                     |
| `NextFn`                                                    | type     | `(result: Result<V, E \| Interruption>) => Executable<OutV, OutE> \| null`            |
| `ExecutionRetry`                                            | type     | `{ policy, retryable, onRetry? }`                                                     |
| `retryByCategory`                                           | function | Build a `retryable` from one decision per error category                              |
| `getRetryExhaustion`                                        | function | The `RetryExhaustedError` of a retry that ran out, or `undefined`                     |
| `CategoryDecisions`, `CategoryDecision`, `DecisionByOrigin` | type     | The argument of `retryByCategory` and its parts                                       |

The package also exports the types that its signatures use, such as `Result`, `Interruption` and `RetryPolicy`.
Import the classes themselves from `@sozai/result` and `@sozai/async`, for example for `instanceof Interruption`.

`runtime` is a `Runtime` from `@sozai/runtime`. Its `monotonicNow` measures the `timeout` of the chain and of each step, and the total time of a retry. A retry reads the clock between attempts. While an attempt runs, the attempt timeout and the rest of the total time are plain timers. The default uses `performance.now()`, so a host without it must pass its own. A nested execution uses its own runtime.

## Methods and properties on `Execution<V, E>`

| Member                                  | Kind     | Description                                                                                    |
| --------------------------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `next(fn)`                              | method   | Add a step. `fn` gets the current result and returns the step, or `null` to keep the result    |
| `ifOK(fn)`                              | method   | Add a step that runs only after a success. `null` as in `next`                                 |
| `ifError(fn)`                           | method   | Add a step that runs only after a failure or an interruption. `null` as in `next`              |
| `execute()`                             | method   | Start it and return `Promise<Result<V, E \| Interruption>>`                                    |
| `for await (… of execution)`            | iterator | Yield the result of each step that ran, as `Result<unknown, unknown>`                          |
| `map`, `andThen`, `mapError`, `recover` | method   | As on `AsyncResult`. They stay lazy and return an `AsyncResult`, not an `Execution`            |
| `or(fallback)`                          | method   | Does not compile on an `Execution`, because it would hide an interruption. Use `recover` first |
| `orThrow()`                             | method   | Start it and return a promise of the value. Compiles only if every failure is an `Error`       |
| `abort(reason?)`                        | method   | Abort this execution and the ones before it in the chain. Only `undefined` means no reason     |
| `cancel(cause?)`                        | method   | Abort with a `CancelInterruption`                                                              |
| `signal`                                | getter   | The `AbortSignal` of this execution                                                            |
| `isAborted`                             | getter   | `true` if the signal is aborted                                                                |
| `isInterrupted`                         | getter   | `true` if it is aborted with any `Interruption`                                                |
| `isCanceled`                            | getter   | `true` if it is aborted with a `CancelInterruption`                                            |
| `isDisposed`                            | getter   | `true` if it is aborted with a `DisposeInterruption`                                           |
| `isTimedOut`                            | getter   | `true` if it is aborted with a `TimeoutInterruption`                                           |

## Example: load with a fallback

```typescript
import { Interruption } from '@sozai/async'
import { Execution } from '@sozai/execution'
import { AsyncResult, Result } from '@sozai/result'

type User = { id: number; name: string }
type LoadError = 'not-found' | 'unreachable'

const cache = new Map<number, User>()

function loadUser(id: number): Execution<User, LoadError> {
  const load = new Execution<User, LoadError>((signal) => {
    return AsyncResult.attempt(
      () => fetch(`/api/users/${id}`, { signal }),
      (cause) => (cause instanceof TypeError ? 'unreachable' : undefined),
    ).andThen(async (response): Promise<Result<User, LoadError>> => {
      if (response.status === 404) return Result.error('not-found')
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return Result.ok((await response.json()) as User)
    })
  })

  return load.ifError((error) => {
    const cached = cache.get(id)
    return error === 'unreachable' && cached ? () => Result.ok(cached) : null
  })
}

const result = await loadUser(42)
if (result.ok) {
  console.log(result.value.name)
} else if (result.error instanceof Interruption) {
  console.log('stopped by', result.error.name)
} else {
  console.log('failed with', result.error) // 'not-found' or 'unreachable'
}
```

## Three traps

- An `Execution` that nobody awaits never runs. Do not return one from a function whose callers may ignore the result, such as a fire-and-forget write. `void execution.recover(…)` does not run it either.
- An `async` function that returns an `Execution` runs it, because the function awaits it. To keep it lazy, return it from a plain function.
- An abort or a timeout ends the wait at once, even if the step ignores its signal and still runs. Do not use an `Execution` where the caller must wait for the work to end, or must learn whether it was sent.

An `Execution` adds 1 to 2 µs. That does not matter next to I/O, but do not use one in a hot loop.

## Limits

- Do not subclass `Execution` in another package.
- The `sozai:primitives` skill, `reference/result.md`, lists the rules for every `Result`.
