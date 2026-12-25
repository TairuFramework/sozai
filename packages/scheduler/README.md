# @sozai/scheduler

Timers and lifetime for scheduled work: one scheduler owns every timer a module starts, so that disposing it stops them all.

## Installation

```sh
pnpm add @sozai/scheduler
```

## Getting a scheduler

A package that accepts a `Runtime` from `@sozai/runtime` uses the scheduler of that runtime, through a [scope](#scopes-and-attached-schedulers) of its own:

```ts
import { getScheduler, type Runtime } from '@sozai/runtime'

declare const runtime: Runtime

const scheduler = getScheduler(runtime).scope('client')
```

Only the code that created the first runtime, one not made from another runtime, disposes `runtime.scheduler`. A wrapped or copied runtime shares the scheduler of the runtime it was made from, and disposing is permanent for everyone who shares it.

A shared scheduler keeps the clocks of the runtime that created it: a clock given while wrapping does not reach it. A test gives a runtime a test clock together with a scheduler that uses it:

```ts
import { createRuntime } from '@sozai/runtime'
import { createScheduler, createTestClock } from '@sozai/scheduler'

const clock = createTestClock()
const runtime = createRuntime({ ...clock, scheduler: createScheduler(clock) })
```

To create a scheduler of your own:

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler({ name: 'app' })

scheduler.events.on('taskFailed', ({ name, kind, error }) => console.error(name, kind, error))
```

This listener is not told about failures in [scopes or attached schedulers](#errors).

| Parameter | Description |
| --- | --- |
| `name` | Name used in `pending()` and in events. Default `'scheduler'` |
| `monotonicNow` | Clock that due times are measured with. Default `performance.now()` |
| `timers` | `{ setTimeout, clearTimeout }`. By default the functions on `globalThis`, looked up for each timer. See the note below |
| `logger` | A logger from `@sozai/log`. Default category `['sozai', 'scheduler']`. Without this parameter, failed tasks and dispose timeouts go to `console.error` as long as logging is not configured |
| `disposeTimeoutMs` | How long `dispose()` waits for running callbacks. Default `5000`, `false` waits without a limit. An invalid value throws a `RangeError` |
| `now` | Accepted so that a test clock can be spread into the parameters. The scheduler does not read it |

Pass native timer functions inside arrow functions, because browsers refuse to run them with another `this`: `{ setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as number) }`. A `setTimeout` must never call back synchronously.

## Tasks

A callback gets an `AbortSignal` and may return a promise. It should stop when the signal aborts.

`after`, `every` and `alarm` return a `Task` with `cancel()` and `cancelled`, usable with `using` where the platform has `Symbol.dispose`. Otherwise call `cancel()`. Cancelling also aborts the signal of a callback that is running.

Every delay must be a finite number of at least `0`, and the interval of `every` must be above `0`. Otherwise the call throws a `RangeError`, except `sleep`, which rejects with it.

### `after`

Runs once.

```ts
import { createScheduler } from '@sozai/scheduler'

declare const response: Promise<unknown>

const scheduler = createScheduler()

const task = scheduler.after(30_000, () => console.log('still waiting'), { until: response })
```

The returned task can also be cancelled by hand:

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler()

const task = scheduler.after(1_000, () => console.log('not run'))
task.cancel()
```

`cancelled` stays `false` on a task that has already run.

`until` cancels the task when the promise resolves or rejects, so a request does not have to keep the task. A rejection causes no error here and is not reported, so handle it where you use the result.

`until` is meant for a promise that belongs to this one operation, not for one that lives as long as the module. An async callback that settles its own `until` ends up cancelled, because it is still running at that moment.

### `every`

Runs repeatedly. The next interval starts when a run has finished, so runs never overlap. A run that fails does not stop the ones after it.

```ts
import { createScheduler } from '@sozai/scheduler'

declare function refresh(signal: AbortSignal): Promise<void>

const scheduler = createScheduler()

scheduler.every(60_000, refresh, { immediate: true, name: 'refresh' })
```

`immediate: true` also runs at the start.

### `alarm`

One timer that can be set again. It does nothing until it is set.

```ts
import { createScheduler } from '@sozai/scheduler'

declare function save(signal: AbortSignal): Promise<void>

const scheduler = createScheduler()

let unsaved = false
let saving = Promise.resolve()
function flush(signal: AbortSignal): Promise<void> {
  saving = saving.catch(() => {}).then(async () => {
    if (!unsaved) return
    unsaved = false
    try {
      await save(signal)
    } catch (error) {
      unsaved = true
      throw error
    }
  })
  return saving
}

const debounce = scheduler.alarm(flush)
function changed(): void {
  unsaved = true
  debounce.set(500)
}

async function shutdown(): Promise<void> {
  debounce.clear()
  try {
    await flush(scheduler.signal)
  } finally {
    await scheduler.dispose()
  }
}
```

An alarm does not keep the process alive by default and does not run on dispose, which also aborts a running callback. So `shutdown` waits for a running save and writes what is left before it disposes. Stop making changes before you call `shutdown`. `isSet` is not enough here: while the callback runs, it only says whether another run is owed, not that the current one has finished.

`setEarlier` collects changes without pushing the run further away:

```ts
import { createScheduler } from '@sozai/scheduler'

declare function send(signal: AbortSignal): Promise<void>

const scheduler = createScheduler()

const batch = scheduler.alarm(send)
function add(urgent: boolean): void {
  batch.setEarlier(urgent ? 100 : 1_000)
}
```

| Member | Description |
| --- | --- |
| `set(delayMs)` | Replaces the due time, as in a debounce. Does nothing after `cancel()` or dispose |
| `setEarlier(delayMs)` | Only moves the due time earlier, or sets it if it is not set. Does nothing after `cancel()` or dispose |
| `clear()` | Removes the due time until it is set again. A running callback goes on |
| `cancel()` | Stops the alarm for good and aborts a running callback |
| `isSet` | Whether there is a due time |
| `cancelled` | Whether the alarm or its scheduler has been stopped |

If the alarm falls due while its callback is still running, one more run follows the current one.

### `sleep`

```ts
import { createScheduler } from '@sozai/scheduler'

declare const signal: AbortSignal

const scheduler = createScheduler()

await scheduler.sleep(1_000, { signal })
```

Rejects with the reason of `signal` if it aborts, and with the dispose reason if the scheduler is disposed. The first of the two wins.

### `deadline`

A signal that aborts after a delay, in place of `AbortSignal.timeout()` or a hand-made abort timer.

```ts
import { createScheduler } from '@sozai/scheduler'

declare const url: string
declare const signal: AbortSignal

const scheduler = createScheduler()

const deadline = scheduler.deadline(5_000, { signal, message: 'Request timed out' })
try {
  await fetch(url, { signal: deadline.signal })
} finally {
  deadline.cancel()
}
```

The signal aborts with a `TimeoutInterruption` from `@sozai/async`, with the reason of the `signal` option if that aborts first, or with the dispose reason. `cancel()` stops the timer and leaves the signal as it is. After that the signal no longer aborts at all: not after the delay, not with the `signal` option and not on dispose. Once the dispose has begun, `cancel()` does nothing: the signal aborts with the dispose reason.

### Keeping a Node.js process alive

A waiting `after` or `sleep` keeps the process alive. A waiting `every`, `alarm` or `deadline` does not, where the timer supports `unref`. The `keepAlive` option changes this for one call.

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler()

scheduler.every(1_000, () => console.log('tick'), { keepAlive: true })
```

### Time

A due time is absolute and measured with `monotonicNow`, so a change to the system clock has no effect. Time while the computer sleeps may not count, depending on the platform, as with `setTimeout`, so a wait can get longer. Delays are rounded up to whole milliseconds for `setTimeout`, but a platform timer can still fire up to about 1 ms early, and the scheduler does not wait for the rest. A callback that handles an expiry therefore checks the time itself and sets its alarm again for what is left.

Delays above what `setTimeout` accepts (2,147,483,647 ms) are split into steps.

### Errors

A callback that throws or rejects emits `taskFailed` with `{ name, kind, scope, error }` and is logged. It never becomes an unhandled rejection. Once the signal of the callback has aborted, throwing its reason, the dispose reason or an error named `AbortError` is not a failure.

If the timer of a waiting task cannot be started again, for the next run of `every` or the next step of a long delay, the task is cancelled and that error is reported in the same way. A `sleep` rejects and a `deadline` aborts with it. A timer that cannot be cleared is logged, and its callback does not run.

`taskFailed` is emitted only by the scheduler that owns the task, not by the schedulers above it. Its `scope` is the full path of names from the root, such as `['app', 'client']`, also in the log.

## Scopes and attached schedulers

`scope(name)` creates a child of a scheduler. A module that is given a scheduler creates a scope and disposes that scope, not the scheduler it was given.

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler({ name: 'app' })

const client = scheduler.scope('client')
client.every(10_000, () => console.log('ping'))

await client.dispose()
```

`attach(other)` makes a scheduler created with `createScheduler` a child of this one, and returns a function that detaches it without disposing it.

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler({ name: 'app' })
const engine = createScheduler({ name: 'engine', disposeTimeoutMs: false })

const detach = scheduler.attach(engine)
detach()
```

| | `parent.scope(name)` | `parent.attach(own)` |
| --- | --- | --- |
| For | A client or engine that uses the shared scheduler | A module that needs its own settings or limits |
| Clock, timer functions and logger | The parent's | Its own |
| Dispose limit | The parent's, unless `disposeTimeoutMs` is given | Its own |
| Disposed with the parent | Yes | Yes |
| Listed in the parent's `pending()` | Yes | Yes |

`attach` throws an `Error` with the message `Unknown scheduler` for a copy such as `{ ...scheduler }`, and for a scheduler made by another installed copy of this package.

A scheduler has at most one parent. Attaching it to a second one, to itself or in a circle throws an `Error`. Attaching to a disposed parent, or to one that is being disposed, disposes the child, but the parent does not wait for it. The function that `attach` returns does nothing once the parent is being disposed.

## Pending work

`pending()` lists the waiting and running work of a scheduler, its scopes and its attached schedulers.

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler({ name: 'app' })
scheduler.scope('client').after(1_000, () => {}, { name: 'timeout' })

for (const { name, kind, scope, state, dueAt } of scheduler.pending()) {
  console.log(scope.join('/'), name, kind, state, dueAt)
}
```

This prints `app/client timeout after waiting` and the due time, which is a `monotonicNow` time. `name` defaults to the kind. `scope` is the path of names from the scheduler that was asked.

## Dispose

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler()

scheduler.events.on('disposeTimedOut', ({ running }) => console.warn('still running', running))

await scheduler.dispose()
```

`await using` disposes a scheduler too, where the platform has `Symbol.asyncDispose`. Otherwise call `dispose()`. `scheduler.signal` aborts when it is disposed.

`dispose(reason?)` closes the scheduler and everything below it. Steps 1 and 2 happen synchronously, during the call:

1. No new work is accepted and all timers are cleared.
2. The signals abort with a `DisposeInterruption` from `@sozai/async`, or with the given reason. Pending `sleep` promises reject and live `deadline` signals abort with that same reason.
3. The returned promise waits for callbacks that are still running, up to `disposeTimeoutMs`. It never rejects.

A callback counts as running until its own promise settles, even if a time limit ended the wait for it.

If callbacks are still running at the limit, the scheduler emits and logs `disposeTimedOut` with them, then resolves. The scheduler that owns a stuck callback does this, and so does each disposed scheduler above it, each with its own limit and with paths that start at itself. A child without a limit therefore cannot block its parent. A limit whose timer cannot be started counts as reached.

The limit does not keep a Node.js process alive. A script whose stuck callback holds nothing open can exit before `dispose()` resolves.

After dispose:

- No new callback starts.
- `after`, `every` and `alarm` return a cancelled task, because calls during shutdown are normal. `scope` returns a disposed scope. `sleep` rejects and `deadline` returns an aborted signal.
- Disposing twice returns the same promise.
- `pending()` still lists callbacks that have not ended.

## Rules for users

- A callback must not wait for the `dispose()` of its own scheduler or of any scheduler above it.
- A module that closes a resource its callbacks use, such as a database, sets `disposeTimeoutMs: false` on its scope and waits for that scope's `dispose()` before it closes the resource. Its callbacks must stop when their signal aborts.
- Packages shut down first, and the host disposes the root scheduler last. It then catches whatever a package forgot.
- A host that removes its timer functions, as a worker may when it shuts down, disposes its scheduler first.
- A disposed scheduler starts no timers for you, so it cannot limit your own shutdown steps. Use `raceAttempt` or `ScheduledTimeout` from `@sozai/async`.

## Testing

`createTestClock()` returns the `now`, `monotonicNow` and `timers` parameters of a scheduler, and `advance(ms)`, so a test never waits for real time. `createTestClock({ now })` sets the start of the wall clock, which is `0` by default.

```ts
import { createScheduler, createTestClock } from '@sozai/scheduler'

const clock = createTestClock()
const scheduler = createScheduler(clock)

let runs = 0
scheduler.every(1_000, () => {
  runs++
})

await clock.advance(2_000)
console.log(runs) // 2
console.log(scheduler.pending().length) // 1

await scheduler.dispose()
console.log(scheduler.pending().length) // 0
```

`advance` runs due callbacks in order and lets a limited number of promise steps run between them. It waits for no I/O, and not for a callback to finish, because that callback may itself wait for a later timer. If a callback awaits many times in a row, advance in smaller steps, or time moves on before it is done. `advance` rejects with a `RangeError` for a negative or non-finite time.

The dispose limit uses the test clock too. With a stuck callback, `await scheduler.dispose()` hangs, so call `advance` before you await:

```ts
import { createScheduler, createTestClock } from '@sozai/scheduler'

const clock = createTestClock()
const scheduler = createScheduler(clock)
scheduler.after(0, () => new Promise<void>(() => {}))
await clock.advance(0)

const disposed = scheduler.dispose()
await clock.advance(5_000)
await disposed
```

An empty `pending()` after shutdown is the standard teardown check. To check that a module uses the scheduler it was given, start its timed work and look for it in `pending()`.
