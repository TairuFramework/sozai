import type { EventEmitter } from '@sozai/event'
import { describe, expect, test, vi } from 'vitest'

import {
  type ConditionEvents,
  type ConditionsSource,
  createConditions,
  createTestClock,
  type JobDecision,
  type JobParams,
  type JobRunParams,
  type Scheduler,
  type TestClock,
  type Timers,
} from '../src/index.js'
import { createSilentLogger, createTrackingTimers, setup } from './fixtures.js'

const LONG_BACKOFF = { initialMs: 60_000, maxMs: 60_000 }

type FailingJobParams = Partial<JobParams> & { clock: TestClock; scheduler: Scheduler }

function startFailingJob({ clock, scheduler, ...params }: FailingJobParams) {
  const times: Array<number> = []
  const attempts: Array<number> = []
  const run = ({ attempt }: JobRunParams) => {
    times.push(clock.monotonicNow())
    attempts.push(attempt)
    throw new Error('run failed')
  }
  const job = scheduler.job({ backoff: LONG_BACKOFF, classify: () => 'retry', run, ...params })
  job.trigger()
  return { job, times, attempts }
}

function countListeners(source: ConditionsSource): number {
  return (source.events as EventEmitter<ConditionEvents>).listenerCount('changed')
}

function recordWakes(schedulers: Array<Scheduler>): Array<string> {
  const woken: Array<string> = []
  for (const { events, name } of schedulers) {
    events.on('wake', () => {
      woken.push(name)
    })
  }
  return woken
}

describe('waiting retries', () => {
  test('wakes waiting retries below, not beside', async () => {
    const { clock, scheduler } = setup()
    const { scheduler: attached } = setup(clock)
    const child = scheduler.scope('child')
    child.attach(attached)
    const above = startFailingJob({ clock, scheduler })
    const own = startFailingJob({ clock, scheduler: child })
    const below = startFailingJob({ clock, scheduler: child.scope('inner') })
    const belowAttached = startFailingJob({ clock, scheduler: attached })
    const beside = startFailingJob({ clock, scheduler: scheduler.scope('sibling') })
    await clock.advance(10)
    child.wake()
    expect(own.times).toEqual([0])
    await clock.advance(1_000)
    for (const { times } of [own, below, belowAttached]) expect(times).toEqual([0, 10])
    for (const { times } of [above, beside]) expect(times).toEqual([0])
  })

  test('starts delays from the shortest', async () => {
    const { clock, scheduler } = setup()
    const backoff = { initialMs: 100, maxMs: 10_000 }
    const { times, attempts } = startFailingJob({ clock, scheduler, backoff })
    await clock.advance(400)
    expect(times).toEqual([0, 100, 300])
    scheduler.wake()
    await clock.advance(100)
    expect(times).toEqual([0, 100, 300, 400, 500])
    expect(attempts).toEqual([1, 2, 3, 4, 5])
  })

  test('keeps forced attempts 5 s apart', async () => {
    const { clock, scheduler } = setup()
    const { times } = startFailingJob({ clock, scheduler })
    await clock.advance(0)
    scheduler.wake()
    await clock.advance(1_000)
    scheduler.wake()
    await clock.advance(3_999)
    expect(times).toEqual([0, 0])
    await clock.advance(1)
    expect(times).toEqual([0, 0, 5_000])
    await clock.advance(59_999)
    expect(times).toEqual([0, 0, 5_000])
    await clock.advance(1)
    expect(times).toEqual([0, 0, 5_000, 65_000])
  })

  test('a condition and a wake share the 5 s', async () => {
    const { source, set } = createConditions({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const { times } = startFailingJob({ clock, scheduler, requires: ['online'] })
    await clock.advance(10)
    set('online', false)
    set('online', true)
    await clock.advance(10)
    scheduler.wake()
    await clock.advance(10_000)
    expect(times).toEqual([0, 10, 5_010])
  })

  test.each([
    ['true every second time', false],
    ['false and true again each time, with a wake', true],
  ])('20 changes of a condition within a minute: %s', async (_, flips) => {
    const { source, set } = createConditions({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const { times } = startFailingJob({ clock, scheduler, requires: ['online'] })
    for (let change = 1; change <= 20; change++) {
      await clock.advance(3_000)
      if (flips) {
        set('online', false)
        set('online', true)
        scheduler.wake()
      } else {
        set('online', change % 2 === 0)
      }
    }
    await clock.advance(0)
    expect(times.length).toBeGreaterThan(5)
    expect(times.length).toBeLessThanOrEqual(13)
  })

  test('a wake never delays a retry that is due earlier', async () => {
    const { clock, scheduler } = setup()
    const backoff = { initialMs: 1_200, maxMs: 60_000 }
    const { times } = startFailingJob({ clock, scheduler, backoff })
    await clock.advance(10)
    scheduler.wake()
    await clock.advance(1_000)
    scheduler.wake()
    await clock.advance(200)
    expect(times).toEqual([0, 10, 1_210])
    await clock.advance(2_400)
    expect(times).toEqual([0, 10, 1_210, 3_610])
  })

  test('a trigger while a forced attempt is kept does not reset the delays', async () => {
    const { clock, scheduler } = setup()
    const backoff = { initialMs: 3_000, maxMs: 60_000 }
    const { job, times } = startFailingJob({ clock, scheduler, backoff })
    await clock.advance(10)
    scheduler.wake()
    await clock.advance(3_010)
    scheduler.wake()
    await clock.advance(10)
    job.trigger()
    await clock.advance(12_000)
    expect(times).toEqual([0, 10, 3_010, 3_030, 15_030])
  })

  function setupEarlyTimers() {
    const clock = createTestClock()
    const setTimeout: Timers['setTimeout'] = (fn, delayMs) =>
      clock.timers.setTimeout(fn, delayMs > 1 ? delayMs - 1 : delayMs)
    const { scheduler } = setup({ ...clock, timers: { ...clock.timers, setTimeout } })
    return { clock, scheduler }
  }

  test('a kept attempt whose timer fires early counts as forced', async () => {
    const { clock, scheduler } = setupEarlyTimers()
    const { times } = startFailingJob({ clock, scheduler })
    await clock.advance(10)
    scheduler.wake()
    await clock.advance(1_000)
    scheduler.wake()
    await clock.advance(4_010)
    expect(times).toEqual([0, 10, 5_010])
    scheduler.wake()
    await clock.advance(1_000)
    expect(times).toEqual([0, 10, 5_010])
  })

  test('a normal retry whose timer fires early does not count as forced', async () => {
    const { clock, scheduler } = setupEarlyTimers()
    const backoff = { initialMs: 1_200, maxMs: 60_000 }
    const { times } = startFailingJob({ clock, scheduler, backoff })
    await clock.advance(10)
    scheduler.wake()
    await clock.advance(1_000)
    scheduler.wake()
    await clock.advance(3_000)
    expect(times).toEqual([0, 10, 1_210, 3_610])
  })

  test('a timer that fires early does not shorten afterMs', async () => {
    const { clock, scheduler } = setupEarlyTimers()
    const classify = vi.fn<() => JobDecision>(() => 'retry').mockReturnValueOnce({ afterMs: 500 })
    const { times } = startFailingJob({ clock, scheduler, classify })
    await clock.advance(1_000)
    expect(times).toEqual([0, 500])
  })

  test('a timer that fires a fraction early is armed for at least 1 ms', async () => {
    const clock = createTestClock()
    const delays: Array<number> = []
    const setTimeout: Timers['setTimeout'] = (fn, delayMs) => {
      delays.push(delayMs)
      return clock.timers.setTimeout(fn, delays.length === 1 ? delayMs - 0.25 : delayMs)
    }
    const { scheduler } = setup({ ...clock, timers: { ...clock.timers, setTimeout } })
    const { times } = startFailingJob({ clock, scheduler, backoff: { initialMs: 100 } })
    await clock.advance(150)
    expect(times).toEqual([0, 100.75])
    expect(delays.slice(0, 2)).toEqual([100, 1])
  })

  test('an early timer that cannot be armed again cancels and reports the job', async () => {
    const clock = createTestClock()
    const failure = new Error('no timers')
    let started = 0
    const setTimeout: Timers['setTimeout'] = (fn, delayMs) => {
      if (++started > 1) throw failure
      return clock.timers.setTimeout(fn, delayMs - 1)
    }
    const { scheduler, failures } = setup({ ...clock, timers: { ...clock.timers, setTimeout } })
    const { job, times } = startFailingJob({ clock, scheduler })
    await clock.advance(60_000)
    expect(failures).toEqual([failure])
    expect(job.cancelled).toBe(true)
    expect(times).toEqual([0])
    expect(scheduler.pending()).toEqual([])
  })
})

describe('a condition that dips', () => {
  test.each([
    ['before', false],
    ['after', true],
  ])('is noticed when a listener added %s the job sets it back', async (_, late) => {
    const { source, set } = createConditions({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const listen = () => {
      source.events.on('changed', ({ value }) => {
        if (!value) set('online', true)
      })
    }
    if (!late) listen()
    const { times } = startFailingJob({ clock, scheduler, requires: ['online'] })
    await clock.advance(10)
    if (late) listen()
    set('online', false)
    await clock.advance(10)
    expect(times).toEqual([0, 10])
  })
})

describe('retries blocked past their delay', () => {
  const backoff = { initialMs: 100, maxMs: 60_000 }

  function setupOnline() {
    const { source, set } = createConditions({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const setOnline = (value: boolean) => set('online', value)
    return { clock, scheduler, setOnline, requires: ['online'] }
  }

  test('a condition that becomes true after an outage resets the delays', async () => {
    const { clock, scheduler, setOnline, requires } = setupOnline()
    const { times, attempts } = startFailingJob({ clock, scheduler, backoff, requires })
    await clock.advance(1_600)
    expect(times).toEqual([0, 100, 300, 700, 1_500])
    setOnline(false)
    await clock.advance(10_000)
    setOnline(true)
    await clock.advance(300)
    expect(times.slice(5)).toEqual([11_600, 11_700, 11_900])
    expect(attempts).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  test('a second outage within 5 s starts the retry without a reset', async () => {
    const { clock, scheduler, setOnline, requires } = setupOnline()
    const { times } = startFailingJob({ clock, scheduler, backoff, requires })
    await clock.advance(50)
    setOnline(false)
    await clock.advance(9_950)
    setOnline(true)
    await clock.advance(150)
    setOnline(false)
    await clock.advance(1_000)
    setOnline(true)
    await clock.advance(30_000)
    expect(times).toEqual([
      0, 10_000, 10_100, 11_150, 11_550, 12_350, 13_950, 17_150, 23_550, 36_350,
    ])
  })

  test('a condition that becomes true after afterMs resets the delays', async () => {
    const { clock, scheduler, setOnline, requires } = setupOnline()
    let failures = 0
    const classify = (): JobDecision => (++failures === 4 ? { afterMs: 500 } : 'retry')
    const { times } = startFailingJob({ clock, scheduler, backoff, requires, classify })
    await clock.advance(800)
    setOnline(false)
    await clock.advance(5_000)
    setOnline(true)
    await clock.advance(100)
    expect(times).toEqual([0, 100, 300, 700, 5_800, 5_900])
  })

  test.each([
    ['a wake', true, 100],
    ['a full lane alone', false, 3_200],
  ])('%s: the delay after a full lane', async (_, wakes, nextDelay) => {
    const { clock, scheduler } = setup({ lanes: { background: { limit: 1 } } })
    const lane = 'background'
    const { times } = startFailingJob({ clock, scheduler, backoff, lane })
    await clock.advance(1_600)
    const blocking = Promise.withResolvers<void>()
    scheduler.job({ lane, classify: () => 'stop', run: () => blocking.promise }).trigger()
    await clock.advance(3_400)
    if (wakes) scheduler.wake()
    await clock.advance(10)
    expect(times).toEqual([0, 100, 300, 700, 1_500])
    blocking.resolve()
    await clock.advance(nextDelay)
    expect(times.slice(5)).toEqual([5_010, 5_010 + nextDelay])
  })

  test('a condition set by a callback that starts just before still resets', async () => {
    const { source, set } = createConditions({
      online: { initial: true },
      other: { initial: false },
    })
    const { clock, scheduler } = setup({ conditions: source })
    const run = () => set('online', true)
    scheduler.job({ requires: ['other'], classify: () => 'stop', run }).trigger()
    const { times } = startFailingJob({ clock, scheduler, backoff, requires: ['online'] })
    await clock.advance(1_600)
    set('online', false)
    await clock.advance(10_000)
    set('other', true)
    await clock.advance(100)
    expect(times.slice(5)).toEqual([11_600, 11_700])
  })

  test('a condition that changes every 1.5 s resets at most once per 5 s', async () => {
    const { clock, scheduler, setOnline, requires } = setupOnline()
    const backoff = { initialMs: 150, maxMs: 60_000 }
    const { times } = startFailingJob({ clock, scheduler, backoff, requires })
    for (let change = 1; change <= 40; change++) {
      await clock.advance(1_500)
      setOnline(change % 2 === 0)
    }
    await clock.advance(150)
    const resets = times.filter((time, index) => index > 0 && times[index + 1] === time + 150)
    const gaps = resets.slice(1).map((time, index) => time - (resets[index] ?? 0))
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(5_000)
    expect(resets).toHaveLength(10)
  })
})

describe('a clock that jumps past the delay before the timer fires', () => {
  const backoff = { initialMs: 100, maxMs: 60_000 }

  function setupJump() {
    const { source, set } = createConditions({ online: { initial: true } })
    const base = createTestClock()
    let jumpedMs = 0
    const clock = { ...base, monotonicNow: () => base.monotonicNow() + jumpedMs }
    const { scheduler } = setup({ ...clock, conditions: source })
    const jump = (ms: number) => {
      jumpedMs += ms
    }
    return { clock, scheduler, jump, setOnline: (value: boolean) => set('online', value) }
  }

  test.each([
    ['a wake', false, 'retry'],
    ['a condition', true, 'retry'],
    ['a wake after afterMs', false, { afterMs: 1_600 }],
    ['a condition after afterMs', true, { afterMs: 1_600 }],
  ] satisfies Array<[string, boolean, JobDecision]>)(
    '%s then runs the job once and resets the delays',
    async (_, usesCondition, lastDecision) => {
      const { clock, scheduler, jump, setOnline } = setupJump()
      let failures = 0
      const classify = (): JobDecision => (++failures === 5 ? lastDecision : 'retry')
      const requires = ['online']
      const { times } = startFailingJob({ clock, scheduler, backoff, requires, classify })
      await clock.advance(1_600)
      if (usesCondition) setOnline(false)
      await clock.advance(0)
      jump(10_000)
      if (usesCondition) setOnline(true)
      else scheduler.wake()
      await clock.advance(299)
      expect(times).toEqual([0, 100, 300, 700, 1_500, 11_600, 11_700])
    },
  )

  test('a late timer without an event resets nothing', async () => {
    const { clock, scheduler, jump } = setupJump()
    const { times } = startFailingJob({ clock, scheduler, backoff })
    await clock.advance(1_600)
    jump(10_000)
    await clock.advance(5_000)
    expect(times.slice(5)).toEqual([13_100, 16_300])
  })

  test.each([
    ['resets', 10_000, 1_000],
    ['does not reset', 2_000, 2_000],
  ])(
    'a wake %s the delays when the last forced attempt was %d ms before',
    async (_, jumpMs, nextDelay) => {
      const { clock, scheduler, jump } = setupJump()
      const { times } = startFailingJob({ clock, scheduler, backoff: { initialMs: 1_000 } })
      await clock.advance(10)
      scheduler.wake()
      await clock.advance(0)
      jump(jumpMs)
      scheduler.wake()
      await clock.advance(nextDelay)
      const start = 10 + jumpMs
      expect(times).toEqual([0, 10, start, start + nextDelay])
    },
  )

  test('a second wake keeps the reset of a kept attempt whose timer is late', async () => {
    const { clock, scheduler, jump } = setupJump()
    const { times } = startFailingJob({
      clock,
      scheduler,
      backoff: { initialMs: 4_000, maxMs: 60_000 },
    })
    await clock.advance(10)
    scheduler.wake()
    await clock.advance(4_010)
    expect(times).toEqual([0, 10, 4_010])
    scheduler.wake()
    await clock.advance(0)
    jump(20_000)
    scheduler.wake()
    await clock.advance(3_999)
    expect(times).toEqual([0, 10, 4_010, 24_020])
    await clock.advance(1)
    expect(times).toEqual([0, 10, 4_010, 24_020, 28_020])
  })
})

describe('stronger rules', () => {
  test('cannot pass afterMs', async () => {
    const { clock, scheduler } = setup()
    const classify = vi.fn<() => JobDecision>(() => 'retry').mockReturnValueOnce({ afterMs: 500 })
    const backoff = { initialMs: 100 }
    const { times } = startFailingJob({ clock, scheduler, classify, backoff })
    await clock.advance(10)
    scheduler.wake()
    await clock.advance(489)
    expect(times).toEqual([0])
    await clock.advance(1)
    expect(times).toEqual([0, 500])
    await clock.advance(199)
    expect(times).toEqual([0, 500])
    await clock.advance(1)
    expect(times).toEqual([0, 500, 700])
  })

  test('cannot pass a false condition', async () => {
    const { source, set } = createConditions({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const { times } = startFailingJob({ clock, scheduler, requires: ['online'] })
    await clock.advance(10)
    set('online', false)
    scheduler.wake()
    await clock.advance(1_000)
    expect(times).toEqual([0])
    set('online', true)
    await clock.advance(0)
    expect(times).toEqual([0, 1_010])
  })

  test('cannot pass a full lane', async () => {
    const { clock, scheduler } = setup({ lanes: { background: { limit: 1 } } })
    const { times } = startFailingJob({ clock, scheduler, lane: 'background' })
    await clock.advance(10)
    const blocking = Promise.withResolvers<void>()
    const run = () => blocking.promise
    scheduler.job({ lane: 'background', classify: () => 'stop', run }).trigger()
    await clock.advance(0)
    scheduler.wake()
    await clock.advance(1_000)
    expect(times).toEqual([0])
    blocking.resolve()
    await clock.advance(0)
    expect(times).toEqual([0, 1_010])
  })
})

describe('work that is not woken', () => {
  test('idle jobs and other tasks ignore it', async () => {
    const { clock, scheduler } = setup()
    const run = vi.fn()
    scheduler.job({ classify: () => 'stop', run })
    scheduler.after(1_000, run)
    scheduler.every(1_000, run)
    scheduler.alarm(run).set(1_000)
    void scheduler.sleep(1_000).then(run)
    scheduler.wake()
    await clock.advance(999)
    expect(run).not.toHaveBeenCalled()
    await clock.advance(1)
    expect(run).toHaveBeenCalledTimes(4)
  })

  test.each(['asked for', 'blocked'] as const)(
    'a wake for a job that is %s is not remembered',
    async (state) => {
      const { source, set } = createConditions({ online: { initial: state !== 'blocked' } })
      const { clock, scheduler } = setup({ conditions: source })
      const { times } = startFailingJob({ clock, scheduler, requires: ['online'] })
      scheduler.wake()
      await clock.advance(10)
      if (state === 'blocked') {
        scheduler.wake()
        await clock.advance(0)
        set('online', true)
      }
      await clock.advance(10_000)
      expect(times).toHaveLength(1)
    },
  )
})

describe('events during a run', () => {
  const backoff = { initialMs: 1_000, maxMs: 60_000 }

  type SlowJobParams = Partial<JobParams> & { clock: TestClock; scheduler: Scheduler }

  function startSlowJob({ clock, scheduler, ...params }: SlowJobParams) {
    const times: Array<number> = []
    const calls: Array<PromiseWithResolvers<void>> = []
    const run = () => {
      times.push(clock.monotonicNow())
      const call = Promise.withResolvers<void>()
      calls.push(call)
      return call.promise
    }
    const job = scheduler.job({ backoff, classify: () => 'retry', run, ...params })
    job.trigger()
    const end = async (outcome: 'success' | 'failure') => {
      if (outcome === 'success') calls.at(-1)?.resolve()
      else calls.at(-1)?.reject(new Error('run failed'))
      await clock.advance(0)
    }
    return { job, times, end }
  }

  function setupSlowJob(params: Partial<JobParams> = {}) {
    const { source, set } = createConditions({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const setOnline = (value: boolean) => set('online', value)
    const recover = (kind: 'wake' | 'condition') => {
      if (kind === 'wake') {
        scheduler.wake()
      } else {
        setOnline(false)
        setOnline(true)
      }
    }
    const slow = startSlowJob({ clock, scheduler, requires: ['online'], ...params })
    return { ...slow, clock, scheduler, source, setOnline, recover }
  }

  test.each(['wake', 'condition'] as const)(
    'a %s starts the next attempt at once and resets the delays',
    async (kind) => {
      const { clock, times, end, recover } = setupSlowJob()
      await clock.advance(0)
      await end('failure')
      await clock.advance(1_000)
      await end('failure')
      await clock.advance(2_000)
      expect(times).toEqual([0, 1_000, 3_000])
      recover(kind)
      await clock.advance(50)
      expect(times).toHaveLength(3)
      await end('failure')
      expect(times.slice(3)).toEqual([3_050])
      await end('failure')
      await clock.advance(1_000)
      expect(times.slice(4)).toEqual([4_050])
    },
  )

  test.each(['wake', 'condition'] as const)(
    'a %s is kept until 5 s after the last forced attempt',
    async (kind) => {
      const { clock, scheduler, times, end, recover } = setupSlowJob({ backoff: LONG_BACKOFF })
      await clock.advance(0)
      await end('failure')
      await clock.advance(10)
      scheduler.wake()
      await clock.advance(1_000)
      expect(times).toEqual([0, 10])
      recover(kind)
      await clock.advance(10)
      await end('failure')
      await clock.advance(3_989)
      expect(times).toEqual([0, 10])
      await clock.advance(1)
      expect(times).toEqual([0, 10, 5_010])
      await end('failure')
      await clock.advance(59_999)
      expect(times).toHaveLength(3)
    },
  )

  test('a condition that is false again blocks, then causes one start with a reset', async () => {
    const { clock, times, end, setOnline } = setupSlowJob()
    await clock.advance(0)
    await end('failure')
    await clock.advance(1_000)
    setOnline(false)
    await clock.advance(10)
    setOnline(true)
    await clock.advance(10)
    setOnline(false)
    await end('failure')
    await clock.advance(10_000)
    expect(times).toEqual([0, 1_000])
    setOnline(true)
    await clock.advance(1_000)
    expect(times).toEqual([0, 1_000, 11_020])
    await end('failure')
    await clock.advance(1_000)
    expect(times.slice(3)).toEqual([13_020])
  })

  test('afterMs keeps its wait and drops the wake', async () => {
    const classify = vi.fn<() => JobDecision>(() => 'retry').mockReturnValueOnce({ afterMs: 700 })
    const { clock, times, end, recover } = setupSlowJob({ classify })
    await clock.advance(0)
    recover('wake')
    await clock.advance(10)
    await end('failure')
    await clock.advance(699)
    expect(times).toEqual([0])
    await clock.advance(1)
    expect(times).toEqual([0, 710])
    await end('failure')
    await clock.advance(1_999)
    expect(times).toEqual([0, 710])
    await clock.advance(1)
    expect(times).toEqual([0, 710, 2_710])
  })

  test.each(['success', 'stop', 'trigger'] as const)('%s makes it void', async (kind) => {
    const classify = vi.fn<() => JobDecision>(() => 'retry')
    if (kind === 'stop') classify.mockReturnValueOnce('stop')
    const { clock, job, times, end, recover } = setupSlowJob({ classify })
    await clock.advance(0)
    recover('wake')
    recover('condition')
    await clock.advance(10)
    if (kind === 'trigger') job.trigger()
    await end(kind === 'success' ? 'success' : 'failure')
    if (kind !== 'trigger') job.trigger()
    await clock.advance(0)
    expect(times).toEqual([0, 10])
    await end('failure')
    const nextDelay = kind === 'trigger' ? 2_000 : 1_000
    await clock.advance(nextDelay - 1)
    expect(times).toEqual([0, 10])
    await clock.advance(1)
    expect(times).toEqual([0, 10, 10 + nextDelay])
  })

  test('an attempt that causes the change itself is repeated at most every 5 s', async () => {
    const { source, set } = createConditions({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const times: Array<number> = []
    const run = async () => {
      times.push(clock.monotonicNow())
      set('online', false)
      set('online', true)
      scheduler.wake()
      await scheduler.sleep(100)
      throw new Error('run failed')
    }
    const requires = ['online']
    scheduler.job({ backoff: LONG_BACKOFF, classify: () => 'retry', requires, run }).trigger()
    await clock.advance(12_000)
    expect(times).toEqual([0, 100, 5_100, 10_100])
  })

  test('an attempt with a delay of 0 that wakes itself leaves the microtask queue', async () => {
    const { timers, started } = createTrackingTimers()
    const { clock, scheduler } = setup({ timers })
    const run = vi.fn(async () => {
      scheduler.wake()
      for (let turn = 0; turn < 10; turn++) await Promise.resolve()
      throw new Error('run failed')
    })
    scheduler.job({ backoff: { initialMs: 0 }, classify: () => 'retry', run }).trigger()
    for (let turn = 0; turn < 10; turn++) await clock.advance(0)
    expect(run).toHaveBeenCalledTimes(2)
    expect(started).toHaveLength(1)
  })

  test('the watch ends with the hold', async () => {
    const stop = vi.fn<() => void>()
    const { source } = createConditions({ online: { initial: true, start: () => stop } })
    const { clock, scheduler } = setup({ conditions: source })
    const { times, end } = startSlowJob({ clock, scheduler, requires: ['online'] })
    await clock.advance(0)
    expect(countListeners(source)).toBe(1)
    stop.mockImplementation(() => {
      expect(countListeners(source)).toBe(0)
    })
    await end('success')
    expect(stop).toHaveBeenCalledOnce()
    expect(countListeners(source)).toBe(0)
    expect(times).toEqual([0])
  })

  test.each(['cancel', 'dispose'] as const)('%s during a run ends the watch', async (kind) => {
    const { clock, job, scheduler, source, times, end } = setupSlowJob()
    await clock.advance(0)
    if (kind === 'cancel') job.cancel()
    else void scheduler.dispose()
    expect(countListeners(source)).toBe(0)
    await end('success')
    expect(times).toEqual([0])
  })
})

describe('events', () => {
  test.each([
    ['root', 'child'],
    ['child', 'root'],
  ])('several wakes in one tick fire one event per scheduler: %s first', async (first) => {
    const { clock, scheduler: root } = setup({ name: 'root' })
    const child = root.scope('child')
    const woken = recordWakes([root, child, child.scope('inner'), root.scope('beside')])
    const order = first === 'root' ? [root, child] : [child, root]
    for (let index = 0; index < 3; index++) {
      for (const scheduler of order) scheduler.wake()
    }
    expect(woken).toEqual([])
    await clock.advance(0)
    expect(woken.toSorted()).toEqual(['beside', 'child', 'inner', 'root'])
    child.wake()
    await clock.advance(0)
    expect(woken.slice(4)).toEqual(['child', 'inner'])
  })

  test('unrelated schedulers woken in one tick are all woken', async () => {
    const { clock, scheduler: first } = setup({ name: 'first' })
    const { scheduler: second } = setup({ ...clock, name: 'second' })
    const jobs = [first, second].map((scheduler) => startFailingJob({ clock, scheduler }))
    await clock.advance(10)
    const woken = recordWakes([first, second])
    first.wake()
    second.wake()
    await clock.advance(0)
    expect(woken).toEqual(['first', 'second'])
    expect(jobs.map(({ times }) => times)).toEqual([
      [0, 10],
      [0, 10],
    ])
  })

  test('a listener that wakes once more causes one more event', async () => {
    const { clock, scheduler } = setup({ name: 'root' })
    const { times } = startFailingJob({ clock, scheduler })
    await clock.advance(10)
    const woken = recordWakes([scheduler])
    scheduler.events.on('wake', () => {
      if (woken.length === 1) scheduler.wake()
    })
    scheduler.wake()
    await clock.advance(1_000)
    expect(woken).toEqual(['root', 'root'])
    expect(times).toEqual([0, 10])
  })

  test('a listener is called before the job runs and can cancel it', async () => {
    const { clock, scheduler } = setup()
    const { times } = startFailingJob({ clock, scheduler })
    const { job, times: cancelledTimes } = startFailingJob({ clock, scheduler })
    await clock.advance(10)
    const runsBefore: Array<number> = []
    scheduler.events.on('wake', () => {
      runsBefore.push(times.length)
      job.cancel()
    })
    scheduler.wake()
    await clock.advance(0)
    expect(runsBefore).toEqual([1])
    expect(times).toEqual([0, 10])
    expect(cancelledTimes).toEqual([0])
  })

  test.each(['dispose', 'detach'] as const)(
    'a listener that calls %s on a scheduler below keeps the wake from it',
    async (end) => {
      const { clock, scheduler: root } = setup({ name: 'root' })
      const { scheduler: child } = setup({ ...clock, name: 'child' })
      const detach = root.attach(child)
      const inner = child.scope('inner')
      const { times } = startFailingJob({ clock, scheduler: inner })
      await clock.advance(10)
      const woken = recordWakes([root, child, inner])
      root.events.on('wake', () => {
        if (end === 'detach') detach()
        else void child.dispose()
      })
      root.wake()
      await clock.advance(1_000)
      expect(woken).toEqual(['root'])
      expect(times).toEqual([0])
    },
  )

  test('a detached scheduler that was woken itself is still woken', async () => {
    const { clock, scheduler: root } = setup({ name: 'root' })
    const { scheduler: child } = setup({ ...clock, name: 'child' })
    const detach = root.attach(child)
    const { times } = startFailingJob({ clock, scheduler: child })
    await clock.advance(10)
    const woken = recordWakes([root, child])
    root.events.on('wake', detach)
    root.wake()
    child.wake()
    await clock.advance(0)
    expect(woken).toEqual(['root', 'child'])
    expect(times).toEqual([0, 10])
  })

  test('the tree counts as it is when the wake acts', async () => {
    const { clock, scheduler: root } = setup({ name: 'root' })
    const { scheduler: leaving } = setup({ ...clock, name: 'leaving' })
    const { scheduler: joining } = setup({ ...clock, name: 'joining' })
    const { scheduler: late } = setup({ ...clock, name: 'late' })
    const detach = root.attach(leaving)
    const woken = recordWakes([root, leaving, joining, late])
    root.events.on('wake', () => {
      root.attach(late)
    })
    root.wake()
    detach()
    root.attach(joining)
    await clock.advance(0)
    expect(woken).toEqual(['root', 'joining'])
  })

  test('a listener that throws does not stop the wake', async () => {
    const warn = vi.fn()
    const { clock, scheduler } = setup({ logger: createSilentLogger({ warn }) })
    const { times } = startFailingJob({ clock, scheduler: scheduler.scope('child') })
    await clock.advance(10)
    scheduler.events.on('wake', () => {
      throw new Error('listener failed')
    })
    scheduler.wake()
    await clock.advance(0)
    expect(times).toEqual([0, 10])
    expect(warn).toHaveBeenCalledOnce()
  })

  test.each(['before', 'after'] as const)(
    'a disposed scheduler does nothing: dispose %s the wake',
    async (order) => {
      const { clock, scheduler } = setup()
      const { times } = startFailingJob({ clock, scheduler })
      await clock.advance(10)
      const woken = recordWakes([scheduler])
      if (order === 'after') scheduler.wake()
      void scheduler.dispose()
      if (order === 'before') scheduler.wake()
      await clock.advance(1_000)
      expect(woken).toEqual([])
      expect(times).toEqual([0])
    },
  )
})
