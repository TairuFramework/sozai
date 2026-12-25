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
  type Lane,
  type Scheduler,
  type SchedulerParams,
  type TestClock,
} from '../src/index.js'
import { SchedulerNode } from '../src/node.js'
import { createFaultyClock, createSilentLogger, setup } from './fixtures.js'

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
      const kept =
        position === 'before' ? ['detached', 'kept'] : ['cancelled', 'disposed', 'detached', 'kept']
      expect(calls.toSorted()).toEqual(kept.toSorted())
      await clock.advance(10)
      expect(calls.toSorted()).toEqual([...kept, 'detached', 'kept'].toSorted())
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
    expect(own.gate.getBackoff('urgent')).toBe(backoff)
  })

  test('watch calls when all conditions have become true', () => {
    const { source, set } = createSource({ online: { initial: false }, active: { initial: true } })
    const { gate } = createNode('root', { conditions: source })
    const held = { lane: 'default' as const, requires: ['online', 'active'] }
    const onMet = vi.fn()
    const unwatch = gate.watch(held, onMet)
    set('active', false)
    set('online', true)
    expect(onMet).not.toHaveBeenCalled()
    set('active', true)
    expect(onMet).toHaveBeenCalledOnce()
    set('online', false)
    set('online', true)
    expect(onMet).toHaveBeenCalledTimes(2)
    unwatch()
    expect(countListeners(source)).toBe(0)
    set('online', false)
    set('online', true)
    expect(onMet).toHaveBeenCalledTimes(2)
  })

  test('watch is silent for other changes while all are true', () => {
    const { source, set } = createSource({ online: { initial: true } })
    const { gate } = createNode('root', { conditions: source })
    const onMet = vi.fn()
    gate.watch({ lane: 'default', requires: ['online'] }, onMet)
    set('active', false)
    set('active', true)
    expect(onMet).not.toHaveBeenCalled()
  })

  test('watch reads the current value, not the one in the event', () => {
    const { source, set } = createSource({ online: { initial: false } })
    const { gate } = createNode('root', { conditions: source })
    const onMet = vi.fn()
    source.events.on('changed', ({ value }) => {
      if (value) set('online', false)
    })
    gate.watch({ lane: 'default', requires: ['online'] }, onMet)
    set('online', true)
    expect(source.get('online')).toBe(false)
    expect(onMet).not.toHaveBeenCalled()
  })

  test('watch moves with its node and ends on dispose', () => {
    const own = createSource({ online: { initial: false } })
    const shared = createSource({ online: { initial: false } })
    const host = createNode('host', { conditions: shared.source })
    const child = createNode('own', { conditions: own.source })
    const onMet = vi.fn()
    child.gate.watch({ lane: 'default', requires: ['online'] }, onMet)
    const detach = host.attach(child)
    own.set('online', true)
    expect(onMet).not.toHaveBeenCalled()
    detach()
    expect(onMet).toHaveBeenCalledOnce()
    own.set('online', false)
    host.attach(child)
    shared.set('online', true)
    expect(onMet).toHaveBeenCalledTimes(2)
    shared.set('online', false)
    void child.dispose()
    shared.set('online', true)
    expect(onMet).toHaveBeenCalledTimes(2)
    expect(countListeners(shared.source)).toBe(0)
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
