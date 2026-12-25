import { CancelInterruption, MAX_DELAY_MS } from '@sozai/async'
import { expect, test, vi } from 'vitest'

import { createScheduler, type Timers } from '../src/index.js'
import { createRecordingClock, createSilentLogger, setup } from './fixtures.js'

test('after runs once at its due time and leaves nothing pending', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  scheduler.after(100, fn, { name: 'ping' })
  expect(scheduler.pending()).toEqual([
    { name: 'ping', kind: 'after', scope: ['scheduler'], state: 'waiting', dueAt: 100 },
  ])
  await clock.advance(99)
  expect(fn).not.toHaveBeenCalled()
  await clock.advance(1)
  expect(fn).toHaveBeenCalledOnce()
  expect(scheduler.pending()).toEqual([])
})

test.each(['resolves', 'rejects'])('until cancels the task when it %s', async (outcome) => {
  const { clock, scheduler } = setup()
  const until = Promise.withResolvers<void>()
  const fn = vi.fn()
  scheduler.after(100, fn, { until: until.promise })
  if (outcome === 'resolves') until.resolve()
  else until.reject(new Error('request failed'))
  await clock.advance(100)
  expect(fn).not.toHaveBeenCalled()
  expect(scheduler.pending()).toEqual([])
})

test('every never overlaps and continues after a failure', async () => {
  const { clock, scheduler, failures } = setup()
  const gate = Promise.withResolvers<void>()
  const failure = new Error('first run')
  const fn = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(failure)
    .mockReturnValueOnce(gate.promise)
    .mockResolvedValue()
  scheduler.every(10, fn)
  await clock.advance(10)
  expect(failures).toEqual([failure])
  await clock.advance(50)
  expect(fn).toHaveBeenCalledTimes(2)
  gate.resolve()
  await clock.advance(10)
  expect(fn).toHaveBeenCalledTimes(3)
})

test('every with immediate also runs at the start', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  scheduler.every(10, fn, { immediate: true })
  await clock.advance(0)
  expect(fn).toHaveBeenCalledOnce()
  await clock.advance(10)
  expect(fn).toHaveBeenCalledTimes(2)
})

test('alarm: set replaces, setEarlier only moves forward, clear stops', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  const alarm = scheduler.alarm(fn)
  expect(alarm.isSet).toBe(false)
  alarm.set(10)
  alarm.set(50)
  alarm.setEarlier(80)
  await clock.advance(49)
  expect(fn).not.toHaveBeenCalled()
  await clock.advance(1)
  expect(fn).toHaveBeenCalledOnce()
  alarm.setEarlier(20)
  alarm.clear()
  expect(alarm.isSet).toBe(false)
  await clock.advance(100)
  expect(fn).toHaveBeenCalledOnce()
})

test('an alarm that falls due during its own run runs once more afterwards', async () => {
  const { clock, scheduler } = setup()
  const gate = Promise.withResolvers<void>()
  let active = 0
  let highest = 0
  let runs = 0
  const alarm = scheduler.alarm(async () => {
    highest = Math.max(highest, ++active)
    if (++runs === 1) {
      alarm.set(5)
      await gate.promise
    }
    active--
  })
  alarm.set(1)
  await clock.advance(20)
  expect(runs).toBe(1)
  gate.resolve()
  await clock.advance(0)
  expect([runs, highest]).toEqual([2, 1])
})

test('a delay above the native limit is split', async () => {
  const { clock, delays, timers } = createRecordingClock()
  const { scheduler } = setup({ ...clock, timers })
  const fn = vi.fn()
  scheduler.after(MAX_DELAY_MS + 10, fn)
  await clock.advance(MAX_DELAY_MS)
  expect(fn).not.toHaveBeenCalled()
  await clock.advance(10)
  expect(fn).toHaveBeenCalledOnce()
  expect(delays).toEqual([MAX_DELAY_MS, 10])
})

test('cancel after the first step of a split delay stops the task', async () => {
  const { clock, delays, timers } = createRecordingClock()
  const { scheduler } = setup({ ...clock, timers })
  const fn = vi.fn()
  const task = scheduler.after(MAX_DELAY_MS + 10, fn)
  await clock.advance(MAX_DELAY_MS)
  expect(delays).toHaveLength(2)
  task.cancel()
  await clock.advance(100)
  expect(fn).not.toHaveBeenCalled()
})

test.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('refuses a delay of %s', (delay) => {
  const { scheduler } = setup()
  expect(() => scheduler.after(delay, () => {})).toThrow(RangeError)
  expect(() => scheduler.alarm(() => {}).set(delay)).toThrow(RangeError)
  expect(() => scheduler.every(0, () => {})).toThrow(RangeError)
})

test('works when only setTimeout is faked', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const fn = vi.fn()
    createScheduler().after(60_000, fn)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fn).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

test('cancel before the due time stops the task, also through dispose', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  const task = scheduler.after(10, fn)
  expect(task.cancelled).toBe(false)
  task.cancel()
  task.cancel()
  {
    using disposed = scheduler.every(10, fn)
    expect(disposed.cancelled).toBe(false)
  }
  expect(task.cancelled).toBe(true)
  expect(scheduler.pending()).toEqual([])
  await clock.advance(100)
  expect(fn).not.toHaveBeenCalled()
})

test('cancel during a run aborts its signal and keeps the entry until the run settles', async () => {
  const { clock, scheduler, failures } = setup()
  const gate = Promise.withResolvers<void>()
  const signals: Array<AbortSignal> = []
  const onAborted = vi.fn()
  const task = scheduler.every(10, (signal) => {
    signals.push(signal)
    signal.addEventListener('abort', onAborted)
    return gate.promise
  })
  await clock.advance(10)
  task.cancel()
  task.cancel()
  expect(onAborted).toHaveBeenCalledOnce()
  expect(signals[0]?.reason).toBeInstanceOf(CancelInterruption)
  expect(scheduler.pending()).toEqual([
    { name: 'every', kind: 'every', scope: ['scheduler'], state: 'running' },
  ])
  gate.resolve()
  await clock.advance(100)
  expect(scheduler.pending()).toEqual([])
  expect(signals).toHaveLength(1)
  expect(failures).toEqual([])
})

test('a finished task is not cancelled, also when until settles later', async () => {
  const { clock, scheduler } = setup()
  const until = Promise.withResolvers<void>()
  const task = scheduler.after(10, () => {}, { until: until.promise })
  await clock.advance(10)
  until.resolve()
  await clock.advance(10)
  expect(task.cancelled).toBe(false)
})

test('a callback that settles its own until finishes without being cancelled', async () => {
  const { clock, scheduler } = setup()
  const until = Promise.withResolvers<void>()
  let signal: AbortSignal | undefined
  const task = scheduler.after(
    10,
    (runSignal) => {
      signal = runSignal
      until.reject(new Error('timed out'))
    },
    { until: until.promise },
  )
  await clock.advance(10)
  expect(signal?.aborted).toBe(false)
  expect(task.cancelled).toBe(false)
})

test('until aborts a callback that is already running', async () => {
  const { clock, scheduler } = setup()
  const until = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  let signal: AbortSignal | undefined
  const task = scheduler.after(
    10,
    (runSignal) => {
      signal = runSignal
      return gate.promise
    },
    { until: until.promise },
  )
  await clock.advance(10)
  expect(signal?.aborted).toBe(false)
  until.reject(new Error('request failed'))
  await clock.advance(0)
  expect(signal?.reason).toBeInstanceOf(CancelInterruption)
  expect(task.cancelled).toBe(true)
  expect(scheduler.pending()).toHaveLength(1)
  gate.resolve()
  await clock.advance(0)
  expect(scheduler.pending()).toEqual([])
})

test('a callback that throws is reported and logged once', async () => {
  const failure = new Error('thrown')
  const error = vi.fn()
  const { clock, scheduler, failures } = setup({ logger: createSilentLogger({ error }) })
  scheduler.after(
    10,
    () => {
      throw failure
    },
    { name: 'broken' },
  )
  await clock.advance(10)
  expect(failures).toEqual([failure])
  expect(error).toHaveBeenCalledOnce()
  expect(error).toHaveBeenCalledWith('Scheduled task failed', {
    name: 'broken',
    kind: 'after',
    scope: ['scheduler'],
    error: failure,
  })
  expect(scheduler.pending()).toEqual([])
})

test('after a cancel only a rejection with the reason of the signal is ignored', async () => {
  const { clock, scheduler, failures } = setup()
  const failure = new Error('clean-up failed')
  const obedient = scheduler.after(10, async (signal) => {
    const aborted = Promise.withResolvers<void>()
    signal.addEventListener('abort', () => aborted.resolve())
    await aborted.promise
    throw signal.reason
  })
  const failing = scheduler.after(10, async (signal) => {
    const aborted = Promise.withResolvers<void>()
    signal.addEventListener('abort', () => aborted.resolve())
    await aborted.promise
    throw failure
  })
  await clock.advance(10)
  obedient.cancel()
  failing.cancel()
  await clock.advance(0)
  expect(failures).toEqual([failure])
  expect(scheduler.pending()).toEqual([])
})

test('an alarm is pending only while it is set or running', async () => {
  const { clock, scheduler } = setup()
  const gate = Promise.withResolvers<void>()
  const alarm = scheduler.alarm(() => gate.promise, { name: 'expiry' })
  const base = { name: 'expiry', kind: 'alarm', scope: ['scheduler'] }
  expect(scheduler.pending()).toEqual([])
  alarm.set(10)
  expect(scheduler.pending()).toEqual([{ ...base, state: 'waiting', dueAt: 10 }])
  await clock.advance(10)
  expect(alarm.isSet).toBe(false)
  expect(scheduler.pending()).toEqual([{ ...base, state: 'running' }])
  alarm.set(30)
  expect(scheduler.pending()).toEqual([{ ...base, state: 'running', dueAt: 40 }])
  gate.resolve()
  await clock.advance(0)
  expect(scheduler.pending()).toEqual([{ ...base, state: 'waiting', dueAt: 40 }])
  alarm.clear()
  expect(scheduler.pending()).toEqual([])
})

test('setEarlier moves an alarm forward', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  const alarm = scheduler.alarm(fn)
  alarm.set(50)
  alarm.setEarlier(20)
  await clock.advance(20)
  expect(fn).toHaveBeenCalledOnce()
  await clock.advance(100)
  expect(fn).toHaveBeenCalledOnce()
})

test('clear and set replace a run that is owed after the current one', async () => {
  const { clock, scheduler } = setup()
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const fn = vi
    .fn<() => Promise<void> | undefined>()
    .mockReturnValueOnce(gates[0]?.promise)
    .mockReturnValueOnce(gates[1]?.promise)
  const alarm = scheduler.alarm(() => fn())
  alarm.set(1)
  await clock.advance(1)
  alarm.set(1)
  await clock.advance(1)
  expect(alarm.isSet).toBe(true)
  alarm.clear()
  expect(alarm.isSet).toBe(false)
  gates[0]?.resolve()
  await clock.advance(10)
  expect(fn).toHaveBeenCalledOnce()

  alarm.set(1)
  await clock.advance(1)
  alarm.set(1)
  await clock.advance(1)
  alarm.set(20)
  gates[1]?.resolve()
  await clock.advance(19)
  expect(fn).toHaveBeenCalledTimes(2)
  await clock.advance(1)
  expect(fn).toHaveBeenCalledTimes(3)
})

test('a cancelled alarm cannot be set again', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  const alarm = scheduler.alarm(fn)
  alarm.set(10)
  alarm.cancel()
  alarm.set(10)
  alarm.setEarlier(5)
  expect([alarm.cancelled, alarm.isSet]).toEqual([true, false])
  await clock.advance(100)
  expect(fn).not.toHaveBeenCalled()
})

test('allows a delay of 0 and never runs the callback during the call', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  scheduler.after(0, fn)
  scheduler.every(10, fn, { immediate: true })
  expect(fn).not.toHaveBeenCalled()
  await clock.advance(0)
  expect(fn).toHaveBeenCalledTimes(2)
})

test.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('refuses %s everywhere', (value) => {
  const { scheduler } = setup()
  const alarm = scheduler.alarm(() => {})
  expect(() => alarm.setEarlier(value)).toThrow(RangeError)
  expect(() => scheduler.every(value, () => {})).toThrow(RangeError)
  expect(scheduler.pending()).toEqual([])
})

test('only after keeps the process alive unless keepAlive says otherwise', () => {
  const unref = vi.fn()
  const timers: Timers = {
    setTimeout: () => ({ unref }),
    clearTimeout: () => {},
  }
  const { scheduler } = setup({ timers })
  scheduler.after(1, () => {})
  scheduler.every(1, () => {}, { keepAlive: true })
  scheduler.alarm(() => {}, { keepAlive: true }).set(1)
  expect(unref).not.toHaveBeenCalled()
  scheduler.after(1, () => {}, { keepAlive: false })
  scheduler.every(1, () => {})
  scheduler.alarm(() => {}).set(1)
  expect(unref).toHaveBeenCalledTimes(3)
})

test('a cancel clears a native timer looked up at the call', () => {
  const scheduler = createScheduler({ logger: createSilentLogger() })
  vi.useFakeTimers()
  try {
    const task = scheduler.after(10, () => {})
    expect(vi.getTimerCount()).toBe(1)
    task.cancel()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

test('logs its creation with its name', () => {
  const debug = vi.fn()
  const { scheduler } = setup({ name: 'daemon', logger: createSilentLogger({ debug }) })
  expect(scheduler.name).toBe('daemon')
  expect(scheduler.signal.aborted).toBe(false)
  expect(debug).toHaveBeenCalledExactlyOnceWith('Scheduler created', { name: 'daemon' })
})

test('a logger that throws stops neither taskFailed nor every', async () => {
  const failure = new Error('run failed')
  const logger = createSilentLogger({
    error: () => {
      throw new Error('logger failed')
    },
  })
  const { clock, scheduler, failures } = setup({ logger })
  const fn = vi.fn(() => {
    throw failure
  })
  scheduler.every(10, fn)
  await clock.advance(10)
  expect(failures).toEqual([failure])
  expect(scheduler.pending()).toEqual([
    { name: 'every', kind: 'every', scope: ['scheduler'], state: 'waiting', dueAt: 20 },
  ])
  await clock.advance(10)
  expect(fn).toHaveBeenCalledTimes(2)
  expect(failures).toEqual([failure, failure])
})

test('cancel does nothing on a finished task', async () => {
  const { clock, scheduler } = setup()
  const task = scheduler.after(10, () => {})
  {
    using scoped = scheduler.after(10, () => {})
    await clock.advance(10)
    task.cancel()
    expect(scoped.cancelled).toBe(false)
    scoped[Symbol.dispose]()
    expect(scoped.cancelled).toBe(false)
  }
  expect(task.cancelled).toBe(false)
})

test('cancel stops an alarm for good when it is not set', async () => {
  const { clock, scheduler } = setup()
  const fn = vi.fn()
  const unused = scheduler.alarm(fn)
  const used = scheduler.alarm(fn)
  used.set(10)
  await clock.advance(10)
  for (const alarm of [unused, used]) {
    alarm.cancel()
    alarm.set(10)
    expect([alarm.cancelled, alarm.isSet]).toEqual([true, false])
  }
  await clock.advance(100)
  expect(fn).toHaveBeenCalledOnce()
})

function setupFailingStart() {
  const { clock } = setup()
  const failure = new Error('timer failed')
  const failing = { set: false }
  const { scheduler, failures } = setup({
    ...clock,
    timers: {
      ...clock.timers,
      setTimeout: (fn, delayMs) => {
        if (failing.set) throw failure
        return clock.timers.setTimeout(fn, delayMs)
      },
    },
  })
  return { clock, failure, failing, scheduler, failures }
}

test('an every that cannot arm again fails and leaves pending', async () => {
  const { clock, failure, failing, scheduler, failures } = setupFailingStart()
  scheduler.every(10, () => {
    failing.set = true
  })
  await clock.advance(10)
  expect(failures).toEqual([failure])
  expect(scheduler.pending()).toEqual([])
})

test('a waiting alarm that cannot be set again leaves pending', () => {
  const { failure, failing, scheduler } = setupFailingStart()
  const alarm = scheduler.alarm(() => {})
  alarm.set(10)
  failing.set = true
  expect(() => alarm.set(20)).toThrow(failure)
  expect(alarm.isSet).toBe(false)
  expect(scheduler.pending()).toEqual([])
})

test.each([
  ['after its signal aborted is expected', true],
  ['before is a failure', false],
])('an AbortError thrown %s', async (_, aborted) => {
  const { clock, scheduler, failures } = setup()
  const gate = Promise.withResolvers<void>()
  const task = scheduler.after(1, () => gate.promise)
  await clock.advance(1)
  if (aborted) task.cancel()
  const error = new DOMException('The operation was aborted', 'AbortError')
  gate.reject(error)
  await clock.advance(0)
  expect(failures).toEqual(aborted ? [] : [error])
})

test('an async callback that settles its own until ends up cancelled', async () => {
  const { clock, scheduler, failures } = setup()
  const until = Promise.withResolvers<void>()
  const task = scheduler.after(1, async () => until.resolve(), { until: until.promise })
  await clock.advance(1)
  expect(task.cancelled).toBe(true)
  expect(failures).toEqual([])
})

test('rounds the native delay up and keeps the due time exact', async () => {
  const { clock, delays, timers } = createRecordingClock()
  const { scheduler } = setup({ ...clock, timers })
  scheduler.after(5.2, () => {})
  scheduler.after(MAX_DELAY_MS + 0.5, () => {})
  expect(delays).toEqual([6, MAX_DELAY_MS])
  expect(scheduler.pending()[0]?.dueAt).toBe(5.2)
  await clock.advance(MAX_DELAY_MS)
  expect(delays.at(-1)).toBe(1)
})

test('a timer that fires early runs the callback once', async () => {
  let elapsed = 0
  const fired: Array<() => void> = []
  const { scheduler } = setup({
    monotonicNow: () => elapsed,
    timers: { setTimeout: (fn) => fired.push(fn), clearTimeout: () => {} },
  })
  const fn = vi.fn()
  scheduler.after(10, fn)
  elapsed = 9.2
  for (const fire of fired) fire()
  expect(fn).toHaveBeenCalledOnce()
  expect(fired).toHaveLength(1)
})

test('taskFailed names the full path and fires only on the owner', async () => {
  const error = vi.fn()
  const logger = createSilentLogger({ error })
  const { clock, scheduler: root, failures } = setup({ name: 'app', logger })
  const own = createScheduler({ ...clock, name: 'x', logger })
  root.attach(own)
  const leaf = own.scope('y')
  const scopes: Array<unknown> = []
  leaf.events.on('taskFailed', ({ scope }) => {
    scopes.push(scope)
  })
  const failure = new Error('failed')
  leaf.after(1, () => Promise.reject(failure), { name: 'ping' })
  await clock.advance(1)
  expect(scopes).toEqual([['app', 'x', 'y']])
  expect(failures).toEqual([])
  expect(error).toHaveBeenCalledExactlyOnceWith('Scheduled task failed', {
    name: 'ping',
    kind: 'after',
    scope: ['app', 'x', 'y'],
    error: failure,
  })
})
