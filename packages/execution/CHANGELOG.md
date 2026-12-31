# @sozai/execution

## 0.3.1

### Patch Changes

- Take parameter objects in internal functions, and narrow machine states without casts.

## 0.3.0

### Minor Changes

- Declare expected failures in types, and check that callers handle them.

  `@sozai/async`:

  - Each `Interruption` subclass has its own literal `name` type.

  `@sozai/error`:

  - `CodedError`, `CodedErrorParams` and `ErrorRegistry` carry the namespace in their types, and the two error types also carry the reason and category.
  - Add `RegistryError`, `IssuedParams`, `IssuedCode`, `isLocalError`, and the registry methods `match` and `matchAny`, which need at least one reason.
  - Add a second constructor parameter to `CodedError`. With `{ public: false }`, a subclass can pass registry parameters whole and stay recognisable for `match` without being public. Its type is `CodedErrorOptions`.
  - `let error = new CodedError(…)` infers the literal reason. Annotate the variable to assign an error with another reason to it.
  - A function without a return type that returns `create(…)` now has that exact error as its type. Annotate it to keep a wider type.
  - Replacing `code` in a spread of `params(…)` gives an error with any category and namespace.
  - `typeof CodedError` no longer accepts a subclass.
  - Registries of packages built with 0.1.0 have the namespace type `string`. Until those packages are rebuilt, the types cannot tell apart the same reason from two of them.

  `@sozai/result`:

  - **Breaking:** `Result<V, E>` is a union of `OKResult<V>` and `ErrorResult<E>`. Check `ok` before reading `value` or `error`. `E` can have any type and has no default.
  - **Breaking:** methods no longer catch errors that a callback throws. Return `Result.error(…)` from `andThen` or `recover` for an expected failure.
  - **Breaking:** `map` keeps a returned `Result` as the value. Use `andThen` to continue with it. `mapError` keeps it as the failure. Use `recover` to continue with it.
  - **Breaking:** `or` does not compile if the failure may be an `Interruption`, or is `Error`, `unknown` or a type parameter. Use `recover`.
  - Add `andThen`, `recover`, `orThrow`, `toOption`, `Result.attempt` and `AsyncResult.attempt`.
  - Remove `isOK()` and `isError()`. Use `ok`.
  - Remove `optional`. Use `toOption()`, after `await` for an `AsyncResult`. It does not compile for the same failures as `or`.
  - Remove `orNull` of `Result` and `AsyncResult`. Use `or(null)`. `Option` keeps `orNull`.
  - Where `optional` or `orNull` was used with a failure that may be an `Interruption` or is `Error`, use `recover(() => Result.ok(null))` instead.
  - Remove `value` of `AsyncResult`. Use `orThrow()`.
  - Remove `Result.from` and `Result.toError`. Use `Result.ok`, `Result.error` or `Result.attempt`.
  - Remove `AsyncResult.from` and `AsyncResult.resolve`. Use `AsyncResult.attempt`.
  - Remove `AsyncResult.all`. Use `Promise.all` with an `AsyncResult` for each value.
  - Remove `AsyncResult.is`. Use `instanceof AsyncResult`.
  - Remove the type `MappedResult`.

  `@sozai/execution`:

  - **Breaking:** every step returns a `Result` or a promise of one, and declares its failures in `E`, which defaults to `never`.
  - **Breaking:** an execution rejects with an error that a step, `cleanup`, or a callback of `next`, `ifOK` or `ifError` throws.
  - **Breaking:** an abort with a reason that is not an `Interruption` gives an `AbortInterruption` with that reason as its `cause`.
  - **Breaking:** the `signal` of a step object covers only that step.
  - **Breaking:** `timeout: 0` interrupts before the step starts. It meant no timeout before. Use `undefined` for no timeout.
  - **Breaking:** `cleanup` runs once, when its own step settles.
  - **Breaking:** a step object that declares fewer failures is refused where more are declared. Declare it as `ExecuteContext<V, E>` with all the failures.
  - **Breaking:** if the callback of `next`, `ifOK` or `ifError` cannot return `null`, the value or the failures that it replaces are no longer in the type.
  - **Breaking:** a `timeout` of `NaN` rejects with a `RangeError`.
  - **Breaking:** an execution is refused as a step. Return it from a function: `() => execution`.
  - **Breaking:** `map` and `mapError` stay lazy, and `or` does not compile on an execution.
  - Fix the `timeout` of the constructor to cover the whole chain, not only the first step.
  - Fix `abort(null)` to keep `null` as the reason.
  - Fix the iteration to yield the result of every step that ran, also if two steps return the same object.
  - Add `retry` to step objects, and `retryByCategory`.
  - Add the option `runtime`, a `Runtime` from `@sozai/runtime`. Its `monotonicNow` measures the `timeout` of the chain and of each step, and the total time of a retry between its attempts.
  - Add `getRetryExhaustion`, which gives the `RetryExhaustedError` of a retry that ran out of time or whose last attempt timed out.
  - Remove `generate()`. Iterate over the execution with `for await`.
  - Remove `value`, `optional` and `orNull`. Use `orThrow()` or `recover(() => Result.ok(null))`, or await the execution and check `ok`.
  - Remove the type `ExecutionResult`.
  - `then`, `next`, `ifOK` and `ifError` have overloads, so they cannot be called on a union of different execution types. Annotate the variable with one `Execution` type.
  - A callback of `next`, `ifOK` or `ifError` that returns `any` is typed as one that never returns `null`. Give it a return type.

### Patch Changes

- Updated dependencies:
  - @sozai/result@0.3.0

## 0.2.3

### Patch Changes

- Updated dependencies:
  - @sozai/async@0.4.0

## 0.2.2

### Patch Changes

- Updated dependencies:
  - @sozai/async@0.3.0

## 0.2.1

### Patch Changes

- 1406004: `Result` and `Option` are now discriminated unions (`OKResult | ErrorResult`,
  `SomeOption | NoneOption`), so `isOK()`/`isError()`/`isSome()`/`isNone()` narrow both branches —
  `error` is non-nullable inside an `isError()` branch, and the false branch of `isSome()` no longer
  collapses to `never`.

  **Breaking:** `new Result(...)` / `new Option(...)` are gone (use the statics), and `x instanceof
Result` no longer works (use `Result.is(x)`).

  **Breaking:** one semantic now holds sync and async — `map`'s bare return is a value, `mapError`'s
  bare return is an error, and nothing sniffs `instanceof Error` in between. `AsyncResult.map`
  returning a bare `Error` is now an OK Result carrying it, not an error Result.

  **Fixed:** a non-`Error` thrown inside `mapError` produced a _success_ Result. Every throw and
  rejection (including `AsyncResult.all`'s) now normalizes through `Result.toError`, so `error` is
  always a real `Error`.

  `Result.toError`'s factory now receives the cause and always wins, including for `Error` causes,
  so failures can be wrapped in domain errors.

- Updated dependencies [1406004]
  - @sozai/result@0.2.0

## 0.2.0

### Minor Changes

- Fix the teardown and settlement-contract bugs found in the 2026-07-02 audit. Behaviour changes, landed before the package freezes.
  - **Timers and abort listeners are released on normal settlement**, not only inside `abort()`. A successful execution previously kept its timeout timer and abort listener alive until the signal fired, holding the whole execution closure. A pre-aborted signal now returns early instead of arming a timer.
  - **`abort()` and `cancel()` are no-ops once the execution has settled.** A succeeded execution stays `isAborted === false` / `isCanceled === false` / `isDisposed === false` / `isTimedOut === false`; previously a late `abort()` retroactively flipped those flags on a completed execution.
  - **A throwing `NextFn` produces an error `Result`** rather than throwing out of the chain, preserving the always-returns-a-`Result` contract.
  - **Dispose-before-start short-circuits** on the internal started flag instead of forcing the lazy execution it is disposing.
  - Documented the lazy/eager split.

### Patch Changes

- Updated dependencies
  - @sozai/async@0.2.0
  - @sozai/result@0.1.1
