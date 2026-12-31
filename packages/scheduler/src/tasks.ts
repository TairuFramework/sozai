import { CancelInterruption } from '@sozai/async'

import { createLaneConditions, type GateRequest, type LaneConditions } from './gate.js'
import type { Entry, SchedulerNode } from './node.js'
import { type ArmedTimer, assertDelay } from './timer.js'
import type {
  Alarm,
  AlarmOptions,
  EveryOptions,
  ScheduledFn,
  Task,
  TaskKind,
  TaskOptions,
} from './types.js'

type TimedTaskParams = {
  node: SchedulerNode
  kind: TaskKind
  name?: string
  keepAlive: boolean
  fn: ScheduledFn
  intervalMs?: number
  held?: LaneConditions
}

type TaskLink = { task?: Task }

function cancelOnceSettled(until: PromiseLike<unknown>, link: TaskLink): void {
  const cancel = () => link.task?.cancel()
  void Promise.resolve(until).then(cancel, cancel)
}

class TimedTask implements Task {
  #entry: Entry
  #fn: ScheduledFn
  #held: LaneConditions | undefined
  #intervalMs: number | undefined
  #keepAlive: boolean
  #link: TaskLink = { task: this }
  #node: SchedulerNode
  #cancelled = false
  #dueDuringRun = false
  #releaseHold: (() => void) | undefined
  #request: GateRequest | undefined
  #timer: ArmedTimer | undefined
  #version = 0

  constructor(params: TimedTaskParams) {
    const { node, kind, name = kind, keepAlive, fn, intervalMs, held } = params
    this.#node = node
    this.#keepAlive = keepAlive
    this.#fn = fn
    this.#intervalMs = intervalMs
    this.#held = held
    this.#entry = { name, kind, state: 'waiting', clear: () => this.#stop() }
  }

  get cancelled(): boolean {
    return this.#cancelled
  }

  get link(): TaskLink {
    return this.#link
  }

  get dueAt(): number | undefined {
    return this.#entry.dueAt
  }

  get #isFinished(): boolean {
    const { kind, state, dueAt } = this.#entry
    return kind === 'after' && state === 'waiting' && dueAt === undefined
  }

  hold(conditions: LaneConditions): void {
    try {
      this.#releaseHold = this.#node.gate.hold(conditions)
    } catch (error) {
      this.cancel()
      throw error
    }
  }

  arm(delayMs: number): void {
    if (this.#node.closed) {
      this.#stop()
    }
    if (this.#cancelled) {
      return
    }
    const version = this.#version + 1
    this.clear()
    const timer = this.#node.startTimer({
      delayMs,
      keepAlive: this.#keepAlive,
      onDue: () => this.#onDue(),
      onFailed: (error) => this.#fail(error),
    })
    if (this.#node.closed) {
      this.#stop()
    }
    if (this.#version !== version) {
      timer.clear()
      return
    }
    this.#timer = timer
    this.#entry.dueAt = timer.dueAt
    this.#node.track(this.#entry)
  }

  clear(): void {
    this.#version++
    this.#dueDuringRun = false
    this.#entry.dueAt = undefined
    if (this.#entry.state === 'waiting') {
      this.#node.untrack(this.#entry)
    }
    this.#timer?.clear()
  }

  cancel(): void {
    if (this.#isFinished || this.#node.closed) {
      return
    }
    this.#stop()
    this.#entry.close?.(new CancelInterruption({ message: 'Task cancelled' }))
    this.#releaseHold?.()
  }

  [Symbol.dispose](): void {
    this.cancel()
  }

  #stop(): void {
    this.#cancelled = true
    this.#link.task = undefined
    if (this.#request !== undefined) {
      this.#node.gate.withdraw(this.#request)
      this.#request = undefined
    }
    this.clear()
  }

  #fail(error: unknown): void {
    this.#stop()
    this.#node.reportFailure(this.#entry, error)
    this.#releaseHold?.()
  }

  #onDue(): void {
    if (this.#entry.state === 'running') {
      this.#dueDuringRun = true
    } else if (this.#held === undefined) {
      void this.#run()
    } else {
      this.#requestRun(this.#held)
    }
  }

  #requestRun(held: LaneConditions): void {
    const { gate } = this.#node
    const request: GateRequest = {
      held,
      start: () => {
        this.#request = undefined
        void this.#run().finally(() => gate.release(request))
      },
    }
    this.#request = request
    this.#entry.dueAt = undefined
    gate.request(request)
  }

  async #run(): Promise<void> {
    do {
      this.#dueDuringRun = false
      await this.#node.run({ entry: this.#entry, fn: this.#fn, onEnd: () => this.#armNext() })
    } while (this.#dueDuringRun)
    this.#link.task = undefined
  }

  #armNext(): void {
    if (this.#intervalMs === undefined) {
      return
    }
    try {
      this.arm(this.#intervalMs)
    } catch (error) {
      if (!this.#cancelled) {
        this.#fail(error)
      }
    }
  }
}

export type CreateAfterParams = {
  node: SchedulerNode
  delayMs: number
  fn: ScheduledFn
  options?: TaskOptions
}

export function createAfter({ node, delayMs, fn, options = {} }: CreateAfterParams): Task {
  const { name, keepAlive = true, until } = options
  assertDelay(delayMs)
  const task = new TimedTask({ node, kind: 'after', name, keepAlive, fn })
  task.arm(delayMs)
  if (until !== undefined) {
    cancelOnceSettled(until, task.link)
  }
  return task
}

export type CreateEveryParams = {
  node: SchedulerNode
  intervalMs: number
  fn: ScheduledFn
  options?: EveryOptions
}

export function createEvery({ node, intervalMs, fn, options = {} }: CreateEveryParams): Task {
  const { name, keepAlive = false, immediate = false } = options
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError('intervalMs must be a finite number above 0')
  }
  const held = createLaneConditions(options)
  const task = new TimedTask({ node, kind: 'every', name, keepAlive, fn, intervalMs, held })
  task.arm(immediate ? 0 : intervalMs)
  task.hold(held)
  return task
}

export type CreateAlarmParams = { node: SchedulerNode; fn: ScheduledFn; options?: AlarmOptions }

export function createAlarm({ node, fn, options = {} }: CreateAlarmParams): Alarm {
  const { name, keepAlive = false } = options
  const task = new TimedTask({ node, kind: 'alarm', name, keepAlive, fn })
  return {
    get cancelled() {
      return task.cancelled || node.closed
    },
    get isSet() {
      return task.dueAt !== undefined
    },
    set: (delayMs) => {
      assertDelay(delayMs)
      task.arm(delayMs)
    },
    setEarlier: (delayMs) => {
      assertDelay(delayMs)
      if (task.dueAt === undefined || node.monotonicNow() + delayMs < task.dueAt) {
        task.arm(delayMs)
      }
    },
    clear: () => task.clear(),
    cancel: () => task.cancel(),
    [Symbol.dispose]: () => task.cancel(),
  }
}
