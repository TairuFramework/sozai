import { CancelInterruption, DisposeInterruption } from '@sozai/async'
import type { EventEmitter } from '@sozai/event'
import { describe, expect, test, vi } from 'vitest'

import {
  type ConditionDefinition,
  type ConditionEvents,
  type Conditions,
  createConditions,
  createScheduler,
  type Job,
  type JobDecision,
  type JobParams,
  type JobRunParams,
  type Lane,
  type SchedulerEvents,
  type TestClock,
} from '../src/index.js'
import {
  createFaultyClock,
  createRecordingClock,
  createSilentLogger,
  createTrackingTimers,
  setup,
} from './fixtures.js'

const BACKOFF = { initialMs: 100, maxMs: 300 }
const LONG_BACKOFF = { initialMs: 60_000, maxMs: 60_000 }
const FAILURE = new Error('run failed')

type Outcome = 'ok' | 'fail'

function createWork(clock: TestClock, outcomes: Array<Outcome> = [], rest: Outcome = 'ok') {
  const times: Array<number> = []
  const attempts: Array<number> = []
  const run = vi.fn(({ attempt }: JobRunParams) => {
    times.push(clock.monotonicNow())
    attempts.push(attempt)
    if ((outcomes.shift() ?? rest) === 'fail') throw FAILURE
  })
  return { run, times, attempts }
}

function createSlowWork() {
  const calls: Array<PromiseWithResolvers<void>> = []
  const signals: Array<AbortSignal> = []
  const attempts: Array<number> = []
  let active = 0
  let mostActive = 0
  const run = vi.fn(async ({ signal, attempt }: JobRunParams) => {
    const call = Promise.withResolvers<void>()
    calls.push(call)
    signals.push(signal)
    attempts.push(attempt)
    mostActive = Math.max(mostActive, ++active)
    try {
      await call.promise
    } finally {
      active--
    }
  })
  return {
    run,
    signals,
    attempts,
    getMostActive: () => mostActive,
    end: () => calls.at(-1)?.resolve(),
    fail: (error: unknown = FAILURE) => calls.at(-1)?.reject(error),
  }
}

function createJobParams(params: Pick<JobParams, 'run'> & Partial<JobParams>): JobParams {
  return { backoff: BACKOFF, classify: () => 'retry', ...params }
}

function watchWaits(job: Job) {
  const resolved: Array<string> = []
  void job.idle().then(() => resolved.push('idle'))
  void job.settled().then(() => resolved.push('settled'))
  return resolved
}

function createSource(definitions: Record<string, ConditionDefinition>): Conditions {
  return createConditions(definitions, { logger: createSilentLogger() })
}

function countListeners({ source }: Conditions): number {
  return (source.events as EventEmitter<ConditionEvents>).listenerCount('changed')
}

function createCheck(initial = true) {
  const stop = vi.fn<() => void>()
  const start = vi.fn((_set: (value: boolean) => void) => stop)
  return { definition: { initial, start }, start, stop }
}

describe('triggers', () => {
  test('runs once for many triggers in one tick, and not synchronously', async () => {
    const { clock, scheduler } = setup()
    const { run } = createWork(clock)
    const job = scheduler.job(createJobParams({ run }))
    expect(job.state).toBe('idle')
    for (let index = 0; index < 3; index++) job.trigger()
    expect(job.state).toBe('waiting')
    expect(run).not.toHaveBeenCalled()
    await clock.advance(0)
    expect(run).toHaveBeenCalledOnce()
    expect(job.state).toBe('idle')
    await clock.advance(1_000)
    expect(run).toHaveBeenCalledOnce()
  })

  test('triggers during a run cause one more run', async () => {
    const { clock, scheduler } = setup()
    const work = createSlowWork()
    const job = scheduler.job(createJobParams({ run: work.run }))
    job.trigger()
    await clock.advance(0)
    expect(job.state).toBe('running')
    for (let index = 0; index < 3; index++) job.trigger()
    await clock.advance(10)
    expect(work.run).toHaveBeenCalledOnce()
    work.end()
    await clock.advance(0)
    expect(work.run).toHaveBeenCalledTimes(2)
    work.end()
    await clock.advance(1_000)
    expect(work.run).toHaveBeenCalledTimes(2)
    expect(work.attempts).toEqual([1, 1])
    expect(work.getMostActive()).toBe(1)
  })

  test('a job that triggers itself never overlaps and ends on dispose', async () => {
    const { clock, scheduler } = setup()
    let active = 0
    let mostActive = 0
    const run = vi.fn(async ({ signal }: JobRunParams) => {
      mostActive = Math.max(mostActive, ++active)
      job.trigger()
      await scheduler.sleep(10, { signal }).finally(() => active--)
    })
    const job: Job = scheduler.job(createJobParams({ run }))
    job.trigger()
    await clock.advance(35)
    expect(run).toHaveBeenCalledTimes(4)
    expect(mostActive).toBe(1)
    await scheduler.dispose()
    await clock.advance(100)
    expect(run).toHaveBeenCalledTimes(4)
    expect(scheduler.pending()).toEqual([])
  })

  test('a trigger during the delay runs at once', async () => {
    const { clock, timers, delays } = createRecordingClock()
    const clearTimeout = vi.fn(timers.clearTimeout)
    const { scheduler } = setup({ ...clock, timers: { ...timers, clearTimeout } })
    const { run, times } = createWork(clock, ['fail', 'fail'])
    const job = scheduler.job(createJobParams({ run }))
    job.trigger()
    await clock.advance(10)
    job.trigger()
    await clock.advance(0)
    expect(times).toEqual([0, 10])
    expect(clearTimeout).toHaveBeenCalledOnce()
    expect(delays).toEqual([100, 200])
  })

  test('a trigger during a failing run runs at once', async () => {
    const { clock, scheduler } = setup()
    const work = createSlowWork()
    const job = scheduler.job(createJobParams({ run: work.run }))
    job.trigger()
    await clock.advance(5)
    job.trigger()
    work.fail()
    await clock.advance(0)
    expect(work.attempts).toEqual([1, 2])
    work.fail()
    await clock.advance(199)
    expect(work.run).toHaveBeenCalledTimes(2)
    await clock.advance(1)
    expect(work.run).toHaveBeenCalledTimes(3)
  })

  test('a trigger during a run that stops runs at once and reports once', async () => {
    const { clock, scheduler, failures } = setup()
    const work = createSlowWork()
    const job = scheduler.job(createJobParams({ run: work.run, classify: () => 'stop' }))
    job.trigger()
    await clock.advance(0)
    job.trigger()
    work.fail()
    await clock.advance(0)
    expect(work.attempts).toEqual([1, 1])
    expect(failures).toEqual([FAILURE])
  })

  test.each<[string, JobDecision, Array<number>, Array<number>]>([
    ['retry', 'retry', [0, 0], [1, 2]],
    ['stop', 'stop', [0, 0], [1, 1]],
    ['afterMs', { afterMs: 500 }, [0, 500], [1, 2]],
  ])('a trigger from inside classify is not lost: %s', async (_, decision, starts, counts) => {
    const { clock, scheduler } = setup()
    const { run, times, attempts } = createWork(clock, ['fail'])
    const classify = () => {
      job.trigger()
      return decision
    }
    const job: Job = scheduler.job(createJobParams({ run, classify, backoff: LONG_BACKOFF }))
    job.trigger()
    await clock.advance(1_000)
    expect(times).toEqual(starts)
    expect(attempts).toEqual(counts)
    expect(job.state).toBe('idle')
  })

  test('a trigger from a taskFailed listener is not lost', async () => {
    const { clock, scheduler } = setup()
    const { run, attempts } = createWork(clock, ['fail'])
    const job = scheduler.job(createJobParams({ run, classify: () => 'stop' }))
    scheduler.events.on('taskFailed', () => job.trigger())
    job.trigger()
    await clock.advance(0)
    expect(attempts).toEqual([1, 1])
  })
})

describe('retries', () => {
  test('retries with doubling delays and resets after a success', async () => {
    const { clock, scheduler } = setup()
    const outcomes: Array<Outcome> = ['fail', 'fail', 'fail', 'fail', 'fail', 'ok', 'fail', 'ok']
    const { run, times } = createWork(clock, outcomes)
    const job = scheduler.job(createJobParams({ run }))
    job.trigger()
    await clock.advance(2_000)
    expect(times).toEqual([0, 100, 300, 600, 900, 1_200])
    job.trigger()
    await clock.advance(1_000)
    expect(times.slice(6)).toEqual([2_000, 2_100])
  })

  test('attempt counts failed runs and starts again at 1', async () => {
    const { clock, scheduler } = setup()
    const { run, attempts } = createWork(clock, ['fail', 'fail', 'ok', 'ok'])
    const job = scheduler.job(createJobParams({ run }))
    job.trigger()
    await clock.advance(1_000)
    job.trigger()
    await clock.advance(0)
    expect(attempts).toEqual([1, 2, 3, 1])
  })

  test("the lane's backoff applies with full jitter", async () => {
    const { clock, timers, delays } = createRecordingClock()
    const { scheduler } = setup({ ...clock, timers, random: () => 0.5 })
    const { run } = createWork(clock, ['fail'])
    scheduler
      .scope('client')
      .job({ lane: 'urgent', classify: () => 'retry', run })
      .trigger()
    await clock.advance(0)
    expect(delays).toEqual([125])
  })

  test('stop reports the error once and waits for a trigger', async () => {
    const { clock, scheduler } = setup()
    const failed: Array<SchedulerEvents['taskFailed']> = []
    scheduler.events.on('taskFailed', (event) => void failed.push(event))
    const { run, attempts } = createWork(clock, ['fail', 'fail'])
    const classify = vi.fn<() => JobDecision>(() => 'stop').mockReturnValueOnce('retry')
    const job = scheduler.job(createJobParams({ name: 'scan', run, classify }))
    job.trigger()
    await clock.advance(5_000)
    expect(attempts).toEqual([1, 2])
    expect(failed).toEqual([{ name: 'scan', kind: 'job', scope: ['scheduler'], error: FAILURE }])
    expect(job.state).toBe('idle')
    job.trigger()
    await clock.advance(0)
    expect(attempts).toEqual([1, 2, 1])
  })

  test('retry reports nothing', async () => {
    const { clock, scheduler, failures } = setup()
    const { run } = createWork(clock, ['fail', 'fail'])
    scheduler.job(createJobParams({ run })).trigger()
    await clock.advance(1_000)
    expect(run).toHaveBeenCalledTimes(3)
    expect(failures).toEqual([])
  })

  test('afterMs holds back a trigger', async () => {
    const { clock, scheduler } = setup()
    const { run, times, attempts } = createWork(clock, ['fail'])
    const job = scheduler.job(createJobParams({ run, classify: () => ({ afterMs: 500 }) }))
    job.trigger()
    await clock.advance(10)
    job.trigger()
    const resolved = watchWaits(job)
    await clock.advance(489)
    expect(times).toEqual([0])
    expect(resolved).toEqual([])
    await clock.advance(1_000)
    expect(times).toEqual([0, 500])
    expect(attempts).toEqual([1, 2])
  })

  test('afterMs holds back a trigger that came during the run', async () => {
    const { clock, scheduler } = setup()
    const work = createSlowWork()
    const job = scheduler.job(
      createJobParams({ run: work.run, classify: () => ({ afterMs: 500 }) }),
    )
    job.trigger()
    await clock.advance(0)
    job.trigger()
    work.fail()
    await clock.advance(499)
    expect(work.run).toHaveBeenCalledOnce()
    await clock.advance(1)
    expect(work.run).toHaveBeenCalledTimes(2)
  })

  test('afterMs counts as a failure for the next delay and ignores conditions', async () => {
    const conditions = createSource({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const { run, times } = createWork(clock, ['fail', 'fail', 'ok'])
    const classify = vi.fn<() => JobDecision>(() => 'retry').mockReturnValueOnce({ afterMs: 500 })
    scheduler.job(createJobParams({ run, classify, requires: ['online'] })).trigger()
    await clock.advance(10)
    conditions.set('online', false)
    conditions.set('online', true)
    await clock.advance(5_000)
    expect(times).toEqual([0, 500, 700])
  })

  test('a decision object shared by two jobs is read once for each', async () => {
    const { clock, scheduler } = setup()
    const decision = { afterMs: 0 }
    const starts = [500, 5].map((afterMs) => {
      const { run, times } = createWork(clock, ['fail'])
      const classify = () => Object.assign(decision, { afterMs })
      scheduler.job(createJobParams({ run, classify })).trigger()
      return times
    })
    await clock.advance(1_000)
    expect(starts).toEqual([
      [0, 500],
      [0, 5],
    ])
  })

  test('afterMs is read once when it is a getter', async () => {
    const { clock, scheduler, failures } = setup()
    const { run, times } = createWork(clock, ['fail'])
    const read = vi.fn<() => number>(() => Number.NaN).mockReturnValueOnce(500)
    const decision = {
      get afterMs() {
        return read()
      },
    }
    scheduler.job(createJobParams({ run, classify: () => decision })).trigger()
    await clock.advance(1_000)
    expect(times).toEqual([0, 500])
    expect(read).toHaveBeenCalledOnce()
    expect(failures).toEqual([])
  })

  test('the backoff is copied with its jitter', async () => {
    const { clock, timers, delays } = createRecordingClock()
    const { scheduler } = setup({ ...clock, timers, random: () => 0 })
    const { run } = createWork(clock, ['fail'])
    const jitter = { ratio: 0 }
    const backoff = { initialMs: 100, jitter }
    const job = scheduler.job(createJobParams({ run, backoff }))
    backoff.initialMs = 7
    jitter.ratio = 1
    job.trigger()
    await clock.advance(0)
    expect(delays).toEqual([100])
  })

  test('a delay of 0 leaves the microtask queue', async () => {
    const { timers, started } = createTrackingTimers()
    const { clock, scheduler } = setup({ timers })
    const { run } = createWork(clock, [], 'fail')
    scheduler.job(createJobParams({ run, backoff: { initialMs: 0 } })).trigger()
    await clock.advance(0)
    expect(run).toHaveBeenCalledOnce()
    expect(started).toHaveLength(1)
  })

  test.each([
    ['throws', new Error('classify failed')],
    ['afterMs -1', { afterMs: -1 }],
    ['afterMs NaN', { afterMs: Number.NaN }],
    ['afterMs Infinity', { afterMs: Number.POSITIVE_INFINITY }],
    ['afterMs missing', {}],
    ['another word', 'again'],
    ['undefined', undefined],
    ['null', null],
  ])('an invalid classify stops the job: %s', async (_, result) => {
    const { clock, scheduler, failures } = setup()
    const { run, attempts } = createWork(clock, ['fail'])
    const classify = () => {
      if (result instanceof Error) throw result
      return result as JobDecision
    }
    const job = scheduler.job(createJobParams({ run, classify }))
    job.trigger()
    await clock.advance(5_000)
    expect(run).toHaveBeenCalledOnce()
    expect(job.state).toBe('idle')
    expect(job.cancelled).toBe(false)
    expect(failures).toEqual([FAILURE, result instanceof Error ? result : expect.any(RangeError)])
    job.trigger()
    await clock.advance(0)
    expect(attempts).toEqual([1, 1])
  })

  test('more than 100 attempts', async () => {
    const { clock, scheduler } = setup()
    const { run, attempts } = createWork(clock, Array<Outcome>(150).fill('fail'))
    const job = scheduler.job(createJobParams({ run }))
    job.trigger()
    await clock.advance(150 * 300)
    expect(attempts).toHaveLength(151)
    expect(attempts.at(-1)).toBe(151)
    expect(job.state).toBe('idle')
  })

  test.each([
    [undefined, true],
    [true, false],
  ])('keepAlive %s: the retry timer lets the process end: %s', async (keepAlive, unrefs) => {
    const { timers, started } = createTrackingTimers()
    const { clock, scheduler } = setup({ timers })
    const { run } = createWork(clock, ['fail'])
    scheduler.job(createJobParams({ run, keepAlive })).trigger()
    await clock.advance(0)
    expect(started.map(({ unref }) => unref.mock.calls.length > 0)).toEqual([unrefs])
  })
})

describe('waits and pending', () => {
  test('idle resolves while a retry waits, settled does not', async () => {
    const { clock, scheduler } = setup()
    const { run } = createWork(clock, ['fail', 'fail'])
    const job = scheduler.job(createJobParams({ run }))
    const early = watchWaits(job)
    await clock.advance(0)
    expect(early).toEqual(['idle', 'settled'])
    job.trigger()
    const resolved = watchWaits(job)
    await clock.advance(0)
    expect(job.state).toBe('waiting')
    expect(resolved).toEqual(['idle'])
    await clock.advance(299)
    expect(resolved).toEqual(['idle'])
    await clock.advance(1)
    expect(resolved).toEqual(['idle', 'settled'])
  })

  test('idle waits for the run that a trigger during a run asked for', async () => {
    const { clock, scheduler } = setup()
    const work = createSlowWork()
    const job = scheduler.job(createJobParams({ run: work.run }))
    job.trigger()
    await clock.advance(0)
    const resolved = watchWaits(job)
    job.trigger()
    work.end()
    await clock.advance(0)
    expect(resolved).toEqual([])
    work.end()
    await clock.advance(0)
    expect(resolved).toEqual(['idle', 'settled'])
  })

  test('10,000 calls while waiting all resolve', async () => {
    const { clock, scheduler } = setup()
    const { run } = createWork(clock, ['fail'])
    const job = scheduler.job(createJobParams({ run }))
    job.trigger()
    const waits = Array.from({ length: 10_000 }, () => [job.idle(), job.settled()]).flat()
    expect(new Set(waits).size).toBe(2)
    await clock.advance(1_000)
    await expect(Promise.all(waits)).resolves.toHaveLength(20_000)
  })

  test('pending lists a job only while it waits or runs', async () => {
    const { clock, scheduler } = setup()
    const work = createSlowWork()
    const job = scheduler.job(createJobParams({ name: 'scan', run: work.run }))
    const listed = { name: 'scan', kind: 'job', scope: ['scheduler'] }
    expect(scheduler.pending()).toEqual([])
    job.trigger()
    expect(scheduler.pending()).toEqual([{ ...listed, state: 'waiting' }])
    await clock.advance(0)
    expect(scheduler.pending()).toEqual([{ ...listed, state: 'running' }])
    work.fail()
    await clock.advance(5)
    expect(scheduler.pending()).toEqual([{ ...listed, state: 'waiting', dueAt: 100 }])
    await clock.advance(95)
    work.end()
    await clock.advance(0)
    expect(scheduler.pending()).toEqual([])
  })
})

describe('lanes and conditions', () => {
  test('a waiting job holds no place in its lane', async () => {
    const { clock, scheduler } = setup({ lanes: { background: { limit: 1 } } })
    const first = createWork(clock, ['fail'])
    const second = createSlowWork()
    scheduler.job(createJobParams({ run: first.run, lane: 'background' })).trigger()
    await clock.advance(10)
    scheduler.job(createJobParams({ run: second.run, lane: 'background' })).trigger()
    await clock.advance(0)
    expect(second.run).toHaveBeenCalledOnce()
    await clock.advance(200)
    expect(first.times).toEqual([0])
    second.end()
    await clock.advance(0)
    expect(first.times).toEqual([0, 210])
  })

  test('a job blocked by its lane is not idle after a trigger', async () => {
    const { clock, scheduler } = setup({ lanes: { background: { limit: 1 } } })
    const first = createSlowWork()
    const second = createSlowWork()
    scheduler.job(createJobParams({ run: first.run, lane: 'background' })).trigger()
    const job = scheduler.job(createJobParams({ run: second.run, lane: 'background' }))
    job.trigger()
    const resolved = watchWaits(job)
    await clock.advance(10)
    expect(job.state).toBe('waiting')
    first.end()
    await clock.advance(0)
    expect(job.state).toBe('running')
    expect(resolved).toEqual([])
    second.end()
    await clock.advance(0)
    expect(resolved).toEqual(['idle', 'settled'])
  })

  test('a condition that becomes true starts a waiting retry at once', async () => {
    const conditions = createSource({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const { run, times, attempts } = createWork(clock, ['fail', 'fail', 'fail'])
    scheduler.job(createJobParams({ run, requires: ['online'] })).trigger()
    await clock.advance(110)
    expect(times).toEqual([0, 100])
    conditions.set('online', false)
    await clock.advance(0)
    expect(times).toEqual([0, 100])
    conditions.set('online', true)
    expect(times).toEqual([0, 100])
    await clock.advance(0)
    expect(times).toEqual([0, 100, 110])
    await clock.advance(100)
    expect(times).toEqual([0, 100, 110, 210])
    expect(attempts).toEqual([1, 2, 3, 4])
  })

  test.each(['delay', 'blocked', 'running'] as const)(
    'a job that moves to a host follows its conditions: %s',
    async (state) => {
      const ownConditions = createSource({ online: { initial: state !== 'blocked' } })
      const hostConditions = createSource({ online: { initial: false } })
      const { clock, scheduler: host } = setup({ conditions: hostConditions.source })
      const { scheduler: own } = setup({ ...clock, conditions: ownConditions.source })
      const work = createSlowWork()
      const params = { run: work.run, requires: ['online'], backoff: LONG_BACKOFF }
      own.job(createJobParams(params)).trigger()
      await clock.advance(0)
      if (state === 'delay') work.fail()
      await clock.advance(10)
      host.attach(own)
      ownConditions.set('online', true)
      if (state === 'running') work.fail()
      await clock.advance(10)
      const runs = state === 'blocked' ? 0 : 1
      expect(work.run).toHaveBeenCalledTimes(runs)
      hostConditions.set('online', true)
      expect(work.run).toHaveBeenCalledTimes(runs)
      await clock.advance(0)
      expect(work.run).toHaveBeenCalledTimes(runs + 1)
    },
  )

  test('a condition that becomes true after the delay counts as a forced attempt', async () => {
    const conditions = createSource({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const { run, times } = createWork(clock, ['fail', 'fail', 'fail'])
    scheduler.job(createJobParams({ run, requires: ['online'] })).trigger()
    await clock.advance(10)
    conditions.set('online', false)
    await clock.advance(140)
    expect(times).toEqual([0])
    conditions.set('online', true)
    await clock.advance(0)
    expect(times).toEqual([0, 150])
    conditions.set('online', false)
    conditions.set('online', true)
    await clock.advance(0)
    expect(times).toEqual([0, 150])
    await clock.advance(100)
    expect(times).toEqual([0, 150, 250])
  })

  test('forced attempts are 5 s apart and a sooner one is kept', async () => {
    const conditions = createSource({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const { run, times } = createWork(clock, [], 'fail')
    const flip = () => {
      conditions.set('online', false)
      conditions.set('online', true)
    }
    const job = scheduler.job(createJobParams({ run, requires: ['online'], backoff: LONG_BACKOFF }))
    job.trigger()
    await clock.advance(10)
    flip()
    await clock.advance(1_000)
    flip()
    await clock.advance(1_000)
    flip()
    await clock.advance(2_999)
    expect(times).toEqual([0, 10])
    await clock.advance(1)
    expect(times).toEqual([0, 10, 5_010])
    await clock.advance(59_999)
    expect(times).toEqual([0, 10, 5_010])
    await clock.advance(1)
    expect(times).toEqual([0, 10, 5_010, 65_010])
  })

  test('a kept attempt gives way to a retry that is due earlier and to a trigger', async () => {
    const conditions = createSource({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const { run, times } = createWork(clock, [], 'fail')
    const flip = () => {
      conditions.set('online', false)
      conditions.set('online', true)
    }
    const backoff = { initialMs: 1_000 }
    const job = scheduler.job(createJobParams({ run, requires: ['online'], backoff }))
    job.trigger()
    await clock.advance(10)
    flip()
    await clock.advance(10)
    flip()
    await clock.advance(990)
    expect(times).toEqual([0, 10, 1_010])
    flip()
    await clock.advance(10)
    job.trigger()
    await clock.advance(0)
    expect(times).toEqual([0, 10, 1_010, 1_020])
    await clock.advance(3_999)
    expect(times).toEqual([0, 10, 1_010, 1_020])
    await clock.advance(1)
    expect(times).toEqual([0, 10, 1_010, 1_020, 5_020])
  })

  test('a forced attempt that a full lane holds back past the delay still resets the delays', async () => {
    const conditions = createSource({ online: { initial: true } })
    const lanes = { background: { limit: 1 } }
    const { clock, scheduler } = setup({ conditions: conditions.source, lanes })
    const { run, times } = createWork(clock, [], 'fail')
    const blocking = createSlowWork()
    const lane = 'background'
    const backoff = { initialMs: 1_000 }
    scheduler.job(createJobParams({ run, lane, backoff, requires: ['online'] })).trigger()
    await clock.advance(10)
    scheduler.job(createJobParams({ run: blocking.run, lane })).trigger()
    await clock.advance(0)
    conditions.set('online', false)
    conditions.set('online', true)
    await clock.advance(1_490)
    expect(times).toEqual([0])
    blocking.end()
    await clock.advance(999)
    expect(times).toEqual([0, 1_500])
    await clock.advance(1)
    expect(times).toEqual([0, 1_500, 2_500])
  })

  test('holds its conditions from trigger to idle', async () => {
    const { definition, start, stop } = createCheck()
    const conditions = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const { run } = createWork(clock, ['fail'])
    const job = scheduler.job(createJobParams({ run, requires: ['online'] }))
    expect(start).not.toHaveBeenCalled()
    job.trigger()
    expect(start).toHaveBeenCalledOnce()
    await clock.advance(99)
    expect(stop).not.toHaveBeenCalled()
    await clock.advance(1)
    expect(stop).toHaveBeenCalledOnce()
    expect(start).toHaveBeenCalledOnce()
    expect(countListeners(conditions)).toBe(0)
  })

  test('a trigger at the end of a run keeps the hold', async () => {
    const { definition, start, stop } = createCheck()
    const conditions = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const call = Promise.withResolvers<void>()
    const run = vi.fn(() => call.promise)
    const job = scheduler.job(createJobParams({ run, requires: ['online'] }))
    job.trigger()
    await clock.advance(0)
    void call.promise.then(() => job.trigger())
    call.resolve()
    await clock.advance(0)
    expect(run).toHaveBeenCalledTimes(2)
    expect(start).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledOnce()
  })

  test.each(['cancel', 'dispose'] as const)('a check that calls %s ends the job', async (end) => {
    const stop = vi.fn<() => void>()
    const start = () => {
      if (end === 'cancel') job.cancel()
      else void scheduler.dispose()
      return stop
    }
    const conditions = createSource({ online: { initial: true, start } })
    const { clock, scheduler } = setup({ conditions: conditions.source })
    const { run } = createWork(clock)
    const job: Job = scheduler.job(createJobParams({ run, requires: ['online'] }))
    job.trigger()
    const resolved = watchWaits(job)
    await clock.advance(1_000)
    expect(run).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledOnce()
    expect(resolved).toEqual(['idle', 'settled'])
    expect(scheduler.pending()).toEqual([])
  })
})

describe('a source whose hold throws', () => {
  test('trigger throws and leaves nothing behind, and a later one works', async () => {
    const failure = new Error('no network API')
    const conditions = createSource({})
    const released: Array<string> = []
    let fails = true
    const hold = (name: string) => {
      if (name === 'online' && fails) throw failure
      return () => void released.push(name)
    }
    const { clock, scheduler } = setup({ conditions: { ...conditions.source, hold } })
    const { run } = createWork(clock)
    const job = scheduler.job(createJobParams({ run, requires: ['active', 'online'] }))
    expect(() => job.trigger()).toThrow(failure)
    expect(released).toEqual(['active'])
    expect(job.state).toBe('idle')
    expect(job.cancelled).toBe(false)
    expect(scheduler.pending()).toEqual([])
    await clock.advance(1_000)
    expect(run).not.toHaveBeenCalled()
    fails = false
    job.trigger()
    await clock.advance(0)
    expect(run).toHaveBeenCalledOnce()
    expect(released).toEqual(['active', 'active', 'online'])
  })
})

describe('the end of a job', () => {
  test('cancel aborts the run, resolves both waits and is final', async () => {
    const { clock, scheduler, failures } = setup({ lanes: { background: { limit: 1 } } })
    const work = createSlowWork()
    const next = createWork(clock)
    const classify = vi.fn<() => JobDecision>(() => 'retry')
    const job = scheduler.job(createJobParams({ run: work.run, classify, lane: 'background' }))
    job.trigger()
    await clock.advance(0)
    scheduler.job(createJobParams({ run: next.run, lane: 'background' })).trigger()
    const resolved = watchWaits(job)
    job.cancel()
    expect(work.signals[0]?.reason).toBeInstanceOf(CancelInterruption)
    expect(job.cancelled).toBe(true)
    job.trigger()
    await clock.advance(10)
    expect(resolved).toEqual(['idle', 'settled'])
    expect(job.state).toBe('running')
    expect(next.run).not.toHaveBeenCalled()
    work.fail(work.signals[0]?.reason)
    await clock.advance(5_000)
    expect(job.state).toBe('idle')
    expect(next.run).toHaveBeenCalledOnce()
    expect(work.run).toHaveBeenCalledOnce()
    expect(classify).not.toHaveBeenCalled()
    expect(failures).toEqual([])
  })

  test.each(['cancel', 'dispose'] as const)(
    'another error after %s is reported and not classified',
    async (end) => {
      const { clock, scheduler, failures } = setup()
      const work = createSlowWork()
      const classify = vi.fn<() => JobDecision>(() => 'retry')
      const job = scheduler.job(createJobParams({ run: work.run, classify }))
      job.trigger()
      await clock.advance(0)
      if (end === 'cancel') job.cancel()
      else void scheduler.dispose()
      work.fail()
      await clock.advance(1_000)
      expect(failures).toEqual([FAILURE])
      expect(classify).not.toHaveBeenCalled()
      expect(work.run).toHaveBeenCalledOnce()
    },
  )

  test('cancel during classify prevents the retry', async () => {
    const { clock, scheduler } = setup()
    const { run } = createWork(clock, ['fail'])
    const classify = (): JobDecision => {
      job.cancel()
      return 'retry'
    }
    const job: Job = scheduler.job(createJobParams({ run, classify }))
    job.trigger()
    await clock.advance(1_000)
    expect(run).toHaveBeenCalledOnce()
    expect(scheduler.pending()).toEqual([])
  })

  test.each(['idle', 'asked', 'blocked', 'retry', 'running'] as const)(
    'dispose ends every state: %s',
    async (state) => {
      const { definition, start, stop } = createCheck(state !== 'blocked')
      const conditions = createSource({ online: definition })
      const { clock, scheduler } = setup({ conditions: conditions.source })
      const work = createSlowWork()
      const job = scheduler.job(createJobParams({ run: work.run, requires: ['online'] }))
      if (state !== 'idle') job.trigger()
      if (state !== 'asked') await clock.advance(0)
      if (state === 'retry') {
        work.fail()
        await clock.advance(10)
      }
      const runs = work.run.mock.calls.length
      const resolved = watchWaits(job)
      const reason = new DisposeInterruption()
      let disposed = false
      void scheduler.dispose(reason).then(() => {
        disposed = true
      })
      await clock.advance(10)
      expect(resolved).toEqual(['idle', 'settled'])
      expect(job.cancelled).toBe(true)
      expect(disposed).toBe(state !== 'running')
      if (state === 'running') {
        expect(work.signals[0]?.reason).toBe(reason)
        work.fail(reason)
        await clock.advance(0)
        expect(disposed).toBe(true)
      }
      job.trigger()
      conditions.set('online', true)
      await clock.advance(5_000)
      expect(work.run).toHaveBeenCalledTimes(runs)
      expect(job.state).toBe('idle')
      expect(stop).toHaveBeenCalledTimes(start.mock.calls.length)
      expect(countListeners(conditions)).toBe(0)
      expect(scheduler.pending()).toEqual([])
    },
  )

  test.each(['asked', 'blocked', 'retry'] as const)('cancel ends the state %s', async (state) => {
    const { definition, stop } = createCheck(state !== 'blocked')
    const conditions = createSource({ online: definition })
    const { clock, params, live } = createFaultyClock()
    const { scheduler } = setup({ ...params, conditions: conditions.source })
    const { run } = createWork(clock, ['fail'])
    const job = scheduler.job(createJobParams({ run, requires: ['online'] }))
    job.trigger()
    if (state !== 'asked') await clock.advance(10)
    const runs = run.mock.calls.length
    const resolved = watchWaits(job)
    job[Symbol.dispose]()
    expect(job.state).toBe('idle')
    expect(scheduler.pending()).toEqual([])
    expect(live.size).toBe(0)
    expect(countListeners(conditions)).toBe(0)
    conditions.set('online', true)
    await clock.advance(5_000)
    expect(resolved).toEqual(['idle', 'settled'])
    expect(run).toHaveBeenCalledTimes(runs)
    expect(stop).toHaveBeenCalledOnce()
    expect(countListeners(conditions)).toBe(0)
  })

  test('a job on a disposed scheduler is cancelled and does nothing', async () => {
    const { clock, scheduler } = setup()
    const { run } = createWork(clock)
    void scheduler.dispose()
    const job = scheduler.job(createJobParams({ run }))
    expect(job.cancelled).toBe(true)
    job.trigger()
    expect(job.state).toBe('idle')
    await expect(Promise.all([job.idle(), job.settled()])).resolves.toHaveLength(2)
    await clock.advance(100)
    expect(run).not.toHaveBeenCalled()
  })

  test('a retry timer that cannot start cancels and reports the job', async () => {
    const { clock, params, faults, live } = createFaultyClock()
    const { definition, stop } = createCheck()
    const conditions = createSource({ online: definition })
    const { scheduler, failures } = setup({ ...params, conditions: conditions.source })
    const { run } = createWork(clock, ['fail'])
    const job = scheduler.job(createJobParams({ run, requires: ['online'] }))
    faults.set = new Error('no timers')
    job.trigger()
    const resolved = watchWaits(job)
    await clock.advance(0)
    expect(failures).toEqual([faults.set])
    expect(resolved).toEqual(['idle', 'settled'])
    expect(job.cancelled).toBe(true)
    expect(stop).toHaveBeenCalledOnce()
    expect(scheduler.pending()).toEqual([])
    expect(live.size).toBe(0)
    await expect(scheduler.dispose()).resolves.toBeUndefined()
  })

  test.each(['set', 'clear', 'now'] as const)(
    'a cancel from inside the timer function %s leaves nothing behind',
    async (name) => {
      const { clock, params, hooks, live } = createFaultyClock()
      const conditions = createSource({ online: { initial: true } })
      const { scheduler } = setup({ ...params, conditions: conditions.source })
      const { run } = createWork(clock, ['fail'])
      const job = scheduler.job(createJobParams({ run, requires: ['online'] }))
      job.trigger()
      if (name === 'clear') await clock.advance(10)
      hooks[name] = () => job.cancel()
      if (name === 'clear') {
        conditions.set('online', false)
        job.trigger()
      }
      await clock.advance(0)
      expect(job.state).toBe('idle')
      expect(countListeners(conditions)).toBe(0)
      expect(job.cancelled).toBe(true)
      expect(run).toHaveBeenCalledOnce()
      expect(live.size).toBe(0)
      expect(scheduler.pending()).toEqual([])
    },
  )

  test('a random function that throws cancels the job and lets dispose end', async () => {
    const failure = new Error('no random')
    const random = () => {
      throw failure
    }
    const { clock, scheduler, failures } = setup({ random })
    const { run } = createWork(clock, ['fail'])
    const job = scheduler.job({ classify: () => 'retry', run })
    job.trigger()
    await clock.advance(0)
    expect(failures).toEqual([failure])
    expect(job.cancelled).toBe(true)
    expect(job.state).toBe('idle')
    await expect(scheduler.dispose()).resolves.toBeUndefined()
  })

  test('invalid params are rejected at creation', () => {
    const scheduler = createScheduler()
    const run = () => {}
    const backoff = { initialMs: -1 }
    expect(() => scheduler.job(createJobParams({ run, backoff }))).toThrow(RangeError)
    const lane = 'backgruond' as Lane
    expect(() => scheduler.job(createJobParams({ run, lane }))).toThrow(RangeError)
  })
})
