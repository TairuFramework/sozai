import { CancelInterruption, MAX_DELAY_MS } from '@sozai/async'
import { expect, test, vi } from 'vitest'

import { createTestClock, type Scheduler, type SchedulerParams, type Task } from '../src/index.js'
import { type Entry, SchedulerNode } from '../src/node.js'
import { createFaultyClock, createSilentLogger, setup } from './fixtures.js'

function setupFaulty(params: SchedulerParams = {}) {
  const faulty = createFaultyClock()
  return { ...faulty, ...setup({ ...faulty.params, ...params }), clock: faulty.clock }
}

test('a replaced timer that still fires does not run the alarm', async () => {
  const { clock, faults, scheduler } = setupFaulty()
  faults.clear = 'ignored'
  const runs: Array<number> = []
  const alarm = scheduler.alarm(() => void runs.push(clock.monotonicNow()))
  alarm.set(1)
  alarm.set(10)
  await clock.advance(1)
  expect(runs).toEqual([])
  expect(scheduler.pending()).toMatchObject([{ state: 'waiting', dueAt: 10 }])
  await clock.advance(20)
  expect(runs).toEqual([10])
})

test('no timer that could not be cleared starts a callback after dispose', async () => {
  const { clock, faults, scheduler } = setupFaulty()
  faults.clear = 'ignored'
  const fn = vi.fn()
  const alarm = scheduler.alarm(fn)
  alarm.set(1)
  alarm.set(10)
  scheduler.after(10, fn)
  scheduler.every(10, fn)
  await clock.advance(1)
  await scheduler.dispose()
  await clock.advance(20)
  expect(fn).not.toHaveBeenCalled()
  expect(scheduler.pending()).toEqual([])
})

test('a cleared long delay that still fires starts no further step', async () => {
  const { clock, faults, live, scheduler } = setupFaulty()
  faults.clear = 'ignored'
  scheduler.after(MAX_DELAY_MS + 10, () => {}).cancel()
  await clock.advance(MAX_DELAY_MS)
  expect(live.size).toBe(0)
})

test('waits settle when a timer cannot be cleared', async () => {
  const { clock, faults, scheduler } = setupFaulty()
  faults.clear = new Error('clear failed')
  const { signal } = new AbortController()
  const slept = scheduler.sleep(10, { signal })
  const expired = scheduler.deadline(10)
  const cancelled = scheduler.deadline(10)
  cancelled.cancel()
  await clock.advance(10)
  await expect(slept).resolves.toBeUndefined()
  expect(expired.signal.aborted).toBe(true)
  expect(cancelled.signal.aborted).toBe(false)
  expect(scheduler.pending()).toEqual([])
})

test('until cancels a task whose timer cannot be cleared, and logs the failed clear', async () => {
  const error = vi.fn()
  const { clock, faults, scheduler } = setupFaulty({ logger: createSilentLogger({ error }) })
  const failure = new Error('clear failed')
  faults.clear = failure
  const fn = vi.fn()
  const task = scheduler.after(10, fn, { until: Promise.resolve() })
  await clock.advance(10)
  expect(task.cancelled).toBe(true)
  expect(fn).not.toHaveBeenCalled()
  expect(error).toHaveBeenCalledExactlyOnceWith('Scheduler timer not cleared', { error: failure })
})

test('cancel aborts a running alarm whose next timer cannot be cleared', async () => {
  const { clock, faults, scheduler } = setupFaulty()
  let signal: AbortSignal | undefined
  const alarm = scheduler.alarm((runSignal) => {
    signal = runSignal
    alarm.set(10)
    return new Promise(() => {})
  })
  alarm.set(1)
  await clock.advance(1)
  faults.clear = new Error('clear failed')
  alarm.cancel()
  expect(signal?.reason).toBeInstanceOf(CancelInterruption)
})

test('clears a native timer at most once, and never one that has fired', async () => {
  const { clock, cleared, scheduler } = setupFaulty()
  void scheduler.sleep(1)
  scheduler.deadline(1)
  scheduler.alarm(() => {}).set(1)
  await clock.advance(1)
  expect(cleared).toEqual([])
  const asleep = expect(scheduler.sleep(1)).rejects.toThrow()
  scheduler.deadline(1)
  await scheduler.dispose()
  await asleep
  expect(cleared).toHaveLength(2)
  expect(new Set(cleared).size).toBe(2)
})

test('waits end with the error when a later step cannot start', async () => {
  const { clock, faults, scheduler } = setupFaulty()
  const failure = new Error('set failed')
  const slept = expect(scheduler.sleep(MAX_DELAY_MS + 10)).rejects.toBe(failure)
  const { signal } = scheduler.deadline(MAX_DELAY_MS + 10)
  faults.set = failure
  await clock.advance(MAX_DELAY_MS)
  await slept
  expect(signal.reason).toBe(failure)
  expect(scheduler.pending()).toEqual([])
})

test.each<[string, (scheduler: Scheduler, fn: () => void) => Task]>([
  ['after', (scheduler, fn) => scheduler.after(MAX_DELAY_MS + 10, fn)],
  ['every', (scheduler, fn) => scheduler.every(MAX_DELAY_MS + 10, fn)],
  [
    'alarm',
    (scheduler, fn) => {
      const alarm = scheduler.alarm(fn)
      alarm.set(MAX_DELAY_MS + 10)
      return alarm
    },
  ],
])('%s stops and reports once when a later step cannot start', async (_, start) => {
  const { clock, faults, scheduler, failures } = setupFaulty()
  const failure = new Error('set failed')
  const fn = vi.fn()
  const task = start(scheduler, fn)
  faults.set = failure
  await clock.advance(MAX_DELAY_MS)
  expect(failures).toEqual([failure])
  expect(task.cancelled).toBe(true)
  expect(scheduler.pending()).toEqual([])
  faults.set = undefined
  await clock.advance(100)
  expect(fn).not.toHaveBeenCalled()
})

test('a running alarm can still be aborted after its next timer failed', async () => {
  const { clock, faults, scheduler } = setupFaulty()
  let signal: AbortSignal | undefined
  const alarm = scheduler.alarm((runSignal) => {
    signal = runSignal
    alarm.set(MAX_DELAY_MS + 10)
    return new Promise(() => {})
  })
  alarm.set(0)
  await clock.advance(0)
  faults.set = new Error('set failed')
  await clock.advance(MAX_DELAY_MS)
  expect(signal?.aborted).toBe(false)
  alarm.cancel()
  expect(signal?.aborted).toBe(true)
})

test('the dispose limit counts as reached when a later step cannot start', async () => {
  const { clock, faults, scheduler } = setupFaulty({ disposeTimeoutMs: MAX_DELAY_MS + 10 })
  const timedOut = vi.fn()
  const disposed = vi.fn()
  scheduler.events.on('disposeTimedOut', timedOut)
  scheduler.after(0, () => new Promise(() => {}))
  await clock.advance(0)
  void scheduler.dispose().then(disposed)
  faults.set = new Error('set failed')
  await clock.advance(MAX_DELAY_MS)
  expect(disposed).toHaveBeenCalledOnce()
  expect(timedOut).toHaveBeenCalledOnce()
})

test('a task cancelled while a later step starts leaves no timer', async () => {
  const { clock, hooks, live, scheduler } = setupFaulty()
  const task = scheduler.after(MAX_DELAY_MS + 10, () => {})
  hooks.set = () => task.cancel()
  await clock.advance(MAX_DELAY_MS)
  expect(live.size).toBe(0)
})

test('a task cancelled while a later step fails to start is not reported', async () => {
  const { clock, hooks, scheduler, failures } = setupFaulty()
  const task = scheduler.after(MAX_DELAY_MS + 10, () => {})
  hooks.set = () => {
    task.cancel()
    throw new Error('set failed')
  }
  await clock.advance(MAX_DELAY_MS)
  expect(task.cancelled).toBe(true)
  expect(failures).toEqual([])
})

test('a closed scheduler starts no callback', async () => {
  const { params } = createFaultyClock()
  const node = new SchedulerNode({
    name: 'node',
    logger: createSilentLogger(),
    monotonicNow: () => 0,
    ...params,
  })
  const entry: Entry = { name: 'late', kind: 'after', state: 'waiting', clear: () => {} }
  const fn = vi.fn()
  await node.dispose()
  await node.run({ entry, fn })
  expect(fn).not.toHaveBeenCalled()
  expect(node.pending()).toEqual([])
})

test.each(['set', 'now'] as const)(
  'dispose called by a timer function (%s) while work is armed leaves nothing behind',
  async (hook) => {
    const reason = new Error('stopped')
    const fn = vi.fn()
    const starts: Array<(scheduler: Scheduler) => unknown> = [
      (scheduler) => scheduler.after(10, fn).cancelled,
      (scheduler) => scheduler.every(10, fn).cancelled,
      (scheduler) => {
        const alarm = scheduler.alarm(fn)
        alarm.set(10)
        return alarm.cancelled && !alarm.isSet
      },
      (scheduler) => scheduler.deadline(10).signal.reason === reason,
      (scheduler) =>
        scheduler.sleep(10).then(
          () => false,
          (error: unknown) => error === reason,
        ),
    ]
    for (const start of starts) {
      const { clock, hooks, live, scheduler } = setupFaulty()
      hooks[hook] = () => void scheduler.dispose(reason)
      const ended = start(scheduler)
      expect(scheduler.pending()).toEqual([])
      expect(live.size).toBe(0)
      await clock.advance(20)
      expect(await ended).toBe(true)
    }
    expect(fn).not.toHaveBeenCalled()
  },
)

test('dispose called by a timer function while every is armed again stops it', async () => {
  const { clock, hooks, live, scheduler } = setupFaulty()
  const fn = vi.fn(() => {
    hooks.set = () => void scheduler.dispose()
  })
  const task = scheduler.every(10, fn)
  await clock.advance(50)
  expect(fn).toHaveBeenCalledOnce()
  expect(task.cancelled).toBe(true)
  expect(live.size).toBe(0)
  expect(scheduler.pending()).toEqual([])
})

test.each(['set', 'now', 'clear'] as const)(
  'the newest call on an alarm wins when a timer function (%s) makes it',
  async (hook) => {
    const calls = [
      { act: 'set', runs: [6] },
      { act: 'clear', runs: [] },
      { act: 'cancel', runs: [] },
    ] as const
    for (const { act, runs } of calls) {
      const { clock, hooks, live, scheduler } = setupFaulty()
      const seen: Array<number> = []
      const alarm = scheduler.alarm(() => void seen.push(clock.monotonicNow()))
      alarm.set(1000)
      await clock.advance(1)
      hooks[hook] = () => (act === 'set' ? alarm.set(5) : alarm[act]())
      alarm.set(50)
      expect(live.size).toBe(runs.length)
      expect(scheduler.pending()).toHaveLength(runs.length)
      await clock.advance(100)
      expect(seen).toEqual(runs)
      expect(alarm.cancelled).toBe(act === 'cancel')
    }
  },
)

test('a callback that fails and cannot be armed again reports both errors', async () => {
  const { clock, faults, scheduler, failures } = setupFaulty()
  const [first, second] = [new Error('callback failed'), new Error('set failed')]
  const task = scheduler.every(10, () => {
    faults.set = second
    throw first
  })
  await clock.advance(10)
  expect(failures).toEqual([first, second])
  expect(task.cancelled).toBe(true)
  expect(scheduler.pending()).toEqual([])
})

test.each(['cancel', 'dispose'] as const)(
  'an every stopped by %s while it fails to arm again is not reported',
  async (name) => {
    const clock = createTestClock()
    let beforeSet = () => {}
    const { scheduler, failures } = setup({
      ...clock,
      timers: {
        ...clock.timers,
        setTimeout: (fn, delayMs) => {
          beforeSet()
          return clock.timers.setTimeout(fn, delayMs)
        },
      },
    })
    const task = scheduler.every(10, () => {
      beforeSet = () => {
        beforeSet = () => {}
        if (name === 'cancel') {
          task.cancel()
        } else {
          void scheduler.dispose()
        }
        throw new Error('set failed')
      }
    })
    await clock.advance(10)
    expect(task.cancelled).toBe(true)
    expect(failures).toEqual([])
    expect(scheduler.pending()).toEqual([])
  },
)
