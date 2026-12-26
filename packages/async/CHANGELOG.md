# @sozai/async

## 0.4.9

### Patch Changes

- The type declarations reference the `esnext.disposable` library, so a project without it in `lib` can type check them.

## 0.4.8

### Patch Changes

- Handle a `dispose` callback of `Disposer` that throws before it returns a promise. The error now goes to `onDisposeError`, or to `console.warn` without it, as for a rejected callback, and `dispose()` settles. Before, the error was uncaught and `dispose()` never settled.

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

## 0.4.7

### Patch Changes

- Add the `MaybePromise<T>` type (`T | PromiseLike<T>`) for inputs that async functions accept either resolved or pending.

## 0.4.6

### Patch Changes

- Add `createMutex()`, a FIFO async serializer whose `run(fn, { signal? })` delivers a callback's rejection only to its caller; `signal` bounds the wait only, so an aborted waiter never runs and passes its slot on.

## 0.4.5

### Patch Changes

- Widen `RetryBackoff.jitter` to `boolean | { ratio }`: `{ ratio }` scales the uncapped growth by `1 + ratio * (2 * random() - 1)` before the `maxMs` cap. Export `RetryJitter`, `getBackoffDelay()` and `assertRetryBackoff()`.

- Add `createTokenBucket({ rate, burst, now?, sleep? })`, a FIFO token bucket whose `acquire(cost?, signal?)` takes tokens only when a waiter is served, so an aborted acquire takes nothing.

## 0.4.4

### Patch Changes

- `maybeYield()` looks up `defaultYielder.maybeYield` on each call instead of binding it at load, so a spy on `defaultYielder` observes yields from every package that shares the module.

## 0.4.2

### Patch Changes

- Add createYielder, defaultYielder and maybeYield: a cooperative yielder that lets long async loops return to the event loop via setTimeout macrotask turns once a time budget is exceeded, resuming waiters one per turn in FIFO order. The yielder schedules its turns with the setTimeout present when it is created (or a `schedule` option), so test fake timers installed later cannot stall it.

## 0.4.1

### Patch Changes

- Add mapConcurrent, firstInOrder and prefetchOrdered: bounded-concurrency helpers with fail-fast abort, hedged in-order failover and ordered windowed prefetch.

## 0.4.0

### Minor Changes

- Add whenAborted (resolves when a signal aborts), settleAll and settleSequential (run teardown steps concurrently or in order and throw one AggregateError with recursively flattened failures and the caller's message), and createKeyedQueue (per-key FIFO with run(key, fn) and a slot-based enter(key)).

## 0.3.0

### Minor Changes

- Add retry policy helpers: `retry`, `raceAttempt`, `getRetryDelay`, `assertRetryPolicy`, `RetryExhaustedError` and `MAX_DELAY_MS`, with the `RetryPolicy`, `RetryBackoff` and `RetryDecision` types.

  Attempt timeouts and the total deadline are enforced by racing the attempt, so an attempt that ignores its signal still times out. All deadline arithmetic uses an injectable `now()` clock.

  `sleep(delay, signal?)` now takes an optional abort signal. Aborting rejects with `signal.reason` and clears the timer.

## 0.2.1

### Patch Changes

- a8553ad: `Disposer` no longer runs its dispose callback during `super()`.

  Constructing a `Disposer` **subclass** with a signal that had **already** aborted ran the dispose
  callback synchronously from inside `super()`, before the derived constructor body had initialized
  `this`. Any `this` access in the callback — which every real subclass does on its first line — threw
  `ReferenceError: Must call super constructor in derived class before accessing 'this'`. `Disposer`
  caught it, warned, and resolved `disposed` anyway: teardown never ran, and the caller was told it
  succeeded. Reusing a shared shutdown signal that has already fired is enough to hit this.

  The signal-triggered dispose is now scheduled on a microtask when the signal is already aborted, so
  the derived constructor always completes first. Scheduling goes through `queueMicrotask` where the
  host provides it and falls back to a promise continuation where it does not (Hermes/Expo, QuickJS,
  older React Native).

  **Observable change, despite the patch version:** after `new Disposer({ signal })` with an
  already-aborted `signal`, `disposer.signal.aborted` now reads `false` until the current synchronous
  frame completes, then flips to `true`. The dispose callback still runs exactly once with the external
  abort reason, and `disposed` still resolves. A signal that aborts _after_ construction still disposes
  synchronously — that path is unchanged. Subclass authors who relied on teardown having completed
  synchronously by the time the constructor returned should re-check those call sites.

## 0.2.0

### Minor Changes

- Add the `onAbort` primitive and fix the abort-lifecycle contract bugs found in the 2026-07-02 audit. Landed before the package freezes; the `Deferred` change is a breaking type change.
  - **New export `onAbort(signal: AbortSignal | undefined, fn: () => void): () => void`** — the shared abort-subscription primitive every abort-listener site across the async packages now routes through. An undefined signal returns a noop unsubscribe; an already-aborted signal fires `fn` **synchronously** (abort events don't replay, so listening on an aborted signal previously hung forever); otherwise it subscribes with `{ once: true }` and returns an unsubscribe callers invoke on normal settlement.
  - **`Disposer`'s external signal routed through `onAbort`.** An already-aborted signal now disposes synchronously instead of hanging.
  - **`raceSignal` routed through `onAbort`**, so its listener is removed when the race settles normally rather than leaking until abort.
  - **`Deferred<T>.reject` now takes `unknown`.** The `R` reject-reason generic was dishonest — a rejection reason can be anything — and has been dropped. Code that parameterized `Deferred<T, R>` must drop the second type argument.
