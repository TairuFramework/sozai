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
    clock.timers.setTimeout(() => void new Promise(() => {}), 1)
    await expect(clock.advance(1)).resolves.toBeUndefined()
  })

  test('a cleared timer does not run', async () => {
    const clock = createTestClock()
    const fn = vi.fn()
    clock.timers.clearTimeout(clock.timers.setTimeout(fn, 1))
    await clock.advance(10)
    expect(fn).not.toHaveBeenCalled()
  })
})
