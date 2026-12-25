import { CancelInterruption } from '@sozai/async'

import type { Entry, SchedulerNode } from './node.js'
import { type ArmedTimer, armTimer } from './timer.js'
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

function assertDelay(delayMs: number): void {
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError('delayMs must be a finite number of at least 0')
  }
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
    this.#entry = { name, kind, state: 'waiting', clear: () => this.clear() }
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
    if (this.#cancelled) {
      return
    }
    this.#disarm()
    const { monotonicNow, timers } = this.#node
    this.#entry.dueAt = monotonicNow() + delayMs
    this.#timer = armTimer({
      delayMs,
      keepAlive: this.#keepAlive,
      monotonicNow,
      timers,
      onDue: () => this.#onDue(),
    })
    this.#node.track(this.#entry)
  }

  clear(): void {
    this.#disarm()
    if (this.#entry.state === 'waiting') {
      this.#node.untrack(this.#entry)
    }
  }

  cancel(): void {
    if (this.#cancelled || this.#isFinished) {
      return
    }
    this.#cancelled = true
    this.clear()
    this.#entry.close?.(new CancelInterruption({ message: 'Task cancelled' }))
  }

  [Symbol.dispose](): void {
    this.cancel()
  }

  #disarm(): void {
    this.#timer?.clear()
    this.#timer = undefined
    this.#dueDuringRun = false
    this.#entry.dueAt = undefined
  }

  #onDue(): void {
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
      return task.cancelled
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
