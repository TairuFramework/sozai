/// <reference lib="esnext.disposable" preserve="true" />
import type { MaybePromise, RetryBackoff } from '@sozai/async'
import type { EventsSource } from '@sozai/event'
import type { Logger } from '@sozai/log'

export type TimerHandle = unknown

export type Timers = {
  setTimeout: (fn: () => void, delayMs: number) => TimerHandle
  clearTimeout: (handle: TimerHandle) => void
}

export type Lane = 'urgent' | 'default' | 'background'

export type LaneSettings = {
  backoff: RetryBackoff
  limit: number | false
  requires: Array<string>
}

export type LaneOptions = { lane?: Lane; requires?: Array<string> }

export type SchedulerParams = {
  name?: string
  now?: () => number
  monotonicNow?: () => number
  random?: () => number
  timers?: Timers
  logger?: Logger
  disposeTimeoutMs?: number | false
  conditions?: ConditionsSource
  lanes?: Partial<Record<Lane, Partial<LaneSettings>>>
}

export type ConditionDefinition = {
  initial?: boolean
  start?: (set: (value: boolean) => void) => undefined | (() => void)
}

export type ConditionEvents = { changed: { name: string; value: boolean } }

export type ConditionsSource = {
  events: EventsSource<ConditionEvents>
  get(name: string): boolean | undefined
  hold(name: string): () => void
}

export type Conditions = { source: ConditionsSource; set(name: string, value: boolean): void }

export type ConditionsParams = { logger?: Logger }

export type ScheduledFn = (signal: AbortSignal) => MaybePromise<void>

export type TaskOptions = { name?: string; keepAlive?: boolean; until?: PromiseLike<unknown> }

export type EveryOptions = LaneOptions & {
  name?: string
  keepAlive?: boolean
  immediate?: boolean
}

export type AlarmOptions = { name?: string; keepAlive?: boolean }

export type SleepOptions = { name?: string; keepAlive?: boolean; signal?: AbortSignal }

export type DeadlineOptions = {
  name?: string
  keepAlive?: boolean
  signal?: AbortSignal
  message?: string
}

export type Task = Disposable & {
  readonly cancelled: boolean
  cancel(): void
}

export type Alarm = Task & {
  readonly isSet: boolean
  set(delayMs: number): void
  setEarlier(delayMs: number): void
  clear(): void
}

export type Deadline = { signal: AbortSignal; cancel(): void }

export type JobDecision = 'stop' | 'retry' | { afterMs: number }

export type JobRunParams = { signal: AbortSignal; attempt: number }

export type JobParams = LaneOptions & {
  name?: string
  backoff?: RetryBackoff
  keepAlive?: boolean
  classify: (error: unknown) => JobDecision
  run: (params: JobRunParams) => MaybePromise<void>
}

export type Job = Disposable & {
  readonly state: 'idle' | 'running' | 'waiting'
  readonly cancelled: boolean
  trigger(): void
  idle(): Promise<void>
  settled(): Promise<void>
  cancel(): void
}

export type TaskKind = 'after' | 'every' | 'alarm' | 'sleep' | 'deadline' | 'job'

export type PendingTask = {
  name: string
  kind: TaskKind
  scope: Array<string>
  state: 'waiting' | 'running'
  dueAt?: number
}

export type SchedulerEvents = {
  taskFailed: { name: string; kind: TaskKind; scope: Array<string>; error: unknown }
  disposeTimedOut: { running: Array<PendingTask> }
  wake: Record<string, never>
}

export type ScopeOptions = { disposeTimeoutMs?: number | false }

export type Scheduler = AsyncDisposable & {
  name: string
  signal: AbortSignal
  events: EventsSource<SchedulerEvents>
  after(delayMs: number, fn: ScheduledFn, options?: TaskOptions): Task
  every(intervalMs: number, fn: ScheduledFn, options?: EveryOptions): Task
  alarm(fn: ScheduledFn, options?: AlarmOptions): Alarm
  job(params: JobParams): Job
  sleep(delayMs: number, options?: SleepOptions): Promise<void>
  deadline(delayMs: number, options?: DeadlineOptions): Deadline
  scope(name: string, options?: ScopeOptions): Scheduler
  attach(scheduler: Scheduler): () => void
  pending(): Array<PendingTask>
  wake(): void
  dispose(reason?: unknown): Promise<void>
}
