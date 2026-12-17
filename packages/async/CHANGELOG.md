# @sozai/async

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
