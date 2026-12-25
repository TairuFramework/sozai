# @sozai/execution

Lazy, cancellable async steps with declared failures, timeouts and typed retries.

## Installation

```sh
pnpm add @sozai/execution @sozai/result @sozai/async
```

To pass your own clock, also add the runtime:

```sh
pnpm add @sozai/runtime
```

## Usage

An `Execution<V, E>` is a step or a chain of steps.
It does nothing until someone awaits it. It runs once and shares its result, however often it is awaited.
Each step gets an `AbortSignal` and returns a `Result`.

```ts
import { Interruption } from '@sozai/async'
import { Execution } from '@sozai/execution'
import { AsyncResult, Result } from '@sozai/result'

type User = { id: number; name: string }
type LoadError = 'not-found' | 'unreachable'

function loadUser(id: number): Execution<User, LoadError> {
  return new Execution<User, LoadError>((signal) => {
    return AsyncResult.attempt(
      () => fetch(`/api/users/${id}`, { signal }),
      (cause) => (cause instanceof TypeError ? 'unreachable' : undefined),
    ).andThen(async (response): Promise<Result<User, LoadError>> => {
      if (response.status === 404) return Result.error('not-found')
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return Result.ok((await response.json()) as User)
    })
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

The result is a `Result<V, E | Interruption>`, because any execution can be aborted or time out.
An error that a step throws is unexpected: the execution rejects with it, and later steps do not run.

An `Execution` is an `AsyncResult`, so it also has `map`, `andThen`, `mapError`, `recover` and `orThrow`.
`orThrow` compiles only if every declared failure is an `Error`.
`or` does not compile on it, because it would hide an interruption.
If a failure does not matter, say so with `recover`, and await it:

```ts
import { Execution } from '@sozai/execution'
import { Result } from '@sozai/result'

const execution = new Execution<string, 'offline'>(() => Result.error('offline'))
await execution.recover(() => Result.ok(undefined)) // Result<string | undefined, never>
```

## Chains, timeouts and cancellation

```ts
import { Execution } from '@sozai/execution'
import { Result } from '@sozai/result'

const greeting = new Execution<string, 'offline'>(() => Result.error('offline'), { timeout: 5000 })
  // Runs only after a success
  .ifOK((name) => () => Result.ok(`Hello ${name}`))
  // Runs only after a failure or an interruption. `null` keeps the earlier result.
  .ifError((error) => (error === 'offline' ? () => Result.ok('Hello') : null))

const pending = greeting.execute()
greeting.cancel('the user left')
const cancelled = await pending // a failure with a CancelInterruption
```

`signal` and `timeout` in the second argument of the constructor cover the whole chain.
`signal` and `timeout` in a step object, `{ execute, signal, timeout }`, cover only that step.

The `timeout` of a chain or a step, and the total time of a retry, are measured with `monotonicNow` of a `Runtime` from `@sozai/runtime`.
A retry reads the clock between attempts. While an attempt runs, the attempt timeout and the rest of the total time are plain timers.
The default runtime uses `performance.now()`. A host without it must pass its own clock, one that a change of the system time does not affect:

```ts
import { Execution, type Executable } from '@sozai/execution'
import { createRuntime } from '@sozai/runtime'

function runOnHost(step: Executable<string>, monotonicNow: () => number): Execution<string> {
  return new Execution(step, { runtime: createRuntime({ monotonicNow }), timeout: 5000 })
}
```

A nested execution uses its own runtime. Pass it the same one if it needs the same clock.

A callback that cannot return `null` replaces what it handles, also in the type.
After `ifOK`, the value is only that of the new step. After `ifError`, the failures are only those of the new step.

A nested execution is not cancelled with the outer one, unless you pass it the signal of the outer step:

```ts
import { Execution } from '@sozai/execution'
import { Result } from '@sozai/result'

const inner = (signal?: AbortSignal) => new Execution(() => Result.ok(1), { signal })

new Execution(() => inner()) // `inner` runs on after an abort
new Execution((signal) => inner(signal)) // `inner` is aborted too
```

## Retry

A step object can carry a retry rule. `retryable` must decide about every declared failure and about a timed-out attempt.
TypeScript checks this only for failures that it can tell apart, such as coded errors or literals. Plain `Error` subclasses with the same shape are one type.

```ts
import { TimeoutInterruption } from '@sozai/async'
import { type ExecuteFn, Execution } from '@sozai/execution'

type Doc = { title: string }

function loadDoc(execute: ExecuteFn<Doc, 'busy' | 'denied'>): Execution<Doc, 'busy' | 'denied'> {
  return new Execution<Doc, 'busy' | 'denied'>({
    execute,
    retry: {
      policy: { maxAttempts: 4, attemptTimeoutMs: 5000, backoff: { initialMs: 250 } },
      retryable: (error) => {
        if (error instanceof TimeoutInterruption) return true
        switch (error) {
          case 'busy':
            return true
          case 'denied':
            return false
        }
      },
    },
  })
}
```

A timed-out attempt may have run. Return `false` for it if the operation is not safe to repeat.
Only the retry's own attempt timeout can be retried, not a `TimeoutInterruption` that the step throws or returns.
For coded errors, `retryByCategory` builds `retryable` from one decision per category.

If the attempts run out and the last one timed out, or the total time runs out, the failure is a `TimeoutInterruption`. `getRetryExhaustion` tells which one it was:

```ts
import { type Execution, getRetryExhaustion } from '@sozai/execution'

async function whyItEnded(execution: Execution<unknown, unknown>): Promise<string> {
  const result = await execution
  if (result.ok) return 'done'
  switch (getRetryExhaustion(result.error)?.reason) {
    case 'attempts':
      return 'the last attempt timed out'
    case 'total_timeout':
      return 'the total time ran out'
    default:
      return 'another failure or interruption'
  }
}
```

The total time uses a monotonic clock, so a change of the system time does not affect it.
The `RetryExhaustedError` has the last failure as its `cause`, with everything in the `cause` of that failure. Take care when you log it.

Do not retry a single step inside a transaction. Repeat the whole transaction, from outside its callback.

## Three traps

- An `Execution` that nobody awaits never runs. Do not return one from a function whose callers may ignore the result.
- An `async` function that returns an `Execution` runs it. To keep it lazy, return it from a plain function.
- An abort or a timeout ends the wait at once, even if the step ignores its signal and still runs. Do not use an `Execution` where the caller must wait for the work to end, or must learn whether it was sent.

## More

- [The execution reference](../../plugins/sozai/skills/dataflow/reference/execution.md) describes all exports. [Outcomes](../../plugins/sozai/skills/dataflow/reference/execution-outcomes.md) covers errors, timeouts and cancellation, and [retry](../../plugins/sozai/skills/dataflow/reference/execution-retry.md) covers the retry rules. They are part of the `sozai:dataflow` skill.
- [The `@sozai/result` README](../result/README.md) says when to use a `Result`, an `Execution` or a thrown error.
- Do not subclass `Execution` in another package.
