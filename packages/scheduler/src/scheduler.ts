import { getSozaiLogger } from '@sozai/log'

import { SchedulerNode } from './node.js'
import { createAfter, createAlarm, createEvery } from './tasks.js'
import type { Scheduler, SchedulerParams } from './types.js'
import { createDeadline, createSleep } from './waits.js'

function defaultMonotonicNow(): number {
  return performance.now()
}

export function createScheduler(params: SchedulerParams = {}): Scheduler {
  const {
    name = 'scheduler',
    monotonicNow = defaultMonotonicNow,
    timers,
    logger = getSozaiLogger('scheduler'),
  } = params
  const node = new SchedulerNode({ name, logger, monotonicNow, timers })
  logger.debug('Scheduler created', { name })
  return {
    name,
    signal: node.signal,
    events: node.events,
    after: (delayMs, fn, options) => createAfter(node, delayMs, fn, options),
    every: (intervalMs, fn, options) => createEvery(node, intervalMs, fn, options),
    alarm: (fn, options) => createAlarm(node, fn, options),
    sleep: (delayMs, options) => createSleep(node, delayMs, options),
    deadline: (delayMs, options) => createDeadline(node, delayMs, options),
    pending: () => node.pending(),
  }
}
