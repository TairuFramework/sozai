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
| `conditions` | The `source` of [conditions](#conditions). Without it, every condition counts as true |
| `lanes` | Changed settings of the [lanes](#lanes) |
| `random` | Random numbers for the delays of jobs, from `0` to below `1`. Default `Math.random()` |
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

`immediate: true` also runs at the start. The options `lane` and `requires` can hold a run back, see [lanes](#lanes) and [conditions](#conditions).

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

A waiting `after` or `sleep` keeps the process alive. A waiting `every`, `alarm`, `deadline` or job does not, where the timer supports `unref`. The `keepAlive` option changes this for one call.

```ts
import { createScheduler } from '@sozai/scheduler'

const scheduler = createScheduler()

scheduler.every(1_000, () => console.log('tick'), { keepAlive: true })
```

### Time

A due time is absolute and measured with `monotonicNow`, so a change to the system clock has no effect. Time while the computer sleeps may not count, depending on the platform, as with `setTimeout`, so a wait can get longer. Delays are rounded up to whole milliseconds for `setTimeout`, but a platform timer can still fire up to about 1 ms early. A [job](#jobs) then waits for the rest, so no attempt starts too early. Everything else does not. A callback that handles an expiry therefore checks the time itself and sets its alarm again for what is left.

Delays above what `setTimeout` accepts (2,147,483,647 ms) are split into steps.

### Errors

A callback that throws or rejects emits `taskFailed` with `{ name, kind, scope, error }` and is logged. It never becomes an unhandled rejection. Once the signal of the callback has aborted, throwing its reason, the dispose reason or an error named `AbortError` is not a failure. For a [job](#jobs), `classify` decides whether an error is reported.

If the timer of a waiting task cannot be started again, for the next run of `every`, the retry of a job or the next step of a long delay, the task is cancelled and that error is reported in the same way. A `sleep` rejects and a `deadline` aborts with it. A timer that cannot be cleared is logged, and its callback does not run.

`taskFailed` is emitted only by the scheduler that owns the task, not by the schedulers above it. Its `scope` is the full path of names from the root, such as `['app', 'client']`, also in the log.

## Conditions

A condition is a named fact that is true or false, such as `online`. The host of an application sets conditions up. Packages only name the ones that their work needs.

```ts
import { createConditions, createScheduler } from '@sozai/scheduler'

declare function watchNetwork(set: (value: boolean) => void): () => void
declare function sync(signal: AbortSignal): Promise<void>

const conditions = createConditions({
  online: { start: (set) => watchNetwork(set) },
  active: { initial: true },
})
const scheduler = createScheduler({ name: 'app', conditions: conditions.source })

const syncing = scheduler.every(60_000, sync, { requires: ['online', 'active'] })

conditions.set('active', false)
```

No run of `every` or of a [job](#jobs) starts while a condition in `requires` is false or not known yet. A run that has started goes on when a condition becomes false. `after`, `alarm`, `sleep` and `deadline` do not use conditions.

A condition has two optional settings:

- `initial` is its value until something else is reported. Without it, the value is not known, and work that requires the condition waits.
- `start` begins a check, which reports each value with `set`, and may return a function that stops the check. The check runs while something needs the condition, and all schedulers that use the same source share it.

`conditions.set(name, value)` is for the host. It also adds a condition that was not set up before.

- A condition that nobody set up counts as true, so tools and tests need no setup. This also applies to a misspelt name: the work runs, and one debug log names the condition. A scheduler without `conditions` treats every condition as true and logs nothing.
- If `start` throws, this is logged, and the condition counts as true until the host sets a value.
- The value of a condition with `start` belongs to its check. When nothing needs the condition any more, the check stops and the value goes back to `initial`. A value that the host has set is dropped too.
- `every` with a condition keeps that check running until it is cancelled or its scheduler is disposed. A job keeps it running only from a trigger until the job is idle again.

To read a condition yourself, hold it first. `get` and the `changed` event are only reliable while you hold it, because the check may not run otherwise.

```ts
import type { ConditionsSource } from '@sozai/scheduler'

declare const source: ConditionsSource

const release = source.hold('online')
const stopListening = source.events.on('changed', ({ name, value }) => console.log(name, value))
console.log(source.get('online'))

stopListening()
release()
```

A job needs its conditions only until it is idle, so with separate triggers the check stops and starts again each time. A check that reports its first value late then delays each of these runs. Give the condition an `initial` value, or let the host hold it for as long as the application runs.

You can pass your own `ConditionsSource` as `conditions`. Four things in it must not throw: `get`, `hold`, the function that `hold` returns, and the subscription to `changed`. If `hold` throws while an `every` is created or a job is triggered, that call throws the error and leaves nothing behind. If one of them throws while a scheduler is attached or detached, conditions can stay held and work can stay blocked.

Work that becomes possible starts just after the call that made it possible, never inside `set`, `attach`, `detach`, `trigger` or `wake`.

## Lanes

A lane says how important a job or an `every` is. Choose it with the `lane` option. The default is `default`.

| Lane | For | First delay | Longest delay | Runs at once |
| --- | --- | --- | --- | --- |
| `urgent` | Someone is waiting | 250 ms | 5 s | No limit |
| `default` | Normal work | 1 s | 60 s | No limit |
| `background` | Sync, clean-up | 5 s | 5 min | 4 |

The delays are for the retries of jobs. They double after each failure, and the real delay is a random time between 0 and that value. For `every`, a lane only adds its limit and its conditions, and never changes the interval.

The host can change each lane:

```ts
import { createConditions, createScheduler } from '@sozai/scheduler'

declare function cleanUp(signal: AbortSignal): Promise<void>

const conditions = createConditions({ active: { initial: true } })
const scheduler = createScheduler({
  conditions: conditions.source,
  lanes: {
    background: { limit: 2, requires: ['active'] },
    default: { backoff: { initialMs: 500, maxMs: 30_000, jitter: true } },
  },
})

scheduler.every(600_000, cleanUp, { lane: 'background' })
```

- `limit` is an integer of at least `1`, or `false` for no limit. It counts the running jobs and `every` runs of the whole tree: the scheduler at the top, its scopes and its attached schedulers. Waiting work does not count.
- `requires` lists conditions for all work in the lane, in addition to those of the work itself.
- `backoff` is a `RetryBackoff` from `@sozai/async`. A job can have its own. It replaces the whole default, so there is no jitter unless you give `jitter` again. Jitter keeps many jobs from trying again at the same moment.

An unknown lane or an invalid setting throws a `RangeError`.

If several runs wait, the one that has waited longest and may run now starts first. An `every` that falls due while it cannot run runs once when it can, and its next interval starts after that run.

- A job must not wait for another job in the same limited lane. If all places are taken by jobs that wait like this, none of them can go on.
- A callback keeps its place until it has really ended, also after `cancel()`. A callback that ignores its signal therefore blocks the place.
- An attached scheduler follows the lanes and conditions of its host. Its own apply only while it is not attached.
- A callback that runs while its scheduler moves to another host keeps its place in the old tree. The new tree can therefore exceed its limit until that callback ends.
- `keepAlive: true` does not keep the process alive while a run waits for a condition or for a place in its lane.

## Jobs

A job is work that runs when asked, runs again if it was asked during a run, and is tried again after a failure. It never runs twice at the same time.

```ts
import { createScheduler, type JobDecision } from '@sozai/scheduler'

declare function scan(signal: AbortSignal): Promise<void>
declare function isTemporary(error: unknown): boolean

const scheduler = createScheduler()

const scanning = scheduler.job({
  name: 'scan',
  lane: 'background',
  classify: (error): JobDecision => (isTemporary(error) ? 'retry' : 'stop'),
  run: ({ signal }) => scan(signal),
})

scanning.trigger()
```

**Only work that is safe to repeat may be a job.** A failed run is started again from the beginning, and nothing knows how far the last one came. An interrupted sync of a connector is an example of work that may not be a job: it may already have changed data on the other side, and a second run would do so again.

| Parameter | Description |
| --- | --- |
| `run` | The work. It gets `{ signal, attempt }`. `attempt` is `1` for the first run and grows with each failed one. It starts at `1` again after a success or `'stop'` |
| `classify` | Decides what follows an error, see below. It is synchronous |
| `name` | Name used in `pending()` and in events. Default `'job'` |
| `lane`, `requires` | See [lanes](#lanes) and [conditions](#conditions) |
| `backoff` | Delays between retries. By default those of the lane |
| `keepAlive` | Whether a waiting retry keeps a Node.js process alive. Default `false` |

`classify` is required, because retries have no limit. It returns one of these:

- `'retry'`: try again after the next delay.
- `{ afterMs }`: try again after this time and not before it, for example because a server asked for the wait. It counts as a failure for the delays that follow.
- `'stop'`: do not try again. The error is reported with [`taskFailed`](#errors), and the job waits for the next trigger.

If `classify` throws or returns anything else, both errors are reported and the job stops as with `'stop'`. Errors that lead to a retry are not reported. After `cancel()` or dispose, `classify` is not called.

| Member | Description |
| --- | --- |
| `trigger()` | Asks for a run. Any number of triggers before a run starts cause one run, and any number during a run cause one more. While a retry waits for its delay, a trigger runs the job at once, but not before `afterMs` has passed. Does nothing after `cancel()` or dispose |
| `state` | `'idle'`, `'running'` or `'waiting'`. A job waits when it was asked to run or when a retry is due later |
| `idle()` | Resolves when no run is active or asked for. A waiting retry does not count |
| `settled()` | Like `idle()`, but also waits for retries |
| `cancel()` | Ends the job for good and aborts a running callback |
| `cancelled` | Whether the job or its scheduler has been stopped |

After `cancel()` or dispose, `idle()` and `settled()` resolve at once, while `state` stays `'running'` until the callback has ended. To wait for the callback, use the `dispose()` of the scheduler.

A trigger during a run also skips the delay if that run fails, but not the wait of `{ afterMs }`. Work that triggers itself must therefore not fail in a loop, because it would run again and again without a wait.

When a condition that a job requires becomes true, a waiting retry runs at once and the delays start from the shortest again, as with [`wake`](#wake). This also holds for a retry whose delay or `afterMs` ended while the condition was false. Within 5 s of the last time this happened, such a retry still runs at once, but the delays go on growing. After a retry that only waited for a place in its lane, they go on growing too.

A condition that becomes true during a run counts as well, because the run may have begun without the network. If that run ends in `'retry'`, the next attempt starts at once in the same way.

`run` must not wait for `idle()` or `settled()` of its own job. They resolve only after the run has ended, so neither would ever end.

`run` must wait for something, such as a timer or a request, before it triggers its own job again, or calls `wake()`, without end. Otherwise it keeps the process busy, and no timer or input gets a turn.

## Wake

`wake()` runs the waiting retries of a scheduler and everything below it at once, and their delays start from the shortest again. The host calls it when a failure is likely to be over, for example when the network has changed or the computer resumes.

```ts
import { createScheduler } from '@sozai/scheduler'

declare function onResume(listener: () => void): void
declare function checkConnection(): void

const scheduler = createScheduler({ name: 'app' })
const client = scheduler.scope('client')

client.events.on('wake', () => checkConnection())
onResume(() => scheduler.wake())
```

- Attempts that are brought forward by `wake()`, or by a condition that becomes true, are at least 5 s apart for each job. One that comes sooner is kept and runs at the end of that time, if the normal retry is not due earlier. A network that keeps changing therefore causes no flood of attempts.
- For a job that is running, `wake()` is remembered until the run ends. If the run ends in `'retry'`, the next attempt starts at once, because the run may have used a connection that is gone. The 5 s apply here too. After a success, `'stop'` or a trigger during the run, it no longer counts.
- `wake()` does nothing for a job that is idle or that has been asked to run and has not started yet. Other tasks ignore it.
- A wake that a stronger rule holds back is forgotten: during the wait of `{ afterMs }`, also if it comes during the run before that wait, or when the normal retry is due before the 5 s are over. That retry then starts without a reset, also if a full lane holds it back further. A condition that becomes true follows the same rule.
- An attempt that a condition or a full lane holds back starts as soon as it can, also when its delay has long ended. The delays then start from the shortest again if `wake()` was called while it was held back, or had brought it forward. This happens at most once per 5 s, together with the attempts above.
- `attempt` goes on counting.

The scheduler and each one below it emit a `wake` event before their jobs run, also if they have no jobs. Several calls in the same tick cause one event for each scheduler. A disposed scheduler emits none. A module with an open connection can use the event to check that the connection still works. A listener must not call `wake()` every time it is called, because each call causes another event, without end.

### Which rule wins

From strongest to weakest:

1. Dispose and cancel.
2. Required conditions and the limit of the lane.
3. `{ afterMs }`.
4. At least 5 s between attempts that `wake()` or a condition brings forward. A trigger is not held back by this.
5. What brings a run forward: `wake()`, a condition that becomes true, a trigger.
6. The normal delay.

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
| For | A client or engine that uses the shared scheduler | A module that needs its own clock, logger or dispose limit |
| Clock, timer functions, `random` and logger | The parent's | Its own |
| Lanes and conditions | The parent's | The parent's while it is attached |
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
- `after`, `every`, `alarm` and `job` return a cancelled task or job, because calls during shutdown are normal. `wake` does nothing. `scope` returns a disposed scope. `sleep` rejects and `deadline` returns an aborted signal.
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

The delays of jobs are random, unless their `backoff` has no `jitter`. A test can also pass `random` to `createScheduler` to make them predictable.

An empty `pending()` after shutdown is the standard teardown check. To check that a module uses the scheduler it was given, start its timed work and look for it in `pending()`.
