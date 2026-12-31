import { TimeoutInterruption } from '@sozai/async'
import { expect, test, vi } from 'vitest'

import { type Entry, SchedulerNode } from '../src/node.js'
import { createDeadline, createSleep } from '../src/waits.js'
import { createSilentLogger, createTrackingTimers, setup } from './fixtures.js'

function setupNode() {
  const { timers, started, cleared } = createTrackingTimers()
  const node = new SchedulerNode({
    name: 'node',
    logger: createSilentLogger(),
    monotonicNow: () => 0,
    timers,
  })
  const entries: Array<Entry> = []
  const track = node.track.bind(node)
  vi.spyOn(node, 'track').mockImplementation((entry) => {
    entries.push(entry)
    track(entry)
  })
  return { node, entries, started, cleared }
}

test('sleep resolves at its time, and rejects with the reason of its signal', async () => {
  const { clock, scheduler } = setup()
  const done = vi.fn()
  void scheduler.sleep(10).then(done)
  await clock.advance(9)
  expect(done).not.toHaveBeenCalled()
  await clock.advance(1)
  expect(done).toHaveBeenCalledOnce()
  const controller = new AbortController()
  const reason = new Error('stopped')
  const aborted = expect(scheduler.sleep(10, { signal: controller.signal })).rejects.toBe(reason)
  controller.abort(reason)
  await aborted
  await expect(scheduler.sleep(10, { signal: controller.signal })).rejects.toBe(reason)
  expect(scheduler.pending()).toEqual([])
})

test('deadline aborts with a TimeoutInterruption', async () => {
  const { clock, scheduler } = setup()
  const { signal } = scheduler.deadline(10, { message: 'hub info' })
  await clock.advance(9)
  expect(signal.aborted).toBe(false)
  await clock.advance(1)
  expect(signal.reason).toBeInstanceOf(TimeoutInterruption)
  expect(signal.reason.message).toBe('hub info')
})

test('cancel ends a deadline without aborting it', async () => {
  const { clock, scheduler } = setup()
  const deadline = scheduler.deadline(10)
  deadline.cancel()
  await clock.advance(10)
  expect(deadline.signal.aborted).toBe(false)
  expect(scheduler.pending()).toEqual([])
})

test('leaves no listener on the signal of the caller', async () => {
  const { clock, scheduler } = setup()
  const { signal } = new AbortController()
  const added = vi.spyOn(signal, 'addEventListener')
  const removed = vi.spyOn(signal, 'removeEventListener')
  for (let i = 0; i < 100; i++) {
    void scheduler.sleep(1, { signal })
    scheduler.deadline(1, { signal }).cancel()
  }
  await clock.advance(1)
  expect(added).toHaveBeenCalledTimes(200)
  expect(removed).toHaveBeenCalledTimes(200)
})

test('lists sleeps and deadlines as waiting until they settle', async () => {
  const { clock, scheduler } = setup()
  void scheduler.sleep(10, { name: 'backoff' })
  scheduler.deadline(20)
  expect(scheduler.pending()).toEqual([
    { name: 'backoff', kind: 'sleep', scope: ['scheduler'], state: 'waiting', dueAt: 10 },
    { name: 'deadline', kind: 'deadline', scope: ['scheduler'], state: 'waiting', dueAt: 20 },
  ])
  await clock.advance(20)
  expect(scheduler.pending()).toEqual([])
})

test('sleep keeps the process alive and deadline does not, unless told otherwise', () => {
  const { timers, started } = createTrackingTimers()
  const { scheduler } = setup({ timers })
  void scheduler.sleep(10)
  scheduler.deadline(10)
  void scheduler.sleep(10, { keepAlive: false })
  scheduler.deadline(10, { keepAlive: true })
  expect(started.map(({ unref }) => unref.mock.calls.length)).toEqual([0, 1, 1, 0])
})

test('an invalid delay rejects a sleep and throws from a deadline', async () => {
  const { scheduler } = setup()
  const signal = AbortSignal.abort()
  await expect(scheduler.sleep(-1, { signal })).rejects.toThrow(RangeError)
  expect(() => scheduler.deadline(Number.NaN, { signal })).toThrow(RangeError)
  expect(scheduler.pending()).toEqual([])
})

test('a deadline aborts at once with the reason of its signal', () => {
  const { timers, started, cleared } = createTrackingTimers()
  const { scheduler } = setup({ timers })
  const controller = new AbortController()
  const reason = new Error('stopped')
  const deadline = scheduler.deadline(10, { signal: controller.signal })
  controller.abort(reason)
  expect(deadline.signal.reason).toBe(reason)
  expect(cleared).toEqual(started)
  expect(scheduler.pending()).toEqual([])
})

test('aborting the signal of a sleep clears its timer', async () => {
  const { timers, started, cleared } = createTrackingTimers()
  const { scheduler } = setup({ timers })
  const controller = new AbortController()
  const reason = new Error('stopped')
  const rejected = expect(scheduler.sleep(10, { signal: controller.signal })).rejects.toBe(reason)
  controller.abort(reason)
  await rejected
  expect(cleared).toEqual(started)
})

function setupAbortWhileArming() {
  const { timers, started, cleared } = createTrackingTimers()
  const controller = new AbortController()
  const reason = new Error('stopped')
  const { scheduler } = setup({
    timers: {
      ...timers,
      setTimeout: (fn, delayMs) => {
        const handle = timers.setTimeout(fn, delayMs)
        controller.abort(reason)
        return handle
      },
    },
  })
  return { scheduler, started, cleared, signal: controller.signal, reason }
}

test('a sleep rejects when its signal aborts while the timer is armed', async () => {
  const { scheduler, started, cleared, signal, reason } = setupAbortWhileArming()
  await expect(scheduler.sleep(10, { signal })).rejects.toBe(reason)
  expect(started).toHaveLength(1)
  expect(cleared).toEqual(started)
  expect(scheduler.pending()).toEqual([])
})

test('a deadline aborts when its signal aborts while the timer is armed', () => {
  const { scheduler, started, cleared, signal, reason } = setupAbortWhileArming()
  expect(scheduler.deadline(10, { signal }).signal.reason).toBe(reason)
  expect(started).toHaveLength(1)
  expect(cleared).toEqual(started)
  expect(scheduler.pending()).toEqual([])
})

test('an aborted signal arms no timer and adds no listener', async () => {
  const { timers, started } = createTrackingTimers()
  const { scheduler } = setup({ timers })
  const reason = new Error('stopped')
  const signal = AbortSignal.abort(reason)
  const added = vi.spyOn(signal, 'addEventListener')
  expect(scheduler.deadline(10, { signal }).signal.reason).toBe(reason)
  await expect(scheduler.sleep(10, { signal })).rejects.toBe(reason)
  expect(started).toEqual([])
  expect(added).not.toHaveBeenCalled()
  expect(scheduler.pending()).toEqual([])
})

test('cancel does nothing to an aborted deadline, and can be repeated', async () => {
  const { clock, scheduler } = setup()
  const expired = scheduler.deadline(10)
  await clock.advance(10)
  const { reason } = expired.signal
  expired.cancel()
  expired.cancel()
  expect(expired.signal.reason).toBe(reason)
  const { signal } = new AbortController()
  const removed = vi.spyOn(signal, 'removeEventListener')
  const cancelled = scheduler.deadline(10, { signal })
  cancelled.cancel()
  cancelled.cancel()
  expect(removed).toHaveBeenCalledOnce()
})

test.each([
  ['an armed', false],
  ['a cleared', true],
])('closing %s sleep rejects it with the reason', async (_, cleared) => {
  const { node, entries, started, cleared: clearedTimers } = setupNode()
  const { signal } = new AbortController()
  const removed = vi.spyOn(signal, 'removeEventListener')
  const reason = new Error('disposed')
  const rejected = expect(createSleep({ node, delayMs: 10, options: { signal } })).rejects.toBe(
    reason,
  )
  if (cleared) entries[0]?.clear()
  entries[0]?.close?.(reason)
  await rejected
  expect(removed).toHaveBeenCalledOnce()
  expect(clearedTimers).toContain(started[0])
  expect(node.pending()).toEqual([])
})

test.each([
  ['an armed', false],
  ['a cleared', true],
])('closing %s deadline aborts it with the reason', (_, cleared) => {
  const { node, entries, started, cleared: clearedTimers } = setupNode()
  const reason = new Error('disposed')
  const deadline = createDeadline({ node, delayMs: 10 })
  if (cleared) entries[0]?.clear()
  entries[0]?.close?.(reason)
  expect(deadline.signal.reason).toBe(reason)
  expect(clearedTimers).toContain(started[0])
  expect(node.pending()).toEqual([])
})

test('closing a cancelled deadline does not abort it', () => {
  const { node, entries } = setupNode()
  const deadline = createDeadline({ node, delayMs: 10 })
  deadline.cancel()
  entries[0]?.close?.(new Error('disposed'))
  expect(deadline.signal.aborted).toBe(false)
})
