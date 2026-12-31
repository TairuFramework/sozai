import { DisposeInterruption } from '@sozai/async'
import { expect, test, vi } from 'vitest'

import { createScheduler, createTestClock, type Scheduler, type Task } from '../src/index.js'
import { type Entry, SchedulerNode } from '../src/node.js'
import { createAfter, createEvery } from '../src/tasks.js'
import { createDeadline, createSleep } from '../src/waits.js'
import {
  createRecordingClock,
  createSilentLogger,
  createTrackingTimers,
  setup,
} from './fixtures.js'

function never(): Promise<void> {
  return new Promise(() => {})
}

function logAbort(log: Array<string>, name: string, signal: AbortSignal): void {
  signal.addEventListener('abort', () => log.push(name))
}

test('three levels, scoped and attached, stop from the top', async () => {
  const { clock, scheduler: root } = setup()
  const middle = createScheduler({ ...clock, name: 'middle' })
  root.attach(middle)
  const leaf = middle.scope('leaf')
  const fn = vi.fn()
  root.after(10, fn)
  middle.every(10, fn)
  leaf.alarm(fn).set(10)
  const asleep = expect(leaf.sleep(10)).rejects.toBeInstanceOf(DisposeInterruption)
  const deadline = leaf.deadline(10)
  await root.dispose()
  await asleep
  expect(deadline.signal.reason).toBe(root.signal.reason)
  await clock.advance(100)
  expect(fn).not.toHaveBeenCalled()
  expect(root.pending()).toEqual([])
})

test('waits without a limit for a running callback', async () => {
  const { clock, scheduler } = setup({ disposeTimeoutMs: false })
  const gate = Promise.withResolvers<void>()
  scheduler.after(1, () => gate.promise)
  await clock.advance(1)
  const disposed = vi.fn()
  void scheduler.dispose().then(disposed)
  await clock.advance(60_000)
  expect(disposed).not.toHaveBeenCalled()
  gate.resolve()
  await clock.advance(0)
  expect(disposed).toHaveBeenCalledOnce()
})

test('stops waiting at the limit and names what still runs', async () => {
  const { clock, scheduler } = setup()
  const timedOut = vi.fn()
  scheduler.events.on('disposeTimedOut', timedOut)
  scheduler.after(1, () => new Promise(() => {}), { name: 'stuck' })
  await clock.advance(1)
  const disposed = vi.fn()
  void scheduler.dispose().then(disposed)
  await clock.advance(4999)
  expect(disposed).not.toHaveBeenCalled()
  await clock.advance(1)
  expect(disposed).toHaveBeenCalledOnce()
  expect(timedOut.mock.calls[0]?.[0].running).toMatchObject([{ name: 'stuck', state: 'running' }])
  expect(scheduler.pending()).toMatchObject([{ name: 'stuck', state: 'running' }])
})

test('a child without a limit does not block its root, but keeps waiting itself', async () => {
  const { clock, scheduler: root } = setup()
  const child = root.scope('db', { disposeTimeoutMs: false })
  const gate = Promise.withResolvers<void>()
  child.after(1, () => gate.promise)
  await clock.advance(1)
  const seen: Array<string> = []
  void root.dispose().then(() => seen.push('root'))
  void child.dispose().then(() => seen.push('child'))
  await clock.advance(5000)
  expect(seen).toEqual(['root'])
  gate.resolve()
  await clock.advance(0)
  expect(seen).toEqual(['root', 'child'])
})

test('an abort listener cannot add work, detach a child or start a second dispose', async () => {
  const { clock, scheduler: root } = setup()
  const child = createScheduler({ ...clock })
  const detach = root.attach(child)
  const late = createScheduler({ ...clock })
  const fn = vi.fn()
  const [reason, other] = [new Error('stopped'), new Error('other')]
  const seen: Record<string, unknown> = {}
  let second: Promise<void> | undefined
  let asleep: Promise<unknown> | undefined
  root.signal.addEventListener('abort', () => {
    detach()
    seen.childAborted = child.signal.aborted
    seen.rootTask = root.after(0, fn).cancelled
    seen.childTask = child.after(0, fn).cancelled
    seen.scope = child.scope('x').signal.reason
    seen.deadline = child.deadline(0).signal.reason
    asleep = child.sleep(0).catch((error: unknown) => error)
    child.attach(late)
    seen.attached = late.signal.reason
    void child.dispose(other)
    second = root.dispose(other)
  })
  const first = root.dispose(reason)
  expect(second).toBe(first)
  await first
  await clock.advance(10)
  expect(seen).toEqual({
    childAborted: false,
    rootTask: true,
    childTask: true,
    scope: reason,
    deadline: reason,
    attached: reason,
  })
  expect(await asleep).toBe(reason)
  expect(child.signal.reason).toBe(reason)
  expect(fn).not.toHaveBeenCalled()
})

test('a child cannot be detached once its parent is being disposed', async () => {
  const { clock, scheduler: root } = setup()
  const child = createScheduler({ ...clock, name: 'child' })
  const detach = root.attach(child)
  child.after(1, never)
  await clock.advance(1)
  void root.dispose()
  detach()
  expect(root.pending()).toMatchObject([{ scope: ['scheduler', 'child'], state: 'running' }])
})

test('a parent still waits for a child that began to dispose earlier', async () => {
  const { clock, scheduler: root } = setup({ disposeTimeoutMs: false })
  const child = root.scope('child')
  const gate = Promise.withResolvers<void>()
  child.after(1, () => gate.promise)
  await clock.advance(1)
  void child.dispose()
  const disposed = vi.fn()
  void root.dispose().then(disposed)
  await clock.advance(10)
  expect(disposed).not.toHaveBeenCalled()
  gate.resolve()
  await clock.advance(0)
  expect(disposed).toHaveBeenCalledOnce()
})

test('aborts parents first, then ends running callbacks and waits', async () => {
  const { clock, scheduler: root } = setup()
  const child = root.scope('child')
  const leaf = child.scope('leaf')
  const log: Array<string> = []
  root.after(1, (signal) => {
    logAbort(log, 'callback', signal)
    return never()
  })
  await clock.advance(1)
  logAbort(log, 'deadline', root.deadline(10).signal)
  logAbort(log, 'leaf', leaf.signal)
  logAbort(log, 'child', child.signal)
  logAbort(log, 'root', root.signal)
  void root.dispose()
  expect(log).toEqual(['root', 'child', 'leaf', 'callback', 'deadline'])
})

test('no outside code sees a tree that is only partly closed', async () => {
  const { timers, started, cleared } = createTrackingTimers()
  const seen: Array<unknown> = []
  const fn = vi.fn()
  const { scheduler: root } = setup({
    timers: {
      ...timers,
      clearTimeout: (handle) => {
        timers.clearTimeout(handle)
        seen.push([root.after(1, fn).cancelled, leaf.after(1, fn).cancelled, leaf.signal.aborted])
      },
    },
  })
  const leaf = root.scope('middle').scope('leaf')
  root.after(1, fn)
  leaf.every(1, fn)
  const asleep = expect(leaf.sleep(1)).rejects.toBeInstanceOf(DisposeInterruption)
  let clearedAtAbort: Array<unknown> = []
  root.signal.addEventListener('abort', () => {
    clearedAtAbort = [...cleared]
  })
  await root.dispose()
  await asleep
  expect(started).toHaveLength(3)
  expect(clearedAtAbort).toEqual(started)
  expect(seen.slice(0, 3)).toEqual(Array(3).fill([true, true, false]))
})

test('an abort that throws does not stop the rest', async () => {
  const { clock, scheduler: root } = setup()
  const child = root.scope('child')
  let callbackSignal: AbortSignal | undefined
  child.after(1, (signal) => {
    callbackSignal = signal
    return never()
  })
  await clock.advance(1)
  const { signal } = child.deadline(10)
  const abort = AbortController.prototype.abort
  const spy = vi.spyOn(AbortController.prototype, 'abort').mockImplementation(function (
    this: AbortController,
    reason,
  ) {
    abort.call(this, reason)
    throw new Error('listener failed')
  })
  const disposed = vi.fn()
  try {
    void root.dispose().then(disposed)
  } finally {
    spy.mockRestore()
  }
  const aborted = [root.signal, child.signal, callbackSignal, signal].map((s) => s?.aborted)
  expect(aborted).toEqual([true, true, true, true])
  await clock.advance(5000)
  expect(disposed).toHaveBeenCalledOnce()
})

test('a running callback sees the dispose reason, and rejecting with it is no failure', async () => {
  const { clock, scheduler, failures } = setup()
  let seen: AbortSignal | undefined
  scheduler.after(1, (signal) => {
    seen = signal
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason))
    })
  })
  await clock.advance(1)
  const reason = new Error('stopped')
  await scheduler.dispose(reason)
  expect(seen?.reason).toBe(reason)
  expect(failures).toEqual([])
})

test('another rejection after dispose is still reported', async () => {
  const { clock, scheduler, failures } = setup()
  const gate = Promise.withResolvers<void>()
  scheduler.after(1, () => gate.promise)
  await clock.advance(1)
  const disposed = scheduler.dispose()
  const failure = new Error('failed')
  gate.reject(failure)
  await disposed
  expect(failures).toEqual([failure])
})

test('every and alarm do not arm again when their callback settles after dispose', async () => {
  const { clock, delays, timers } = createRecordingClock()
  const { scheduler } = setup({ ...clock, timers, disposeTimeoutMs: false })
  const gate = Promise.withResolvers<void>()
  const fn = vi.fn(() => gate.promise)
  const every = scheduler.every(1, fn)
  const alarm = scheduler.alarm(fn)
  alarm.set(1)
  await clock.advance(1)
  alarm.set(1)
  await clock.advance(1)
  expect(alarm.isSet).toBe(true)
  const disposed = scheduler.dispose()
  alarm.set(1)
  expect([every.cancelled, alarm.cancelled, alarm.isSet]).toEqual([true, true, false])
  gate.resolve()
  await disposed
  await clock.advance(100)
  expect(fn).toHaveBeenCalledTimes(2)
  expect(delays).toHaveLength(3)
  expect(scheduler.pending()).toEqual([])
})

test('tasks stopped by dispose are cancelled, finished ones are not', async () => {
  const { clock, scheduler } = setup()
  const finished = scheduler.after(1, () => {})
  await clock.advance(1)
  const alarm = scheduler.alarm(() => {})
  alarm.set(10)
  const stopped: Array<Task> = [
    scheduler.after(10, () => {}),
    scheduler.every(10, () => {}),
    alarm,
    scheduler.alarm(() => {}),
  ]
  await scheduler.dispose()
  expect(stopped.map(({ cancelled }) => cancelled)).toEqual([true, true, true, true])
  expect(finished.cancelled).toBe(false)
})

test('a running after stays cancelled once it settles', async () => {
  const { clock, scheduler } = setup()
  const gate = Promise.withResolvers<void>()
  const task = scheduler.after(1, () => gate.promise)
  await clock.advance(1)
  const disposed = scheduler.dispose()
  expect(task.cancelled).toBe(true)
  gate.resolve()
  await disposed
  expect(task.cancelled).toBe(true)
})

test('refuses all new work after dispose and starts no native timer', async () => {
  const { timers, started } = createTrackingTimers()
  const { scheduler } = setup({ timers })
  const unset = scheduler.alarm(() => {})
  const reason = new Error('stopped')
  await scheduler.dispose(reason)
  const alarm = scheduler.alarm(() => {})
  const tasks = [scheduler.after(1, () => {}), scheduler.every(1, () => {}), unset, alarm]
  expect(tasks.map(({ cancelled }) => cancelled)).toEqual([true, true, true, true])
  for (const { set, setEarlier } of [unset, alarm]) {
    set(1)
    setEarlier(1)
  }
  expect([unset.isSet, alarm.isSet]).toEqual([false, false])
  await expect(scheduler.sleep(1)).rejects.toBe(reason)
  expect(scheduler.deadline(1).signal.reason).toBe(reason)
  const scope = scheduler.scope('late')
  expect(scope.signal.reason).toBe(reason)
  await scope.dispose()
  expect(scheduler.pending()).toEqual([])
  expect(started).toEqual([])
})

test('ends every wait with the reason and leaves no listener on the signal of the caller', async () => {
  const { scheduler: root } = setup()
  const child = root.scope('child')
  const { signal } = new AbortController()
  const added = vi.spyOn(signal, 'addEventListener')
  const removed = vi.spyOn(signal, 'removeEventListener')
  const reason = new Error('stopped')
  const sleeps = [root, child].map((scheduler) => scheduler.sleep(10, { signal }))
  const deadlines = [root, child].map((scheduler) => scheduler.deadline(10, { signal }))
  const results = Promise.allSettled(sleeps)
  await root.dispose(reason)
  expect(await results).toEqual([
    { status: 'rejected', reason },
    { status: 'rejected', reason },
  ])
  expect(deadlines.map((deadline) => deadline.signal.reason)).toEqual([reason, reason])
  expect(added).toHaveBeenCalledTimes(4)
  const listeners = new Set(added.mock.calls.map(([, listener]) => listener))
  expect(new Set(removed.mock.calls.map(([, listener]) => listener))).toEqual(listeners)
  expect(listeners.size).toBe(4)
})

test('a root disposed while a child disposes leaves the child its own reason', async () => {
  const { scheduler: root } = setup()
  const child = root.scope('child')
  const leaf = child.scope('leaf')
  const [childReason, rootReason] = [new Error('child'), new Error('root')]
  const log: Array<string> = []
  const deadline = leaf.deadline(10)
  logAbort(log, 'leaf', leaf.signal)
  logAbort(log, 'deadline', deadline.signal)
  child.signal.addEventListener('abort', () => void root.dispose(rootReason))
  await child.dispose(childReason)
  expect(root.signal.reason).toBe(rootReason)
  expect(leaf.signal.reason).toBe(childReason)
  expect(deadline.signal.reason).toBe(childReason)
  expect(log).toEqual(['leaf', 'deadline'])
})

test('the dispose limit does not keep the process alive and is cleared at the end', async () => {
  const { timers, started, cleared } = createTrackingTimers()
  const { clock, scheduler: root } = setup({ timers })
  const child = createScheduler({ ...clock, disposeTimeoutMs: false })
  root.attach(child)
  const gate = Promise.withResolvers<void>()
  child.after(1, () => gate.promise)
  await clock.advance(1)
  const disposed = root.dispose()
  expect(started).toHaveLength(1)
  expect(started[0]?.unref).toHaveBeenCalledOnce()
  expect(cleared).toEqual([])
  gate.resolve()
  await disposed
  expect(cleared).toEqual(started)
})

test('each scheduler reports its own limit with paths that start at itself', async () => {
  const error = vi.fn()
  const { clock, scheduler: root } = setup({
    name: 'root',
    disposeTimeoutMs: 20,
    logger: createSilentLogger({ error }),
  })
  const child = root.scope('child', { disposeTimeoutMs: 10 })
  const quiet = root.scope('quiet')
  const log: Array<unknown> = []
  const record = (name: string, scheduler: Scheduler) => {
    scheduler.events.on('disposeTimedOut', ({ running }) => {
      log.push([name, clock.monotonicNow(), running.map(({ scope }) => scope)])
    })
  }
  record('root', root)
  record('child', child)
  record('quiet', quiet)
  child.after(0, never)
  await clock.advance(0)
  void root.dispose()
  await clock.advance(100)
  expect(log).toEqual([
    ['child', 10, [['child']]],
    ['root', 20, [['root', 'child']]],
  ])
  expect(error).toHaveBeenCalledTimes(2)
  expect(error).toHaveBeenLastCalledWith('Scheduler dispose timed out', {
    running: [{ name: 'after', kind: 'after', scope: ['root', 'child'], state: 'running' }],
  })
})

test('a scope inherits the limit of its parent', async () => {
  const { clock, scheduler: root } = setup({ disposeTimeoutMs: 10 })
  const leaf = root.scope('middle').scope('leaf')
  leaf.after(1, never)
  await clock.advance(1)
  const disposed = vi.fn()
  void leaf.dispose().then(disposed)
  await clock.advance(9)
  expect(disposed).not.toHaveBeenCalled()
  await clock.advance(1)
  expect(disposed).toHaveBeenCalledOnce()
})

test('resolves when a disposeTimedOut listener throws', async () => {
  const { clock, scheduler } = setup({ disposeTimeoutMs: 1 })
  scheduler.events.on('disposeTimedOut', () => {
    throw new Error('listener failed')
  })
  scheduler.after(0, never)
  await clock.advance(0)
  const disposed = scheduler.dispose()
  await clock.advance(1)
  await expect(disposed).resolves.toBeUndefined()
})

test('resolves when the logger throws', async () => {
  const error = vi.fn(() => {
    throw new Error('logger failed')
  })
  const { clock, scheduler } = setup({
    disposeTimeoutMs: 1,
    logger: createSilentLogger({ error }),
  })
  scheduler.after(0, never)
  await clock.advance(0)
  const disposed = scheduler.dispose()
  await clock.advance(1)
  await expect(disposed).resolves.toBeUndefined()
  expect(error).toHaveBeenCalledOnce()
})

test('a callback can start the dispose of its own scheduler', async () => {
  const { clock, scheduler } = setup()
  const gate = Promise.withResolvers<void>()
  const disposed = vi.fn()
  scheduler.after(1, () => {
    void scheduler.dispose().then(disposed)
    return gate.promise
  })
  await clock.advance(1)
  expect(disposed).not.toHaveBeenCalled()
  gate.resolve()
  await clock.advance(0)
  expect(disposed).toHaveBeenCalledOnce()
})

test('await using disposes at the end of the block', async () => {
  const { scheduler } = setup()
  let signal: AbortSignal
  {
    await using scope = scheduler.scope('block')
    signal = scope.signal
    expect(signal.aborted).toBe(false)
  }
  expect(signal.aborted).toBe(true)
  expect(scheduler.signal.aborted).toBe(false)
})

function setupFailingTimers() {
  const clock = createTestClock()
  const failure = new Error('timer failed')
  const failing = { set: false, clear: false }
  const cleared: Array<unknown> = []
  const error = vi.fn()
  const root = new SchedulerNode({
    name: 'root',
    logger: createSilentLogger({ error }),
    monotonicNow: clock.monotonicNow,
    timers: {
      setTimeout: (fn, delayMs) => {
        if (failing.set) throw failure
        return clock.timers.setTimeout(fn, delayMs)
      },
      clearTimeout: (handle) => {
        cleared.push(handle)
        if (failing.clear) throw failure
        clock.timers.clearTimeout(handle)
      },
    },
  })
  return { clock, failure, failing, cleared, error, root }
}

function startRun(node: SchedulerNode): PromiseWithResolvers<void> {
  const gate = Promise.withResolvers<void>()
  const entry: Entry = { name: 'run', kind: 'after', state: 'waiting', clear: () => {} }
  void node.run({ entry, fn: () => gate.promise })
  return gate
}

test('a timer that cannot be cleared does not stop the dispose', async () => {
  const { clock, failure, failing, cleared, error, root } = setupFailingTimers()
  const child = root.createScope('child')
  const fn = vi.fn()
  const reason = new Error('stopped')
  createAfter({ node: root, delayMs: 10, fn })
  createEvery({ node: child, intervalMs: 10, fn })
  const asleep = expect(createSleep({ node: root, delayMs: 10 })).rejects.toBe(reason)
  const deadline = createDeadline({ node: child, delayMs: 10 })
  failing.clear = true
  const disposed = root.dispose(reason)
  expect(new Set(cleared).size).toBe(4)
  expect([root.signal.reason, child.signal.reason]).toEqual([reason, reason])
  expect(deadline.signal.reason).toBe(reason)
  await asleep
  await expect(disposed).resolves.toBeUndefined()
  expect(root.pending()).toEqual([])
  expect(error).toHaveBeenCalledWith(expect.any(String), { error: failure })
  await clock.advance(10)
  expect(fn).not.toHaveBeenCalled()
})

test('a limit that cannot start counts as reached', async () => {
  const { clock, failure, failing, error, root } = setupFailingTimers()
  const unlimited = root.createScope('unlimited', { disposeTimeoutMs: false })
  const limited = root.createScope('limited')
  const gates = [startRun(unlimited), startRun(limited)]
  const log: Array<string> = []
  for (const node of [root, unlimited, limited]) {
    node.events.on('disposeTimedOut', ({ running }) => {
      log.push(`${node.name} timed out with ${running.length}`)
    })
  }
  failing.set = true
  for (const node of [root, unlimited, limited]) {
    void node.dispose().then(() => log.push(`${node.name} disposed`))
  }
  await clock.advance(0)
  expect(log).toEqual([
    'root timed out with 2',
    'limited timed out with 1',
    'root disposed',
    'limited disposed',
  ])
  expect(error).toHaveBeenCalledWith(expect.any(String), { error: failure })
  expect(root.children.size).toBe(2)
  for (const gate of gates) gate.resolve()
  await clock.advance(0)
  expect(log.slice(4)).toEqual(['unlimited disposed'])
  expect(root.children.size).toBe(0)
})

test('a limit that cannot be cleared does not keep the dispose open', async () => {
  const { clock, failure, failing, error, root } = setupFailingTimers()
  const child = root.createScope('child')
  const gate = startRun(child)
  const disposed = vi.fn()
  void child.dispose().then(disposed)
  failing.clear = true
  gate.resolve()
  await clock.advance(0)
  expect(disposed).toHaveBeenCalledOnce()
  expect(root.children.size).toBe(0)
  expect(error).toHaveBeenCalledWith(expect.any(String), { error: failure })
})

test('a cancelled callback that rejects with the dispose reason has not failed', async () => {
  const { clock, scheduler, failures } = setup()
  const failure = new Error('failed')
  const sleeping = scheduler.after(1, () => scheduler.sleep(100))
  const failing = scheduler.after(1, () => {
    return scheduler.sleep(100).catch(() => {
      throw failure
    })
  })
  await clock.advance(1)
  sleeping.cancel()
  failing.cancel()
  await scheduler.dispose(new Error('stopped'))
  expect(failures).toEqual([failure])
})

test('a disposing child that moves to another parent is awaited only there', async () => {
  const { clock, root: former } = setupFailingTimers()
  const { root: next } = setupFailingTimers()
  const child = new SchedulerNode({
    name: 'child',
    logger: createSilentLogger(),
    ...clock,
    disposeTimeoutMs: false,
  })
  const detach = former.attach(child)
  const gate = startRun(child)
  void child.dispose()
  detach()
  next.attach(child)
  const log: Array<string> = []
  void former.dispose().then(() => log.push('former'))
  void next.dispose().then(() => log.push('next'))
  await clock.advance(0)
  expect(log).toEqual(['former'])
  expect([former.children.size, next.children.size]).toEqual([0, 1])
  gate.resolve()
  await clock.advance(0)
  expect(log).toEqual(['former', 'next'])
  expect(next.children.size).toBe(0)
})

test.each([
  ['just before', 0],
  ['just after', 1],
])('a callback that settles %s the limit fires resolves dispose once', async (_, reports) => {
  const { clock, scheduler } = setup({ disposeTimeoutMs: 10 })
  const gate = Promise.withResolvers<void>()
  const timedOut = vi.fn()
  const disposed = vi.fn()
  scheduler.events.on('disposeTimedOut', timedOut)
  scheduler.after(0, () => gate.promise)
  await clock.advance(0)
  if (reports === 0) clock.timers.setTimeout(gate.resolve, 10)
  void scheduler.dispose().then(disposed)
  if (reports === 1) clock.timers.setTimeout(gate.resolve, 10)
  await clock.advance(9)
  expect(disposed).not.toHaveBeenCalled()
  await clock.advance(1)
  expect(disposed).toHaveBeenCalledOnce()
  expect(timedOut).toHaveBeenCalledTimes(reports)
  await clock.advance(100)
  expect(timedOut).toHaveBeenCalledTimes(reports)
  expect(scheduler.pending()).toEqual([])
})

test.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
  'refuses %s as disposeTimeoutMs',
  (disposeTimeoutMs) => {
    const message = /^disposeTimeoutMs must be/
    const scheduler = createScheduler()
    for (const create of [
      () => createScheduler({ disposeTimeoutMs }),
      () => scheduler.scope('scope', { disposeTimeoutMs }),
    ]) {
      expect(create).toThrow(RangeError)
      expect(create).toThrow(message)
    }
  },
)

test.each([false, 0] as const)('accepts %s as disposeTimeoutMs', (disposeTimeoutMs) => {
  const scheduler = createScheduler({ disposeTimeoutMs })
  expect(() => scheduler.scope('scope', { disposeTimeoutMs })).not.toThrow()
})

test.each(['before', 'after'])(
  'a wait keeps the reason of its caller when an abort listener added %s it disposes',
  async (order) => {
    const { scheduler } = setup()
    const controller = new AbortController()
    const { signal } = controller
    const reason = new Error('caller')
    const listen = () => signal.addEventListener('abort', () => void scheduler.dispose())
    if (order === 'before') listen()
    const slept = expect(scheduler.sleep(10, { signal })).rejects.toBe(reason)
    const deadline = scheduler.deadline(10, { signal })
    if (order === 'after') listen()
    controller.abort(reason)
    await slept
    expect(deadline.signal.reason).toBe(reason)
  },
)

test('a sleep keeps the reason of the child whose signal it uses', async () => {
  const { scheduler: root } = setup()
  const child = root.scope('child')
  const reason = new Error('child')
  child.signal.addEventListener('abort', () => void root.dispose(new Error('root')))
  const slept = expect(root.sleep(10, { signal: child.signal })).rejects.toBe(reason)
  await child.dispose(reason)
  await slept
})

test('a wait gets the dispose reason when its caller aborts only afterwards', async () => {
  const { scheduler } = setup()
  const controller = new AbortController()
  const deadline = scheduler.deadline(10, { signal: controller.signal })
  const reason = new Error('stopped')
  await scheduler.dispose(reason)
  controller.abort(new Error('late'))
  expect(deadline.signal.reason).toBe(reason)
})

test('a deadline cancelled during dispose still aborts, one cancelled before does not', async () => {
  const { scheduler } = setup()
  const reason = new Error('stopped')
  const [early, late] = [scheduler.deadline(10), scheduler.deadline(10)]
  early.cancel()
  scheduler.signal.addEventListener('abort', () => {
    early.cancel()
    late.cancel()
  })
  await scheduler.dispose(reason)
  expect(late.signal.reason).toBe(reason)
  expect(early.signal.aborted).toBe(false)
  expect(scheduler.pending()).toEqual([])
})

test('cancelling a running task during dispose keeps the dispose reason', async () => {
  const { clock, scheduler } = setup()
  const reasons: Array<unknown> = []
  const fn = (signal: AbortSignal) => {
    signal.addEventListener('abort', () => reasons.push(signal.reason))
    return never()
  }
  const alarm = scheduler.alarm(fn)
  alarm.set(1)
  const tasks = [scheduler.after(1, fn), scheduler.every(1, fn), alarm]
  await clock.advance(1)
  scheduler.signal.addEventListener('abort', () => {
    for (const task of tasks) {
      task.cancel()
    }
  })
  const reason = new Error('stopped')
  void scheduler.dispose(reason)
  expect(reasons).toEqual([reason, reason, reason])
})
