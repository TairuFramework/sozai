# @sozai/scheduler

Timers and lifetime for scheduled work: one scheduler owns every timer a module starts, so that disposing it stops them all. Full behaviour and limits: `packages/scheduler/README.md`.

## Exports

| Export | Kind | Description |
| --- | --- | --- |
| `createScheduler` | function | `createScheduler({ name?, monotonicNow?, timers?, random?, logger?, disposeTimeoutMs?, conditions?, lanes? })` |
| `createConditions` | function | `createConditions({ [name]: { initial?, start? } }, { logger? })` returns `source` for schedulers and `set(name, value)` for the host |
| `createTestClock` | function | `createTestClock({ now? })` returns `now`, `monotonicNow`, `timers` and `advance(ms)` |
| `Scheduler` | type | `after`, `every`, `alarm`, `job`, `sleep`, `deadline`, `scope`, `attach`, `pending`, `wake`, `dispose`, `events`, `signal` |
| `Task`, `Alarm`, `Deadline` | type | What `after` and `every`, `alarm`, and `deadline` return |
| `Job`, `JobParams`, `JobDecision` | type | What `job` returns (`trigger`, `state`, `idle`, `settled`, `cancel`), what it takes, and what `classify` returns: `'stop'`, `'retry'` or `{ afterMs }` |
| `Conditions`, `ConditionsSource`, `ConditionDefinition` | type | What `createConditions` returns and takes |
| `Lane`, `LaneSettings` | type | `'urgent'`, `'default'` or `'background'`, and what a host can change: `backoff`, `limit`, `requires` |
| `PendingTask`, `ScheduledFn`, `SchedulerEvents`, `SchedulerParams`, `TaskKind`, `TestClock`, `TimerHandle`, `Timers` and the option types | type | Building blocks of the signatures above |

## When to use

- A module starts timers that must all stop when it is disposed.
- A delay, a repeat, a debounce or a request time limit, in place of `setTimeout`, `setInterval` or `AbortSignal.timeout()`.
- Work that is asked for, never overlaps itself and is retried without a limit: `job`. The host calls `wake()` when the network changes or the computer resumes.
- Work that must wait for a fact such as `online`, or that must not all run at once: `requires` and `lane` on `job` and `every`.
- Timed code that tests run without real waiting.

A package that accepts a `Runtime` takes its scheduler from it, with `getScheduler(runtime).scope('<name>')` (see `/sozai:runtime`), and disposes only that scope.

## When not to use

- A time limit on the shutdown itself. A disposed scheduler starts no timers for you. Use `raceAttempt` or `ScheduledTimeout` from `@sozai/async`.
- Work that is not safe to repeat, such as an interrupted connector sync. It must not be a `job`.
- Retries of one call with a limit or typed failures. Use `@sozai/execution`.

## Example

```typescript
import { createScheduler } from '@sozai/scheduler'

declare function refresh(signal: AbortSignal): Promise<void>

const scheduler = createScheduler({ name: 'app' })
const client = scheduler.scope('client')

client.every(60_000, refresh, { name: 'refresh' })

await client.dispose()
```

## Example: job with a condition

```typescript
import { createConditions, createScheduler } from '@sozai/scheduler'

declare function watchNetwork(set: (value: boolean) => void): () => void
declare function isTemporary(error: unknown): boolean
declare function refresh(signal: AbortSignal): Promise<void>

const conditions = createConditions({ online: { start: (set) => watchNetwork(set) } })
const scheduler = createScheduler({ name: 'app', conditions: conditions.source })

const refreshing = scheduler.job({
  name: 'refresh',
  lane: 'background',
  requires: ['online'],
  classify: (error) => (isTemporary(error) ? 'retry' : 'stop'),
  run: ({ signal }) => refresh(signal),
})

refreshing.trigger()
await refreshing.idle()
```

A job must not wait for another job in the same limited lane. A condition that nobody set up counts as true. When a required condition becomes true, or after `wake()`, a waiting retry runs as soon as it can and the delays start from the shortest again, at most once per 5 s for each job. If this happens during a run that ends in `'retry'`, the next attempt starts at once. A trigger during a run that fails skips the delay, so work that triggers itself must not fail in a loop. Inside `run`, never wait for `idle()` or `settled()` of the same job.

A job needs its conditions only until it is idle, so their checks start again with each separate trigger. Give a condition whose check reports late an `initial` value, or let the host hold it. A host that changes `backoff` of a lane gives `jitter` again, otherwise there is none. In a custom `ConditionsSource`, `get`, `hold`, its release function and the subscription to `changed` must not throw.
