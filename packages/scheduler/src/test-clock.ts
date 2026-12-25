import { assertDelay } from './timer.js'
import type { SchedulerParams, TimerHandle, Timers } from './types.js'

export type TestClockParams = { now?: number }

export type TestClock = Required<Pick<SchedulerParams, 'now' | 'monotonicNow' | 'timers'>> & {
  advance(ms: number): Promise<void>
}

type TestTimer = { dueAt: number; fn: () => void }

const FLUSH_TURNS = 20

async function flushMicrotasks(): Promise<void> {
  for (let turn = 0; turn < FLUSH_TURNS; turn++) {
    await Promise.resolve()
  }
}

export function createTestClock(params: TestClockParams = {}): TestClock {
  const start = params.now ?? 0
  const pending = new Map<TimerHandle, TestTimer>()
  let elapsed = 0

  const timers: Timers = {
    setTimeout: (fn, delayMs) => {
      const timer = { dueAt: elapsed + Math.max(0, delayMs || 0), fn }
      pending.set(timer, timer)
      return timer
    },
    clearTimeout: (handle) => {
      pending.delete(handle)
    },
  }

  function nextDue(until: number): TestTimer | undefined {
    let next: TestTimer | undefined
    for (const timer of pending.values()) {
      if (timer.dueAt <= until && (next == null || timer.dueAt < next.dueAt)) {
        next = timer
      }
    }
    return next
  }

  return {
    now: () => start + elapsed,
    monotonicNow: () => elapsed,
    timers,
    advance: async (ms) => {
      assertDelay(ms, 'ms')
      const until = elapsed + ms
      await flushMicrotasks()
      for (let timer = nextDue(until); timer != null; timer = nextDue(until)) {
        pending.delete(timer)
        elapsed = timer.dueAt
        timer.fn()
        await flushMicrotasks()
      }
      elapsed = Math.max(elapsed, until)
    },
  }
}
