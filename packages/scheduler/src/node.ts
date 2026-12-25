import { type Deferred, DisposeInterruption, defer } from '@sozai/async'
import { EventEmitter } from '@sozai/event'
import type { Logger } from '@sozai/log'

import { type ArmedTimer, armTimer, assertDelay } from './timer.js'
import type {
  PendingTask,
  ScheduledFn,
  SchedulerEvents,
  ScopeOptions,
  TaskKind,
  Timers,
} from './types.js'

const DEFAULT_DISPOSE_TIMEOUT_MS = 5000

export type Entry = {
  name: string
  kind: TaskKind
  state: 'waiting' | 'running'
  dueAt?: number
  settled?: Promise<void>
  clear(): void
  close?(reason: unknown): void
}

export type SchedulerNodeParams = {
  name: string
  logger: Logger
  monotonicNow: () => number
  timers?: Timers
  disposeTimeoutMs?: number | false
}

type Disposal = Deferred<void> & { reason: unknown }

type TrackedTask = { order: number; task: PendingTask }

let trackedCount = 0

export class SchedulerNode {
  #children = new Set<SchedulerNode>()
  #controller = new AbortController()
  #disposal: Disposal | undefined
  #disposeTimeoutMs: number | false
  #entries = new Map<Entry, number>()
  #events: EventEmitter<SchedulerEvents>
  #logger: Logger
  #monotonicNow: () => number
  #name: string
  #parent: SchedulerNode | undefined
  #timers: Timers | undefined

  constructor(params: SchedulerNodeParams) {
    const { disposeTimeoutMs = DEFAULT_DISPOSE_TIMEOUT_MS } = params
    if (disposeTimeoutMs !== false) {
      assertDelay(disposeTimeoutMs, 'disposeTimeoutMs')
    }
    this.#disposeTimeoutMs = disposeTimeoutMs
    this.#events = new EventEmitter({ logger: params.logger })
    this.#logger = params.logger
    this.#monotonicNow = params.monotonicNow
    this.#name = params.name
    this.#timers = params.timers
  }

  get name(): string {
    return this.#name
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

  get children(): ReadonlySet<SchedulerNode> {
    return this.#children
  }

  get closed(): boolean {
    return this.#disposal !== undefined
  }

  get disposeReason(): unknown {
    return this.#disposal?.reason
  }

  track(entry: Entry): void {
    if (!this.#entries.has(entry)) {
      this.#entries.set(entry, trackedCount++)
    }
  }

  untrack(entry: Entry): void {
    this.#entries.delete(entry)
  }

  pending(): Array<PendingTask> {
    return this.#listTracked([])
      .sort((a, b) => a.order - b.order)
      .map(({ task }) => task)
  }

  createScope(name: string, options: ScopeOptions = {}): SchedulerNode {
    const scope = new SchedulerNode({
      name,
      logger: this.#logger,
      monotonicNow: this.#monotonicNow,
      timers: this.#timers,
      disposeTimeoutMs: options.disposeTimeoutMs ?? this.#disposeTimeoutMs,
    })
    this.attach(scope)
    return scope
  }

  attach(child: SchedulerNode): () => void {
    for (let node: SchedulerNode | undefined = this; node !== undefined; node = node.#parent) {
      if (node === child) {
        throw new Error('Scheduler cannot be attached to itself or its own child')
      }
    }
    if (child.#parent !== undefined) {
      throw new Error('Scheduler is already attached')
    }
    if (this.closed) {
      void child.dispose(this.disposeReason)
      return () => {}
    }
    if (child.closed && child.#collectRunning().length === 0) {
      return () => {}
    }
    child.#parent = this
    this.#children.add(child)
    let attached = true
    return () => {
      if (attached && !this.closed) {
        attached = false
        child.#leaveParent()
      }
    }
  }

  dispose(reason: unknown = new DisposeInterruption()): Promise<void> {
    if (this.#disposal !== undefined) {
      return this.#disposal.promise
    }
    const disposal: Disposal = { ...defer<void>(), reason }
    const closing = this.#listSubtree().filter((node) => !node.closed)
    for (const node of closing) {
      node.#disposal = node === this ? disposal : { ...defer<void>(), reason }
    }
    const waits = closing.map((node) => ({ node, running: node.#collectRunning() }))
    const entries = closing.flatMap((node) => Array.from(node.#entries.keys()))
    for (const entry of entries) {
      this.#guard('Scheduler timer not cleared', () => entry.clear())
    }

    for (const node of closing) {
      node.#guard('Scheduler abort failed', () => node.#controller.abort(reason))
    }
    for (const entry of entries) {
      this.#guard('Scheduler abort failed', () => entry.close?.(reason))
    }
    for (const { node, running } of waits) {
      node.#finishDispose(running)
    }
    return disposal.promise
  }

  async run(entry: Entry, fn: ScheduledFn): Promise<void> {
    const controller = new AbortController()
    const settled = defer<void>()
    entry.state = 'running'
    entry.dueAt = undefined
    entry.settled = settled.promise
    entry.close = (reason) => controller.abort(reason)
    this.track(entry)
    try {
      const result = fn(controller.signal)
      if (result !== undefined) {
        await result
      }
    } catch (error) {
      if (!this.#isExpected(error, controller.signal)) {
        this.#reportFailure(entry, error)
      }
    } finally {
      entry.state = 'waiting'
      entry.settled = undefined
      entry.close = undefined
      if (entry.dueAt === undefined) {
        this.untrack(entry)
      }
      settled.resolve()
    }
  }

  #isExpected(error: unknown, { aborted, reason }: AbortSignal): boolean {
    return aborted && (error === reason || (this.closed && error === this.disposeReason))
  }

  #listSubtree(): Array<SchedulerNode> {
    return [this, ...Array.from(this.#children).flatMap((child) => child.#listSubtree())]
  }

  #listTracked(parentPath: Array<string>): Array<TrackedTask> {
    const scope = [...parentPath, this.#name]
    const own = Array.from(this.#entries, ([{ name, kind, state, dueAt }, order]) => ({
      order,
      task: { name, kind, scope, state, ...(dueAt === undefined ? {} : { dueAt }) },
    }))
    return [...own, ...Array.from(this.#children).flatMap((child) => child.#listTracked(scope))]
  }

  #collectRunning(): Array<Promise<void>> {
    return this.#listSubtree()
      .flatMap((node) => Array.from(node.#entries.keys(), ({ settled }) => settled))
      .filter((settled) => settled !== undefined)
  }

  #finishDispose(running: Array<Promise<void>>): void {
    if (running.length === 0) {
      this.#leaveParent()
      this.#disposal?.resolve()
      return
    }
    let limit: ArmedTimer | undefined
    void Promise.all(running).then(() => {
      this.#guard('Scheduler timer not cleared', () => limit?.clear())
      this.#leaveParent()
      this.#disposal?.resolve()
    })
    if (this.#disposeTimeoutMs === false) {
      return
    }
    const onLimit = () => {
      this.#reportTimeout()
      this.#disposal?.resolve()
    }
    try {
      limit = armTimer({
        delayMs: this.#disposeTimeoutMs,
        keepAlive: false,
        monotonicNow: this.#monotonicNow,
        timers: this.#timers,
        onDue: onLimit,
      })
    } catch (error) {
      this.#logError('Scheduler dispose limit not started', { error })
      onLimit()
    }
  }

  #leaveParent(): void {
    if (this.#parent !== undefined) {
      this.#parent.#children.delete(this)
      this.#parent = undefined
    }
  }

  #guard(message: string, fn: () => void): void {
    try {
      fn()
    } catch (error) {
      this.#logError(message, { error })
    }
  }

  #reportTimeout(): void {
    const timeout = { running: this.pending() }
    this.#events.fire('disposeTimedOut', timeout)
    this.#logError('Scheduler dispose timed out', timeout)
  }

  #reportFailure({ name, kind }: Entry, error: unknown): void {
    const failure = { name, kind, scope: [this.#name], error }
    this.#events.fire('taskFailed', failure)
    this.#logError('Scheduled task failed', failure)
  }

  #logError(message: string, data: Record<string, unknown>): void {
    try {
      this.#logger.error(message, data)
    } catch {}
  }
}
