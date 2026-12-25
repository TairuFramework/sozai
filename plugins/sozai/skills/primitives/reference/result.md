# @sozai/result — Result

Sibling references: `reference/result-option.md` (Option), `reference/result-async.md` (AsyncResult).

`Result<V, E>` is the outcome of a synchronous computation: a value of type `V`, or an expected failure of type `E`.
It is a union of `OKResult<V>` and `ErrorResult<E>`. Check `ok` to tell them apart.
Unexpected errors are thrown, and no method catches them.

### Exports

| Export                         | Kind     | Description                                                                                          |
| ------------------------------ | -------- | ---------------------------------------------------------------------------------------------------- |
| `Result.ok(value)`             | function | Create a success                                                                                     |
| `Result.error(error)`          | function | Create a failure. Keeps the literal type of `error`                                                  |
| `Result.attempt(fn, match)`    | function | Run `fn`. `match` returns the failure for a thrown value, or `undefined` to throw it again unchanged |
| `Result.is(value)`             | function | Type guard. Gives `Result<unknown, unknown>`                                                         |
| `.ok`                          | field    | `true` on a success, `false` on a failure                                                            |
| `.value`                       | field    | The value. Exists only on a success                                                                  |
| `.error`                       | field    | The failure. Exists only on a failure                                                                |
| `.map(fn)`                     | method   | Change the value. Whatever `fn` returns is the new value, even a `Result`                            |
| `.andThen(fn)`                 | method   | Continue with the `Result` that `fn` returns. Its failures join the type                             |
| `.mapError(fn)`                | method   | Replace the failure                                                                                  |
| `.recover(fn)`                 | method   | Replace a failure with the `Result` that `fn` returns                                                |
| `.or(fallback)`                | method   | The value, or the fallback                                                                           |
| `.orThrow()`                   | method   | The value, or throw the error. Compiles only if every failure is an `Error`                          |
| `.toOption()`                  | method   | An `Option` of the value                                                                             |
| `OKResult`, `ErrorResult`      | class    | The two sides of the union. Create them with `Result.ok` and `Result.error`                          |
| `Synchronous`, `Uninterrupted` | type     | The checks behind `attempt`, `or` and `toOption`                                                     |

### Example

```typescript
import { Result } from '@sozai/result'

type DivideError = 'division-by-zero' | 'not-finite'

function divide(a: number, b: number): Result<number, DivideError> {
  if (b === 0) return Result.error('division-by-zero')
  const quotient = a / b
  return Number.isFinite(quotient) ? Result.ok(quotient) : Result.error('not-finite')
}

function describe(result: Result<number, DivideError>): string {
  if (result.ok) return `Result: ${result.value}`
  switch (result.error) {
    case 'division-by-zero':
      return 'Cannot divide by zero'
    case 'not-finite':
      return 'The numbers are too large'
  }
}

describe(divide(10, 2).map((n) => n * 100)) // 'Result: 500'

// A failure passes through `map` and `andThen` unchanged
const chained = divide(10, 0).andThen((n) => divide(n, 2))
chained.or(null) // null
```

### Choosing the failure type

- Name `E` in every signature. It has no default.
- Use a coded error from `@sozai/error` when the failure may be thrown, logged or sent on. Name its type with `RegistryError`.
- Use a literal reason, such as `'not-finite'`, for a local verdict.
- Do not use a plain `Error` subclass next to another one. Subclasses with the same shape are one type for TypeScript, so it cannot check that each one is handled.
- Do not add a `default` to a `switch` on the failure. It hides a failure that is added later. In a `void` function, TypeScript accepts a missing case even without a `default`.
- If the result itself may be missing, compare with `false`: `check?.ok === false`. `!check?.ok` treats a missing result as a failure.

### Recognising thrown errors

```typescript
import { Result } from '@sozai/result'

function parse(text: string): Result<unknown, 'invalid-json'> {
  return Result.attempt(
    (): unknown => JSON.parse(text),
    (cause) => (cause instanceof SyntaxError ? 'invalid-json' : undefined),
  )
}
```

`Result.attempt` does not compile with an async function, because it would miss the rejection.
It cannot refuse an async function that is already typed `() => void`. Use `AsyncResult.attempt` for async work.

`match` must be synchronous, also for `AsyncResult.attempt`. To accept every cause, return a value that is never `undefined`, such as `(cause) => ({ cause })`.

### Testing

`expect(result.ok).toBe(false)` does not narrow the type, so use `assert` from `vitest` before you read `error`:

```typescript
assert(!result.ok)
expect(result.error).toBe('not-finite')
```

### Rules

- `or` and `toOption` do not compile if the failure may be an `Interruption`, or is `Error`, `unknown` or a type parameter. They would hide a cancellation or a timeout. Use `recover`.
- A callback or function that returns two different coded errors needs a declared return type.
- Return a failure from a function with another value type unchanged: `if (!loaded.ok) return loaded`.
- A `Result` with a literal reason can be assigned to `{ ok: true; value: V } | { ok: false; error: E }` before sending. A coded error does not survive JSON: convert it with `toErrorObject` first.
- Nothing reports `if (result.ok)` without a failure branch. Handle the failure, or say that it does not matter.
- Do not subclass `OKResult`, `ErrorResult`, `AsyncResult` or `Execution` in another package.
- `Result.is` and `instanceof` do not recognise a result from another copy of the package. Reading `ok`, `value` and `error` still works.

See the `sozai:dataflow` skill, `reference/execution-outcomes.md`, for when to use a `Result`, an `Execution` or a thrown error.
