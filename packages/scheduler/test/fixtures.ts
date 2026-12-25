import type { Logger } from '@sozai/log'

import {
  createScheduler,
  createTestClock,
  type Scheduler,
  type SchedulerParams,
  type TestClock,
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
