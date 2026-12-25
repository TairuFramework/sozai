import { getEventListeners } from 'node:events'
import {
  AbortInterruption,
  CancelInterruption,
  lazy,
  sleep,
  TimeoutInterruption,
} from '@sozai/async'
import { type ErrorResult, Result } from '@sozai/result'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { type ExecuteFn, Execution, type ExecutionRetry } from '../src/index.js'

const unhandled = vi.fn()

beforeEach(() => {
  unhandled.mockClear()
  process.on('unhandledRejection', unhandled)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await sleep(5)
  process.off('unhandledRejection', unhandled)
  expect(unhandled).not.toHaveBeenCalled()
})

function assertError<V, E>(result: Result<V, E>): asserts result is ErrorResult<E> {
  expect(result.ok).toBe(false)
}

function hang(): Promise<never> {
  return new Promise(() => {})
}

function block(ms: number): void {
  const end = performance.now() + ms
  while (performance.now() < end) {}
}

function countListeners(...signals: Array<AbortSignal>): number {
  return signals.reduce((sum, signal) => sum + getEventListeners(signal, 'abort').length, 0)
}

const retry: ExecutionRetry<never> = { policy: { maxAttempts: 3 }, retryable: () => true }

describe('a deadline that passes while the event loop is blocked', () => {
  test('does not let the step start', async () => {
    const execute = vi.fn(() => Result.ok(1))
    const cleanup = vi.fn()
    const own = new AbortController()
    const setup = Promise.resolve().then(() => {
      block(20)
      return { execute, cleanup, signal: own.signal }
    })
    const execution = new Execution(setup, { timeout: 5 })

    const result = await execution.execute()
    assertError(result)
    expect(result.error).toBeInstanceOf(TimeoutInterruption)
    expect(execute).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()
    expect(countListeners(own.signal, execution.signal)).toBe(0)
  })

  test('does not let a later step start', async () => {
    const execute = vi.fn(() => Result.ok(2))
    const result = await new Execution(() => Result.ok(1), { timeout: 10 }).ifOK(async () => {
      block(20)
      return execute
    })
    assertError(result)
    expect(result.error).toMatchObject({ message: 'Execution chain timed out' })
    expect(execute).not.toHaveBeenCalled()
  })

  test.each([
    ['the chain', { chain: 1000 }, 'Execution chain timed out'],
    ['the step', { step: 1000 }, 'Execution timed out'],
  ])(
    'of %s does not let a new attempt start',
    async (_, { chain, step }: Record<string, number>, message) => {
      let blockedMs = 0
      const now = performance.now.bind(performance)
      vi.spyOn(performance, 'now').mockImplementation(() => now() + blockedMs)

      const execute = vi.fn<ExecuteFn<number, 'busy'>>(() => Result.error('busy'))
      const cleanup = vi.fn()
      const execution = new Execution<number, 'busy'>(
        {
          execute,
          cleanup,
          timeout: step,
          retry: {
            policy: { maxAttempts: 3 },
            retryable: () => true,
            onRetry: () => {
              blockedMs = 2000
            },
          },
        },
        { timeout: chain },
      )
      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(result.error).toMatchObject({ message })
      expect(execute).toHaveBeenCalledTimes(1)
      expect(cleanup).toHaveBeenCalledTimes(1)
      expect(countListeners(execution.signal)).toBe(0)
    },
  )
})

describe.each([
  ['without a retry', undefined],
  ['with a retry', retry],
])('a step that throws %s', (_, retry) => {
  test('keeps its error when an abort comes right after the throw', async () => {
    const error = new Error('bug')
    const chain = new AbortController()
    const own = new AbortController()
    const cleanup = vi.fn()
    const execution = new Execution(
      {
        execute: () => {
          queueMicrotask(() => chain.abort('stop'))
          throw error
        },
        cleanup,
        signal: own.signal,
        timeout: 1000,
        retry,
      },
      { signal: chain.signal, timeout: 1000 },
    )
    await expect(execution.execute()).rejects.toBe(error)
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(countListeners(chain.signal, own.signal, execution.signal)).toBe(0)
  })

  test('keeps its error over one of cleanup, also after an abort', async () => {
    const error = new Error('bug')
    const execution: Execution<never> = new Execution({
      execute: () => {
        queueMicrotask(() => execution.abort('stop'))
        throw error
      },
      cleanup: () => {
        throw new Error('cleanup')
      },
      retry,
    })
    await expect(execution.execute()).rejects.toBe(error)
  })

  test('is ignored when the abort came first', async () => {
    const execution: Execution<never> = new Execution({
      execute: () => {
        execution.abort('stop')
        throw new Error('bug')
      },
      retry,
    })
    const result = await execution
    assertError(result)
    expect(result.error).toMatchObject({ cause: 'stop' })
  })

  test('is ignored when it rejects after an abort', async () => {
    const execution: Execution<never> = new Execution({
      execute: async () => {
        await Promise.resolve()
        execution.abort('stop')
        throw new Error('late')
      },
      retry,
    })
    const result = await execution
    assertError(result)
    expect(result.error).toMatchObject({ cause: 'stop' })
  })
})

describe('an interruption during an attempt', () => {
  test.each([
    ['an abort', {}],
    ['the timeout of the step', { step: 20 }],
    ['the timeout of the chain', { chain: 20 }],
  ])(
    'by %s stops the nested work before the cleanup',
    async (_, { step, chain }: Record<string, number>) => {
      const order: Array<string> = []
      let attemptSignal: AbortSignal | undefined
      const execution = new Execution(
        {
          execute: (signal) => {
            attemptSignal = signal
            return new Execution({ execute: hang, cleanup: () => order.push('inner') }, { signal })
          },
          cleanup: () => order.push(`outer, attempt aborted: ${attemptSignal?.aborted}`),
          timeout: step,
          retry,
        },
        { timeout: chain },
      )
      const settled = execution.execute()
      await sleep(5)
      if (step === undefined && chain === undefined) {
        execution.abort('stop')
        expect(order).toHaveLength(2)
      }
      const result = await settled
      assertError(result)
      expect(order).toEqual(['inner', 'outer, attempt aborted: true'])
      expect(attemptSignal?.reason).toBe(execution.signal.reason)
      expect(countListeners(execution.signal)).toBe(0)
    },
  )

  test('ends at once when the work ignores its signal', async () => {
    const cleanup = vi.fn()
    const execute = vi.fn<ExecuteFn<never>>(hang)
    const execution = new Execution({ execute, cleanup, retry })
    const settled = execution.execute()
    await sleep(5)
    execution.cancel()
    expect(cleanup).toHaveBeenCalledTimes(1)

    const result = await settled
    assertError(result)
    expect(result.error).toBeInstanceOf(CancelInterruption)
    await sleep(5)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(cleanup).toHaveBeenCalledTimes(1)
  })
})

describe('an execution that is interrupted before it starts', () => {
  const interrupt: Array<[string, () => { signal?: AbortSignal; timeout?: number }]> = [
    ['a timeout of 0', () => ({ timeout: 0 })],
    ['an aborted signal', () => ({ signal: AbortSignal.abort() })],
  ]

  test.each(interrupt)('by %s does not start a lazy setup', async (_, options) => {
    const start = vi.fn(() => () => Result.ok(1))
    assertError(await new Execution(lazy(start), options()))
    assertError(await new Execution(() => Result.ok(1), options()).next(() => lazy(start)))

    // biome-ignore lint/suspicious/noThenProperty: a promise-like that starts when it is awaited
    const query: PromiseLike<ExecuteFn<number>> = { then: vi.fn() }
    assertError(await new Execution(query, options()))

    await sleep(5)
    expect(start).not.toHaveBeenCalled()
    expect(query.then).not.toHaveBeenCalled()
  })

  test('by an abort does not start a lazy setup', async () => {
    const start = vi.fn(() => () => Result.ok(1))
    const execution = new Execution(lazy(start))
    execution.abort()
    assertError(await execution)
    expect(start).not.toHaveBeenCalled()
  })

  test.each(interrupt)('by %s handles the rejection of a running setup', async (_, options) => {
    const reject = async (): Promise<ExecuteFn<number>> => {
      throw new Error('setup')
    }
    assertError(await new Execution(reject(), options()))
    assertError(await new Execution(() => Result.ok(1), options()).next(reject))
  })
})

describe('a timeout of NaN', () => {
  test('of the chain rejects and runs nothing', async () => {
    const execute = vi.fn(() => Result.ok(1))
    const chain = new AbortController()
    const execution = new Execution(execute, { signal: chain.signal, timeout: Number.NaN })
    await expect(execution.execute()).rejects.toThrow(RangeError)
    await expect(execution.next(() => execute).execute()).rejects.toThrow(RangeError)
    await expect(
      new Execution(Promise.reject(new Error('setup')), { timeout: Number.NaN }).execute(),
    ).rejects.toThrow(RangeError)
    expect(execute).not.toHaveBeenCalled()
    expect(countListeners(chain.signal, execution.signal)).toBe(0)
  })

  test('of a step rejects and runs nothing', async () => {
    const execute = vi.fn(() => Result.ok(1))
    const cleanup = vi.fn()
    const own = new AbortController()
    const execution = new Execution(
      { execute, cleanup, signal: own.signal, timeout: Number.NaN },
      { timeout: 1000 },
    )
    await expect(execution.execute()).rejects.toThrow(RangeError)
    expect(execute).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()
    expect(countListeners(own.signal, execution.signal)).toBe(0)
  })

  test('does not replace an earlier abort', async () => {
    const execution = new Execution(() => Result.ok(1), { timeout: Number.NaN })
    execution.abort()
    const result = await execution
    assertError(result)
    expect(result.error).toBeInstanceOf(AbortInterruption)
  })

  test('a negative timeout interrupts before the start', async () => {
    const execute = vi.fn(() => Result.ok(1))
    assertError(await new Execution(execute, { timeout: -1 }))
    assertError(await new Execution({ execute, timeout: Number.NEGATIVE_INFINITY }))
    expect(execute).not.toHaveBeenCalled()
  })
})
