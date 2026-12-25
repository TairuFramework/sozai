import type { EventEmitter } from '@sozai/event'
import { describe, expect, test, vi } from 'vitest'

import { RootGate } from '../src/gate.js'
import {
  type ConditionDefinition,
  type ConditionEvents,
  type ConditionsSource,
  createConditions,
  createScheduler,
  createTestClock,
  type Job,
  type Lane,
  type Scheduler,
  type SchedulerParams,
  type TestClock,
} from '../src/index.js'
import { SchedulerNode } from '../src/node.js'
import { createFaultyClock, createSilentLogger, createTrackingTimers, setup } from './fixtures.js'

const BLOCKED_RUNS = 1_000
const LIMIT_ONE = { background: { limit: 1 } }

function createRun() {
  const calls: Array<PromiseWithResolvers<void>> = []
  const fn = vi.fn(() => {
    const call = Promise.withResolvers<void>()
    calls.push(call)
    return call.promise
  })
  return { fn, end: (index = calls.length - 1) => calls[index]?.resolve() }
}

function createCheck(initial?: boolean, reported?: boolean) {
  const setters: Array<(value: boolean) => void> = []
  const stop = vi.fn<() => void>()
  const start = vi.fn((set: (value: boolean) => void) => {
    setters.push(set)
    if (reported !== undefined) set(reported)
    return stop
  })
  const definition: ConditionDefinition = { initial, start }
  return { definition, start, stop, report: (value: boolean) => setters.at(-1)?.(value) }
}

function createSource(definitions: Record<string, ConditionDefinition>) {
  return createConditions(definitions, { logger: createSilentLogger() })
}

function createOwn(clock: TestClock, params: SchedulerParams = {}): Scheduler {
  return createScheduler({ ...clock, name: 'own', logger: createSilentLogger(), ...params })
}

function countListeners(source: ConditionsSource): number {
  return (source.events as EventEmitter<ConditionEvents>).listenerCount('changed')
}

function addEvery(scheduler: Scheduler, fn: () => Promise<void> | void, lane: Lane): void {
  scheduler.every(10, fn, { lane })
}

describe('limits', () => {
  test('a lane with a limit of one runs one callback at a time', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const first = createRun()
    const second = createRun()
    addEvery(scheduler.scope('a'), first.fn, 'background')
    addEvery(scheduler.scope('b'), second.fn, 'background')
    await clock.advance(10)
    expect(first.fn).toHaveBeenCalledOnce()
    expect(second.fn).not.toHaveBeenCalled()
    first.end()
    await clock.advance(0)
    expect(second.fn).toHaveBeenCalledOnce()
    await clock.advance(10)
    expect(first.fn).toHaveBeenCalledOnce()
    second.end()
    await clock.advance(0)
    expect(first.fn).toHaveBeenCalledTimes(2)
  })

  test('the limit is shared with attached schedulers', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const own = createOwn(clock, { lanes: { background: { limit: 5 } } })
    scheduler.attach(own)
    const runs = [createRun(), createRun(), createRun()] as const
    addEvery(scheduler, runs[0].fn, 'background')
    addEvery(own, runs[1].fn, 'background')
    addEvery(own.scope('inner'), runs[2].fn, 'background')
    await clock.advance(10)
    expect(runs.map(({ fn }) => fn.mock.calls.length)).toEqual([1, 0, 0])
    runs[0].end()
    await clock.advance(0)
    expect(runs.map(({ fn }) => fn.mock.calls.length)).toEqual([1, 1, 0])
    runs[1].end()
    await clock.advance(0)
    expect(runs.map(({ fn }) => fn.mock.calls.length)).toEqual([1, 1, 1])
  })

  test.each([
    ['background', 4],
    ['default', 6],
    ['urgent', 6],
    [undefined, 6],
  ] as const)(
    'background allows four by default, the others any number: %s',
    async (lane, count) => {
      const { clock, scheduler } = setup()
      const { fn } = createRun()
      for (let index = 0; index < 6; index++) {
        scheduler.every(10, fn, { lane })
      }
      await clock.advance(100)
      expect(fn).toHaveBeenCalledTimes(count)
    },
  )

  test('an every without a lane uses default', async () => {
    const { clock, scheduler } = setup({ lanes: { default: { limit: 1 } } })
    const { fn } = createRun()
    scheduler.every(10, fn)
    scheduler.every(10, fn)
    await clock.advance(10)
    expect(fn).toHaveBeenCalledOnce()
  })

  test.each([0, 1.5, -1, Number.NaN, Number.POSITIVE_INFINITY])('limit rejects %s', (limit) => {
    expect(() => createScheduler({ lanes: { urgent: { limit } } })).toThrow(RangeError)
  })

  test('every rejects an unknown lane before it does anything', () => {
    const { definition, start } = createCheck()
    const { source } = createSource({ online: definition })
    const { timers, started } = createTrackingTimers()
    const { scheduler } = setup({ timers, conditions: source })
    for (const name of ['backgruond', 'constructor']) {
      const lane = name as Lane
      expect(() => scheduler.every(10, () => {}, { lane, requires: ['online'] })).toThrow(
        RangeError,
      )
    }
    expect(started).toEqual([])
    expect(start).not.toHaveBeenCalled()
    expect(scheduler.pending()).toEqual([])
  })

  test('an unknown lane in the settings is rejected', () => {
    const lanes = { backgruond: { limit: 1 } } as SchedulerParams['lanes']
    expect(() => createScheduler({ lanes })).toThrow(RangeError)
  })

  test('an invalid lane backoff is rejected', () => {
    const backoff = { initialMs: -1 }
    expect(() => createScheduler({ lanes: { urgent: { backoff } } })).toThrow(RangeError)
  })

  test('blocked runs start in the order in which they asked', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const order: Array<string> = []
    const { fn, end } = createRun()
    scheduler.every(1, fn, { lane: 'background' })
    const add = (target: Scheduler, name: string, delayMs: number) => {
      target.every(delayMs, () => void order.push(name), { lane: 'background' })
    }
    add(scheduler.scope('late'), 'third', 30)
    add(scheduler.scope('early'), 'first', 10)
    add(scheduler, 'second', 20)
    await clock.advance(30)
    expect(order).toEqual([])
    end()
    await clock.advance(0)
    expect(order).toEqual(['first', 'second', 'third'])
  })

  test('a cancelled callback keeps its place until it ends', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const ignoring = createRun()
    const next = createRun()
    const task = scheduler.every(10, ignoring.fn, { lane: 'background' })
    addEvery(scheduler, next.fn, 'background')
    await clock.advance(10)
    task.cancel()
    await clock.advance(50)
    expect(next.fn).not.toHaveBeenCalled()
    ignoring.end()
    await clock.advance(0)
    expect(next.fn).toHaveBeenCalledOnce()
  })

  test('a callback of a disposed scope keeps its place until it ends', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const scope = scheduler.scope('client', { disposeTimeoutMs: 5 })
    const ignoring = createRun()
    const next = createRun()
    addEvery(scope, ignoring.fn, 'background')
    addEvery(scheduler, next.fn, 'background')
    await clock.advance(10)
    void scope.dispose()
    await clock.advance(50)
    expect(next.fn).not.toHaveBeenCalled()
    ignoring.end()
    await clock.advance(0)
    expect(next.fn).toHaveBeenCalledOnce()
  })

  test('a callback that throws gives its place back once', async () => {
    const { clock, scheduler, failures } = setup({ lanes: LIMIT_ONE })
    const { fn, end } = createRun()
    const failure = new Error('run failed')
    const task = scheduler.every(
      10,
      () => {
        throw failure
      },
      { lane: 'background' },
    )
    addEvery(scheduler, fn, 'background')
    addEvery(scheduler, fn, 'background')
    await clock.advance(10)
    task.cancel()
    expect(failures).toEqual([failure])
    expect(fn).toHaveBeenCalledOnce()
    await clock.advance(50)
    expect(fn).toHaveBeenCalledOnce()
    end()
    await clock.advance(0)
    expect(fn).toHaveBeenCalledTimes(2)
  })
})

describe('conditions', () => {
  test('a run blocked by a condition does not hold up the next', async () => {
    const { source } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source, lanes: LIMIT_ONE })
    const blocked = createRun()
    const next = createRun()
    scheduler.every(10, blocked.fn, { lane: 'background', requires: ['online'] })
    addEvery(scheduler, next.fn, 'background')
    await clock.advance(10)
    expect(blocked.fn).not.toHaveBeenCalled()
    expect(next.fn).toHaveBeenCalledOnce()
  })

  test('an every that was due while blocked runs once', async () => {
    const { source, set } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    const times: Array<number> = []
    scheduler.every(10, () => void times.push(clock.monotonicNow()), { requires: ['online'] })
    await clock.advance(35)
    expect(times).toEqual([])
    set('online', true)
    await clock.advance(10)
    expect(times).toEqual([35, 45])
  })

  test('an unknown condition blocks until its first report', async () => {
    const { definition, report, start } = createCheck()
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const fn = vi.fn()
    scheduler.every(10, fn, { requires: ['online'] })
    await clock.advance(30)
    expect(start).toHaveBeenCalledOnce()
    expect(fn).not.toHaveBeenCalled()
    report(true)
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('the conditions of the lane count as well', async () => {
    const { source, set } = createSource({ online: { initial: false }, active: { initial: false } })
    const { clock, scheduler } = setup({
      conditions: source,
      lanes: { default: { requires: ['active'] } },
    })
    const fn = vi.fn()
    scheduler.every(10, fn, { requires: ['online'] })
    await clock.advance(10)
    set('online', true)
    await clock.advance(0)
    expect(fn).not.toHaveBeenCalled()
    set('active', true)
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('a condition that is false again when a place is free blocks', async () => {
    const { source, set } = createSource({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source, lanes: LIMIT_ONE })
    const holder = createRun()
    const fn = vi.fn()
    scheduler.every(10, holder.fn, { lane: 'background' })
    const task = scheduler.every(10, fn, { lane: 'background', requires: ['online'] })
    await clock.advance(10)
    set('online', false)
    holder.end()
    await clock.advance(5)
    expect(fn).not.toHaveBeenCalled()
    set('online', true)
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
    task.cancel()
  })

  test('a value that changes while the check starts is respected', async () => {
    const { definition } = createCheck(true, false)
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const fn = vi.fn()
    scheduler.every(10, fn, { requires: ['online'] })
    await clock.advance(50)
    expect(fn).not.toHaveBeenCalled()
  })

  test('two schedulers share one check', async () => {
    const { definition, start, stop } = createCheck()
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const other = createOwn(clock, { conditions: source })
    scheduler.every(10, () => {}, { requires: ['online'] })
    other.every(10, () => {}, { requires: ['online'] })
    await scheduler.dispose()
    expect(start).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
    await other.dispose()
    expect(start).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledOnce()
  })

  test('an every holds its conditions until it is cancelled', async () => {
    const { definition, start, stop } = createCheck(true)
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const task = scheduler.every(10, () => {}, { requires: ['online'] })
    await clock.advance(100)
    expect(start).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
    task.cancel()
    expect(stop).toHaveBeenCalledOnce()
  })

  test('an every that cannot arm again releases its conditions', async () => {
    const { definition, start, stop } = createCheck(true)
    const { source } = createSource({ online: definition })
    const { clock, params, faults } = createFaultyClock()
    const { scheduler } = setup({ ...params, conditions: source })
    scheduler.every(
      10,
      () => {
        faults.set = new Error('no timers left')
      },
      { requires: ['online'] },
    )
    await clock.advance(10)
    expect(scheduler.pending()).toEqual([])
    expect(start).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledOnce()
  })

  test('the gate listens only while a condition blocks a run', async () => {
    const { source, set } = createSource({ online: { initial: true } })
    const { clock, scheduler } = setup({ conditions: source })
    const task = scheduler.every(10, () => {}, { requires: ['online'] })
    scheduler.every(10, () => {}, { requires: ['online'] })
    await clock.advance(10)
    expect(countListeners(source)).toBe(0)
    set('online', false)
    await clock.advance(10)
    expect(countListeners(source)).toBe(1)
    task.cancel()
    expect(countListeners(source)).toBe(1)
    set('online', true)
    await clock.advance(0)
    expect(countListeners(source)).toBe(0)
  })

  test('after, alarm, sleep and deadline ignore lanes and conditions', async () => {
    const { source } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({
      conditions: source,
      lanes: { default: { limit: 1, requires: ['online'] } },
    })
    const fn = vi.fn()
    scheduler.every(1, fn)
    scheduler.after(10, fn)
    scheduler.after(10, fn)
    scheduler.alarm(fn).set(10)
    const slept = scheduler.sleep(10).then(fn)
    const { signal } = scheduler.deadline(10)
    await clock.advance(10)
    await slept
    expect(fn).toHaveBeenCalledTimes(4)
    expect(signal.aborted).toBe(true)
  })
})

describe('blocked runs', () => {
  test('a blocked every is pending without dueAt', async () => {
    const { source } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    scheduler.every(10, () => {}, { requires: ['online'] })
    await clock.advance(10)
    expect(scheduler.pending()).toEqual([
      { name: 'every', kind: 'every', scope: ['scheduler'], state: 'waiting' },
    ])
  })

  test('a blocked every can be cancelled', async () => {
    const { source, set } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    const fn = vi.fn()
    const task = scheduler.every(10, fn, { requires: ['online'] })
    await clock.advance(10)
    expect(scheduler.pending()).toHaveLength(1)
    task.cancel()
    expect(scheduler.pending()).toEqual([])
    set('online', true)
    await clock.advance(50)
    expect(fn).not.toHaveBeenCalled()
  })

  test('dispose starts nothing that was blocked', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const holder = createRun()
    const fn = vi.fn()
    addEvery(scheduler, holder.fn, 'background')
    addEvery(scheduler, fn, 'background')
    addEvery(scheduler.scope('client'), fn, 'background')
    await clock.advance(10)
    expect(scheduler.pending()).toHaveLength(3)
    const disposed = scheduler.dispose()
    holder.end()
    await disposed
    await clock.advance(50)
    expect(fn).not.toHaveBeenCalled()
    expect(scheduler.pending()).toEqual([])
  })

  test('a check that stops on dispose cannot start a blocked run', async () => {
    const { definition, start, stop } = createCheck(true)
    const { source, set } = createSource({ online: definition, active: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    stop.mockImplementation(() => set('active', true))
    const scope = scheduler.scope('client')
    const fn = vi.fn()
    const other = vi.fn()
    scope.every(10, fn, { requires: ['online', 'active'] })
    scope.every(10, fn, { requires: ['active'] })
    scheduler.every(10, other, { requires: ['active'] })
    await clock.advance(10)
    expect(start).toHaveBeenCalledOnce()
    await scope.dispose()
    await clock.advance(0)
    expect(stop).toHaveBeenCalledOnce()
    expect(fn).not.toHaveBeenCalled()
    expect(other).toHaveBeenCalledOnce()
  })

  test.each(['before', 'after'] as const)(
    'a changed listener added %s the gate can cancel, dispose and detach',
    async (position) => {
      const { source, set } = createSource({ online: { initial: false } })
      const { clock, scheduler } = setup({ conditions: source })
      const own = createOwn(clock, { conditions: source })
      const detach = scheduler.attach(own)
      const client = scheduler.scope('client')
      const calls: Array<string> = []
      const add = (target: Scheduler, name: string) => {
        return target.every(10, () => void calls.push(name), { requires: ['online'] })
      }
      const task = add(scheduler, 'cancelled')
      add(client, 'disposed')
      add(own, 'detached')
      add(scheduler, 'kept')
      const onChanged = () => {
        detach()
        task.cancel()
        void client.dispose()
      }
      if (position === 'before') source.events.on('changed', onChanged)
      await clock.advance(10)
      if (position === 'after') source.events.on('changed', onChanged)
      expect(calls).toEqual([])
      set('online', true)
      await clock.advance(0)
      expect(calls.toSorted()).toEqual(['detached', 'kept'])
      await clock.advance(10)
      expect(calls.toSorted()).toEqual(['detached', 'detached', 'kept', 'kept'])
    },
  )

  test('a started run can cancel and dispose those behind it', async () => {
    const { source, set } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    const client = scheduler.scope('client')
    const fn = vi.fn()
    const last = vi.fn()
    const options = { requires: ['online'] }
    scheduler.every(
      10,
      () => {
        task.cancel()
        void client.dispose()
      },
      options,
    )
    const task = scheduler.every(10, fn, options)
    client.every(10, fn, options)
    scheduler.every(10, last, options)
    await clock.advance(10)
    expect(scheduler.pending()).toHaveLength(4)
    set('online', true)
    await clock.advance(0)
    expect(fn).not.toHaveBeenCalled()
    expect(last).toHaveBeenCalledOnce()
  })
})

describe('a custom source', () => {
  function createCustom(overrides: Partial<ConditionsSource>): ConditionsSource {
    return { ...createSource({}).source, ...overrides }
  }

  test.each(['cancel', 'dispose', 'detach'] as const)(
    'a run does not start when get calls %s',
    async (end) => {
      let onGet = () => {}
      const conditions = createCustom({
        get: () => {
          onGet()
          return true
        },
      })
      const { clock, scheduler } = setup({ conditions })
      const { source } = createSource({ online: { initial: false } })
      const own = createOwn(clock, { conditions: source })
      const detach = scheduler.attach(own)
      const fn = vi.fn()
      const task = own.every(10, fn, { requires: ['online'] })
      const behind = vi.fn()
      scheduler.every(10, behind, { requires: ['online'] })
      onGet = () => {
        if (end === 'cancel') task.cancel()
        else if (end === 'dispose') void own.dispose()
        else detach()
      }
      await clock.advance(10)
      expect(fn).not.toHaveBeenCalled()
      expect(behind).toHaveBeenCalledOnce()
      expect(own.pending()).toHaveLength(end === 'detach' ? 1 : 0)
    },
  )

  test.each(['go', 'other'])(
    'a blocked run does not start when get of %s cancels it during the search',
    async (cancels) => {
      let onGet = () => {}
      const { source, set } = createSource({ go: { initial: false }, other: { initial: false } })
      const get = (name: string) => {
        if (name === cancels) onGet()
        return source.get(name)
      }
      const { clock, scheduler } = setup({ conditions: { ...source, get } })
      const fn = vi.fn()
      scheduler.every(10, () => {}, { requires: ['go', 'other'] })
      const task = scheduler.every(20, fn, { lane: 'urgent', requires: ['go'] })
      const kept = vi.fn()
      scheduler.every(20, kept, { lane: 'urgent', requires: ['go'] })
      await clock.advance(20)
      onGet = () => task.cancel()
      set('go', true)
      await clock.advance(0)
      expect(task.cancelled).toBe(true)
      expect(fn).not.toHaveBeenCalled()
      expect(kept).toHaveBeenCalledOnce()
    },
  )

  test('get can cancel a job at any time', async () => {
    const { source } = createSource({ online: { initial: true } })
    for (let calls = 1; calls <= 5; calls++) {
      let left = Number.POSITIVE_INFINITY
      const get = (name: string) => {
        if (--left === 0) job.cancel()
        return source.get(name)
      }
      const { clock, scheduler } = setup({ conditions: { ...source, get } })
      const cancelled: Array<boolean> = []
      const run = () => {
        cancelled.push(job.cancelled)
        throw new Error('run failed')
      }
      const requires = ['online']
      const backoff = { initialMs: 10 }
      const job: Job = scheduler.job({ requires, backoff, classify: () => 'retry', run })
      job.trigger()
      left = calls
      await clock.advance(100)
      expect(job.cancelled).toBe(true)
      expect(cancelled).not.toContain(true)
      expect(countListeners(source)).toBe(0)
      expect(scheduler.pending()).toEqual([])
    }
  })

  test('an every whose second hold throws leaves nothing behind', async () => {
    const failure = new Error('hold failed')
    const release = vi.fn<() => void>()
    const hold = (name: string) => {
      if (name === 'b') throw failure
      return release
    }
    const { clock, params, live } = createFaultyClock()
    const { scheduler } = setup({ ...params, conditions: createCustom({ hold }) })
    const fn = vi.fn()
    expect(() => scheduler.every(10, fn, { requires: ['a', 'b'] })).toThrow(failure)
    expect(release).toHaveBeenCalledOnce()
    expect(live.size).toBe(0)
    expect(scheduler.pending()).toEqual([])
    await clock.advance(50)
    await scheduler.dispose()
    expect(fn).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
  })

  test('a hold that failed is not taken again when the scheduler moves', () => {
    const failing = createCustom({
      hold: () => {
        throw new Error('hold failed')
      },
    })
    const hold = vi.fn(() => () => {})
    const { clock, scheduler } = setup({ conditions: createCustom({ hold }) })
    const own = createOwn(clock, { conditions: failing })
    expect(() => own.every(10, () => {}, { requires: ['a'] })).toThrow('hold failed')
    scheduler.attach(own)
    expect(hold).not.toHaveBeenCalled()
  })

  test.each(['cancel', 'dispose'] as const)(
    'a release that throws does not stop the others: %s',
    async (end) => {
      const released: Array<string> = []
      const hold = (name: string) => () => {
        released.push(name)
        if (name === 'a') throw new Error('release failed')
      }
      const { scheduler } = setup({ conditions: createCustom({ hold }) })
      const task = scheduler.every(10, () => {}, { requires: ['a', 'b'] })
      scheduler.every(10, () => {}, { requires: ['c'] })
      if (end === 'cancel') expect(() => task.cancel()).toThrow('release failed')
      await scheduler.dispose()
      expect(released).toEqual(['a', 'b', 'c'])
    },
  )
})

describe('many blocked runs', () => {
  function setupMany(params: SchedulerParams = {}) {
    const { source, set } = createSource({ online: { initial: false }, other: { initial: false } })
    const get = vi.fn(source.get)
    const { clock, scheduler } = setup({ conditions: { ...source, get }, ...params })
    const started: Array<number> = []
    const add = (options: { lane?: Lane; requires?: Array<string> }, from = 0) =>
      Array.from({ length: BLOCKED_RUNS }, (_, index) => {
        const run = () => void started.push(from + index)
        const job = scheduler.job({ classify: () => 'stop', run, ...options })
        job.trigger()
        return job
      })
    const countGets = async (fn: () => void) => {
      get.mockClear()
      fn()
      await clock.advance(0)
      return get.mock.calls.length
    }
    return { clock, scheduler, set, started, add, countGets }
  }

  const inOrder = Array.from({ length: BLOCKED_RUNS }, (_, index) => index)

  test('a condition is read a few times for each run', async () => {
    const { set, started, add, countGets } = setupMany()
    const requires = ['online']
    expect(await countGets(() => add({ requires }))).toBeLessThanOrEqual(5 * BLOCKED_RUNS)
    expect(started).toEqual([])
    expect(await countGets(() => set('online', true))).toBeLessThanOrEqual(10 * BLOCKED_RUNS)
    expect(started).toEqual(inOrder)
  })

  test('runs that go on being blocked are not read for each one that starts', async () => {
    const { set, started, add, countGets } = setupMany()
    await countGets(() => add({ requires: ['other'] }))
    await countGets(() => add({ requires: ['online'] }))
    expect(await countGets(() => set('online', true))).toBeLessThanOrEqual(10 * BLOCKED_RUNS)
    expect(started).toEqual(inOrder)
  })

  test('cancelling reads no condition for the others', async () => {
    const { add, countGets } = setupMany()
    let jobs: Array<Job> = []
    await countGets(() => {
      jobs = add({ requires: ['online'] })
    })
    const cancel = () => {
      for (const job of jobs) job.cancel()
    }
    expect(await countGets(cancel)).toBeLessThanOrEqual(5 * BLOCKED_RUNS)
  })

  test('a full lane is not read at all', async () => {
    const { clock, scheduler, set, started, add, countGets } = setupMany({ lanes: LIMIT_ONE })
    set('online', true)
    const { fn, end } = createRun()
    addEvery(scheduler, fn, 'background')
    await clock.advance(10)
    const options = { lane: 'background' as const, requires: ['online'] }
    expect(await countGets(() => add(options))).toBe(0)
    expect(await countGets(end)).toBeLessThanOrEqual(10 * BLOCKED_RUNS)
    for (let turn = 0; turn < BLOCKED_RUNS; turn++) await clock.advance(0)
    expect(started).toEqual(inOrder)
  })

  test('the oldest run that can start goes first, between lanes and conditions', async () => {
    const { source, set } = createSource({ online: { initial: false }, other: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    const order: Array<string> = []
    const add = (name: string, lane: Lane, requires: Array<string>) => {
      scheduler
        .job({ lane, requires, classify: () => 'stop', run: () => void order.push(name) })
        .trigger()
    }
    add('1', 'default', ['online'])
    add('2', 'urgent', ['online', 'other'])
    add('3', 'background', ['other', 'online'])
    add('4', 'urgent', ['online'])
    add('5', 'default', ['online', 'other'])
    add('6', 'default', ['online'])
    await clock.advance(0)
    set('online', true)
    await clock.advance(0)
    expect(order).toEqual(['1', '4', '6'])
    set('other', true)
    await clock.advance(0)
    expect(order).toEqual(['1', '4', '6', '2', '3', '5'])
  })
})

describe('host calls', () => {
  async function setupBlocked() {
    const { source, set } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    const client = scheduler.scope('client')
    const fn = vi.fn()
    const task = client.every(10, fn, { requires: ['online'] })
    await clock.advance(10)
    return { clock, scheduler, client, source, set, fn, task }
  }

  test('set returns before a run starts', async () => {
    const { clock, set, fn } = await setupBlocked()
    set('online', true)
    expect(fn).not.toHaveBeenCalled()
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('a condition that flips back starts nothing until its next rise', async () => {
    const { clock, scheduler, set, fn } = await setupBlocked()
    set('online', true)
    set('online', false)
    await clock.advance(20)
    expect(fn).not.toHaveBeenCalled()
    expect(scheduler.pending()).toHaveLength(1)
    set('online', true)
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('a flip back is noticed when a cancel in between ended the listening', async () => {
    const { clock, scheduler, source, set, fn } = await setupBlocked()
    const other = scheduler.every(10, () => {}, { requires: ['online'] })
    await clock.advance(10)
    set('online', true)
    other.cancel()
    set('online', false)
    await clock.advance(0)
    expect(fn).not.toHaveBeenCalled()
    expect(countListeners(source)).toBe(1)
    set('online', true)
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('cancel and dispose between set and the start win', async () => {
    const cancelled = await setupBlocked()
    cancelled.set('online', true)
    cancelled.task.cancel()
    const disposed = await setupBlocked()
    disposed.set('online', true)
    void disposed.client.dispose()
    await cancelled.clock.advance(50)
    await disposed.clock.advance(50)
    expect(cancelled.fn).not.toHaveBeenCalled()
    expect(disposed.fn).not.toHaveBeenCalled()
  })

  test('detach between set and the start follows the own conditions', async () => {
    const host = createSource({ online: { initial: false } })
    const local = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: host.source })
    const own = createOwn(clock, { conditions: local.source })
    const detach = scheduler.attach(own)
    const fn = vi.fn()
    own.every(10, fn, { requires: ['online'] })
    await clock.advance(10)
    host.set('online', true)
    detach()
    await clock.advance(0)
    expect(fn).not.toHaveBeenCalled()
    local.set('online', true)
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('a run started by set can set the next condition', async () => {
    const { clock, scheduler, set, fn } = await setupBlocked()
    const next = vi.fn()
    const startedInside: Array<number> = []
    fn.mockImplementation(() => {
      set('active', true)
      startedInside.push(next.mock.calls.length)
    })
    set('active', false)
    const options = { requires: ['active'] }
    scheduler.every(10, next, options)
    await clock.advance(10)
    set('online', true)
    await clock.advance(0)
    expect(startedInside).toEqual([0])
    expect(next).toHaveBeenCalledOnce()
  })

  test('attach and detach return before a run starts', async () => {
    const { source } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup()
    const own = createOwn(clock, { conditions: source })
    const fn = vi.fn()
    own.every(10, fn, { requires: ['online'] })
    await clock.advance(10)
    scheduler.attach(own)()
    await clock.advance(0)
    expect(fn).not.toHaveBeenCalled()
    scheduler.attach(own)
    expect(fn).not.toHaveBeenCalled()
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('detach returns before a run starts', async () => {
    const { source } = createSource({ online: { initial: false } })
    const { clock, scheduler } = setup({ conditions: source })
    const own = createOwn(clock)
    const detach = scheduler.attach(own)
    const fn = vi.fn()
    own.every(10, fn, { requires: ['online'] })
    await clock.advance(10)
    detach()
    expect(fn).not.toHaveBeenCalled()
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('cancel returns before a run starts that its check has unblocked', async () => {
    const { definition, stop } = createCheck(true)
    const { source, set } = createSource({ power: definition, active: { initial: false } })
    stop.mockImplementation(() => set('active', true))
    const { clock, scheduler } = setup({ conditions: source })
    const fn = vi.fn()
    const task = scheduler.every(100, () => {}, { requires: ['power'] })
    scheduler.every(10, fn, { requires: ['active'] })
    await clock.advance(10)
    task.cancel()
    expect(stop).toHaveBeenCalledOnce()
    expect(fn).not.toHaveBeenCalled()
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })
})

describe('attach and detach', () => {
  test('attach and detach move blocked runs', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const own = createOwn(clock, { lanes: LIMIT_ONE })
    const detach = scheduler.attach(own)
    const holder = createRun()
    const moved = createRun()
    const waiting = createRun()
    addEvery(scheduler, holder.fn, 'background')
    addEvery(own.scope('inner'), moved.fn, 'background')
    addEvery(own, waiting.fn, 'background')
    await clock.advance(10)
    expect(moved.fn).not.toHaveBeenCalled()
    detach()
    await clock.advance(0)
    expect(moved.fn).toHaveBeenCalledOnce()
    expect(waiting.fn).not.toHaveBeenCalled()
    holder.end()
    await clock.advance(0)
    expect(waiting.fn).not.toHaveBeenCalled()
    scheduler.attach(own)
    await clock.advance(0)
    expect(waiting.fn).toHaveBeenCalledOnce()
  })

  test('a place goes back to the root it was taken from', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const own = createOwn(clock, { lanes: LIMIT_ONE })
    const detach = scheduler.attach(own)
    const running = createRun()
    const hostRun = createRun()
    const ownRun = createRun()
    addEvery(own, running.fn, 'background')
    addEvery(scheduler, hostRun.fn, 'background')
    await clock.advance(10)
    detach()
    own.every(10, ownRun.fn, { lane: 'background' })
    own.every(10, ownRun.fn, { lane: 'background' })
    await clock.advance(10)
    expect(hostRun.fn).not.toHaveBeenCalled()
    expect(ownRun.fn).toHaveBeenCalledOnce()
    running.end()
    await clock.advance(0)
    expect(hostRun.fn).toHaveBeenCalledOnce()
    expect(ownRun.fn).toHaveBeenCalledOnce()
  })

  test('moved runs keep the order in which they asked', async () => {
    const { clock, scheduler } = setup({ lanes: LIMIT_ONE })
    const own = createOwn(clock, { lanes: LIMIT_ONE })
    const order: Array<string> = []
    const hostRun = createRun()
    const ownRun = createRun()
    addEvery(scheduler, hostRun.fn, 'background')
    addEvery(own, ownRun.fn, 'background')
    const add = (target: Scheduler, name: string, delayMs: number) => {
      target.every(delayMs, () => void order.push(name), { lane: 'background' })
    }
    add(own, 'first', 20)
    add(scheduler, 'second', 30)
    add(own, 'third', 40)
    await clock.advance(40)
    scheduler.attach(own)
    expect(order).toEqual([])
    hostRun.end()
    await clock.advance(0)
    expect(order).toEqual(['first', 'second', 'third'])
  })

  test('a shared check goes on while a scheduler is attached and detached', async () => {
    const { definition, start, stop } = createCheck(true)
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const own = createOwn(clock, { conditions: source })
    const task = own.scope('inner').every(10, () => {}, { requires: ['online'] })
    scheduler.attach(own)()
    expect(start).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
    task.cancel()
    expect(stop).toHaveBeenCalledOnce()
  })

  test('a hold moves between two sources', async () => {
    const hostCheck = createCheck(true)
    const ownCheck = createCheck(true)
    const { clock, scheduler } = setup({
      conditions: createSource({ online: hostCheck.definition }).source,
    })
    const own = createOwn(clock, {
      conditions: createSource({ online: ownCheck.definition }).source,
    })
    const task = own.every(10, () => {}, { requires: ['online'] })
    const count = () =>
      [ownCheck.start, ownCheck.stop, hostCheck.start, hostCheck.stop].map(
        ({ mock }) => mock.calls.length,
      )
    expect(count()).toEqual([1, 0, 0, 0])
    const detach = scheduler.attach(own)
    expect(count()).toEqual([1, 1, 1, 0])
    detach()
    expect(count()).toEqual([2, 1, 1, 1])
    task.cancel()
    expect(count()).toEqual([2, 2, 1, 1])
  })

  test('the conditions of the lane follow the root', async () => {
    const { definition, start, stop } = createCheck(false)
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({
      conditions: source,
      lanes: { default: { requires: ['online'] } },
    })
    const own = createOwn(clock)
    const fn = vi.fn()
    own.every(10, fn)
    const detach = scheduler.attach(own)
    expect(start).toHaveBeenCalledOnce()
    await clock.advance(10)
    expect(fn).not.toHaveBeenCalled()
    detach()
    await clock.advance(0)
    expect(stop).toHaveBeenCalledOnce()
    expect(fn).toHaveBeenCalledOnce()
  })

  test('a moved run reads the new conditions only once it holds them', async () => {
    const { definition, report } = createCheck(true, false)
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const own = createOwn(clock, { lanes: { default: { limit: 1 } } })
    const holder = createRun()
    const fn = vi.fn()
    own.every(10, holder.fn)
    own.every(10, fn, { requires: ['online'] })
    await clock.advance(10)
    scheduler.attach(own)
    await clock.advance(0)
    expect(fn).not.toHaveBeenCalled()
    report(true)
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test('a check that disposes the scheduler while it moves is stopped again', async () => {
    const { definition, start, stop } = createCheck(true)
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const own = createOwn(clock, { lanes: LIMIT_ONE })
    const holder = createRun()
    const fn = vi.fn()
    addEvery(own, holder.fn, 'background')
    own.every(10, fn, { lane: 'background', requires: ['online'] })
    await clock.advance(10)
    start.mockImplementation(() => {
      void own.dispose()
      return stop
    })
    scheduler.attach(own)
    await clock.advance(10)
    expect(start).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledOnce()
    expect(fn).not.toHaveBeenCalled()
  })

  test('a check that detaches the scheduler while it moves loses no run', async () => {
    const { definition, start, stop } = createCheck(true)
    const { source } = createSource({ online: definition })
    const { clock, scheduler } = setup({ conditions: source })
    const middle = createOwn(clock)
    const detach = scheduler.attach(middle)
    const own = createOwn(clock, { lanes: LIMIT_ONE })
    const holder = createRun()
    const fn = vi.fn()
    addEvery(own, holder.fn, 'background')
    own.every(10, fn, { lane: 'background', requires: ['online'] })
    await clock.advance(10)
    start.mockImplementation(() => {
      detach()
      return stop
    })
    middle.attach(own)
    await clock.advance(0)
    expect(start).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledOnce()
    expect(fn).toHaveBeenCalledOnce()
  })
})

describe('gate of a node', () => {
  function createNode(name: string, params: SchedulerParams = {}): SchedulerNode {
    const { monotonicNow, timers } = createTestClock()
    const rootGate = new RootGate(params)
    return new SchedulerNode({
      name,
      logger: createSilentLogger(),
      monotonicNow,
      timers,
      rootGate,
    })
  }

  test('gives the backoff of the lane at the root', () => {
    const backoff = { initialMs: 7 }
    const host = createNode('host', { lanes: { urgent: { backoff } } })
    const own = createNode('own')
    expect(own.gate.getBackoff('urgent')).toEqual({ initialMs: 250, maxMs: 5_000, jitter: true })
    expect(own.gate.getBackoff('default')).toEqual({
      initialMs: 1_000,
      maxMs: 60_000,
      jitter: true,
    })
    expect(own.gate.getBackoff('background')).toEqual({
      initialMs: 5_000,
      maxMs: 300_000,
      jitter: true,
    })
    host.attach(own)
    expect(own.gate.getBackoff('urgent')).toEqual(backoff)
  })

  test('copies the settings of a lane with its backoff and jitter', () => {
    const jitter = { ratio: 0.5 }
    const backoff = { initialMs: 7, jitter }
    const { gate } = createNode('host', { lanes: { urgent: { backoff } } })
    backoff.initialMs = 9
    jitter.ratio = 1
    expect(gate.getBackoff('urgent')).toEqual({ initialMs: 7, jitter: { ratio: 0.5 } })
  })

  const Online = { lane: 'default' as const, requires: ['online'] }

  test('watch calls in a microtask when all conditions have become true', async () => {
    const { source, set } = createSource({ online: { initial: false }, active: { initial: true } })
    const { gate } = createNode('root', { conditions: source })
    const onMet = vi.fn()
    const unwatch = gate.watch({ lane: 'default', requires: ['online', 'active'] }, onMet)
    set('active', false)
    set('online', true)
    await Promise.resolve()
    expect(onMet).not.toHaveBeenCalled()
    set('active', true)
    expect(onMet).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledOnce()
    set('online', false)
    await Promise.resolve()
    set('online', true)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledTimes(2)
    set('online', false)
    set('online', true)
    unwatch()
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledTimes(2)
    expect(countListeners(source)).toBe(0)
  })

  test('watch counts changes within one tick once, and only if all are true at the end', async () => {
    const { source, set } = createSource({ online: { initial: true } })
    const { gate } = createNode('root', { conditions: source })
    const onMet = vi.fn()
    gate.watch(Online, onMet)
    set('online', false)
    set('online', true)
    set('online', false)
    set('online', true)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledOnce()
    set('online', false)
    await Promise.resolve()
    set('online', true)
    set('online', false)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledOnce()
    set('online', true)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledTimes(2)
    set('active', false)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledTimes(2)
  })

  test('watch is silent for other changes while all are true', async () => {
    const { source, set } = createSource({ online: { initial: true } })
    const { gate } = createNode('root', { conditions: source })
    const onMet = vi.fn()
    gate.watch(Online, onMet)
    set('active', false)
    set('active', true)
    await Promise.resolve()
    expect(onMet).not.toHaveBeenCalled()
  })

  test('watch reads the current value, not the one in the event', async () => {
    const { source, set } = createSource({ online: { initial: false }, active: { initial: true } })
    const { gate } = createNode('root', { conditions: source })
    const onMet = vi.fn()
    source.events.on('changed', ({ value }) => {
      if (value) set('online', false)
    })
    gate.watch(Online, onMet)
    set('online', true)
    await Promise.resolve()
    expect(source.get('online')).toBe(false)
    expect(onMet).not.toHaveBeenCalled()
  })

  test.each(['before', 'after'] as const)(
    'watch notices a dip that a listener added %s it ends at once',
    async (position) => {
      const { source, set } = createSource({ online: { initial: true } })
      const { gate } = createNode('root', { conditions: source })
      const onMet = vi.fn()
      const listen = () => {
        source.events.on('changed', ({ value }) => {
          if (!value) set('online', true)
        })
      }
      if (position === 'before') listen()
      gate.watch(Online, onMet)
      if (position === 'after') listen()
      set('online', false)
      await Promise.resolve()
      expect(onMet).toHaveBeenCalledOnce()
    },
  )

  test('a watcher whose get disposes its scheduler leaves nothing behind', () => {
    const { source } = createSource({ online: { initial: true } })
    let onGet = () => {}
    const get = (name: string) => {
      onGet()
      return source.get(name)
    }
    const node = createNode('root', { conditions: { ...source, get } })
    onGet = () => void node.dispose()
    node.gate.watch(Online, () => {})
    expect(countListeners(source)).toBe(0)
  })

  test('a watcher can make the conditions of an earlier one true', async () => {
    const { source, set } = createSource({ online: { initial: false }, active: { initial: false } })
    const { gate } = createNode('root', { conditions: source })
    const onActive = vi.fn()
    gate.watch({ lane: 'default', requires: ['active'] }, onActive)
    gate.watch(Online, () => set('active', true))
    set('online', true)
    await Promise.resolve()
    await Promise.resolve()
    expect(onActive).toHaveBeenCalledOnce()
  })

  test('a watcher can dispose the owner of the next one', async () => {
    const { source, set } = createSource({ online: { initial: false } })
    const root = createNode('root', { conditions: source })
    const client = root.createScope('client')
    const onMet = vi.fn()
    const start = vi.fn()
    root.gate.watch(Online, () => void client.dispose())
    client.gate.watch(Online, onMet)
    client.gate.request({ held: Online, start })
    set('online', true)
    await Promise.resolve()
    expect(client.closed).toBe(true)
    expect(onMet).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  test('watch moves with its node and ends on dispose', async () => {
    const own = createSource({ online: { initial: false } })
    const shared = createSource({ online: { initial: false } })
    const host = createNode('host', { conditions: shared.source })
    const child = createNode('own', { conditions: own.source })
    const onMet = vi.fn()
    child.gate.watch(Online, onMet)
    const detach = host.attach(child)
    own.set('online', true)
    await Promise.resolve()
    expect(onMet).not.toHaveBeenCalled()
    detach()
    expect(onMet).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledOnce()
    own.set('online', false)
    host.attach(child)
    shared.set('online', true)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledTimes(2)
    shared.set('online', false)
    shared.set('online', true)
    void child.dispose()
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledTimes(2)
    expect(countListeners(shared.source)).toBe(0)
  })

  test('a watcher that is due stays due when it moves', async () => {
    const own = createSource({ online: { initial: false } })
    const shared = createSource({ online: { initial: true } })
    const host = createNode('host', { conditions: shared.source })
    const child = createNode('own', { conditions: own.source })
    const onMet = vi.fn()
    child.gate.watch(Online, onMet)
    own.set('online', true)
    host.attach(child)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledOnce()
  })

  test('watch notices a change right after a move', async () => {
    const { source, set } = createSource({ online: { initial: true } })
    const host = createNode('host', { conditions: source })
    const child = createNode('own', { conditions: source })
    const onMet = vi.fn()
    child.gate.watch(Online, onMet)
    host.attach(child)
    set('online', false)
    set('online', true)
    await Promise.resolve()
    expect(onMet).toHaveBeenCalledOnce()
  })

  test('watch is silent when it moves between roots with the same source', async () => {
    const { source } = createSource({ online: { initial: true } })
    const host = createNode('host', { conditions: source })
    const child = createNode('own', { conditions: source })
    const onMet = vi.fn()
    child.gate.watch(Online, onMet)
    const detach = host.attach(child)
    await Promise.resolve()
    detach()
    await Promise.resolve()
    expect(onMet).not.toHaveBeenCalled()
  })

  test('a place given back twice counts once', () => {
    const { gate } = createNode('root', { lanes: LIMIT_ONE })
    const started: Array<number> = []
    const requests = [0, 1, 2].map((index) => ({
      held: { lane: 'background' as const, requires: [] },
      start: () => void started.push(index),
    }))
    for (const request of requests) gate.request(request)
    expect(started).toEqual([0])
    const [first] = requests
    if (first === undefined) throw new Error('No request')
    gate.release(first)
    gate.release(first)
    expect(started).toEqual([0, 1])
  })
})
