import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { TimeoutInterruption } from '../src/interruptions.js'
import {
  assertRetryBackoff,
  assertRetryPolicy,
  getBackoffDelay,
  getRetryDelay,
  MAX_DELAY_MS,
  RetryExhaustedError,
  raceAttempt,
  retry,
} from '../src/retry.js'

describe('getRetryDelay()', () => {
  test.each([0, -1, 1.5, Number.NaN])('rejects invalid attempt %s', (attempt) => {
    expect(() => getRetryDelay({ maxAttempts: 2 }, attempt)).toThrow(RangeError)
  })
  test('uses exponential growth and cap', () => {
    const policy = { maxAttempts: 4, backoff: { initialMs: 100, multiplier: 3, maxMs: 500 } }
    expect(getRetryDelay(policy, 1)).toBe(100)
    expect(getRetryDelay(policy, 2)).toBe(300)
    expect(getRetryDelay(policy, 3)).toBe(500)
  })

  test('applies full jitter using the injected random function', () => {
    const policy = { maxAttempts: 2, backoff: { initialMs: 100, jitter: true } }
    expect(getRetryDelay(policy, 1, { random: () => 0 })).toBe(0)
    expect(getRetryDelay(policy, 1, { random: () => 0.5 })).toBe(50)
    expect(getRetryDelay(policy, 1, { random: () => 1 })).toBe(100)
  })

  test('uses afterMs as a floor after jitter', () => {
    expect(
      getRetryDelay({ maxAttempts: 2, backoff: { initialMs: 100, jitter: true } }, 1, {
        random: () => 0.1,
        afterMs: 40,
      }),
    ).toBe(40)
  })

  test('saturates overflow and clamps afterMs', () => {
    expect(
      getRetryDelay({ maxAttempts: 100, backoff: { initialMs: MAX_DELAY_MS, multiplier: 2 } }, 100),
    ).toBe(MAX_DELAY_MS)
    expect(getRetryDelay({ maxAttempts: 1 }, 1, { afterMs: MAX_DELAY_MS * 2 })).toBe(MAX_DELAY_MS)
    expect(getRetryDelay({ maxAttempts: 1 }, 1, { afterMs: Number.NaN })).toBe(0)
  })

  test('applies proportional jitter around the growth', () => {
    const policy = { maxAttempts: 3, backoff: { initialMs: 100, jitter: { ratio: 0.5 } } }
    expect(getRetryDelay(policy, 2, { random: () => 0 })).toBe(100)
    expect(getRetryDelay(policy, 2, { random: () => 0.5 })).toBe(200)
    const high = getRetryDelay(policy, 2, { random: () => 1 - 2 ** -32 })
    expect(high).toBeLessThan(300)
    expect(high).toBeCloseTo(300, 6)
  })

  test('a ratio of 0 gives exactly the un-jittered delay', () => {
    const random = vi.fn(() => 0)
    const policy = { maxAttempts: 4, backoff: { initialMs: 100, maxMs: 350, jitter: { ratio: 0 } } }
    expect(getRetryDelay(policy, 1, { random })).toBe(100)
    expect(getRetryDelay(policy, 2, { random })).toBe(200)
    expect(getRetryDelay(policy, 3, { random })).toBe(350)
  })

  test('caps proportional jitter at maxMs after jittering', () => {
    const policy = {
      maxAttempts: 10,
      backoff: { initialMs: 1000, maxMs: 30_000, jitter: { ratio: 0.25 } },
    }
    // Growth 64000 * 0.75 = 48000 is still above the cap, so the low end of the jitter is lost.
    expect(getRetryDelay(policy, 7, { random: () => 0 })).toBe(30_000)
    // Growth 32000 * 0.75 = 24000 is below the cap, so jitter applies before capping.
    expect(getRetryDelay(policy, 6, { random: () => 0 })).toBe(24_000)
    expect(getRetryDelay(policy, 6, { random: () => 0.75 })).toBe(30_000)
  })

  test('clamps a ratio of 1 at random() = 0 to 0, never below', () => {
    const policy = { maxAttempts: 2, backoff: { initialMs: 100, jitter: { ratio: 1 } } }
    expect(getRetryDelay(policy, 1, { random: () => 0 })).toBe(0)
    expect(Object.is(getRetryDelay(policy, 1, { random: () => 0 }), 0)).toBe(true)
  })

  test('keeps afterMs as a floor after proportional jitter', () => {
    const policy = { maxAttempts: 2, backoff: { initialMs: 100, jitter: { ratio: 1 } } }
    expect(getRetryDelay(policy, 1, { random: () => 0, afterMs: 40 })).toBe(40)
  })
})

describe('getBackoffDelay()', () => {
  // hub-client's `computeBackoff`, copied verbatim as the golden reference.
  function computeBackoff(params: {
    attempt: number
    base: number
    max: number
    jitter: number
    getRandomValues: (array: Uint32Array) => Uint32Array
  }): number {
    const { attempt, base, max, jitter, getRandomValues } = params
    const exponential = base * 2 ** attempt
    const jittered =
      exponential *
      (1 + jitter * ((2 * (getRandomValues(new Uint32Array(1))[0] ?? 0)) / 0x1_0000_0000 - 1))
    const clamped = Math.min(jittered, max)
    return Math.max(clamped, 0)
  }

  const attempts = [0, 1, 5, 6, 20]
  const values = [0, 1, 2 ** 31, 2 ** 32 - 1]
  const ratios = [0, 0.25, 1]
  const bounds = [
    [1000, 30_000],
    [50, 250],
  ] as const
  const cases = bounds.flatMap(([base, max]) =>
    ratios.flatMap((ratio) =>
      attempts.flatMap((attempt) => values.map((u) => ({ base, max, ratio, attempt, u }))),
    ),
  )

  test.each(cases)('matches computeBackoff bit for bit: %o', ({ base, max, ratio, attempt, u }) => {
    const getRandomValues = (array: Uint32Array) => {
      array[0] = u
      return array
    }
    const expected = computeBackoff({ attempt, base, max, jitter: ratio, getRandomValues })
    const random = () => (getRandomValues(new Uint32Array(1))[0] ?? 0) / 0x1_0000_0000
    const backoff = { initialMs: base, maxMs: max, jitter: { ratio } }
    expect(getBackoffDelay(backoff, attempt + 1, { random })).toBe(expected)
    expect(getRetryDelay({ maxAttempts: 1, backoff }, attempt + 1, { random })).toBe(expected)
  })

  test('pins a few golden values', () => {
    const backoff = { initialMs: 1000, maxMs: 30_000, jitter: { ratio: 0.25 } }
    expect(getBackoffDelay(backoff, 1, { random: () => 0 })).toBe(750)
    expect(getBackoffDelay(backoff, 1, { random: () => 0.5 })).toBe(1000)
    expect(getBackoffDelay(backoff, 1, { random: () => (2 ** 32 - 1) / 2 ** 32 })).toBe(
      1250 - 250 * 2 ** -31,
    )
    expect(getBackoffDelay(backoff, 6, { random: () => 0 })).toBe(24_000)
    expect(getBackoffDelay(backoff, 21, { random: () => 0.5 })).toBe(30_000)
  })

  test('agrees with getRetryDelay across jitter modes', () => {
    const backoffs = [
      { initialMs: 100 },
      { initialMs: 100, multiplier: 3, maxMs: 2000 },
      { initialMs: 100, maxMs: 2000, jitter: true },
      { initialMs: 100, maxMs: 2000, jitter: false },
      { initialMs: 100, maxMs: 2000, jitter: { ratio: 0.3 } },
      { initialMs: 0, jitter: { ratio: 1 } },
    ]
    for (const backoff of backoffs) {
      for (const attempt of [1, 2, 3, 8]) {
        for (const r of [0, 0.3, 0.999]) {
          const random = () => r
          expect(getBackoffDelay(backoff, attempt, { random })).toBe(
            getRetryDelay({ maxAttempts: 10, backoff }, attempt, { random }),
          )
        }
      }
    }
  })

  test.each([0, -1, 1.5, Number.NaN])('rejects invalid attempt %s', (attempt) => {
    expect(() => getBackoffDelay({ initialMs: 1 }, attempt)).toThrow(RangeError)
  })

  test('defaults random to Math.random', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    try {
      expect(getBackoffDelay({ initialMs: 100, jitter: { ratio: 0.5 } }, 1)).toBe(50)
    } finally {
      vi.restoreAllMocks()
    }
  })
})

describe('assertRetryBackoff()', () => {
  const invalid = [
    [{ initialMs: 1.5 }, 'initialMs'],
    [{ initialMs: 1, maxMs: -1 }, 'maxMs'],
    [{ initialMs: 1, multiplier: 0.5 }, 'multiplier'],
    [{ initialMs: 1, jitter: { ratio: -0.1 } }, 'jitter.ratio'],
    [{ initialMs: 1, jitter: { ratio: 1.1 } }, 'jitter.ratio'],
    [{ initialMs: 1, jitter: { ratio: Number.NaN } }, 'jitter.ratio'],
    [{ initialMs: 1, jitter: { ratio: Number.POSITIVE_INFINITY } }, 'jitter.ratio'],
  ] as const

  test.each(invalid)('rejects invalid field %o', (backoff, field) => {
    expect(() => assertRetryBackoff(backoff)).toThrow(RangeError)
    expect(() => assertRetryBackoff(backoff)).toThrow(field)
    expect(() => assertRetryPolicy({ maxAttempts: 1, backoff })).toThrow(field)
    expect(() => getBackoffDelay(backoff, 1)).toThrow(field)
  })

  test.each([true, false, undefined, { ratio: 0 }, { ratio: 1 }, { ratio: 0.25 }])(
    'accepts jitter %o',
    (jitter) => {
      expect(() => assertRetryBackoff({ initialMs: 1, maxMs: 10, jitter })).not.toThrow()
      expect(() =>
        assertRetryPolicy({ maxAttempts: 1, backoff: { initialMs: 1, jitter } }),
      ).not.toThrow()
    },
  )
})

describe('assertRetryPolicy()', () => {
  test.each([
    [{ maxAttempts: 0 }, 'maxAttempts'],
    [{ maxAttempts: 101 }, 'maxAttempts'],
    [{ maxAttempts: 1.5 }, 'maxAttempts'],
    [{ maxAttempts: 1, attemptTimeoutMs: -1 }, 'attemptTimeoutMs'],
    [{ maxAttempts: 1, totalTimeoutMs: MAX_DELAY_MS + 1 }, 'totalTimeoutMs'],
    [{ maxAttempts: 1, backoff: { initialMs: 1.5 } }, 'initialMs'],
    [{ maxAttempts: 1, backoff: { initialMs: 1, maxMs: -1 } }, 'maxMs'],
    [{ maxAttempts: 1, backoff: { initialMs: 1, multiplier: 0.5 } }, 'multiplier'],
    [
      { maxAttempts: 1, backoff: { initialMs: 1, multiplier: Number.POSITIVE_INFINITY } },
      'multiplier',
    ],
  ] as const)('rejects invalid field %s', (policy, field) => {
    expect(() => assertRetryPolicy(policy)).toThrow(new RegExp(field))
  })
})

describe('raceAttempt()', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('does not invoke an attempt after its deadline', async () => {
    const fn = vi.fn(async () => 'late')
    await expect(raceAttempt({ fn, deadline: 100, now: () => 100 })).rejects.toMatchObject({
      cause: 'deadline',
    })
    expect(fn).not.toHaveBeenCalled()
  })

  test('enforces attempt timeout when fn ignores its signal', async () => {
    const pending = raceAttempt({ fn: () => new Promise(() => {}), timeoutMs: 25 })
    const assertion = expect(pending).rejects.toMatchObject({ cause: 'attempt' })
    await vi.advanceTimersByTimeAsync(25)
    await assertion
  })

  test('ignores late resolution', async () => {
    const pending = raceAttempt({
      fn: () => new Promise((resolve) => setTimeout(() => resolve('late'), 50)),
      timeoutMs: 10,
    })
    const assertion = expect(pending).rejects.toBeInstanceOf(TimeoutInterruption)
    await vi.advanceTimersByTimeAsync(10)
    await assertion
    await vi.advanceTimersByTimeAsync(50)
  })

  test('catches late rejection of an abandoned attempt', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const pending = raceAttempt({
        fn: () => new Promise((_, reject) => setTimeout(() => reject(Error('late')), 50)),
        timeoutMs: 10,
      })
      const assertion = expect(pending).rejects.toBeInstanceOf(TimeoutInterruption)
      await vi.advanceTimersByTimeAsync(10)
      await assertion
      await vi.advanceTimersByTimeAsync(50)
      await Promise.resolve()
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  test('distinguishes deadline from attempt timeout', async () => {
    const now = Date.now
    const attempt = raceAttempt({
      fn: () => new Promise(() => {}),
      timeoutMs: 30,
      deadline: now() + 10,
      now,
    })
    const assertion = expect(attempt).rejects.toMatchObject({ cause: 'deadline' })
    await vi.advanceTimersByTimeAsync(10)
    await assertion
  })
})

describe('retry()', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('loop-start deadline exhaustion keeps the last failure', async () => {
    const failure = new Error('last failure')
    const pending = retry(
      async () => {
        throw failure
      },
      {
        policy: { maxAttempts: 2, totalTimeoutMs: 10 },
        retryable: () => true,
        onRetry: () => vi.setSystemTime(Date.now() + 10),
      },
    )
    const assertion = expect(pending).rejects.toMatchObject({
      reason: 'total_timeout',
      cause: failure,
    })
    await vi.runAllTimersAsync()
    await assertion
  })

  test('succeeds on first attempt', async () => {
    const fn = vi.fn(async () => 'ok')
    await expect(retry(fn, { policy: { maxAttempts: 3 } })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  test('retries and then succeeds', async () => {
    const fn = vi.fn().mockRejectedValueOnce(Error('first')).mockResolvedValue('ok')
    const result = retry(fn, {
      policy: { maxAttempts: 2, backoff: { initialMs: 20 } },
      retryable: () => true,
    })
    await vi.advanceTimersByTimeAsync(20)
    await expect(result).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  test('rejects exhausted attempts with the last error as cause', async () => {
    const last = Error('last')
    const result = retry(() => Promise.reject(last), {
      policy: { maxAttempts: 2 },
      retryable: () => true,
    })
    const assertion = expect(result).rejects.toMatchObject({
      name: 'RetryExhaustedError',
      attempts: 2,
      reason: 'attempts',
      cause: last,
    })
    await vi.advanceTimersByTimeAsync(0)
    await expect(result).rejects.toBeInstanceOf(RetryExhaustedError)
    await assertion
  })

  test('rethrows non-retryable errors without wrapping', async () => {
    const error = new TypeError('no retry')
    await expect(retry(() => Promise.reject(error), { policy: { maxAttempts: 3 } })).rejects.toBe(
      error,
    )
  })

  test('honours afterMs from the retry decision', async () => {
    const fn = vi.fn().mockRejectedValueOnce(Error('again')).mockResolvedValue('ok')
    const result = retry(fn, {
      policy: { maxAttempts: 2, backoff: { initialMs: 5 } },
      retryable: () => ({ afterMs: 30 }),
    })
    await vi.advanceTimersByTimeAsync(29)
    expect(fn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(result).resolves.toBe('ok')
  })

  test('retries attempt timeouts by default', async () => {
    const fn = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue('ok')
    const result = retry(fn, { policy: { maxAttempts: 2, attemptTimeoutMs: 10 } })
    await vi.advanceTimersByTimeAsync(10)
    await vi.runAllTimersAsync()
    await expect(result).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  test('caller abort during an attempt rejects with its reason', async () => {
    const controller = new AbortController()
    const reason = Error('cancelled')
    const result = retry(() => new Promise(() => {}), {
      policy: { maxAttempts: 3 },
      signal: controller.signal,
    })
    await Promise.resolve()
    controller.abort(reason)
    await expect(result).rejects.toBe(reason)
  })

  test('caller abort during a wait rejects with its reason', async () => {
    const controller = new AbortController()
    const reason = Error('cancelled')
    const result = retry(() => Promise.reject(Error('again')), {
      policy: { maxAttempts: 3, backoff: { initialMs: 100 } },
      retryable: () => true,
      signal: controller.signal,
    })
    await vi.advanceTimersByTimeAsync(0)
    controller.abort(reason)
    await expect(result).rejects.toBe(reason)
  })

  test('enforces totalTimeoutMs and does not start a wait beyond deadline', async () => {
    const now = () => Date.now()
    const fn = vi.fn(() => new Promise(() => {}))
    const result = retry(fn, {
      policy: { maxAttempts: 3, totalTimeoutMs: 50, backoff: { initialMs: 20 } },
      now,
    })
    const assertion = expect(result).rejects.toMatchObject({
      name: 'RetryExhaustedError',
      reason: 'total_timeout',
    })
    await vi.advanceTimersByTimeAsync(50)
    await assertion
    expect(fn).toHaveBeenCalledTimes(1)
  })

  test('does not start a retry wait that would pass the total deadline', async () => {
    const error = Error('again')
    const fn = vi.fn(() => Promise.reject(error))
    const result = retry(fn, {
      policy: { maxAttempts: 3, totalTimeoutMs: 20 },
      retryable: () => ({ afterMs: 21 }),
      now: () => Date.now(),
    })
    const assertion = expect(result).rejects.toMatchObject({
      name: 'RetryExhaustedError',
      attempts: 1,
      reason: 'total_timeout',
      cause: error,
    })
    await vi.advanceTimersByTimeAsync(0)
    await assertion
    expect(fn).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  test('reports onRetry before each wait', async () => {
    const onRetry = vi.fn()
    const error = Error('again')
    const fn = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok')
    const result = retry(fn, {
      policy: { maxAttempts: 2, backoff: { initialMs: 12 } },
      retryable: () => true,
      onRetry,
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(onRetry).toHaveBeenCalledWith({ attempt: 1, delayMs: 12, error })
    await vi.advanceTimersByTimeAsync(12)
    await expect(result).resolves.toBe('ok')
  })

  test('validates the policy before executing', async () => {
    await expect(retry(async () => 'ok', { policy: { maxAttempts: 0 } })).rejects.toThrow(
      /maxAttempts/,
    )
  })
})
