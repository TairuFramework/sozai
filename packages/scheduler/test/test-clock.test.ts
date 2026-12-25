import { describe, expect, test, vi } from 'vitest'

import { createTestClock } from '../src/index.js'

describe('createTestClock', () => {
  test('runs due callbacks in time order and moves both clocks', async () => {
    const clock = createTestClock({ now: 1000 })
    const seen: Array<[string, number]> = []
    clock.timers.setTimeout(() => seen.push(['b', clock.monotonicNow()]), 20)
    clock.timers.setTimeout(() => seen.push(['a', clock.monotonicNow()]), 10)
    await clock.advance(25)
    expect(seen).toEqual([
      ['a', 10],
      ['b', 20],
    ])
    expect([clock.now(), clock.monotonicNow()]).toEqual([1025, 25])
  })

  test('a timer created by a promise reaction runs within the same advance', async () => {
    const clock = createTestClock()
    const seen: Array<number> = []
    clock.timers.setTimeout(() => {
      void Promise.resolve().then(() =>
        clock.timers.setTimeout(() => seen.push(clock.monotonicNow()), 5),
      )
    }, 10)
    await clock.advance(15)
    expect(seen).toEqual([15])
  })

  test('advance does not wait for a callback that never settles', async () => {
    const clock = createTestClock()
    clock.timers.setTimeout(() => new Promise<void>(() => {}), 1)
    await expect(clock.advance(1)).resolves.toBeUndefined()
  })

  test('a cleared timer does not run', async () => {
    const clock = createTestClock()
    const fn = vi.fn()
    clock.timers.clearTimeout(clock.timers.setTimeout(fn, 1))
    await clock.advance(10)
    expect(fn).not.toHaveBeenCalled()
  })

  test.each([-5, Number.NaN])('counts a delay of %s as 0', async (delayMs) => {
    const clock = createTestClock()
    await clock.advance(10)
    const seen: Array<number> = []
    clock.timers.setTimeout(() => seen.push(clock.monotonicNow()), delayMs)
    await clock.advance(0)
    expect(seen).toEqual([10])
    expect(clock.monotonicNow()).toBe(10)
  })

  test('overlapping advances never move the clock backwards', async () => {
    const clock = createTestClock()
    const readings: Array<number> = []
    const read = () => readings.push(clock.monotonicNow())
    await Promise.all([clock.advance(10).then(read), clock.advance(5).then(read)])
    read()
    expect(clock.monotonicNow()).toBeGreaterThanOrEqual(10)
    expect(readings).toEqual(readings.toSorted((a, b) => a - b))
  })

  test('runs a timer created by a reaction queued before the advance', async () => {
    const clock = createTestClock()
    const fn = vi.fn()
    void Promise.resolve().then(() => clock.timers.setTimeout(fn, 0))
    await clock.advance(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  test.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses to advance by %s and stays usable',
    async (ms) => {
      const clock = createTestClock()
      const fn = vi.fn()
      clock.timers.setTimeout(fn, 5)
      await expect(clock.advance(ms)).rejects.toThrow(RangeError)
      expect(clock.monotonicNow()).toBe(0)
      await clock.advance(5)
      expect(fn).toHaveBeenCalledOnce()
    },
  )

  test('advances while the global timers are faked', async () => {
    vi.useFakeTimers()
    try {
      const clock = createTestClock()
      const fn = vi.fn()
      clock.timers.setTimeout(fn, 10)
      await clock.advance(10)
      expect(fn).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
