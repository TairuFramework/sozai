import { defer, MAX_DELAY_MS, sleep, TimeoutInterruption } from '@sozai/async'
import { type ErrorResult, Result } from '@sozai/result'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { Execution } from '../src/index.js'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
})

afterEach(() => {
  vi.useRealTimers()
})

function assertTimedOut<V, E>(result: Result<V, E>): asserts result is ErrorResult<E> {
  expect(result).toMatchObject({ ok: false, error: expect.any(TimeoutInterruption) })
}

async function okAfter<V>(value: V, ms: number): Promise<Result<V, never>> {
  await sleep(ms)
  return Result.ok(value)
}

function hang(): Promise<never> {
  return new Promise(() => {})
}

test('the fake timers keep the monotonic clock apart from the wall clock', async () => {
  const monotonic = performance.now()
  await vi.advanceTimersByTimeAsync(100)
  expect(performance.now() - monotonic).toBe(100)

  const wall = Date.now()
  vi.setSystemTime(wall + 3_600_000)
  expect(Date.now() - wall).toBe(3_600_000)
  expect(performance.now() - monotonic).toBe(100)
})

test('a later step that hangs times out at the deadline of the chain', async () => {
  const settled = vi.fn()
  const execution = new Execution(() => okAfter(1, 60), { timeout: 100 }).ifOK(() => hang)
  const result = execution.execute()
  const observed = result.then(settled)

  await vi.advanceTimersByTimeAsync(99)
  expect(settled).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(settled).toHaveBeenCalledTimes(1)
  assertTimedOut(await result)
  expect(execution.isTimedOut).toBe(true)
  await observed
})

test('the deadline counts from the start of the first step', async () => {
  const execution = new Execution(() => okAfter(1, 60), { timeout: 100 })
  await vi.advanceTimersByTimeAsync(1000)

  const result = execution.execute()
  await vi.advanceTimersByTimeAsync(60)
  expect(await result).toEqual(Result.ok(1))
})

test('a step added after the deadline does not run', async () => {
  const execution = new Execution(() => Result.ok(1), { timeout: 100 })
  const first = await execution
  await vi.advanceTimersByTimeAsync(100)

  const late = vi.fn(() => Result.ok(2))
  const next = vi.fn(() => late)
  assertTimedOut(await execution.next(next))
  expect(next).toHaveBeenCalledTimes(1)
  expect(late).not.toHaveBeenCalled()

  expect(await execution.next(() => null)).toBe(first)
})

test('two next steps share the deadline and do not affect each other', async () => {
  const execution = new Execution(() => okAfter(1, 50), { timeout: 100 })
  const fast = execution.next(() => () => okAfter('fast', 20)).execute()
  const slow = execution.next(() => () => okAfter('slow', 60)).execute()

  await vi.advanceTimersByTimeAsync(100)
  expect(await fast).toEqual(Result.ok('fast'))
  assertTimedOut(await slow)
})

test('waiting for the setup of a step counts', async () => {
  const setup = hang()
  const first = new Execution(setup, { timeout: 100 }).execute()
  const next = new Execution(() => Result.ok(1), { timeout: 100 }).next(() => setup).execute()

  await vi.advanceTimersByTimeAsync(100)
  assertTimedOut(await first)
  assertTimedOut(await next)
})

test('no timer is left after a success', async () => {
  const execution = new Execution({ execute: () => Result.ok(1), timeout: 50 }, { timeout: 100 })
  expect(await execution.ifOK(() => () => Result.ok(2))).toEqual(Result.ok(2))
  expect(vi.getTimerCount()).toBe(0)
})

test('no timer is left after a failure', async () => {
  const execution = new Execution(
    { execute: () => Result.error('gone'), timeout: 50 },
    { timeout: 100 },
  )
  expect(await execution).toEqual(Result.error('gone'))
  expect(vi.getTimerCount()).toBe(0)
})

test('no timer is left after a rejection', async () => {
  const error = new Error('bug')
  const execution = new Execution(
    { execute: () => Promise.reject(error), timeout: 50 },
    { timeout: 100 },
  )
  await expect(execution.execute()).rejects.toBe(error)
  expect(vi.getTimerCount()).toBe(0)
})

test('no timer is left after an abort or a step timeout', async () => {
  const aborted = new Execution({ execute: hang, timeout: 50 }, { timeout: 100 })
  const result = aborted.execute()
  await vi.advanceTimersByTimeAsync(10)
  expect(vi.getTimerCount()).toBe(2)
  aborted.abort()
  await result
  expect(vi.getTimerCount()).toBe(0)

  const expired = new Execution({ execute: hang, timeout: 0 }, { timeout: 100 })
  assertTimedOut(await expired)
  expect(vi.getTimerCount()).toBe(0)

  const stopped = new Execution(
    { execute: hang, timeout: 50, signal: AbortSignal.abort() },
    { timeout: 100 },
  )
  await stopped
  expect(vi.getTimerCount()).toBe(0)
})

test('no timer is left after an iteration that stops early', async () => {
  const later = vi.fn(() => Result.ok(2))
  const execution = new Execution(() => Result.ok(1), { timeout: 100 }).ifOK(() => later)
  for await (const result of execution) {
    expect(result).toEqual(Result.ok(1))
    break
  }
  expect(vi.getTimerCount()).toBe(0)
  expect(later).not.toHaveBeenCalled()
})

test('the signal and timeout of a step do not affect the next step', async () => {
  const controller = new AbortController()
  const execution = new Execution({
    execute: () => okAfter(1, 10),
    signal: controller.signal,
    timeout: 50,
  }).ifOK(() => () => okAfter(2, 100))

  const result = execution.execute()
  await vi.advanceTimersByTimeAsync(20)
  controller.abort()
  await vi.advanceTimersByTimeAsync(100)
  expect(await result).toEqual(Result.ok(2))
  expect(execution.isAborted).toBe(false)
})

test('a timeout of 0 interrupts before the step starts', async () => {
  const execute = vi.fn(() => Result.ok(1))
  assertTimedOut(await new Execution(execute, { timeout: 0 }))
  assertTimedOut(await new Execution({ execute, timeout: 0 }))
  expect(execute).not.toHaveBeenCalled()
})

test('a timeout longer than a timer can wait does not fire early', async () => {
  const short = new Execution(() => okAfter(1, 10), { timeout: 2 ** 31 }).execute()
  await vi.advanceTimersByTimeAsync(10)
  expect(await short).toEqual(Result.ok(1))
  expect(vi.getTimerCount()).toBe(0)

  const schedule = vi.spyOn(globalThis, 'setTimeout')
  const settled = vi.fn()
  const result = new Execution(hang, { timeout: 2 ** 31 }).execute()
  const observed = result.then(settled)
  await vi.advanceTimersByTimeAsync(2 ** 31 - 1)
  expect(settled).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  assertTimedOut(await result)
  await observed
  expect(schedule).toHaveBeenNthCalledWith(1, expect.any(Function), MAX_DELAY_MS)
  schedule.mockRestore()
})

test('a jump of the system clock does not end a chain early', async () => {
  const jumped = defer<void>()
  const execution = new Execution(() => okAfter(1, 100), { timeout: 1000 })
    .ifOK(async () => {
      vi.setSystemTime(Date.now() + 3_600_000)
      jumped.resolve()
      return () => okAfter(2, 100)
    })
    .execute()

  await vi.advanceTimersByTimeAsync(100)
  await jumped.promise
  await vi.advanceTimersByTimeAsync(100)
  expect(await execution).toEqual(Result.ok(2))
})
