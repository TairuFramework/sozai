# @sozai/result

Typed results: a function declares its expected failures, and TypeScript checks that callers handle them.
This needs failures that TypeScript can tell apart, such as coded errors or literals.

## Installation

```sh
npm install @sozai/result
```

## Usage

`Result<V, E>` is either `{ ok: true, value: V }` or `{ ok: false, error: E }`, with methods.
Check `ok` before you read `value` or `error`. Reading either without the check does not compile.

```ts
import { Result } from '@sozai/result'

type PortError = 'not-a-number' | 'out-of-range'

function parsePort(input: string): Result<number, PortError> {
  const port = Number(input)
  if (!Number.isInteger(port)) return Result.error('not-a-number')
  if (port < 1 || port > 65535) return Result.error('out-of-range')
  return Result.ok(port)
}

function describe(input: string): string {
  const port = parsePort(input)
  if (port.ok) return `Port ${port.value}`
  switch (port.error) {
    case 'not-a-number':
      return 'Enter a number'
    case 'out-of-range':
      return 'Enter a number from 1 to 65535'
  }
}
```

Do not add a `default` to such a `switch`. Without it, a failure that is added later does not compile until you handle it.
This works only where the function must return a value. In a `void` function, TypeScript accepts a missing case.

A failure passes through a function with another value type unchanged: `if (!port.ok) return port`.

If the result itself may be missing, compare with `false`: `if (check?.ok === false)`.
`!check?.ok` also compiles, but it treats a missing result as a failure.

## Failures

A result holds expected failures. An unexpected error is thrown, and no method catches it.

`E` must be named and can have any type. Use one of these:

- a coded error from `@sozai/error`, when the failure may be thrown, logged or sent on;
- a literal reason, such as `'not-a-number'`, for a local verdict.

Do not use a plain `Error` subclass next to another one.
Subclasses with the same shape are one type for TypeScript, so it cannot check that each one is handled.

`attempt` turns the errors that you recognise into failures:

```ts
import { defineErrors, type RegistryError } from '@sozai/error'
import { AsyncResult } from '@sozai/result'

const StoreErrors = defineErrors('ST', { GONE: 'notFound', STALE: 'conflict' })
type StoreError = RegistryError<typeof StoreErrors, 'GONE' | 'STALE'>

function load(read: () => Promise<string>): AsyncResult<string, StoreError> {
  return AsyncResult.attempt(read, (cause) => StoreErrors.match(cause, 'GONE', 'STALE'))
}
```

The second function returns the failure, or `undefined` for an error that it does not recognise.
`attempt` throws an unrecognised error again, unchanged. An `AsyncResult` then rejects.
The second function must be synchronous, also for `AsyncResult.attempt`, unlike the callbacks of `map`, `andThen`, `mapError` and `recover` of an `AsyncResult`. An async one does not compile. If its return type hides the promise, such as `void` or `unknown`, `attempt` throws a `TypeError` with the original error as its `cause`.
In a generic wrapper, give it the return type `Synchronous<E> | undefined`, and do not pass type arguments to `attempt`.
To accept every error, return a value that is never `undefined`, such as `(cause) => ({ cause })`.

Use `Result.attempt` for a synchronous function and `AsyncResult.attempt` for an async one.
`Result.attempt` does not compile with an async function, unless that function is already typed `() => void`.

## Methods

`Result` and `AsyncResult` have the same methods, except `toOption`, which only `Result` has.
On an `AsyncResult`, the callbacks may be async, and `or` and `orThrow` return a promise.

| Method         | Result                                                                              |
| -------------- | ----------------------------------------------------------------------------------- |
| `map(fn)`      | Changes the value. Whatever `fn` returns is the new value, even a `Result`.         |
| `andThen(fn)`  | Continues with the `Result` that `fn` returns, and adds its failures to the type.   |
| `mapError(fn)` | Replaces the failure.                                                               |
| `recover(fn)`  | Replaces a failure with the `Result` that `fn` returns.                             |
| `or(fallback)` | Gives the value, or the fallback.                                                   |
| `orThrow()`    | Gives the value, or throws the error. Compiles only if every failure is an `Error`. |
| `toOption()`   | Gives an `Option` of the value.                                                     |

`or` and `toOption` do not compile if the failure may be an `Interruption`, because they would hide a cancellation or a timeout.
This includes the types `Error` and `unknown` and a type parameter. Use `recover` to say what an interruption means.

A callback or function that returns two different coded errors needs a declared return type:

```ts
import { defineErrors, type RegistryError } from '@sozai/error'
import { Result } from '@sozai/result'

const NameErrors = defineErrors('NA', { EMPTY: 'invalid', TAKEN: 'conflict' })
type NameError = RegistryError<typeof NameErrors, 'EMPTY' | 'TAKEN'>

const checked = Result.ok('sozai').andThen((name): Result<string, NameError> => {
  if (name === '') return Result.error(NameErrors.create('EMPTY'))
  if (name === 'kigu') return Result.error(NameErrors.create('TAKEN'))
  return Result.ok(name)
})
```

`Option<V>` holds a value that may be absent. Create one with `Option.of(value)` and check it with `isSome()` or `isNone()`.

## Testing

`expect(result.ok).toBe(false)` does not narrow the type, so use `assert` from `vitest` before you read `error`:

```ts
assert(!result.ok)
expect(result.error).toBe('out-of-range')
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

A `Result` with a literal reason can be assigned to `{ ok: true; value: V } | { ok: false; error: E }` and sent as plain data.
The receiver gets no methods.
A coded error does not survive JSON. Convert it with `toErrorObject` from `@sozai/error` first.

## State changed before an `await`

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

## Limits

- Nothing reports `if (result.ok)` without a failure branch. Handle the failure, or say that it does not matter.
- Do not subclass `OKResult`, `ErrorResult`, `AsyncResult` or `Execution` in another package.
- `Result.is` and `instanceof` do not recognise a result from another copy of the package. Reading `ok`, `value` and `error` still works.

See [the Result reference](../../plugins/sozai/skills/primitives/reference/result.md) and [the AsyncResult reference](../../plugins/sozai/skills/primitives/reference/result-async.md) for all exports.
