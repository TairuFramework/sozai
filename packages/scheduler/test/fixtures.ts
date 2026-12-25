import type { Logger } from '@sozai/log'
import { type Mock, vi } from 'vitest'

import {
  createScheduler,
  createTestClock,
  type Scheduler,
  type SchedulerParams,
  type TestClock,
  type TimerHandle,
  type Timers,
} from '../src/index.js'

export type Setup = { clock: TestClock; scheduler: Scheduler; failures: Array<unknown> }

export function createSilentLogger(overrides: Partial<Logger> = {}): Logger {
  const ignore = () => {}
  return { debug: ignore, warn: ignore, error: ignore, ...overrides } as unknown as Logger
}

export function setup(params: SchedulerParams = {}): Setup {
  const clock = createTestClock()
  const scheduler = createScheduler({ ...clock, logger: createSilentLogger(), ...params })
  const failures: Array<unknown> = []
  scheduler.events.on('taskFailed', ({ error }) => {
    failures.push(error)
  })
  return { clock, scheduler, failures }
}

export type RecordingClock = { clock: TestClock; delays: Array<number>; timers: Timers }

export function createRecordingClock(): RecordingClock {
  const clock = createTestClock()
  const delays: Array<number> = []
  const timers: Timers = {
    ...clock.timers,
    setTimeout: (fn, delayMs) => {
      delays.push(delayMs)
      return clock.timers.setTimeout(fn, delayMs)
    },
  }
  return { clock, delays, timers }
}

export type StartedTestTimer = { unref: Mock<() => void> }

export type TrackingTimers = {
  timers: Timers
  started: Array<StartedTestTimer>
  cleared: Array<TimerHandle>
}

export function createTrackingTimers(): TrackingTimers {
  const started: Array<StartedTestTimer> = []
  const cleared: Array<TimerHandle> = []
  const timers: Timers = {
    setTimeout: () => {
      const handle = { unref: vi.fn<() => void>() }
      started.push(handle)
      return handle
    },
    clearTimeout: (handle) => {
      cleared.push(handle)
    },
  }
  return { timers, started, cleared }
}
