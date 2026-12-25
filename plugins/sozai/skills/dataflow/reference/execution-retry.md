# @sozai/execution — retry

Sibling references: `reference/execution.md` (exports and example), `reference/execution-outcomes.md` (results, timeouts and when to use it).

A step object can carry a retry rule. The rule covers that step only.

## Retry rule

```typescript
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

- `retryable` returns `true`, `false` or `{ afterMs }`. It must decide about every declared failure, so a new one does not compile until someone decides. This needs failures that TypeScript can tell apart, such as coded errors or literals. Plain `Error` subclasses with the same shape are one type.
- `{ afterMs }` retries after at least that delay. It can only lengthen the delay of the policy, also beyond `maxMs`.
- `retryable` also gets a `TimeoutInterruption` for a timed-out attempt. That attempt may have run. Return `false` if the operation is not safe to repeat.
- Each attempt calls `execute` again with its own signal.
- A thrown error and a returned interruption are never retried. This includes a `TimeoutInterruption` from the step itself: only the retry's own attempt timeout can be retried.
- `onRetry` is called with `{ attempt, delayMs, error }` after a failed attempt, before the delay of the next one.

## Policy

| Field                 | Description                                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxAttempts`         | The number of attempts, from 1 to 100. It includes the first one                                                                                   |
| `attemptTimeoutMs?`   | The time limit of each attempt                                                                                                                     |
| `totalTimeoutMs?`     | The time limit of all attempts and the delays between them                                                                                         |
| `backoff?`            | The delay before each new attempt. Without it there is no delay                                                                                    |
| `backoff.initialMs`   | The delay after the first attempt                                                                                                                  |
| `backoff.multiplier?` | The growth of the delay after each further attempt, at least 1. Default: 2                                                                         |
| `backoff.maxMs?`      | The longest delay of the backoff. Default: 2,147,483,647, the longest delay of a timer                                                             |
| `backoff.jitter?`     | `true` for a random delay between 0 and the full one, or `{ ratio }`, from 0 to 1, to lengthen or shorten it by up to that share. Default: `false` |

All times are whole milliseconds. With an invalid policy, the execution rejects with a `RangeError` and runs no attempt.

## How a retry ends

| Event                                                                   | Result                                                                                               |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `retryable` returns `false`                                             | The failure, or the `TimeoutInterruption` of the attempt                                             |
| The attempts run out and the last one failed                            | That failure, not wrapped                                                                            |
| The attempts run out and the last one timed out                         | A `TimeoutInterruption` with a `RetryExhaustedError` as `cause`, whose `reason` is `'attempts'`      |
| The total time of the policy runs out, or the next delay would reach it | A `TimeoutInterruption` with a `RetryExhaustedError` as `cause`, whose `reason` is `'total_timeout'` |

The retry does not wait for a delay that would reach the total time. It ends at once. The total time uses a monotonic clock, so a change of the system time does not affect it.

For a failed `result`, `getRetryExhaustion` tells why the retry ended. It gives `undefined` for other failures and interruptions. If a step returns the timeout of a nested execution whose own retry ran out, it reports that inner retry:

```typescript
const reason = getRetryExhaustion(result.error)?.reason // 'attempts', 'total_timeout' or undefined
```

The `cause` of the `RetryExhaustedError` is the last error that `retryable` received: a declared failure, or the `TimeoutInterruption` of an attempt. It comes with everything in its own `cause`, so take care when you log it.
If `retryable` received none, the `cause` is the `TimeoutInterruption` of the total time. With `totalTimeoutMs: 0`, no attempt runs and there is no `cause`.
`isTimedOut` stays `false` when an attempt timeout or the total time of the policy ends the execution.

## Step objects and their failures

A step object is typed for its exact failures.
If a callback returns one of two step objects that declare different failures, declare each one as `ExecuteContext<V, E>` with all the failures.

## Retry by category

```typescript
import { defineErrors, type RegistryError } from '@sozai/error'
import { type ExecuteFn, Execution, retryByCategory } from '@sozai/execution'

const HubErrors = defineErrors('HB', {
  RATE_LIMITED: 'limited',
  UNREACHABLE: 'unavailable',
  REPLY_LOST: 'outcomeUnknown',
})
type SendError = RegistryError<typeof HubErrors, 'RATE_LIMITED' | 'UNREACHABLE' | 'REPLY_LOST'>

function send(execute: ExecuteFn<void, SendError>): Execution<void, SendError> {
  return new Execution<void, SendError>({
    execute,
    retry: {
      policy: { maxAttempts: 3, attemptTimeoutMs: 5000, backoff: { initialMs: 500 } },
      retryable: retryByCategory({
        limited: true,
        unavailable: { local: true, received: false },
        outcomeUnknown: false,
        attemptTimeout: false,
      }),
    },
  })
}
```

- Every category that can occur in `E` needs a decision, and so does `attemptTimeout`. There are no defaults.
- `unavailable` needs a decision for each origin, or `false`. A local error means that the call did not run. A received one is only the claim of the peer. Do not retry a call that is not safe to repeat on a received one.
- The other categories may be split into `local` and `received` too.
- A decision can be a function of the error. It gets only the errors of that category.
- `retryByCategory` accepts only coded errors. Write a `switch` for literal reasons.

The category describes only the call that failed.
Inside a transaction, a busy database can give a local `unavailable`, but repeating that one step is wrong, and after a conflict it can never succeed.
Repeat the whole transaction, from outside its callback.
