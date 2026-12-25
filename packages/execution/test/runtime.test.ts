import { type Interruption, TimeoutInterruption } from '@sozai/async'
import { Result } from '@sozai/result'
import { createRuntime, type Runtime } from '@sozai/runtime'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  type Executable,
  type ExecuteFn,
  Execution,
  type ExecutionOptions,
  getRetryExhaustion,
} from '../src/index.js'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
})

afterEach(() => {
  vi.restoreAllMocks()
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
})

type Clock = { ms: number; runtime: Runtime }

function createClock(ms = 0): Clock {
  const clock: Clock = { ms, runtime: createRuntime({ monotonicNow: () => clock.ms }) }
  return clock
}

async function elapse(ms: number, ...clocks: Array<Clock>): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  for (const clock of clocks) {
    clock.ms += ms
  }
  await vi.advanceTimersByTimeAsync(ms)
}

function hang(): Promise<never> {
  return new Promise(() => {})
}

type Create = <V, E>(step: Executable<V, E>, options: ExecutionOptions) => Execution<V, E>

const positions: Array<[string, Create]> = [
  ['the first step', (step, options) => new Execution(step, options)],
  [
    'a step added with next',
    (step, options) => new Execution(() => Result.ok(0), options).next(() => step),
  ],
]

function start<V, E>(execution: Execution<V, E>) {
  const settled = vi.fn<(result: Result<V, E | Interruption>) => void>()
  return { settled, done: execution.execute().then(settled) }
}

function timeoutOf(settled: { mock: { calls: Array<[Result<unknown, unknown>]> } }): string {
  const result = settled.mock.calls[0]?.[0]
  if (!result || result.ok) throw new Error('Expected a failure')
  if (!(result.error instanceof TimeoutInterruption)) throw new Error('Expected a timeout')
  return result.error.message
}

test.each(positions)('the chain timeout uses the clock of the runtime: %s', async (_, create) => {
  const clock = createClock()
  const { settled, done } = start(create(hang, { runtime: clock.runtime, timeout: 100 }))
  await elapse(150)
  expect(settled).not.toHaveBeenCalled()
  await elapse(100, clock)
  await done
  expect(timeoutOf(settled)).toBe('Execution chain timed out')
})

test.each(positions)('the step timeout uses the clock of the runtime: %s', async (_, create) => {
  const clock = createClock()
  const step = { execute: hang, timeout: 100 }
  const { settled, done } = start(create(step, { runtime: clock.runtime }))
  await elapse(150)
  expect(settled).not.toHaveBeenCalled()
  await elapse(100, clock)
  await done
  expect(timeoutOf(settled)).toBe('Execution timed out')
})

test.each(positions)('the retry total uses the clock of the runtime: %s', async (_, create) => {
  const clock = createClock()
  const execute = vi.fn<ExecuteFn<never, 'busy'>>(() => {
    clock.ms += 60
    return Result.error('busy')
  })
  const retry = { policy: { maxAttempts: 5, totalTimeoutMs: 100 }, retryable: () => true }
  const execution = create<never, 'busy'>({ execute, retry }, { runtime: clock.runtime })
  const [result] = await Promise.all([execution.execute(), vi.runAllTimersAsync()])
  if (result.ok) throw new Error('Expected a failure')
  expect(getRetryExhaustion(result.error)).toMatchObject({ attempts: 2, reason: 'total_timeout' })
  expect(execute).toHaveBeenCalledTimes(2)
})

test.each(positions)('a host without performance.now can pass a clock: %s', async (_, create) => {
  vi.spyOn(performance, 'now').mockImplementation(() => {
    throw new Error('performance.now is missing')
  })
  const { runtime } = createClock()
  const retry = { policy: { maxAttempts: 2, totalTimeoutMs: 100 }, retryable: () => true }
  const step = { execute: () => Result.ok(1), timeout: 100, retry }
  expect(await create(step, { runtime, timeout: 100 })).toEqual(Result.ok(1))
})

test('a runtime can be a class instance whose clock needs `this`', async () => {
  class HostRuntime {
    #ms = 5
    fetch = globalThis.fetch
    getRandomID = () => 'id'
    getRandomValues: Runtime['getRandomValues'] = (array) => array
    now = () => 0
    monotonicNow(): number {
      return this.#ms
    }
  }
  const retry = { policy: { maxAttempts: 2, totalTimeoutMs: 100 }, retryable: () => true }
  const step = { execute: () => Result.ok(1), timeout: 100, retry }
  const execution = new Execution(step, { runtime: new HostRuntime(), timeout: 100 })
  expect(await execution).toEqual(Result.ok(1))
})

test.each([
  ['ahead', 0, 1_000_000],
  ['behind', 1_000_000, 0],
])('a nested execution keeps its own clock, which is %s', async (_, outerMs, innerMs) => {
  const outer = createClock(outerMs)
  const inner = createClock(innerMs)
  const nest = (execute: ExecuteFn<number>) => {
    return new Execution(
      {
        execute: () => new Execution(execute, { runtime: inner.runtime, timeout: 100 }),
        timeout: 200,
      },
      { runtime: outer.runtime, timeout: 300 },
    )
  }
  expect(await nest(() => Result.ok(1))).toEqual(Result.ok(1))

  const byInner = nest(hang)
  const innerRun = start(byInner)
  await elapse(100, outer)
  expect(innerRun.settled).not.toHaveBeenCalled()
  await elapse(99, inner)
  expect(innerRun.settled).not.toHaveBeenCalled()
  await elapse(1, inner)
  await innerRun.done
  expect(timeoutOf(innerRun.settled)).toBe('Execution chain timed out')
  expect(byInner.isTimedOut).toBe(false)

  const byOuter = nest(hang)
  const outerRun = start(byOuter)
  await elapse(200, outer)
  await outerRun.done
  expect(timeoutOf(outerRun.settled)).toBe('Execution timed out')
  expect(byOuter.isTimedOut).toBe(true)
  await elapse(100, inner)
})
