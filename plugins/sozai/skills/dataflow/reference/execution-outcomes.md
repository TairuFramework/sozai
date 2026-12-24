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
| It is aborted with another reason                              | A failure with an `AbortInterruption` that has the reason as its `cause`                                 |
| `cleanup` throws                                               | The execution rejects with that error, unless the step already threw. Then the error of the step is kept |

- `E` defaults to `never`: a step that declares no failure can only be interrupted.
- The value type of a chain is the union of the values of its steps, because a callback may return `null`. Use `map` or `andThen` to change the value.
- `cleanup` runs once, when its own step settles. On an abort that is at once. A step that never started has no cleanup to run.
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
- `timeout: 0` interrupts before the step starts. `undefined` means no timeout.
- A step added after the deadline of the chain does not start. A later step cannot recover from a chain timeout: use `recover` on the last execution.
- Aborting one of two next steps also aborts the execution before them, if it still runs. The other step is then interrupted too.
- `abort` after the end does nothing.
- `isAborted`, `isTimedOut` and the other flags describe the signal, not the result. If the `signal` of the constructor aborts after the end, `isAborted` becomes `true` and the result stays.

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

### State changed before an `await`

An `Execution` still rejects for an unexpected error, so code that only checks `result.ok` skips everything after the `await`.
Restore state that you changed before the `await` with `try`/`finally`, or with a `catch` that throws again.
The `sozai:primitives` skill, `reference/result-async.md`, has an example.
