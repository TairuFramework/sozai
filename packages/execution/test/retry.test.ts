import { getEventListeners } from 'node:events'
import {
  AbortInterruption,
  CancelInterruption,
  type Interruption,
  type RetryDecision,
  RetryExhaustedError,
  type RetryExhaustedReason,
  sleep,
  TimeoutInterruption,
} from '@sozai/async'
import { type ErrorResult, Result } from '@sozai/result'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { type ExecuteContext, type ExecuteFn, Execution } from '../src/index.js'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
})

afterEach(() => {
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
})

type Failure = 'busy' | 'denied'

function hang(): Promise<never> {
  return new Promise(() => {})
}

function always(): RetryDecision {
  return true
}

async function run<V, E>(execution: Execution<V, E>): Promise<Result<V, E | Interruption>> {
  const [result] = await Promise.all([execution.execute(), vi.runAllTimersAsync()])
  return result
}

function assertError<V, E>(result: Result<V, E>): asserts result is ErrorResult<E> {
  expect(result.ok).toBe(false)
}

function assertExhausted(
  result: Result<unknown, unknown>,
  expected: { attempts: number; reason: RetryExhaustedReason },
): unknown {
  assertError(result)
  const { error } = result
  if (!(error instanceof TimeoutInterruption)) throw new Error('not a timeout')
  const { cause } = error
  if (!(cause instanceof RetryExhaustedError)) throw new Error('not an exhausted retry')
  expect({ attempts: cause.attempts, reason: cause.reason }).toEqual(expected)
  return cause.cause
}

test('a step that fails twice then succeeds gives the value', async () => {
  const execute = vi
    .fn<ExecuteFn<number, Failure>>()
    .mockReturnValueOnce(Result.error('busy'))
    .mockResolvedValueOnce(Result.error('busy'))
    .mockReturnValueOnce(Result.ok(1))
  const cleanup = vi.fn()
  const result = await run(
    new Execution<number, Failure>({
      execute,
      cleanup,
      retry: { policy: { maxAttempts: 3 }, retryable: always },
    }),
  )
  expect(result).toEqual(Result.ok(1))
  expect(execute).toHaveBeenCalledTimes(3)
  expect(cleanup).toHaveBeenCalledTimes(1)
})

test('a step that always fails gives its last failure', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 3 }, retryable: always },
    }),
  )
  expect(result).toEqual(Result.error('busy'))
  expect(execute).toHaveBeenCalledTimes(3)
})

test('the result is the failure of the last attempt, not of an earlier one', async () => {
  const failures = [{ attempt: 1 }, { attempt: 2 }, { attempt: 3 }]
  const results = failures.values().map((failure) => Result.error(failure))
  const result = await run(
    new Execution<number, { attempt: number }>({
      execute: () => results.next().value ?? Result.ok(1),
      retry: { policy: { maxAttempts: 3 }, retryable: always },
    }),
  )
  assertError(result)
  expect(result.error).toBe(failures[2])
})

test('a failure that is refused is not retried', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('denied'))
  const retryable = vi.fn((error: Failure | TimeoutInterruption) => error === 'busy')
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 3 }, retryable },
    }),
  )
  expect(result).toEqual(Result.error('denied'))
  expect(execute).toHaveBeenCalledTimes(1)
  expect(retryable.mock.calls).toEqual([['denied']])
})

test('a failure without a decision is not retried', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  const result = await run(
    new Execution<number, Failure>({
      execute,
      // @ts-expect-error a decision is missing
      retry: { policy: { maxAttempts: 3 }, retryable: () => undefined },
    }),
  )
  expect(result).toEqual(Result.error('busy'))
  expect(execute).toHaveBeenCalledTimes(1)
})

test('an undefined failure is retried like any other', async () => {
  const execute = vi.fn<ExecuteFn<number, undefined>>(() => Result.error(undefined))
  const retryable = vi.fn(always)
  const result = await run(
    new Execution<number, undefined>({
      execute,
      retry: { policy: { maxAttempts: 3 }, retryable },
    }),
  )
  expect(result).toEqual(Result.error(undefined))
  expect(execute).toHaveBeenCalledTimes(3)
  expect(retryable).toHaveBeenCalledWith(undefined)
})

test('an undefined failure before the total timeout is kept as the cause', async () => {
  const execute = vi.fn<ExecuteFn<number, undefined>>(hang)
  execute.mockReturnValueOnce(Result.error(undefined))
  const result = await run(
    new Execution<number, undefined>({
      execute,
      retry: { policy: { maxAttempts: 3, totalTimeoutMs: 100 }, retryable: always },
    }),
  )
  expect(assertExhausted(result, { attempts: 2, reason: 'total_timeout' })).toBeUndefined()
})

test.each<[string, unknown]>([
  ['TypeError', new TypeError('bug')],
  ['RetryExhaustedError', new RetryExhaustedError({ attempts: 2, reason: 'attempts' })],
  ['TimeoutInterruption', new TimeoutInterruption()],
  ['TimeoutInterruption of an attempt', new TimeoutInterruption({ cause: 'attempt' })],
  ['TimeoutInterruption of a deadline', new TimeoutInterruption({ cause: 'deadline' })],
  ['undefined', undefined],
])('a thrown %s is not retried', async (_name, error) => {
  const retryable = vi.fn(always)
  const cleanup = vi.fn()
  for (const execute of [
    vi.fn<ExecuteFn<number, Failure>>(() => Promise.reject(error)),
    vi.fn<ExecuteFn<number, Failure>>(() => {
      throw error
    }),
  ]) {
    cleanup.mockClear()
    const execution = new Execution<number, Failure>({
      execute,
      cleanup,
      retry: {
        policy: { maxAttempts: 3, attemptTimeoutMs: 50, totalTimeoutMs: 100 },
        retryable,
      },
    })
    await expect(run(execution)).rejects.toBe(error)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(cleanup).toHaveBeenCalledTimes(1)
  }
  expect(retryable).not.toHaveBeenCalled()
})

test('an error thrown after a failure is not retried', async () => {
  const error = new RetryExhaustedError({ attempts: 2, reason: 'attempts', cause: 'other' })
  const execute = vi
    .fn<ExecuteFn<number, Failure>>(() => Promise.reject(error))
    .mockReturnValueOnce(Result.error('busy'))
  const execution = new Execution<number, Failure>({
    execute,
    retry: { policy: { maxAttempts: 5 }, retryable: always },
  })
  await expect(run(execution)).rejects.toBe(error)
  expect(execute).toHaveBeenCalledTimes(2)
})

test('a returned interruption is not retried', async () => {
  const interruption = new CancelInterruption()
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error(interruption))
  const retryable = vi.fn(always)
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 3 }, retryable },
    }),
  )
  assertError(result)
  expect(result.error).toBe(interruption)
  expect(execute).toHaveBeenCalledTimes(1)
  expect(retryable).not.toHaveBeenCalled()
})

test('a returned timeout is not taken for the timeout of the attempt', async () => {
  const interruption = new TimeoutInterruption({ cause: 'deadline' })
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error(interruption))
  const retryable = vi.fn(always)
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 3, attemptTimeoutMs: 50 }, retryable },
    }),
  )
  assertError(result)
  expect(result.error).toBe(interruption)
  expect(retryable).not.toHaveBeenCalled()
})

test('a step that does not return a result is not retried', async () => {
  // @ts-expect-error a plain value is not a result
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => 1)
  const retryable = vi.fn(always)
  const execution = new Execution<number, Failure>({
    execute,
    retry: { policy: { maxAttempts: 3 }, retryable },
  })
  await expect(run(execution)).rejects.toThrow(
    new TypeError('An execution step must return a Result'),
  )
  expect(execute).toHaveBeenCalledTimes(1)
  expect(retryable).not.toHaveBeenCalled()
})

test('attempts that all time out give a timeout caused by the used up attempts', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(hang)
  const retryable = vi.fn((_error: Failure | TimeoutInterruption) => true)
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 2, attemptTimeoutMs: 50 }, retryable },
    }),
  )

  const last = assertExhausted(result, { attempts: 2, reason: 'attempts' })
  expect(last).toBeInstanceOf(TimeoutInterruption)
  expect(last).toBe(retryable.mock.calls[1][0])
  expect(execute).toHaveBeenCalledTimes(2)
})

test('a declared failure after a timed out attempt is the result', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  execute.mockImplementationOnce(hang)
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 2, attemptTimeoutMs: 50 }, retryable: always },
    }),
  )
  expect(result).toEqual(Result.error('busy'))
})

test('a timed out last attempt after a declared failure gives a timeout', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(hang)
  execute.mockReturnValueOnce(Result.error('busy'))
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 2, attemptTimeoutMs: 50 }, retryable: always },
    }),
  )
  const last = assertExhausted(result, { attempts: 2, reason: 'attempts' })
  expect(last).toBe(execute.mock.calls[1][0].reason)
})

test('a timed out attempt that is refused gives its own timeout', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(hang)
  const retryable = vi.fn((_error: Failure | TimeoutInterruption) => false)
  const execution = new Execution<number, Failure>({
    execute,
    retry: { policy: { maxAttempts: 3, attemptTimeoutMs: 50 }, retryable },
  })
  const settled = await run(execution)
  assertError(settled)
  expect(settled.error).toBeInstanceOf(TimeoutInterruption)
  expect(settled.error).toBe(execute.mock.calls[0][0].reason)
  expect(settled.error).toBe(retryable.mock.calls[0][0])
  expect(execute).toHaveBeenCalledTimes(1)
})

test('a step that reacts to the timeout of its attempt is retried', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(async (signal) => {
    await sleep(1000, signal)
    return Result.ok(1)
  })
  execute.mockImplementationOnce(async (signal) => {
    await sleep(1000, signal).catch(() => {})
    return Result.error(new CancelInterruption())
  })
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 3, attemptTimeoutMs: 50 }, retryable: always },
    }),
  )
  assertExhausted(result, { attempts: 3, reason: 'attempts' })
  expect(execute).toHaveBeenCalledTimes(3)
})

test('the total timeout during an attempt keeps the last failure', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(hang)
  execute.mockReturnValueOnce(Result.error('busy'))
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 5, totalTimeoutMs: 100 }, retryable: always },
    }),
  )
  expect(assertExhausted(result, { attempts: 2, reason: 'total_timeout' })).toBe('busy')
  expect(execute).toHaveBeenCalledTimes(2)
})

test('the total timeout between attempts keeps the last failure', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  const onRetry = vi.fn()
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: {
        policy: { maxAttempts: 5, totalTimeoutMs: 100, backoff: { initialMs: 200 } },
        retryable: always,
        onRetry,
      },
    }),
  )
  expect(assertExhausted(result, { attempts: 1, reason: 'total_timeout' })).toBe('busy')
  expect(execute).toHaveBeenCalledTimes(1)
  expect(onRetry).not.toHaveBeenCalled()
})

test('the total timeout during the first attempt is a timeout without a failure', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(hang)
  const retryable = vi.fn(always)
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: { policy: { maxAttempts: 5, totalTimeoutMs: 100 }, retryable },
    }),
  )
  const cause = assertExhausted(result, { attempts: 1, reason: 'total_timeout' })
  expect(cause).toBeInstanceOf(TimeoutInterruption)
  expect(retryable).not.toHaveBeenCalled()
})

test('a jump of the system clock does not end a retry early', async () => {
  let attempts = 0
  const execute = async () => {
    vi.setSystemTime(Date.now() + 3_600_000)
    attempts += 1
    return attempts < 3 ? Result.error('busy') : Result.ok(1)
  }
  const result = await run(
    new Execution<number, Failure>({
      execute,
      retry: {
        policy: { maxAttempts: 5, totalTimeoutMs: 100, backoff: { initialMs: 10 } },
        retryable: always,
      },
    }),
  )
  expect(result).toEqual(Result.ok(1))
})

test('an abort before the start runs nothing', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  const cancelled = new Execution<number, Failure>({
    execute,
    retry: { policy: { maxAttempts: 3 }, retryable: always },
  })
  const interruption = new CancelInterruption()
  cancelled.abort(interruption)
  const result = await cancelled
  assertError(result)
  expect(result.error).toBe(interruption)
  expect(execute).not.toHaveBeenCalled()
})

test('an abort during the backoff ends the retry at once', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  const cleanup = vi.fn()
  const execution = new Execution<number, Failure>({
    execute,
    cleanup,
    retry: { policy: { maxAttempts: 3, backoff: { initialMs: 100 } }, retryable: always },
  })
  const result = execution.execute()
  await vi.advanceTimersByTimeAsync(50)
  expect(vi.getTimerCount()).toBe(1)
  execution.abort('stop')

  const settled = await result
  assertError(settled)
  expect(settled.error).toBeInstanceOf(AbortInterruption)
  expect(settled.error).toMatchObject({ cause: 'stop' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(execute).toHaveBeenCalledTimes(1)
  expect(cleanup).toHaveBeenCalledTimes(1)
})

test('an abort during an attempt aborts the signal of that attempt', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(hang)
  const execution = new Execution<number, Failure>({
    execute,
    retry: { policy: { maxAttempts: 3, attemptTimeoutMs: 100 }, retryable: always },
  })
  const result = execution.execute()
  await vi.advanceTimersByTimeAsync(50)
  const interruption = new CancelInterruption()
  execution.abort(interruption)

  const settled = await result
  assertError(settled)
  expect(settled.error).toBe(interruption)
  expect(execute.mock.calls[0][0].reason).toBe(interruption)
  await vi.advanceTimersByTimeAsync(1000)
  expect(execute).toHaveBeenCalledTimes(1)
})

test('an attempt never starts after an abort', async () => {
  for (let ticks = 0; ticks < 40; ticks += 1) {
    const startedAborted: Array<boolean> = []
    const execution: Execution<number, Failure> = new Execution<number, Failure>({
      execute: () => {
        startedAborted.push(execution.isAborted)
        return Result.error('busy')
      },
      retry: { policy: { maxAttempts: 2 }, retryable: always },
    })
    const result = execution.execute()
    for (let tick = 0; tick < ticks; tick += 1) {
      await Promise.resolve()
    }
    execution.abort()
    await vi.advanceTimersByTimeAsync(0)
    await result
    expect(startedAborted).not.toContain(true)
  }
})

test('an invalid policy rejects, runs nothing and cleans up', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.ok(1))
  const cleanup = vi.fn()
  const controller = new AbortController()
  const execution = new Execution<number, Failure>({
    execute,
    cleanup,
    signal: controller.signal,
    timeout: 100,
    retry: { policy: { maxAttempts: 0 }, retryable: always },
  })
  await expect(run(execution)).rejects.toThrow(RangeError)
  expect(execute).not.toHaveBeenCalled()
  expect(cleanup).toHaveBeenCalledTimes(1)
  expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  expect(getEventListeners(execution.signal, 'abort')).toHaveLength(0)
})

test('each attempt gets its own signal', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.ok(1))
  execute.mockImplementationOnce(hang)
  const execution = new Execution<number, Failure>({
    execute,
    retry: { policy: { maxAttempts: 2, attemptTimeoutMs: 50 }, retryable: always },
  })
  expect(await run(execution)).toEqual(Result.ok(1))

  const [[first], [second]] = execute.mock.calls
  expect(first).not.toBe(second)
  expect(first.aborted).toBe(true)
  expect(second.aborted).toBe(false)
  expect(execution.isAborted).toBe(false)
  expect(getEventListeners(execution.signal, 'abort')).toHaveLength(0)
})

test('onRetry gets the failure and the delay before each new attempt', async () => {
  const failure = { reason: 'busy' }
  const execute = vi.fn<ExecuteFn<number, typeof failure>>(() => Result.error(failure))
  execute.mockImplementationOnce(hang)
  const onRetry = vi.fn()
  const result = await run(
    new Execution<number, typeof failure>({
      execute,
      retry: {
        policy: { maxAttempts: 3, attemptTimeoutMs: 50, backoff: { initialMs: 10 } },
        retryable: (error) => (error === failure ? { afterMs: 30 } : true),
        onRetry,
      },
    }),
  )
  expect(result).toEqual(Result.error(failure))

  expect(onRetry).toHaveBeenCalledTimes(2)
  expect(onRetry).toHaveBeenNthCalledWith(1, {
    attempt: 1,
    delayMs: 10,
    error: execute.mock.calls[0][0].reason,
  })
  expect(onRetry).toHaveBeenNthCalledWith(2, { attempt: 2, delayMs: 30, error: failure })
  expect(onRetry.mock.calls[1][0].error).toBe(failure)
})

test('onRetry is not called when retryable aborts the execution', async () => {
  const interruption = new CancelInterruption()
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  const onRetry = vi.fn()
  const execution: Execution<number, Failure> = new Execution<number, Failure>({
    execute,
    retry: {
      policy: { maxAttempts: 3 },
      retryable: () => {
        execution.abort(interruption)
        return true
      },
      onRetry,
    },
  })
  const result = await run(execution)
  assertError(result)
  expect(result.error).toBe(interruption)
  expect(execute).toHaveBeenCalledTimes(1)
  expect(onRetry).not.toHaveBeenCalled()
})

test.each([
  ['retryable', new RetryExhaustedError({ attempts: 1, reason: 'attempts' })],
  ['retryable', new TimeoutInterruption({ cause: 'deadline' })],
  ['onRetry', new RetryExhaustedError({ attempts: 1, reason: 'attempts' })],
  ['onRetry', new TimeoutInterruption({ cause: 'deadline' })],
])('an error thrown by %s rejects as it is', async (name, error) => {
  const fail = () => {
    throw error
  }
  const execute = vi.fn<ExecuteFn<number, Failure>>(() => Result.error('busy'))
  const execution = new Execution<number, Failure>({
    execute,
    retry: {
      policy: { maxAttempts: 3 },
      retryable: name === 'retryable' ? fail : always,
      onRetry: name === 'onRetry' ? fail : undefined,
    },
  })
  await expect(run(execution)).rejects.toBe(error)
  expect(execute).toHaveBeenCalledTimes(1)
})

test('the timeout of the step covers all attempts', async () => {
  const execute = vi.fn<ExecuteFn<number, Failure>>(async () => {
    await sleep(40)
    return Result.error('busy')
  })
  const cleanup = vi.fn()
  const context: ExecuteContext<number, Failure> = {
    execute,
    cleanup,
    timeout: 100,
    retry: { policy: { maxAttempts: 10, backoff: { initialMs: 5 } }, retryable: always },
  }
  const execution = new Execution<number, Failure>(context)
  const result = execution.execute()
  await vi.advanceTimersByTimeAsync(100)

  const settled = await result
  assertError(settled)
  expect(settled.error).toBeInstanceOf(TimeoutInterruption)
  expect(settled.error).toMatchObject({ message: 'Execution timed out' })
  expect(execution.isTimedOut).toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(execute).toHaveBeenCalledTimes(3)
  expect(cleanup).toHaveBeenCalledTimes(1)
})

test('an attempt timeout that passes through a skipped step does not abort the chain', async () => {
  const execution = new Execution<number, Failure>({
    execute: hang,
    retry: { policy: { maxAttempts: 1, attemptTimeoutMs: 50 }, retryable: always },
  }).next(() => null)
  assertExhausted(await run(execution), { attempts: 1, reason: 'attempts' })
  expect(execution.isAborted).toBe(false)
})

test('the retry of a step does not cover the next step', async () => {
  const next = vi.fn<ExecuteFn<string, 'late'>>(() => Result.error('late'))
  const result = await new Execution<number, Failure>({
    execute: () => Result.ok(1),
    retry: { policy: { maxAttempts: 3 }, retryable: always },
  }).ifOK(() => next)
  expect(result).toEqual(Result.error('late'))
  expect(next).toHaveBeenCalledTimes(1)
})

test('a later step is retried on its own', async () => {
  const first = vi.fn<ExecuteFn<number, Failure>>(() => Result.ok(1))
  const later = vi
    .fn<ExecuteFn<string, 'late'>>(() => Result.ok('done'))
    .mockReturnValueOnce(Result.error('late'))
    .mockReturnValueOnce(Result.error('late'))
  const execution = new Execution<number, Failure>(first).ifOK(() => ({
    execute: later,
    retry: { policy: { maxAttempts: 3 }, retryable: always },
  }))
  expect(await run(execution)).toEqual(Result.ok('done'))
  expect(first).toHaveBeenCalledTimes(1)
  expect(later).toHaveBeenCalledTimes(3)
})
