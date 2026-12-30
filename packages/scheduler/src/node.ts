import { type Deferred, DisposeInterruption, defer } from '@sozai/async'
import { EventEmitter } from '@sozai/event'
import type { Logger, Reporter } from '@sozai/log'

import { type Gate, NodeGate, RootGate } from './gate.js'
import {
  type ArmedTimer,
  type ArmTimerParams,
  armTimer,
  assertDelay,
  type TimerSettings,
} from './timer.js'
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
  startOrder?: number
  clear(): void
  close?(reason: unknown): void
  wake?(): void
}

export type SchedulerNodeParams = {
  name: string
  logger: Logger
  reporter?: Reporter
  monotonicNow: () => number
  timers?: Timers
  random?: () => number
  disposeTimeoutMs?: number | false
  rootGate?: RootGate
}

type Settings = SchedulerNodeParams & { disposeTimeoutMs: number | false; rootGate: RootGate }

type Disposal = Deferred<void> & { reason: unknown }

type TrackedTask = { order: number; task: PendingTask }

let orderCount = 0

const wokenNodes = new Map<SchedulerNode, number>()

function describeTask({ name, scope }: Pick<PendingTask, 'name' | 'scope'>): string {
  return `"${name}" in ${scope.join('/')}`
}

type RunParams = { entry: Entry; fn: ScheduledFn; onEnd?: () => void }

type LogErrorParams = { message: string; data: Record<string, unknown>; details?: string }

export class SchedulerNode {
  #children = new Set<SchedulerNode>()
  #controller = new AbortController()
  #disposal: Disposal | undefined
  #entries = new Map<Entry, number>()
  #events: EventEmitter<SchedulerEvents>
  #gate: NodeGate
  #params: Settings
  #parent: SchedulerNode | undefined
  #timerSettings: TimerSettings

  constructor(params: SchedulerNodeParams) {
    const {
      logger,
      monotonicNow,
      timers,
      disposeTimeoutMs = DEFAULT_DISPOSE_TIMEOUT_MS,
      rootGate = new RootGate(),
    } = params
    if (disposeTimeoutMs !== false) {
      assertDelay(disposeTimeoutMs, 'disposeTimeoutMs')
    }
    this.#events = new EventEmitter({ logger })
    this.#gate = new NodeGate(rootGate)
    this.#params = { ...params, disposeTimeoutMs, rootGate }
    this.#timerSettings = {
      monotonicNow,
      timers,
      onClearFailed: (error) =>
        this.#logError({ message: 'Scheduler timer not cleared', data: { error } }),
    }
  }

  get name(): string {
    return this.#params.name
  }

  get #path(): Array<string> {
    return this.#parent === undefined ? [this.name] : [...this.#parent.#path, this.name]
  }

  get events(): EventEmitter<SchedulerEvents> {
    return this.#events
  }

  get gate(): Gate {
    return this.#gate
  }

  get monotonicNow(): () => number {
    return this.#params.monotonicNow
  }

  get random(): (() => number) | undefined {
    return this.#params.random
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

  startTimer(params: ArmTimerParams): ArmedTimer {
    return armTimer(this.#timerSettings, params)
  }

  track(entry: Entry): void {
    if (!this.#entries.has(entry)) {
      this.#entries.set(entry, orderCount++)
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
    const { disposeTimeoutMs = this.#params.disposeTimeoutMs } = options
    const scope = new SchedulerNode({ ...this.#params, name, disposeTimeoutMs })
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
    child.#moveGates(this.#gate.root)
    return () => {
      if (attached && !this.closed) {
        attached = false
        child.#leaveParent()
        child.#moveGates(child.#params.rootGate)
      }
    }
  }

  wake(): void {
    if (wokenNodes.size === 0) {
      void Promise.resolve().then(() => SchedulerNode.#wakeAll())
    }
    wokenNodes.set(this, orderCount++)
  }

  dispose(reason: unknown = new DisposeInterruption()): Promise<void> {
    if (this.#disposal !== undefined) {
      return this.#disposal.promise
    }
    const disposal: Disposal = { ...defer<void>(), reason }
    const closing = this.#listSubtree().filter((node) => !node.closed)
    for (const node of closing) {
      node.#disposal = node === this ? disposal : { ...defer<void>(), reason }
      node.#gate.close()
    }
    const waits = closing.map((node) => ({ node, running: node.#collectRunning() }))
    const entries = closing.flatMap((node) => Array.from(node.#entries.keys()))
    for (const entry of entries) {
      entry.clear()
    }

    for (const node of closing) {
      node.#guard('Scheduler abort failed', () => node.#controller.abort(reason))
    }
    for (const entry of entries) {
      this.#guard('Scheduler abort failed', () => entry.close?.(reason))
    }
    for (const node of closing) {
      node.#guard('Scheduler conditions not released', () => node.#gate.releaseHolds())
    }
    for (const { node, running } of waits) {
      node.#finishDispose(running)
    }
    return disposal.promise
  }

  reportFailure({ name, kind }: Entry, error: unknown): void {
    const failure = { name, kind, scope: this.#path, error }
    this.#events.fire('taskFailed', failure)
    this.#logError({
      message: 'Scheduled task failed',
      data: failure,
      details: describeTask(failure),
    })
  }

  async run({ entry, fn, onEnd }: RunParams): Promise<void> {
    if (this.closed) {
      return
    }
    const controller = new AbortController()
    const settled = defer<void>()
    entry.state = 'running'
    entry.startOrder = orderCount++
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
        this.reportFailure(entry, error)
      }
    }
    onEnd?.()
    entry.state = 'waiting'
    entry.settled = undefined
    entry.close = undefined
    if (entry.dueAt === undefined) {
      this.untrack(entry)
    }
    settled.resolve()
  }

  static #wakeAll(): void {
    const woken = new Map(wokenNodes)
    wokenNodes.clear()
    const nodes = new Set(Array.from(woken.keys()).flatMap((node) => node.#listSubtree()))
    for (const node of nodes) {
      const wakeOrder = node.#findWakeOrder(woken)
      if (!node.closed && wakeOrder !== undefined) {
        node.#events.fire('wake', {})
        for (const entry of node.#entries.keys()) {
          if (entry.startOrder === undefined || entry.startOrder < wakeOrder) {
            entry.wake?.()
          }
        }
      }
    }
  }

  #findWakeOrder(woken: ReadonlyMap<SchedulerNode, number>): number | undefined {
    let latest: number | undefined
    for (let node: SchedulerNode | undefined = this; node !== undefined; node = node.#parent) {
      const order = woken.get(node)
      if (order !== undefined && (latest === undefined || order > latest)) {
        latest = order
      }
    }
    return latest
  }

  #isExpected(error: unknown, { aborted, reason }: AbortSignal): boolean {
    return (
      aborted &&
      (error === reason ||
        (this.closed && error === this.disposeReason) ||
        (error as { name?: unknown } | undefined | null)?.name === 'AbortError')
    )
  }

  #listSubtree(): Array<SchedulerNode> {
    return [this, ...Array.from(this.#children).flatMap((child) => child.#listSubtree())]
  }

  #listTracked(parentPath: Array<string>): Array<TrackedTask> {
    const scope = [...parentPath, this.name]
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
      limit?.clear()
      this.#leaveParent()
      this.#disposal?.resolve()
    })
    const { disposeTimeoutMs } = this.#params
    if (disposeTimeoutMs === false) {
      return
    }
    const onLimit = () => {
      this.#reportTimeout()
      this.#disposal?.resolve()
    }
    const onFailed = (error: unknown) => {
      this.#logError({ message: 'Scheduler dispose limit not started', data: { error } })
      onLimit()
    }
    try {
      limit = this.startTimer({
        delayMs: disposeTimeoutMs,
        keepAlive: false,
        onDue: onLimit,
        onFailed,
      })
    } catch (error) {
      onFailed(error)
    }
  }

  #moveGates(root: RootGate): void {
    const gates = this.#listSubtree().map((node) => node.#gate)
    NodeGate.move(gates, root)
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
      this.#logError({ message, data: { error } })
    }
  }

  #reportTimeout(): void {
    const timeout = { running: this.pending() }
    this.#events.fire('disposeTimedOut', timeout)
    const running = timeout.running.map(describeTask).join(', ')
    const details = `${this.#path.join('/')} still runs ${running}`
    this.#logError({ message: 'Scheduler dispose timed out', data: timeout, details })
  }

  #logError({ message, data, details }: LogErrorParams): void {
    const { logger, reporter } = this.#params
    try {
      if (reporter !== undefined && details !== undefined) {
        reporter(`${message}: ${details}`, data.error)
      } else {
        logger.error(message, data)
      }
    } catch {}
  }
}
