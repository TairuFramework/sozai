import { CancelInterruption } from '@sozai/async'

import type { Entry, SchedulerNode } from './node.js'
import { type ArmedTimer, armTimer, assertDelay } from './timer.js'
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
}

class TimedTask implements Task {
  #entry: Entry
  #fn: ScheduledFn
  #keepAlive: boolean
  #node: SchedulerNode
  #cancelled = false
  #dueDuringRun = false
  #timer: ArmedTimer | undefined

  constructor({ node, kind, name = kind, keepAlive, fn }: TimedTaskParams) {
    this.#node = node
    this.#keepAlive = keepAlive
    this.#fn = fn
    this.#entry = { name, kind, state: 'waiting', clear: () => this.#stop() }
  }

  get cancelled(): boolean {
    return this.#cancelled
  }

  get dueAt(): number | undefined {
    return this.#entry.dueAt
  }

  get #isFinished(): boolean {
    const { kind, state, dueAt } = this.#entry
    return kind === 'after' && state === 'waiting' && dueAt === undefined
  }

  arm(delayMs: number): void {
    if (this.#node.closed) {
      this.#stop()
    }
    if (this.#cancelled) {
      return
    }
    this.clear()
    const { monotonicNow, timers } = this.#node
    const dueAt = monotonicNow() + delayMs
    this.#timer = armTimer({
      delayMs,
      keepAlive: this.#keepAlive,
      monotonicNow,
      timers,
      onDue: () => this.#onDue(),
    })
    this.#entry.dueAt = dueAt
    this.#node.track(this.#entry)
  }

  clear(): void {
    const timer = this.#timer
    this.#timer = undefined
    this.#dueDuringRun = false
    this.#entry.dueAt = undefined
    if (this.#entry.state === 'waiting') {
      this.#node.untrack(this.#entry)
    }
    timer?.clear()
  }

  cancel(): void {
    if (this.#cancelled || this.#isFinished) {
      return
    }
    this.#stop()
    this.#entry.close?.(new CancelInterruption({ message: 'Task cancelled' }))
  }

  [Symbol.dispose](): void {
    this.cancel()
  }

  #stop(): void {
    this.#cancelled = true
    this.clear()
  }

  #onDue(): void {
    if (this.#cancelled) {
      return
    }
    this.#timer = undefined
    if (this.#entry.state === 'running') {
      this.#dueDuringRun = true
    } else {
      void this.#run()
    }
  }

  async #run(): Promise<void> {
    do {
      this.#dueDuringRun = false
      await this.#node.run(this.#entry, this.#fn)
    } while (this.#dueDuringRun)
  }
}

export function createAfter(
  node: SchedulerNode,
  delayMs: number,
  fn: ScheduledFn,
  options: TaskOptions = {},
): Task {
  const { name, keepAlive = true, until } = options
  assertDelay(delayMs)
  const task = new TimedTask({ node, kind: 'after', name, keepAlive, fn })
  task.arm(delayMs)
  if (until !== undefined) {
    const cancel = () => task.cancel()
    void Promise.resolve(until).then(cancel, cancel)
  }
  return task
}

export function createEvery(
  node: SchedulerNode,
  intervalMs: number,
  fn: ScheduledFn,
  options: EveryOptions = {},
): Task {
  const { name, keepAlive = false, immediate = false } = options
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError('intervalMs must be a finite number above 0')
  }
  const task = new TimedTask({
    node,
    kind: 'every',
    name,
    keepAlive,
    fn: async (signal) => {
      try {
        await fn(signal)
      } finally {
        task.arm(intervalMs)
      }
    },
  })
  task.arm(immediate ? 0 : intervalMs)
  return task
}

export function createAlarm(
  node: SchedulerNode,
  fn: ScheduledFn,
  options: AlarmOptions = {},
): Alarm {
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
