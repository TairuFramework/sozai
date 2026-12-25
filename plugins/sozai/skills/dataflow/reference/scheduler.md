# @sozai/scheduler

Timers and lifetime for scheduled work: one scheduler owns every timer a module starts, so that disposing it stops them all. Full behaviour and limits: `packages/scheduler/README.md`.

## Exports

| Export | Kind | Description |
| --- | --- | --- |
| `createScheduler` | function | `createScheduler({ name?, monotonicNow?, timers?, logger?, disposeTimeoutMs? })` |
| `createTestClock` | function | `createTestClock({ now? })` returns `now`, `monotonicNow`, `timers` and `advance(ms)` |
| `Scheduler` | type | `after`, `every`, `alarm`, `sleep`, `deadline`, `scope`, `attach`, `pending`, `dispose`, `events`, `signal` |
| `Task`, `Alarm`, `Deadline` | type | What `after` and `every`, `alarm`, and `deadline` return |
| `PendingTask`, `ScheduledFn`, `SchedulerEvents`, `SchedulerParams`, `TaskKind`, `TestClock`, `TimerHandle`, `Timers` and the option types | type | Building blocks of the signatures above |

## When to use

- A module starts timers that must all stop when it is disposed.
- A delay, a repeat, a debounce or a request time limit, in place of `setTimeout`, `setInterval` or `AbortSignal.timeout()`.
- Timed code that tests run without real waiting.

A package that accepts a `Runtime` takes its scheduler from it, with `getScheduler(runtime).scope('<name>')` (see `/sozai:runtime`), and disposes only that scope.

## When not to use

- A time limit on the shutdown itself. A disposed scheduler starts no timers for you. Use `raceAttempt` or `ScheduledTimeout` from `@sozai/async`.
- Retries with typed failures. Use `@sozai/execution`.

## Example

```typescript
import { createScheduler } from '@sozai/scheduler'

declare function refresh(signal: AbortSignal): Promise<void>

const scheduler = createScheduler({ name: 'app' })
const client = scheduler.scope('client')

client.every(60_000, refresh, { name: 'refresh' })

await client.dispose()
```
