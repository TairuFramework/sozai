import { getReporter, getSozaiLogger } from '@sozai/log'

import { RootGate } from './gate.js'
import { createJob } from './jobs.js'
import { SchedulerNode } from './node.js'
import { createAfter, createAlarm, createEvery } from './tasks.js'
import type { Scheduler, SchedulerParams } from './types.js'
import { createDeadline, createSleep } from './waits.js'

const nodes = new WeakMap<Scheduler, SchedulerNode>()

function defaultMonotonicNow(): number {
  return performance.now()
}

function getNode(scheduler: Scheduler): SchedulerNode {
  const node = nodes.get(scheduler)
  if (node === undefined) {
    throw new Error('Unknown scheduler')
  }
  return node
}

function fromNode(node: SchedulerNode): Scheduler {
  const scheduler: Scheduler = {
    name: node.name,
    signal: node.signal,
    events: node.events,
    after: (delayMs, fn, options) => createAfter({ node, delayMs, fn, options }),
    every: (intervalMs, fn, options) => createEvery({ node, intervalMs, fn, options }),
    alarm: (fn, options) => createAlarm({ node, fn, options }),
    job: (params) => createJob(node, params),
    sleep: (delayMs, options) => createSleep({ node, delayMs, options }),
    deadline: (delayMs, options) => createDeadline({ node, delayMs, options }),
    scope: (name, options) => fromNode(node.createScope(name, options)),
    attach: (child) => node.attach(getNode(child)),
    pending: () => node.pending(),
    wake: () => node.wake(),
    dispose: (reason) => node.dispose(reason),
    [Symbol.asyncDispose]: () => node.dispose(),
  }
  nodes.set(scheduler, node)
  return scheduler
}

export function createScheduler(params: SchedulerParams = {}): Scheduler {
  const {
    name = 'scheduler',
    monotonicNow = defaultMonotonicNow,
    timers,
    random,
    disposeTimeoutMs,
    conditions,
    lanes,
  } = params
  const logger = params.logger ?? getSozaiLogger('scheduler')
  const reporter =
    params.logger === undefined
      ? getReporter(['sozai', 'scheduler'], '@sozai/scheduler')
      : undefined
  const node = new SchedulerNode({
    name,
    logger,
    reporter,
    monotonicNow,
    timers,
    random,
    disposeTimeoutMs,
    rootGate: new RootGate({ conditions, lanes }),
  })
  logger.debug('Scheduler created', { name })
  return fromNode(node)
}
