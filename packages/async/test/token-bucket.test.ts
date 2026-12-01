import { afterEach, describe, expect, test, vi } from 'vitest'

import { createTokenBucket, type TokenBucketParams } from '../src/token-bucket.js'

type PendingSleep = {
  ms: number
  signal?: AbortSignal
  resolve: () => void
  reject: (reason: unknown) => void
}

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve()
  }
}

/** Clock plus a sleep that advances the clock by `ms` and resolves at once. */
function autoClock(params: Omit<TokenBucketParams, 'now' | 'sleep'>) {
  let t = 0
  const delays: Array<number> = []
  const bucket = createTokenBucket({
    ...params,
    now: () => t,
    sleep: async (ms) => {
      delays.push(ms)
      t += ms
    },
  })
  return {
    bucket,
    delays,
    advance: (ms: number) => {
      t += ms
    },
  }
}

/** Clock plus a sleep the test settles by hand; it rejects when its signal aborts. */
function manualClock(
  params: Omit<TokenBucketParams, 'now' | 'sleep'>,
  options: { honourSignal?: boolean } = {},
) {
  let t = 0
  const sleeps: Array<PendingSleep> = []
  const bucket = createTokenBucket({
    ...params,
    now: () => t,
    sleep: (ms, signal) =>
      new Promise<void>((resolve, reject) => {
        sleeps.push({ ms, signal, resolve, reject })
        if (options.honourSignal !== false) {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        }
      }),
  })
  return {
    bucket,
    sleeps,
    /** Advance the clock past the latest sleep and resolve it. */
    finishSleep: async () => {
      const last = sleeps.at(-1) as PendingSleep
      t += last.ms
      last.resolve()
      await flush()
    },
  }
}

function track(promise: Promise<void>, order: Array<string>, name: string): Promise<void> {
  return promise.then(
    () => {
      order.push(name)
    },
    (error: unknown) => {
      order.push(`${name}:rejected`)
      throw error
    },
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createTokenBucket()', () => {
  test('serves a full bucket at once without sleeping or creating a timer', async () => {
    vi.useFakeTimers()
    const t = 0
    const sleep = vi.fn()
    const bucket = createTokenBucket({ rate: 1, burst: 3, now: () => t, sleep })
    await Promise.all([bucket.acquire(), bucket.acquire(), bucket.acquire()])
    expect(sleep).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  test('sleeps ceil(deficit * 1000 / rate) for the first acquire past the burst', async () => {
    const { bucket, delays } = autoClock({ rate: 18, burst: 40 })
    await Promise.all(Array.from({ length: 40 }, () => bucket.acquire()))
    expect(delays).toEqual([])
    await bucket.acquire()
    expect(delays).toEqual([56])
  })

  test('refills continuously and caps an idle bucket at burst', async () => {
    const { bucket, delays, advance } = autoClock({ rate: 2, burst: 2 })
    await bucket.acquire()
    await bucket.acquire()
    advance(250)
    await bucket.acquire()
    expect(delays).toEqual([250])
    advance(10_000)
    await bucket.acquire()
    await bucket.acquire()
    expect(delays).toEqual([250])
    await bucket.acquire()
    expect(delays).toEqual([250, 500])
  })

  test('serves waiters in call order, a cost of 0 included', async () => {
    const { bucket, delays } = autoClock({ rate: 1, burst: 3 })
    await bucket.acquire(3)
    const order: Array<string> = []
    await Promise.all([
      track(bucket.acquire(3), order, 'three'),
      track(bucket.acquire(1), order, 'one'),
      track(bucket.acquire(0), order, 'zero'),
    ])
    expect(order).toEqual(['three', 'one', 'zero'])
    expect(delays).toEqual([3000, 1000])
  })

  test('a cost of 0 waits behind a queued waiter', async () => {
    const { bucket, sleeps, finishSleep } = manualClock({ rate: 1, burst: 1 })
    await bucket.acquire()
    const order: Array<string> = []
    const head = track(bucket.acquire(), order, 'head')
    const zero = track(bucket.acquire(0), order, 'zero')
    await flush()
    expect(order).toEqual([])
    expect(sleeps.map((s) => s.ms)).toEqual([1000])
    await finishSleep()
    await Promise.all([head, zero])
    expect(order).toEqual(['head', 'zero'])
  })

  test('rejects an already aborted acquire without queueing, sleeping or taking tokens', async () => {
    const { bucket, delays } = autoClock({ rate: 1, burst: 1 })
    const controller = new AbortController()
    const reason = new Error('already aborted')
    controller.abort(reason)
    await expect(bucket.acquire(1, controller.signal)).rejects.toBe(reason)
    await bucket.acquire()
    expect(delays).toEqual([])
  })

  test('an abort behind the head leaves later grants unchanged', async () => {
    const { bucket, sleeps, finishSleep } = manualClock({ rate: 1, burst: 1 })
    await bucket.acquire()
    const order: Array<string> = []
    const controller = new AbortController()
    const reason = new Error('cancel')
    const head = track(bucket.acquire(), order, 'head')
    const aborted = track(bucket.acquire(1, controller.signal), order, 'aborted')
    const last = track(bucket.acquire(), order, 'last')
    await flush()
    controller.abort(reason)
    await expect(aborted).rejects.toBe(reason)
    expect(sleeps).toHaveLength(1)
    expect(sleeps[0]?.signal?.aborted).toBe(false)
    await finishSleep()
    await head
    expect(sleeps.map((s) => s.ms)).toEqual([1000, 1000])
    await finishSleep()
    await last
    expect(order).toEqual(['aborted:rejected', 'head', 'last'])
  })

  test('an abort of the head wakes the pump for the next head and takes no tokens', async () => {
    const { bucket, sleeps, finishSleep } = manualClock({ rate: 1, burst: 2 })
    await bucket.acquire(2)
    const controller = new AbortController()
    const reason = new Error('cancel head')
    const head = bucket.acquire(2, controller.signal)
    const next = bucket.acquire(1)
    await flush()
    expect(sleeps.map((s) => s.ms)).toEqual([2000])
    controller.abort(reason)
    await expect(head).rejects.toBe(reason)
    expect(sleeps[0]?.signal?.aborted).toBe(true)
    await flush()
    expect(sleeps.map((s) => s.ms)).toEqual([2000, 1000])
    await finishSleep()
    await next
    // The aborted head took nothing: one more second refills exactly one token.
    const after = bucket.acquire(1)
    await flush()
    expect(sleeps.map((s) => s.ms)).toEqual([2000, 1000, 1000])
    await finishSleep()
    await after
  })

  test('an injected sleep that ignores its signal still rejects an aborted acquire at once', async () => {
    const { bucket, sleeps, finishSleep } = manualClock(
      { rate: 1, burst: 1 },
      { honourSignal: false },
    )
    await bucket.acquire()
    const controller = new AbortController()
    const reason = new Error('cancel')
    const head = bucket.acquire(1, controller.signal)
    const next = bucket.acquire()
    await flush()
    controller.abort(reason)
    await expect(head).rejects.toBe(reason)
    expect(sleeps).toHaveLength(1)
    await finishSleep()
    await next
    expect(sleeps).toHaveLength(1)
  })

  test('a sleep that rejects fails only the head, and the next waiter is served', async () => {
    let t = 0
    const failure = new Error('sleep failed')
    let calls = 0
    const bucket = createTokenBucket({
      rate: 1,
      burst: 1,
      now: () => t,
      sleep: async (ms) => {
        calls += 1
        if (calls === 1) {
          throw failure
        }
        t += ms
      },
    })
    await bucket.acquire()
    const head = bucket.acquire()
    const next = bucket.acquire()
    await expect(head).rejects.toBe(failure)
    await expect(next).resolves.toBeUndefined()
    expect(calls).toBe(2)
  })

  test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])('rejects rate %s', (rate) => {
    expect(() => createTokenBucket({ rate, burst: 1 })).toThrow(RangeError)
  })

  test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])('rejects burst %s', (burst) => {
    expect(() => createTokenBucket({ rate: 1, burst })).toThrow(RangeError)
  })

  test.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 4])('rejects cost %s', async (cost) => {
    const { bucket, delays } = autoClock({ rate: 1, burst: 3 })
    await expect(bucket.acquire(cost)).rejects.toBeInstanceOf(RangeError)
    await bucket.acquire(3)
    expect(delays).toEqual([])
  })

  test('a full wait grants the head despite float residue in the refill', async () => {
    // 333 * (1000 / 333) / 1000 is just below 1 in floating point.
    const { bucket, delays } = autoClock({ rate: 1000 / 333, burst: 1 })
    await bucket.acquire()
    await bucket.acquire()
    expect(delays).toEqual([333])
  })

  test('accepts a cost equal to burst', async () => {
    const { bucket, delays } = autoClock({ rate: 1, burst: 3 })
    await bucket.acquire(3)
    await bucket.acquire(3)
    expect(delays).toEqual([3000])
  })

  test('defaults the clock to performance.now', async () => {
    let t = 0
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => t)
    const delays: Array<number> = []
    const bucket = createTokenBucket({
      rate: 1,
      burst: 1,
      sleep: async (ms) => {
        delays.push(ms)
        t += ms
      },
    })
    expect(spy).toHaveBeenCalled()
    await bucket.acquire()
    t += 400
    await bucket.acquire()
    expect(delays).toEqual([600])
  })

  test('leaves no timer once the queue drains', async () => {
    vi.useFakeTimers()
    let t = 0
    const bucket = createTokenBucket({ rate: 10, burst: 1, now: () => t })
    await bucket.acquire()
    const waiting = Promise.all([bucket.acquire(), bucket.acquire()])
    await flush()
    expect(vi.getTimerCount()).toBe(1)
    t += 100
    await vi.advanceTimersByTimeAsync(100)
    t += 100
    await vi.advanceTimersByTimeAsync(100)
    await waiting
    expect(vi.getTimerCount()).toBe(0)
  })

  test('leaves no timer once every waiter aborts', async () => {
    vi.useFakeTimers()
    const bucket = createTokenBucket({ rate: 1, burst: 1, now: () => 0 })
    await bucket.acquire()
    const controller = new AbortController()
    const reason = new Error('cancel all')
    const waiting = [bucket.acquire(1, controller.signal), bucket.acquire(1, controller.signal)]
    await flush()
    expect(vi.getTimerCount()).toBe(1)
    controller.abort(reason)
    for (const promise of waiting) {
      await expect(promise).rejects.toBe(reason)
    }
    await flush()
    expect(vi.getTimerCount()).toBe(0)
  })
})
