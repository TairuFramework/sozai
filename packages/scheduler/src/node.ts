import { EventEmitter } from '@sozai/event'
import type { Logger } from '@sozai/log'

import type { PendingTask, ScheduledFn, SchedulerEvents, TaskKind, Timers } from './types.js'

export type Entry = {
  name: string
  kind: TaskKind
  state: 'waiting' | 'running'
  dueAt?: number
  clear(): void
  close?(reason: unknown): void
}

export type SchedulerNodeParams = {
  name: string
  logger: Logger
  monotonicNow: () => number
  timers?: Timers
}

export class SchedulerNode {
  closed = false
  #controller = new AbortController()
  #entries = new Set<Entry>()
  #events: EventEmitter<SchedulerEvents>
  #logger: Logger
  #monotonicNow: () => number
  #name: string
  #timers: Timers | undefined

  constructor(params: SchedulerNodeParams) {
    this.#events = new EventEmitter({ logger: params.logger })
    this.#logger = params.logger
    this.#monotonicNow = params.monotonicNow
    this.#name = params.name
    this.#timers = params.timers
  }

  get events(): EventEmitter<SchedulerEvents> {
    return this.#events
  }

  get monotonicNow(): () => number {
    return this.#monotonicNow
  }

  get timers(): Timers | undefined {
    return this.#timers
  }

  get signal(): AbortSignal {
    return this.#controller.signal
  }

  get path(): Array<string> {
    return [this.#name]
  }

  track(entry: Entry): void {
    this.#entries.add(entry)
  }

  untrack(entry: Entry): void {
    this.#entries.delete(entry)
  }

  pending(): Array<PendingTask> {
    return Array.from(this.#entries, ({ name, kind, state, dueAt }) => ({
      name,
      kind,
      scope: this.path,
      state,
      ...(dueAt === undefined ? {} : { dueAt }),
    }))
  }

  async run(entry: Entry, fn: ScheduledFn): Promise<void> {
    const controller = new AbortController()
    entry.state = 'running'
    entry.dueAt = undefined
    entry.close = (reason) => controller.abort(reason)
    this.track(entry)
    try {
      const result = fn(controller.signal)
      if (result !== undefined) {
        await result
      }
    } catch (error) {
      if (!controller.signal.aborted || error !== controller.signal.reason) {
        this.#reportFailure(entry, error)
      }
    } finally {
      entry.state = 'waiting'
      entry.close = undefined
      if (entry.dueAt === undefined) {
        this.untrack(entry)
      }
    }
  }

  #reportFailure({ name, kind }: Entry, error: unknown): void {
    const failure = { name, kind, scope: this.path, error }
    this.#events.fire('taskFailed', failure)
    try {
      this.#logger.error('Scheduled task failed', failure)
    } catch {}
  }
}
