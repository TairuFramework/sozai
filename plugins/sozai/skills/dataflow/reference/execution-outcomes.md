# @sozai/execution — outcomes

Sibling references: `reference/execution.md` (exports and example), `reference/execution-retry.md` (retry).

How an `Execution` ends, how to stop it, and when to use one.

## Results and errors

| Event                                                          | Outcome                                                                                                  |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A step returns `Result.error(e)`                               | A failure with `e`. `E` must declare it                                                                  |
| A step, or the callback of `next`, `ifOK` or `ifError`, throws | The execution rejects with that error. Later steps do not run                                            |
| A step returns something other than a `Result`                 | Does not compile. From untyped code, the execution rejects with a `TypeError`                            |
| It is aborted with an `Interruption`                           | A failure with that interruption                                                                         |
| It is aborted with another reason, also `null`                 | A failure with an `AbortInterruption` that has the reason as its `cause`                                 |
| `cleanup` throws                                               | The execution rejects with that error, unless the step already threw. Then the error of the step is kept |

- `E` defaults to `never`: a step that declares no failure can only be interrupted.
- A callback that cannot return `null` replaces what it handles, also in the type: `ifOK` the value, `ifError` the failures, `next` both. If it may return `null`, the earlier value and failures stay in the type.
- `cleanup` runs once, when its own step settles. On an abort that is at once. A step that never started has no cleanup to run.
- On an abort or a timeout, the signal of the step is aborted before `cleanup` runs. With a retry, a nested execution that got the signal has also run its own `cleanup` by then. Without a retry, it can come after.
- An error that a step throws synchronously is kept if an abort comes right after it.
- `cleanup` and `onRetry` are synchronous. An async function compiles, but nothing awaits it.
- The constructor also accepts a promise of a step. If that promise can reject, pass a step function that does the setup itself. A promise that rejects before the first `await` of the execution is an unhandled rejection of the caller.
- A result from another copy of `@sozai/result` is not recognised, and the execution rejects with a `TypeError`.

If a failure does not matter, say so and await it:

```typescript
import { Execution } from '@sozai/execution'
import { Result } from '@sozai/result'

const execution = new Execution<string, 'offline'>(() => Result.error('offline'))
await execution.recover(() => Result.ok(undefined)) // Result<string | undefined, never>
```

`recover` also handles an abort and a timeout.

## Timeouts and cancellation

- `signal` and `timeout` in the constructor options cover the whole chain. The timeout counts from the start of the first step.
- `signal` and `timeout` in a step object cover only that step, with all its attempts.
- A `timeout` of 0 or less interrupts before the step starts. `undefined` means no timeout. With `NaN`, the execution rejects with a `RangeError`.
- The deadline is also checked directly before a step or a new attempt starts.
- An execution that is interrupted before it starts does not start a lazy setup.
- A step added after the deadline of the chain does not start. A later step cannot recover from a chain timeout: use `recover` on the last execution.
- Aborting one of two next steps also aborts the execution before them, if it still runs. The other step then receives the interruption: an `ifOK` does not run, but an `ifError` or `next` can handle it and succeed.
- `abort` after the end does nothing.
- `isAborted`, `isTimedOut` and the other flags describe the signal, not the result. If the `signal` of the constructor aborts after the end, `isAborted` becomes `true` and the result stays.

In a function that returns a promise, return the value of an `ok` result first. Then `params.signal?.throwIfAborted()` rethrows the caller's own abort reason, not an `AbortInterruption` around it. Before that check, it would also throw away a success if the caller aborts just after it.

A nested execution is not cancelled with the outer one, unless you pass it the signal of the outer step:

```typescript
import { Execution } from '@sozai/execution'
import { Result } from '@sozai/result'

const inner = (signal?: AbortSignal) => new Execution(() => Result.ok(1), { signal })

new Execution(() => inner()) // `inner` runs on after an abort
new Execution((signal) => inner(signal)) // `inner` is aborted too
```

## When to use which

| Situation                                                                    | Use                                                                  |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| The caller should act on a failure                                           | `Result` or `AsyncResult`                                            |
| I/O that needs a retry, a timeout or cancellation, or that may not be needed | `Execution`                                                          |
| A retry that must survive a restart                                          | A stored next attempt time and `getBackoffDelay` from `@sozai/async` |
| More than two states, such as `idle`, `running` and `failed`                 | A plain union                                                        |
| Data sent over RPC, to a worker or to storage                                | A plain type described by the schema                                 |

Keep throwing, with `orThrow()` at the edge:

- for bugs and unexpected failures;
- out of a transaction callback, because a returned failure commits;
- to a caller that only sees thrown errors, such as `retry()` from `@sozai/async` or `withSpan` from `@sozai/otel`;
- from an RPC handler, which sends errors by throwing.

If you change state before you await an `Execution`, restore it when the execution rejects.
The `sozai:primitives` skill, `reference/result-async.md`, shows how.
