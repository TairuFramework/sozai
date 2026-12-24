import { getEventListeners } from 'node:events'
import {
  AbortInterruption,
  CancelInterruption,
  DisposeInterruption,
  defer,
  sleep,
  TimeoutInterruption,
} from '@sozai/async'
import { AsyncResult, type ErrorResult, type OKResult, Result } from '@sozai/result'
import { describe, expect, test, vi } from 'vitest'

import { Execution } from '../src/index.js'

function assertOK<V, E>(result: Result<V, E>): asserts result is OKResult<V> {
  expect(result.ok).toBe(true)
}

function assertError<V, E>(result: Result<V, E>): asserts result is ErrorResult<E> {
  expect(result.ok).toBe(false)
}

async function okAfter<V>(value: V, ms: number): Promise<Result<V, never>> {
  await sleep(ms)
  return Result.ok(value)
}

describe('Execution', () => {
  describe('constructor', () => {
    test('creates an Execution with a simple execute function', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      const result = await execution
      assertOK(result)
      expect(result.value).toBe('test')
      expect(execute).toHaveBeenCalledTimes(1)
      expect(execute).toHaveBeenCalledWith(execution.signal)
    })

    test('creates an Execution with a function returning Result', async () => {
      const execute = vi.fn(() => Result.ok('test'))
      const execution = new Execution(execute)

      const result = await execution
      assertOK(result)
      expect(result.value).toBe('test')
    })

    test('creates an Execution with a function returning AsyncResult', async () => {
      const execute = vi.fn(() => AsyncResult.ok('test'))
      const execution = new Execution(execute)

      const result = await execution
      assertOK(result)
      expect(result.value).toBe('test')
    })

    test('rejects with the error of an execute function that rejects', async () => {
      const error = new Error('execute error')
      const execution = new Execution(() => Promise.reject(error))

      await expect(execution.execute()).rejects.toBe(error)
    })

    test('handles execute function returning Result.error', async () => {
      const error = new Error('result error')
      const execute = vi.fn(() => Promise.resolve(Result.error(error)))
      const execution = new Execution(execute)

      const result = await execution
      assertError(result)
      expect(result.error).toBe(error)
    })
  })

  describe('constructor with options', () => {
    test('creates Execution with external signal', async () => {
      const externalController = new AbortController()
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute, { signal: externalController.signal })

      const result = await execution
      assertOK(result)
      expect(result.value).toBe('test')

      externalController.abort('external abort')
      expect(execution.isAborted).toBe(true)
    })

    test('creates Execution with timeout', async () => {
      const execute = vi.fn(() => okAfter('test', 100))
      const execution = new Execution(execute, { timeout: 50 })

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(execution.isTimedOut).toBe(true)
    })

    test('cancels the timeout timer on successful completion', async () => {
      vi.useFakeTimers()
      try {
        const execution = new Execution(() => Promise.resolve(Result.ok('ok')), { timeout: 1000 })
        const result = await execution
        assertOK(result)
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.useRealTimers()
      }
    })

    test('creates Execution with both signal and timeout', async () => {
      const externalController = new AbortController()
      const execute = vi.fn(() => okAfter('test', 100))
      const execution = new Execution(execute, {
        signal: externalController.signal,
        timeout: 50,
      })

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(execution.isTimedOut).toBe(true)
    })
  })

  describe('signal property', () => {
    test('returns the internal AbortSignal', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      expect(execution.signal).toBeInstanceOf(AbortSignal)
      expect(execution.signal.aborted).toBe(false)
    })

    test('signal is aborted after calling abort', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      expect(execution.signal.aborted).toBe(false)
      execution.abort('test abort')
      expect(execution.signal.aborted).toBe(true)
      expect(execution.signal.reason).toBe('test abort')
    })
  })

  describe('isAborted property', () => {
    test('returns false when not aborted', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      expect(execution.isAborted).toBe(false)
    })

    test('returns true when aborted', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('test abort')
      expect(execution.isAborted).toBe(true)
    })
  })

  describe('isInterrupted property', () => {
    test('returns false when not interrupted', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      expect(execution.isInterrupted).toBe(false)
    })

    test('returns true when aborted with AbortInterruption', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort()
      expect(execution.isInterrupted).toBe(true)
    })

    test('returns true when canceled', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.cancel()
      expect(execution.isInterrupted).toBe(true)
    })

    test('returns true when disposed', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      await execution[Symbol.asyncDispose]()
      expect(execution.isInterrupted).toBe(true)
    })
  })

  describe('isCanceled property', () => {
    test('returns false when not canceled', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      expect(execution.isCanceled).toBe(false)
    })

    test('returns true when canceled', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.cancel()
      expect(execution.isCanceled).toBe(true)
    })

    test('returns false when aborted with non-CancelInterruption', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('test abort')
      expect(execution.isCanceled).toBe(false)
    })
  })

  describe('isDisposed property', () => {
    test('returns false when not disposed', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      expect(execution.isDisposed).toBe(false)
    })

    test('returns true when disposed', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      await execution[Symbol.asyncDispose]()
      expect(execution.isDisposed).toBe(true)
    })

    test('returns false when aborted with non-DisposeInterruption', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('test abort')
      expect(execution.isDisposed).toBe(false)
    })
  })

  describe('isTimedOut property', () => {
    test('returns false when not timed out', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      expect(execution.isTimedOut).toBe(false)
    })

    test('returns true when timed out', async () => {
      const execute = vi.fn(() => okAfter('test', 100))
      const execution = new Execution(execute, { timeout: 50 })

      await execution
      expect(execution.isTimedOut).toBe(true)
    })

    test('returns false when aborted with non-TimeoutInterruption', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('test abort')
      expect(execution.isTimedOut).toBe(false)
    })
  })

  describe('Symbol.asyncDispose method', () => {
    test('disposes the execution with DisposeInterruption', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      await execution[Symbol.asyncDispose]()

      expect(execution.isAborted).toBe(true)
      expect(execution.isInterrupted).toBe(true)
      expect(execution.isDisposed).toBe(true)
      expect(execution.signal.reason).toBeInstanceOf(DisposeInterruption)
    })

    test('returns a promise that resolves after disposal', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      const disposePromise = execution[Symbol.asyncDispose]()
      expect(disposePromise).toBeInstanceOf(Promise)

      await disposePromise
      expect(execution.isDisposed).toBe(true)
    })

    test('disposing a never-awaited Execution does not run the executable', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('ok')))
      const execution = new Execution(execute)
      await execution[Symbol.asyncDispose]()
      expect(execute).not.toHaveBeenCalled()
      expect(execution.isDisposed).toBe(true)
    })
  })

  describe('abort method', () => {
    test('aborts the execution with default AbortInterruption', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort()

      expect(execution.isAborted).toBe(true)
      expect(execution.isInterrupted).toBe(true)
      expect(execution.signal.reason).toBeInstanceOf(AbortInterruption)
    })

    test('aborts the execution with custom reason', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('custom reason')

      expect(execution.isAborted).toBe(true)
      expect(execution.isInterrupted).toBe(false)
      expect(execution.signal.reason).toBe('custom reason')
    })

    test('aborts the execution with existing Interruption', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)
      const interruption = new AbortInterruption({ cause: 'test' })

      execution.abort(interruption)

      expect(execution.isAborted).toBe(true)
      expect(execution.isInterrupted).toBe(true)
      expect(execution.signal.reason).toBe(interruption)
    })

    test('aborting with an Error reason settles as an AbortInterruption with that cause', async () => {
      const error = new Error('boom')
      const execution = new Execution(() => Promise.resolve(Result.ok('test')))
      execution.abort(error)

      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(result.error.cause).toBe(error)
    })

    test('aborting with a non-Error reason settles as an AbortInterruption', async () => {
      const execution = new Execution(() => Promise.resolve(Result.ok('test')))
      execution.abort('string reason')

      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(result.error).toMatchObject({ cause: 'string reason' })
    })

    test('abort() after successful completion is a no-op', async () => {
      const execution = new Execution(() => Promise.resolve(Result.ok('ok')))
      const result = await execution
      assertOK(result)

      execution.abort()
      expect(execution.isAborted).toBe(false)
      expect(execution.isCanceled).toBe(false)
      expect(execution.isDisposed).toBe(false)
    })
  })

  describe('cancel method', () => {
    test('cancels the execution with CancelInterruption', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.cancel()

      expect(execution.isAborted).toBe(true)
      expect(execution.isInterrupted).toBe(true)
      expect(execution.isCanceled).toBe(true)
      expect(execution.signal.reason).toBeInstanceOf(CancelInterruption)
    })

    test('cancels the execution with custom cause', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.cancel('custom cause')

      expect(execution.isAborted).toBe(true)
      expect(execution.isInterrupted).toBe(true)
      expect(execution.isCanceled).toBe(true)
      expect(execution.signal.reason).toBeInstanceOf(CancelInterruption)
      expect(execution.signal.reason.cause).toBe('custom cause')
    })
  })

  describe('integration with external signals', () => {
    test('aborts when external signal is aborted', async () => {
      const externalController = new AbortController()
      const execute = vi.fn(() => okAfter('test', 100))
      const execution = new Execution(execute, { signal: externalController.signal })

      externalController.abort('external abort')

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(execution.isAborted).toBe(true)
    })

    test('aborts when timeout signal is triggered', async () => {
      const execute = vi.fn(() => okAfter('test', 100))
      const execution = new Execution(execute, { timeout: 50 })

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(execution.isTimedOut).toBe(true)
    })

    test('aborts when any signal is aborted (signal + timeout)', async () => {
      const externalController = new AbortController()
      const execute = vi.fn(() => okAfter('test', 100))
      const execution = new Execution(execute, {
        signal: externalController.signal,
        timeout: 50,
      })

      externalController.abort('external abort')

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(execution.isAborted).toBe(true)
      expect(execution.isTimedOut).toBe(false)
    })
  })

  describe('error handling', () => {
    test('rejects with an error thrown synchronously', async () => {
      const error = new Error('execute error')
      const execution = new Execution(() => {
        throw error
      })

      await expect(execution.execute()).rejects.toBe(error)
    })

    test('rejects each time it is awaited, and runs once', async () => {
      const error = new Error('async error')
      const execute = vi.fn(() => Promise.reject(error))
      const execution = new Execution(execute)

      await expect(execution.execute()).rejects.toBe(error)
      await expect(execution.execute()).rejects.toBe(error)
      expect(execute).toHaveBeenCalledTimes(1)
    })

    test('Promise-like behavior with interruption', async () => {
      const execution = new Execution(() => AsyncResult.ok('test'))
      execution.abort('test abort')
      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
    })
  })

  describe('complex scenarios', () => {
    test('handles long-running operation with timeout', async () => {
      const execute = vi.fn(
        (signal: AbortSignal) =>
          new Promise<Result<string, never>>((resolve) => {
            const timeout = setTimeout(() => resolve(Result.ok('success')), 200)
            signal.addEventListener('abort', () => clearTimeout(timeout))
          }),
      )
      const execution = new Execution(execute, { timeout: 50 })

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(execution.isTimedOut).toBe(true)
    })

    test('handles operation that completes before timeout', async () => {
      const execute = vi.fn(() => okAfter('success', 25))
      const execution = new Execution(execute, { timeout: 100 })

      const result = await execution
      assertOK(result)
      expect(result.value).toBe('success')
      expect(execution.isTimedOut).toBe(false)
    })

    test('handles multiple abort calls gracefully', () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('first abort')
      execution.abort('second abort')
      execution.cancel('cancel')

      expect(execution.isAborted).toBe(true)
      expect(execution.signal.reason).toBe('first abort')
    })
  })

  describe('chain method', () => {
    test('creates a chained execution without executing immediately', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('executes chain steps in order', async () => {
      const executionOrder: Array<string> = []

      const firstExecute = vi.fn(() => {
        executionOrder.push('first')
        return Promise.resolve(Result.ok('first'))
      })
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => {
        executionOrder.push('second')
        return Promise.resolve(Result.ok('second'))
      })
      const chainedExecution = firstExecution.next((result) => {
        executionOrder.push('chain function')
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      expect(executionOrder).toEqual([])

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(executionOrder).toEqual(['first', 'chain function', 'second'])
    })

    test('rejects without calling the chain function when the first execution rejects', async () => {
      const error = new Error('first error')
      const firstExecution = new Execution(() => Promise.reject(error))

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chain = vi.fn(() => secondExecute)
      const chainedExecution = firstExecution.next(chain)

      await expect(chainedExecution.execute()).rejects.toBe(error)
      expect(chain).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
    })

    test('rejects when the second execution rejects', async () => {
      const error = new Error('second error')
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const chainedExecution = new Execution(firstExecute).next(() => () => Promise.reject(error))

      await expect(chainedExecution.execute()).rejects.toBe(error)
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with Result.error in first execution', async () => {
      const error = new Error('first error')
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(error)))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBe(error)
        return secondExecute
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with Result.error in second execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const secondExecute = vi.fn(() => Promise.resolve(Result.error(secondError)))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBe(secondError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('supports multiple chain calls', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const thirdExecute = vi.fn(() => Promise.resolve(Result.ok('third')))

      const chainedExecution = firstExecution
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('first')
          return secondExecute
        })
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('second')
          return thirdExecute
        })

      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
      expect(thirdExecute).not.toHaveBeenCalled()

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('third')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with async function in chain callback', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next(async (result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        await new Promise((resolve) => setTimeout(resolve, 10))
        return secondExecute
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with promise returning function in chain callback', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return Promise.resolve(secondExecute)
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with timeout in second execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => okAfter('second', 100))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with timeout error in second execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => okAfter('second', 100))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const timedExecution = new Execution(() => chainedExecution, { timeout: 50 })

      const result = await timedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with abort in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBeInstanceOf(AbortInterruption)
        return secondExecute
      })

      firstExecution.abort('test abort')

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with cancel in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBeInstanceOf(CancelInterruption)
        return secondExecute
      })

      firstExecution.cancel('test cancel')

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with dispose in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBeInstanceOf(DisposeInterruption)
        return secondExecute
      })

      await firstExecution[Symbol.asyncDispose]()

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain when already interrupted', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      firstExecution.abort('test abort')

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBeInstanceOf(AbortInterruption)
        return secondExecute
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with Result.error in chain callback', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const chainError = new Error('chain error')
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return () => Promise.resolve(Result.error(chainError))
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBe(chainError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with AsyncResult in chain callback', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const secondExecution = new Execution(secondExecute)

      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return () => secondExecution
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('handles chain with AsyncResult.error in chain callback', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const chainError = new Error('chain error')
      const secondExecution = new Execution(() => Promise.resolve(Result.error(chainError)))

      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return () => secondExecution
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBe(chainError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('a throwing NextFn rejects', async () => {
      const error = new Error('boom')
      const execution = new Execution(() => Promise.resolve(Result.ok('ok'))).next(() => {
        throw error
      })

      await expect(execution.execute()).rejects.toBe(error)
    })
  })

  describe('laziness', () => {
    test('nothing runs before the first await, also for derived results', async () => {
      const execute = vi.fn(() => Result.ok(1))
      const execution = new Execution(execute)
      const map = vi.fn((value: number) => value + 1)
      const andThen = vi.fn((value: number) => Result.ok(value + 1))
      const mapError = vi.fn(() => 'mapped')
      const recover = vi.fn(() => Result.ok(0))

      const derived = [
        execution.map(map),
        execution.andThen(andThen),
        execution.mapError(mapError),
        execution.recover(recover),
      ]
      await sleep(5)
      expect(execute).not.toHaveBeenCalled()

      expect(await Promise.all(derived)).toEqual([
        Result.ok(2),
        Result.ok(2),
        Result.ok(1),
        Result.ok(1),
      ])
      expect(execute).toHaveBeenCalledTimes(1)
      expect(map).toHaveBeenCalledTimes(1)
      expect(andThen).toHaveBeenCalledTimes(1)
      expect(mapError).not.toHaveBeenCalled()
      expect(recover).not.toHaveBeenCalled()
    })

    test('awaiting twice runs it once', async () => {
      const execute = vi.fn(() => okAfter('test', 5))
      const execution = new Execution(execute)

      const [first, second] = await Promise.all([execution, execution])
      expect(second).toBe(first)
      expect(await execution).toBe(first)
      expect(execute).toHaveBeenCalledTimes(1)
    })
  })

  describe('step outcomes', () => {
    test('a step that throws rejects, runs its cleanup and skips the later steps', async () => {
      const error = new TypeError('bug')
      const cleanup = vi.fn()
      const later = vi.fn(() => null)
      const execution = new Execution({
        execute: () => {
          throw error
        },
        cleanup,
      })

      await expect(execution.next(later).ifError(later).execute()).rejects.toBe(error)
      expect(cleanup).toHaveBeenCalledTimes(1)
      expect(later).not.toHaveBeenCalled()
    })

    test.each(['next', 'ifOK'] as const)('a throw in the callback of %s rejects', async (name) => {
      const error = new TypeError('bug')
      const cleanup = vi.fn()
      const later = vi.fn(() => null)
      const execution = new Execution({ execute: () => Result.ok(1), cleanup })
      const fail = () => {
        throw error
      }
      const chained = name === 'next' ? execution.next(fail) : execution.ifOK(fail)

      await expect(chained.next(later).execute()).rejects.toBe(error)
      expect(cleanup).toHaveBeenCalledTimes(1)
      expect(later).not.toHaveBeenCalled()
    })

    test('a throw in the callback of ifError rejects', async () => {
      const error = new TypeError('bug')
      const later = vi.fn(() => null)
      const chained = new Execution(() => Result.error('gone')).ifError(() => {
        throw error
      })

      await expect(chained.next(later).execute()).rejects.toBe(error)
      expect(later).not.toHaveBeenCalled()
    })

    test('a setup that rejects rejects the execution', async () => {
      const error = new Error('setup')
      await expect(new Execution(Promise.reject(error)).execute()).rejects.toBe(error)

      const chained = new Execution(() => Result.ok(1)).next(() => Promise.reject(error))
      await expect(chained.execute()).rejects.toBe(error)
    })

    test('a step that returns something else than a result rejects with a TypeError', async () => {
      const cleanup = vi.fn()
      const execution = new Execution({ execute: () => undefined as never, cleanup })

      await expect(execution.execute()).rejects.toThrow(
        new TypeError('An execution step must return a Result'),
      )
      expect(cleanup).toHaveBeenCalledTimes(1)
    })

    test.each([undefined, null])('a setup that resolves to %s rejects', async (setup) => {
      const error = new TypeError(
        'The setup of an execution step must resolve to a function or an object with execute',
      )
      const invalid = Promise.resolve(setup as never)

      await expect(new Execution(invalid).execute()).rejects.toThrow(error)
      await expect(new Execution(() => Result.ok(1)).next(() => invalid).execute()).rejects.toThrow(
        error,
      )
    })

    test('an error in Result.ok is a value', async () => {
      const error = new Error('x')
      const result = await new Execution(() => Result.ok(error))
      assertOK(result)
      expect(result.value).toBe(error)
    })
  })

  describe('cleanup', () => {
    test('runs at once on an abort, and not again when the ignored work ends', async () => {
      const cleanup = vi.fn()
      const work = defer<Result<string, never>>()
      const execution = new Execution({ execute: () => work.promise, cleanup })
      const settled = execution.execute()
      await sleep(5)
      expect(cleanup).not.toHaveBeenCalled()

      execution.abort()
      expect(cleanup).toHaveBeenCalledTimes(1)
      work.resolve(Result.ok('late'))

      const result = await settled
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      await sleep(5)
      expect(cleanup).toHaveBeenCalledTimes(1)
    })

    test('ignored work that rejects later is not an unhandled rejection', async () => {
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      try {
        const work = defer<Result<string, never>>()
        const running = new Execution(() => work.promise)
        const settled = running.execute()
        await sleep(5)
        running.abort()
        work.reject(new Error('late'))
        assertError(await settled)

        const aborted = new Execution(Promise.reject(new Error('setup')))
        aborted.abort()
        assertError(await aborted)

        const expired = new Execution(() => Result.ok(1), { timeout: 0 })
        assertError(await expired.next(() => Promise.reject(new Error('next setup'))))

        await sleep(5)
        expect(unhandled).not.toHaveBeenCalled()
      } finally {
        process.off('unhandledRejection', unhandled)
      }
    })

    test('runs once for each step of a chain, when that step settles', async () => {
      const order: Array<string> = []
      const step = (name: string) => ({
        execute: () => {
          order.push(name)
          return Result.ok(name)
        },
        cleanup: () => order.push(`cleanup ${name}`),
      })

      assertOK(await new Execution(step('1')).ifOK(() => step('2')).ifOK(() => step('3')))
      expect(order).toEqual(['1', 'cleanup 1', '2', 'cleanup 2', '3', 'cleanup 3'])
    })

    test('does not run for a step that never started', async () => {
      const execute = vi.fn(() => Result.ok(1))
      const cleanup = vi.fn()

      const aborted = new Execution({ execute, cleanup })
      aborted.abort()
      assertError(await aborted)
      assertError(await new Execution({ execute, cleanup, timeout: 0 }))
      assertError(await new Execution({ execute, cleanup, signal: AbortSignal.abort() }))

      const setup = defer<{ execute: typeof execute; cleanup: typeof cleanup }>()
      const waiting = new Execution(setup.promise)
      const settled = waiting.execute()
      waiting.abort()
      setup.resolve({ execute, cleanup })
      assertError(await settled)
      await sleep(5)

      expect(execute).not.toHaveBeenCalled()
      expect(cleanup).not.toHaveBeenCalled()
    })

    test('a cleanup that throws rejects with its error', async () => {
      const error = new Error('cleanup')
      const cleanup = () => {
        throw error
      }

      await expect(new Execution({ execute: () => Result.ok(1), cleanup }).execute()).rejects.toBe(
        error,
      )
      await expect(
        new Execution({ execute: () => Result.error('gone'), cleanup }).execute(),
      ).rejects.toBe(error)

      const aborted = new Execution({ execute: () => okAfter(1, 20), cleanup })
      const settled = expect(aborted.execute()).rejects.toBe(error)
      await sleep(5)
      aborted.abort()
      await settled
    })

    test('a cleanup that throws does not replace the error of the step', async () => {
      const error = new Error('step')
      const execution = new Execution({
        execute: () => Promise.reject(error),
        cleanup: () => {
          throw new Error('cleanup')
        },
      })

      await expect(execution.execute()).rejects.toBe(error)
    })
  })

  describe('interruptions', () => {
    describe('an abort after the earlier step settled, when the callback returns null', () => {
      test.each([
        ['a success', () => Result.ok(1)],
        ['a declared failure', () => Result.error('gone')],
      ])('interrupts after %s', async (_, execute) => {
        const parent = new Execution<number, string>(execute)
        await parent
        const child = parent.next(() => null)
        child.abort('stop')

        const result = await child
        assertError(result)
        expect(result.error).toBeInstanceOf(AbortInterruption)
        expect(result.error).toMatchObject({ cause: 'stop' })
        expect(child.isAborted).toBe(true)
        expect(parent.isAborted).toBe(false)
      })

      test('interrupts a skipped ifError', async () => {
        const parent = new Execution(() => Result.ok(1))
        await parent
        const child = parent.ifError(() => () => Result.ok(2))
        child.abort()

        const result = await child
        assertError(result)
        expect(result.error).toBe(child.signal.reason)
      })

      test('interrupts when it comes right after the start', async () => {
        const parent = new Execution(() => Result.ok(1))
        await parent
        const child = parent.next(() => null)
        const settled = child.execute()
        child.abort()

        const result = await settled
        assertError(result)
        expect(result.error).toBe(child.signal.reason)
      })

      test('interrupts with a cancellation', async () => {
        const parent = new Execution(() => Result.ok(1))
        await parent
        const child = parent.next(() => null)
        child.cancel('stop')

        const result = await child
        assertError(result)
        expect(result.error).toBeInstanceOf(CancelInterruption)
        expect(result.error.cause).toBe('stop')
      })

      test('interrupts when the signal of the chain aborts', async () => {
        const controller = new AbortController()
        const parent = new Execution(() => Result.ok(1), { signal: controller.signal })
        await parent
        const child = parent.next(() => null)
        controller.abort('stop')

        const result = await child
        assertError(result)
        expect(result.error).toBeInstanceOf(AbortInterruption)
        expect(result.error.cause).toBe('stop')
      })

      test('has no effect once the child has settled', async () => {
        const child = new Execution(() => Result.ok(1)).next(() => null)
        const result = await child
        child.abort('late')

        expect(child.isAborted).toBe(false)
        expect(await child).toBe(result)
      })

      test('keeps an earlier interruption', async () => {
        const parent = new Execution(() => Result.ok(1))
        parent.cancel('first')
        const earlier = await parent
        const child = parent.next(() => null)
        child.abort('second')

        expect(await child).toBe(earlier)
      })
    })

    test.each([null, false, 0, ''])('an abort with %j keeps that reason', async (reason) => {
      const execution = new Execution(() => okAfter(1, 1000)).ifOK(() => () => Result.ok(2))
      execution.abort(reason)
      expect(execution.signal.reason).toBe(reason)

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(result.error).toMatchObject({ cause: reason })
    })

    test('an abort with undefined has no reason', async () => {
      const execution = new Execution(() => okAfter(1, 1000))
      execution.abort(undefined)
      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(result.error.cause).toBeUndefined()
    })

    test('aborting one of two branches interrupts both while their parent runs', async () => {
      const parent = new Execution(() => okAfter(1, 1000))
      const step = vi.fn(() => Result.ok(2))
      const aborted = parent.ifOK(() => step)
      const sibling = parent.ifOK(() => step)
      const settled = Promise.all([aborted, sibling])
      await sleep(5)
      aborted.abort('stop')

      for (const result of await settled) {
        assertError(result)
        expect(result.error).toBeInstanceOf(AbortInterruption)
        expect(result.error.cause).toBe('stop')
      }
      expect(step).not.toHaveBeenCalled()
    })

    test.each([
      ['a success', () => Result.ok(1)],
      ['a declared failure', () => Result.error('gone')],
      ['a throw', () => Promise.reject(new Error('bug'))],
      ['an abort', undefined],
    ])('no listener is left after %s', async (_, outcome) => {
      const chain = new AbortController()
      const own = new AbortController()
      const work = defer<Result<number, string>>()
      const execution = new Execution<number, string>(
        { execute: () => work.promise, signal: own.signal },
        { signal: chain.signal },
      )
      const count = () =>
        [chain.signal, own.signal, execution.signal].map(
          (signal) => getEventListeners(signal, 'abort').length,
        )
      const settled = Promise.allSettled([execution.execute()])
      await sleep(5)
      expect(count()).toEqual([0, 1, 1])

      if (outcome === undefined) execution.abort()
      else work.resolve(outcome())
      await settled
      expect(count()).toEqual([0, 0, 0])
    })

    test('an external abort reaches a running step and any later one', async () => {
      const controller = new AbortController()
      let received: AbortSignal | undefined
      const later = vi.fn(() => Result.ok('later'))
      const execution = new Execution(
        (signal) => {
          received = signal
          return okAfter(1, 1000)
        },
        { signal: controller.signal },
      ).next(() => later)
      const settled = execution.execute()
      await sleep(5)
      controller.abort('stop')

      const result = await settled
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(result.error.cause).toBe('stop')
      expect(received?.reason).toBe('stop')
      expect(later).not.toHaveBeenCalled()
    })

    test('an interruption that passes through a step shows on the last execution', async () => {
      const execution = new Execution({ execute: () => okAfter(1, 1000), timeout: 5 }).ifOK(
        () => () => Result.ok(2),
      )

      const result = await execution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(execution.isTimedOut).toBe(true)
    })

    test.each([
      ['before the start', { wait: undefined }],
      ['during the step', { wait: 5 }],
    ])('recover gives a success for an abort %s', async (_, { wait }) => {
      const execution = new Execution<number, 'gone'>(() => okAfter(1, 1000))
      if (wait === undefined) execution.abort()
      const recovered = execution.recover(() => Result.ok(undefined)).then((result) => result)
      await sleep(wait ?? 0)
      execution.abort()

      expect(await recovered).toEqual(Result.ok(undefined))
    })

    test('recover gives a success for an abort during the recovery', async () => {
      const execution = new Execution<number, 'gone'>(() => Result.error('gone'))
      const recovering = defer<void>()
      const recovered = execution
        .recover(async () => {
          recovering.resolve()
          return await okAfter(undefined, 10)
        })
        .then((result) => result)
      await recovering.promise
      execution.abort()

      expect(await recovered).toEqual(Result.ok(undefined))
    })

    test('recover gives a success for a timeout', async () => {
      const execution = new Execution(() => okAfter(1, 1000), { timeout: 5 })
      expect(await execution.recover(() => Result.ok(undefined))).toEqual(Result.ok(undefined))
    })
  })

  describe('ifError method', () => {
    test('creates a chained execution that only executes on error', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return errorHandler
      })

      expect(firstExecute).not.toHaveBeenCalled()
      expect(errorHandler).not.toHaveBeenCalled()

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('does not execute error handler when first execution succeeds', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('success')))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError(() => {
        expect(true).toBe(false)
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('success')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).not.toHaveBeenCalled()
    })

    test('rejects when the error handler rejects', async () => {
      const error = new Error('second error')
      const firstExecution = new Execution(() => Result.error('first error'))
      const chainedExecution = firstExecution.ifError(() => () => Promise.reject(error))

      await expect(chainedExecution.execute()).rejects.toBe(error)
    })

    test('does not call the error handler when the first execution rejects', async () => {
      const error = new Error('first error')
      const firstExecution = new Execution(() => Promise.reject(error))

      const errorHandler = vi.fn(() => () => Result.ok('recovered'))
      const chainedExecution = firstExecution.ifError(errorHandler)

      await expect(chainedExecution.execute()).rejects.toBe(error)
      expect(errorHandler).not.toHaveBeenCalled()
    })

    test('handles Result.error in error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const errorHandler = vi.fn(() => Promise.resolve(Result.error(secondError)))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return errorHandler
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBe(secondError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles AbortInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('success')))
      const firstExecution = new Execution(firstExecute)

      firstExecution.abort('test abort')

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(AbortInterruption)
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).not.toHaveBeenCalled()
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles CancelInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('success')))
      const firstExecution = new Execution(firstExecute)

      firstExecution.cancel('test cancel')

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(CancelInterruption)
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).not.toHaveBeenCalled()
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles DisposeInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('success')))
      const firstExecution = new Execution(firstExecute)

      await firstExecution[Symbol.asyncDispose]()

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(DisposeInterruption)
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).not.toHaveBeenCalled()
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles TimeoutInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => okAfter('success', 100))
      const firstExecution = new Execution({ execute: firstExecute, timeout: 50 })

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(TimeoutInterruption)
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('supports multiple ifError calls', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const firstErrorHandler = vi.fn(() =>
        Promise.resolve(Result.error(new Error('second error'))),
      )
      const secondErrorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))

      const chainedExecution = firstExecution
        .ifError((error) => {
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('first error')
          return firstErrorHandler
        })
        .ifError((error) => {
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('second error')
          return secondErrorHandler
        })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(firstErrorHandler).toHaveBeenCalledTimes(1)
      expect(secondErrorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles async function in error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError(async (error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        await new Promise((resolve) => setTimeout(resolve, 10))
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles promise returning function in error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return Promise.resolve(errorHandler)
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles executable object in error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return { execute: errorHandler }
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles executable object with timeout in error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => okAfter('recovered', 100))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return { execute: errorHandler, timeout: 50 }
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles AsyncResult in error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const secondExecution = new Execution(errorHandler)

      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return () => secondExecution
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles AsyncResult.error in error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const secondExecution = new Execution(() => Promise.resolve(Result.error(secondError)))

      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return () => secondExecution
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBe(secondError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('works with typed generics', async () => {
      type User = {
        id: number
        name: string
      }

      type UserError = Error & {
        code: 'USER_NOT_FOUND' | 'USER_INVALID'
      }

      const userError: UserError = Object.assign(new Error('User not found'), {
        code: 'USER_NOT_FOUND' as const,
      })
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(userError)))
      const firstExecution = new Execution<User, UserError>(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBe(userError)
        if ('code' in error) {
          expect(error.code).toBe('USER_NOT_FOUND')
        }
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles custom error types in error handler', async () => {
      class CustomError extends Error {
        code: number
        constructor(message: string, code: number) {
          super(message)
          this.name = 'CustomError'
          this.code = code
        }
      }

      const customError = new CustomError('custom error', 500)
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(customError)))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBe(customError)
        if ('code' in error) {
          expect(error.code).toBe(500)
        }
        return errorHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles null return from error handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return null
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(Error)
      if (result.error) {
        expect(result.error.message).toBe('first error')
      }
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('handles complex error recovery scenario', async () => {
      const executionOrder: Array<string> = []

      const firstExecute = vi.fn(() => {
        executionOrder.push('first')
        return Promise.resolve(Result.error(new Error('first error')))
      })
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => {
        executionOrder.push('second')
        return Promise.resolve(Result.error(new Error('second error')))
      })

      const thirdExecute = vi.fn(() => {
        executionOrder.push('third')
        return Promise.resolve(Result.ok('recovered'))
      })

      const chainedExecution = firstExecution
        .ifError((error) => {
          executionOrder.push('error handler 1')
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('first error')
          return secondExecute
        })
        .ifError((error) => {
          executionOrder.push('error handler 2')
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('second error')
          return thirdExecute
        })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('recovered')
      expect(executionOrder).toEqual([
        'first',
        'error handler 1',
        'second',
        'error handler 2',
        'third',
      ])
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('handles mixed next and ifError calls', async () => {
      const executionOrder: Array<string> = []

      const firstExecute = vi.fn(() => {
        executionOrder.push('first')
        return Promise.resolve(Result.error(new Error('first error')))
      })
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => {
        executionOrder.push('second')
        return Promise.resolve(Result.ok('success'))
      })

      const thirdExecute = vi.fn(() => {
        executionOrder.push('third')
        return Promise.resolve(Result.ok('final'))
      })

      const chainedExecution = firstExecution
        .ifError((error) => {
          executionOrder.push('error handler')
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('first error')
          return secondExecute
        })
        .next((result) => {
          executionOrder.push('next function')
          assertOK(result)
          expect(result.value).toBe('success')
          return thirdExecute
        })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('final')
      expect(executionOrder).toEqual(['first', 'error handler', 'second', 'next function', 'third'])
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('handles timeout in error handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => okAfter('recovered', 100))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return errorHandler
      })

      const timedExecution = new Execution(() => chainedExecution, { timeout: 50 })

      const result = await timedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('handles abort in error handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(AbortInterruption)
        expect(error.cause).toBe('test abort')
        return errorHandler
      })

      chainedExecution.abort('test abort')

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(errorHandler).not.toHaveBeenCalled()
    })

    test('handles cancel in error handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(CancelInterruption)
        expect(error.cause).toBe('test cancel')
        return errorHandler
      })

      chainedExecution.cancel('test cancel')

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(CancelInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(errorHandler).not.toHaveBeenCalled()
    })

    test('handles dispose in error handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(DisposeInterruption)
        return errorHandler
      })

      await chainedExecution[Symbol.asyncDispose]()

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(DisposeInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(errorHandler).not.toHaveBeenCalled()
    })
  })

  describe('ifOK method', () => {
    test('creates a chained execution that only executes on success', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return okHandler
      })

      expect(firstExecute).not.toHaveBeenCalled()
      expect(okHandler).not.toHaveBeenCalled()

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('does not execute ok handler when first execution fails', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('fail'))))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK(() => {
        expect(true).toBe(false)
        return okHandler
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(Error)
      expect(result.error).toMatchObject({ message: 'fail' })
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).not.toHaveBeenCalled()
    })

    test('rejects when the ok handler rejects', async () => {
      const error = new Error('second error')
      const firstExecution = new Execution(() => Result.ok('first'))
      const chainedExecution = firstExecution.ifOK(() => () => Promise.reject(error))

      await expect(chainedExecution.execute()).rejects.toBe(error)
    })

    test('handles Result.error in ok handler', async () => {
      const firstExecution = new Execution(() => Result.ok('first'))

      const secondError = new Error('second error')
      const okHandler = vi.fn(() => Promise.resolve(Result.error(secondError)))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return okHandler
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBe(secondError)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles AbortInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      firstExecution.abort('test abort')

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK(() => {
        expect(true).toBe(false)
        return okHandler
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(okHandler).not.toHaveBeenCalled()
    })

    test('handles CancelInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      firstExecution.cancel('test cancel')

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK(() => {
        expect(true).toBe(false)
        return okHandler
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(CancelInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(okHandler).not.toHaveBeenCalled()
    })

    test('handles DisposeInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      await firstExecution[Symbol.asyncDispose]()

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK(() => {
        expect(true).toBe(false)
        return okHandler
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(DisposeInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(okHandler).not.toHaveBeenCalled()
    })

    test('handles TimeoutInterruption in first execution', async () => {
      const firstExecute = vi.fn(() => okAfter('first', 100))
      const firstExecution = new Execution({ execute: firstExecute, timeout: 50 })

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK(() => {
        expect(true).toBe(false)
        return okHandler
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).not.toHaveBeenCalled()
    })

    test('supports multiple ifOK calls', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const thirdHandler = vi.fn(() => Promise.resolve(Result.ok('third')))

      const chainedExecution = firstExecution
        .ifOK((value) => {
          expect(value).toBe('first')
          return secondHandler
        })
        .ifOK((value) => {
          expect(value).toBe('second')
          return thirdHandler
        })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('third')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondHandler).toHaveBeenCalledTimes(1)
      expect(thirdHandler).toHaveBeenCalledTimes(1)
    })

    test('handles async function in ok handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK(async (value) => {
        expect(value).toBe('first')
        await new Promise((resolve) => setTimeout(resolve, 10))
        return okHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles promise returning function in ok handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return Promise.resolve(okHandler)
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles executable object in ok handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return { execute: okHandler }
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles executable object with timeout in ok handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => okAfter('second', 100))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return { execute: okHandler, timeout: 50 }
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles AsyncResult in ok handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const secondExecution = new Execution(okHandler)

      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return () => secondExecution
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles AsyncResult.error in ok handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const secondExecution = new Execution(() => Promise.resolve(Result.error(secondError)))

      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return () => secondExecution
      })

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBe(secondError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('works with typed generics', async () => {
      type User = {
        id: number
        name: string
      }

      type UserError = Error & {
        code: 'USER_NOT_FOUND' | 'USER_INVALID'
      }

      const user: User = { id: 1, name: 'John Doe' }
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok(user)))
      const firstExecution = new Execution<User, UserError>(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe(user)
        return okHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles custom value types in ok handler', async () => {
      class CustomValue {
        data: string
        constructor(data: string) {
          this.data = data
        }
      }
      const customValue = new CustomValue('custom')
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok(customValue)))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe(customValue)
        expect(value.data).toBe('custom')
        return okHandler
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles null return from ok handler', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return null
      })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('first')
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('handles complex ok chaining scenario', async () => {
      const executionOrder: Array<string> = []

      const firstExecute = vi.fn(() => {
        executionOrder.push('first')
        return Promise.resolve(Result.ok('first'))
      })
      const firstExecution = new Execution(firstExecute)

      const secondHandler = vi.fn(() => {
        executionOrder.push('second')
        return Promise.resolve(Result.ok('second'))
      })

      const thirdHandler = vi.fn(() => {
        executionOrder.push('third')
        return Promise.resolve(Result.ok('third'))
      })

      const chainedExecution = firstExecution
        .ifOK((value) => {
          executionOrder.push('ok handler 1')
          expect(value).toBe('first')
          return secondHandler
        })
        .ifOK((value) => {
          executionOrder.push('ok handler 2')
          expect(value).toBe('second')
          return thirdHandler
        })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('third')
      expect(executionOrder).toEqual(['first', 'ok handler 1', 'second', 'ok handler 2', 'third'])
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondHandler).toHaveBeenCalledTimes(1)
      expect(thirdHandler).toHaveBeenCalledTimes(1)
    })

    test('handles mixed chain and ifOK calls', async () => {
      const executionOrder: Array<string> = []

      const firstExecute = vi.fn(() => {
        executionOrder.push('first')
        return Promise.resolve(Result.ok('first'))
      })
      const firstExecution = new Execution(firstExecute)

      const secondHandler = vi.fn(() => {
        executionOrder.push('second')
        return Promise.resolve(Result.ok('second'))
      })

      const thirdHandler = vi.fn(() => {
        executionOrder.push('third')
        return Promise.resolve(Result.ok('third'))
      })

      const chainedExecution = firstExecution
        .ifOK((value) => {
          executionOrder.push('ok handler')
          expect(value).toBe('first')
          return secondHandler
        })
        .next((result) => {
          executionOrder.push('chain function')
          assertOK(result)
          expect(result.value).toBe('second')
          return thirdHandler
        })

      const result = await chainedExecution
      assertOK(result)
      expect(result.value).toBe('third')
      expect(executionOrder).toEqual(['first', 'ok handler', 'second', 'chain function', 'third'])
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondHandler).toHaveBeenCalledTimes(1)
      expect(thirdHandler).toHaveBeenCalledTimes(1)
    })

    test('handles timeout in ok handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => okAfter('second', 100))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return okHandler
      })

      const timedExecution = new Execution(() => chainedExecution, { timeout: 50 })

      const result = await timedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('handles abort in ok handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return okHandler
      })

      chainedExecution.abort('test abort')

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(okHandler).not.toHaveBeenCalled()
    })

    test('handles cancel in ok handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return okHandler
      })

      chainedExecution.cancel('test cancel')

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(CancelInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(okHandler).not.toHaveBeenCalled()
    })

    test('handles dispose in ok handler execution', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return okHandler
      })

      await chainedExecution[Symbol.asyncDispose]()

      const result = await chainedExecution
      assertError(result)
      expect(result.error).toBeInstanceOf(DisposeInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(okHandler).not.toHaveBeenCalled()
    })
  })

  describe('execute method', () => {
    test('executes the execution and returns a Promise<Result>', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertOK(result)
      expect(result.value).toBe('test')
      expect(execute).toHaveBeenCalledTimes(1)
      expect(execute).toHaveBeenCalledWith(execution.signal)
    })

    test('returns the same result as awaiting the execution directly', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      const directResult = await execution
      expect(await execution.execute()).toBe(directResult)
      expect(execute).toHaveBeenCalledTimes(1)
    })

    test('handles execute function returning Result.error', async () => {
      const error = new Error('result error')
      const execute = vi.fn(() => Promise.resolve(Result.error(error)))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBe(error)
    })

    test('handles execute function returning AsyncResult', async () => {
      const execute = vi.fn(() => AsyncResult.ok('test'))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertOK(result)
      expect(result.value).toBe('test')
    })

    test('handles timeout interruption', async () => {
      const execute = vi.fn(() => okAfter('test', 100))
      const execution = new Execution(execute, { timeout: 50 })

      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(execution.isTimedOut).toBe(true)
    })

    test('handles abort interruption', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('test abort')
      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(execution.isAborted).toBe(true)
    })

    test('handles cancel interruption', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.cancel('test cancel')
      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(CancelInterruption)
      expect(execution.isCanceled).toBe(true)
    })

    test('handles dispose interruption', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      await execution[Symbol.asyncDispose]()
      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(DisposeInterruption)
      expect(execution.isDisposed).toBe(true)
    })

    test('handles external signal abort', async () => {
      const externalController = new AbortController()
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute, { signal: externalController.signal })

      externalController.abort('external abort')
      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(execution.isAborted).toBe(true)
    })

    test('can be called multiple times on the same execution', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      const result1 = await execution.execute()
      const result2 = await execution.execute()
      const result3 = await execution.execute()

      assertOK(result1)
      expect(result1.value).toBe('test')
      assertOK(result2)
      expect(result2.value).toBe('test')
      assertOK(result3)
      expect(result3.value).toBe('test')
      expect(execute).toHaveBeenCalledTimes(1)
    })

    test('works with complex return types', async () => {
      const complexData = { id: 123, name: 'test', nested: { value: 'nested' } }
      const execute = vi.fn(() => Promise.resolve(Result.ok(complexData)))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertOK(result)
      expect(result.value).toEqual(complexData)
    })

    test('works with null and undefined values', async () => {
      const executeNull = vi.fn(() => Promise.resolve(Result.ok(null)))
      const executionNull = new Execution(executeNull)

      const resultNull = await executionNull.execute()
      assertOK(resultNull)
      expect(resultNull.value).toBe(null)

      const executeUndefined = vi.fn(() => Promise.resolve(Result.ok(undefined)))
      const executionUndefined = new Execution(executeUndefined)

      const resultUndefined = await executionUndefined.execute()
      assertOK(resultUndefined)
      expect(resultUndefined.value).toBe(undefined)
    })

    test('works with boolean values', async () => {
      const executeTrue = vi.fn(() => Promise.resolve(Result.ok(true)))
      const executionTrue = new Execution(executeTrue)

      const resultTrue = await executionTrue.execute()
      assertOK(resultTrue)
      expect(resultTrue.value).toBe(true)

      const executeFalse = vi.fn(() => Promise.resolve(Result.ok(false)))
      const executionFalse = new Execution(executeFalse)

      const resultFalse = await executionFalse.execute()
      assertOK(resultFalse)
      expect(resultFalse.value).toBe(false)
    })

    test('works with number values', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok(42)))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertOK(result)
      expect(result.value).toBe(42)
    })

    test('works with array values', async () => {
      const arrayData = [1, 2, 3, 'test', { nested: true }]
      const execute = vi.fn(() => Promise.resolve(Result.ok(arrayData)))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertOK(result)
      expect(result.value).toEqual(arrayData)
    })

    test('works with function values', async () => {
      const testFunction = () => 'test function'
      const execute = vi.fn(() => Promise.resolve(Result.ok(testFunction)))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertOK(result)
      expect(result.value).toBe(testFunction)
      expect(typeof result.value).toBe('function')
    })

    test('handles Result.error with custom error types', async () => {
      class CustomError extends Error {
        code: number
        constructor(message: string, code: number) {
          super(message)
          this.name = 'CustomError'
          this.code = code
        }
      }

      const customError = new CustomError('custom error', 500)
      const execute = vi.fn(() => Promise.resolve(Result.error(customError)))
      const execution = new Execution(execute)

      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBe(customError)
      expect(result.error).toMatchObject({ code: 500 })
    })

    test('works with typed generics', async () => {
      type User = {
        id: number
        name: string
      }

      type UserError = Error & {
        code: 'USER_NOT_FOUND' | 'USER_INVALID'
      }

      const user: User = { id: 1, name: 'John Doe' }
      const execute = vi.fn(() => Promise.resolve(Result.ok(user)))
      const execution = new Execution<User, UserError>(execute)

      const result = await execution.execute()
      assertOK(result)
      expect(result.value).toEqual(user)
      expect(result.value.id).toBe(1)
      expect(result.value.name).toBe('John Doe')
    })

    test('handles typed generics with error', async () => {
      type User = {
        id: number
        name: string
      }

      type UserError = Error & {
        code: 'USER_NOT_FOUND'
      }

      const userError: UserError = Object.assign(new Error('User not found'), {
        code: 'USER_NOT_FOUND' as const,
      })
      const execute = vi.fn(() => Promise.resolve(Result.error(userError)))
      const execution = new Execution<User, UserError>(execute)

      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBe(userError)
      expect(result.error).toMatchObject({ code: 'USER_NOT_FOUND' })
    })

    test('execute method preserves execution state', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      const result1 = await execution.execute()
      assertOK(result1)
      expect(execution.isAborted).toBe(false)
      expect(execution.isInterrupted).toBe(false)

      const result2 = await execution.execute()
      assertOK(result2)
      expect(execution.isAborted).toBe(false)
      expect(execution.isInterrupted).toBe(false)
    })

    test('execute method works after interruption', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      execution.abort('test abort')

      const result = await execution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(AbortInterruption)
      expect(execution.isAborted).toBe(true)
    })

    test('execute method works with chained executions', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const result = await chainedExecution.execute()
      assertOK(result)
      expect(result.value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('execute method works with complex chained executions', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const thirdExecute = vi.fn(() => Promise.resolve(Result.ok('third')))

      const chainedExecution = firstExecution
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('first')
          return secondExecute
        })
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('second')
          return thirdExecute
        })

      const result = await chainedExecution.execute()
      assertOK(result)
      expect(result.value).toBe('third')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('execute method works with chained executions that have errors', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const secondExecute = vi.fn(() => Promise.resolve(Result.error(secondError)))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const result = await chainedExecution.execute()
      assertError(result)
      expect(result.error).toBe(secondError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('execute method works with timeout in chained executions', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => okAfter('second', 100))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const timedExecution = new Execution(() => chainedExecution, { timeout: 50 })

      const result = await timedExecution.execute()
      assertError(result)
      expect(result.error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })
  })

  describe('AsyncIterable behavior', () => {
    test('yields single execution result', async () => {
      const execute = vi.fn(() => Promise.resolve(Result.ok('test')))
      const execution = new Execution(execute)

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of execution) {
        results.push(result)
      }

      expect(results).toHaveLength(1)
      assertOK(results[0])
      expect(results[0].value).toBe('test')
      expect(execute).toHaveBeenCalledTimes(1)
    })

    test('yields chained execution results in order', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields multiple chained execution results in order', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const thirdExecute = vi.fn(() => Promise.resolve(Result.ok('third')))

      const chainedExecution = firstExecution
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('first')
          return secondExecute
        })
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('second')
          return thirdExecute
        })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(3)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      assertOK(results[2])
      expect(results[2].value).toBe('third')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('yields error results in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const secondExecute = vi.fn(() => Promise.resolve(Result.error(secondError)))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertError(results[1])
      expect(results[1].error).toBe(secondError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields mixed success and error results in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const secondExecute = vi.fn(() => Promise.resolve(Result.error(secondError)))
      const thirdExecute = vi.fn(() => Promise.resolve(Result.ok('third')))

      const chainedExecution = firstExecution
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('first')
          return secondExecute
        })
        .next((result) => {
          assertError(result)
          expect(result.error).toBe(secondError)
          return thirdExecute
        })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(3)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertError(results[1])
      expect(results[1].error).toBe(secondError)
      assertOK(results[2])
      expect(results[2].value).toBe('third')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('yields ifError results in order', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return errorHandler
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertError(results[0])
      expect(results[0].error).toBeInstanceOf(Error)
      expect(results[0].error).toMatchObject({ message: 'first error' })
      assertOK(results[1])
      expect(results[1].value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
    })

    test('yields ifOK results in order', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const okHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return okHandler
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    test('yields mixed chain, ifError, and ifOK results', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.error(new Error('second error'))))
      const errorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))
      const thirdExecute = vi.fn(() => Promise.resolve(Result.ok('third')))

      const chainedExecution = firstExecution
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('first')
          return secondExecute
        })
        .ifError((error) => {
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('second error')
          return errorHandler
        })
        .ifOK((value) => {
          expect(value).toBe('recovered')
          return thirdExecute
        })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(4)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertError(results[1])
      expect(results[1].error).toBeInstanceOf(Error)
      expect(results[1].error).toMatchObject({ message: 'second error' })
      assertOK(results[2])
      expect(results[2].value).toBe('recovered')
      assertOK(results[3])
      expect(results[3].value).toBe('third')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('yields interruption results in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBeInstanceOf(AbortInterruption)
        expect(result.error).toMatchObject({ cause: 'test abort' })
        return secondExecute
      })

      chainedExecution.abort('test abort')

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertError(results[0])
      expect(results[0].error).toBeInstanceOf(AbortInterruption)
      expect(results[0].error).toMatchObject({ cause: 'test abort' })
      assertError(results[1])
      expect(results[1].error).toBeInstanceOf(AbortInterruption)
      expect(results[1].error).toMatchObject({ cause: 'test abort' })
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
    })

    test('yields timeout interruption results in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => okAfter('second', 100))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const timedExecution = new Execution(() => chainedExecution, { timeout: 50 })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of timedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(1)
      assertError(results[0])
      expect(results[0].error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields cancel interruption results in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBeInstanceOf(CancelInterruption)
        expect(result.error).toMatchObject({ cause: 'test cancel' })
        return secondExecute
      })

      chainedExecution.cancel('test cancel')

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertError(results[0])
      expect(results[0].error).toBeInstanceOf(CancelInterruption)
      expect(results[0].error).toMatchObject({ cause: 'test cancel' })
      assertError(results[1])
      expect(results[1].error).toBeInstanceOf(CancelInterruption)
      expect(results[1].error).toMatchObject({ cause: 'test cancel' })
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
    })

    test('yields dispose interruption results in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertError(result)
        expect(result.error).toBeInstanceOf(DisposeInterruption)
        return secondExecute
      })

      await chainedExecution[Symbol.asyncDispose]()

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertError(results[0])
      expect(results[0].error).toBeInstanceOf(DisposeInterruption)
      assertError(results[1])
      expect(results[1].error).toBeInstanceOf(DisposeInterruption)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
    })

    test('yields results from complex nested chains', async () => {
      const executionOrder: Array<string> = []

      const firstExecute = vi.fn(() => {
        executionOrder.push('first')
        return Promise.resolve(Result.ok('first'))
      })
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => {
        executionOrder.push('second')
        return Promise.resolve(Result.error(new Error('second error')))
      })

      const errorHandler = vi.fn(() => {
        executionOrder.push('error handler')
        return Promise.resolve(Result.ok('recovered'))
      })

      const thirdExecute = vi.fn(() => {
        executionOrder.push('third')
        return Promise.resolve(Result.ok('third'))
      })

      const chainedExecution = firstExecution
        .next((result) => {
          executionOrder.push('chain 1')
          assertOK(result)
          expect(result.value).toBe('first')
          return secondExecute
        })
        .ifError((error) => {
          executionOrder.push('ifError')
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('second error')
          return errorHandler
        })
        .ifOK((value) => {
          executionOrder.push('ifOK')
          expect(value).toBe('recovered')
          return thirdExecute
        })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(4)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertError(results[1])
      expect(results[1].error).toBeInstanceOf(Error)
      expect(results[1].error).toMatchObject({ message: 'second error' })
      assertOK(results[2])
      expect(results[2].value).toBe('recovered')
      assertOK(results[3])
      expect(results[3].value).toBe('third')

      expect(executionOrder).toEqual([
        'first',
        'chain 1',
        'second',
        'ifError',
        'error handler',
        'ifOK',
        'third',
      ])
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(errorHandler).toHaveBeenCalledTimes(1)
      expect(thirdExecute).toHaveBeenCalledTimes(1)
    })

    test('yields results from deeply nested chains', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('step 1')))
      let currentExecution: Execution<unknown, Error> = new Execution(firstExecute)

      for (let i = 2; i <= 5; i++) {
        const nextExecute = vi.fn(() => Promise.resolve(Result.ok(`step ${i}`)))
        currentExecution = currentExecution.next((result) => {
          assertOK(result)
          expect(result.value).toBe(`step ${i - 1}`)
          return nextExecute
        })
      }

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of currentExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(5)
      for (let i = 0; i < 5; i++) {
        expect(results[i]).toEqual(Result.ok(`step ${i + 1}`))
      }
    })

    test('yields results with different value types in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok(42)))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('string value')))
      const thirdExecute = vi.fn(() => Promise.resolve(Result.ok({ id: 123, name: 'test' })))
      const fourthExecute = vi.fn(() => Promise.resolve(Result.ok([1, 2, 3])))

      const chainedExecution = firstExecution
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe(42)
          return secondExecute
        })
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('string value')
          return thirdExecute
        })
        .next((result) => {
          assertOK(result)
          expect(result.value).toEqual({ id: 123, name: 'test' })
          return fourthExecute
        })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(4)
      assertOK(results[0])
      expect(results[0].value).toBe(42)
      assertOK(results[1])
      expect(results[1].value).toBe('string value')
      assertOK(results[2])
      expect(results[2].value).toEqual({ id: 123, name: 'test' })
      assertOK(results[3])
      expect(results[3].value).toEqual([1, 2, 3])
    })

    test('yields results with typed generics in chain', async () => {
      type User = {
        id: number
        name: string
      }

      type UserError = Error & {
        code: 'USER_NOT_FOUND' | 'USER_INVALID'
      }

      const user: User = { id: 1, name: 'John Doe' }
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok(user)))
      const firstExecution = new Execution<User, UserError>(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('processed')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toEqual(user)
        expect(result.value.id).toBe(1)
        expect(result.value.name).toBe('John Doe')
        return secondExecute
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toEqual(user)
      assertOK(results[1])
      expect(results[1].value).toBe('processed')
    })

    test('yields results with custom error types in chain', async () => {
      class CustomError extends Error {
        code: number
        constructor(message: string, code: number) {
          super(message)
          this.name = 'CustomError'
          this.code = code
        }
      }

      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const customError = new CustomError('custom error', 500)
      const secondExecute = vi.fn(() => Promise.resolve(Result.error(customError)))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertError(results[1])
      expect(results[1].error).toBe(customError)
      expect(results[1].error).toMatchObject({ code: 500 })
    })

    test('handles early break in iteration', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const thirdExecute = vi.fn(() => Promise.resolve(Result.ok('third')))
      const chainedExecution = firstExecution
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('first')
          return secondExecute
        })
        .next((result) => {
          assertOK(result)
          expect(result.value).toBe('second')
          return thirdExecute
        })

      const results: Array<Result<unknown, unknown>> = []
      let count = 0
      for await (const result of chainedExecution) {
        results.push(result)
        count++
        if (count === 2) break
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(thirdExecute).not.toHaveBeenCalled()
    })

    test('handles iteration with async operations in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return Result.ok('second')
      })
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('does not yield results from chain with null returns', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return null
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(1)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('yields results from ifError with null returns', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const chainedExecution = firstExecution.ifError((error) => {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('first error')
        return null
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(1)
      assertError(results[0])
      expect(results[0].error).toBeInstanceOf(Error)
      expect(results[0].error).toMatchObject({ message: 'first error' })
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('yields results from ifOK with null returns', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const chainedExecution = firstExecution.ifOK((value) => {
        expect(value).toBe('first')
        return null
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(1)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('yields results from multiple ifError calls', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.error(new Error('first error'))))
      const firstExecution = new Execution(firstExecute)

      const firstErrorHandler = vi.fn(() =>
        Promise.resolve(Result.error(new Error('second error'))),
      )
      const secondErrorHandler = vi.fn(() => Promise.resolve(Result.ok('recovered')))

      const chainedExecution = firstExecution
        .ifError((error) => {
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('first error')
          return firstErrorHandler
        })
        .ifError((error) => {
          expect(error).toBeInstanceOf(Error)
          expect(error.message).toBe('second error')
          return secondErrorHandler
        })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(3)
      assertError(results[0])
      expect(results[0].error).toBeInstanceOf(Error)
      expect(results[0].error).toMatchObject({ message: 'first error' })
      assertError(results[1])
      expect(results[1].error).toBeInstanceOf(Error)
      expect(results[1].error).toMatchObject({ message: 'second error' })
      assertOK(results[2])
      expect(results[2].value).toBe('recovered')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(firstErrorHandler).toHaveBeenCalledTimes(1)
      expect(secondErrorHandler).toHaveBeenCalledTimes(1)
    })

    test('yields results from multiple ifOK calls', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondHandler = vi.fn(() => Promise.resolve(Result.ok('second')))
      const thirdHandler = vi.fn(() => Promise.resolve(Result.ok('third')))

      const chainedExecution = firstExecution
        .ifOK((value) => {
          expect(value).toBe('first')
          return secondHandler
        })
        .ifOK((value) => {
          expect(value).toBe('second')
          return thirdHandler
        })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(3)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      assertOK(results[2])
      expect(results[2].value).toBe('third')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondHandler).toHaveBeenCalledTimes(1)
      expect(thirdHandler).toHaveBeenCalledTimes(1)
    })

    test('yields results from executable objects in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return { execute: secondExecute }
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields a timeout from an executable object in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => okAfter('second', 100))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return { execute: secondExecute, timeout: 50 }
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertError(results[1])
      expect(results[1].error).toBeInstanceOf(TimeoutInterruption)
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields the result of an execution returned in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const secondExecution = new Execution(secondExecute)

      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return () => secondExecution
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields the failure of an execution returned in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondError = new Error('second error')
      const secondExecution = new Execution(() => Promise.resolve(Result.error(secondError)))

      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return () => secondExecution
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertError(results[1])
      expect(results[1].error).toBe(secondError)
      expect(firstExecute).toHaveBeenCalledTimes(1)
    })

    test('yields results from promise returning functions in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return Promise.resolve(secondExecute)
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields results from async functions in chain', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next(async (result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        await new Promise((resolve) => setTimeout(resolve, 10))
        return secondExecute
      })

      const results: Array<Result<unknown, unknown>> = []
      for await (const result of chainedExecution) {
        results.push(result)
      }

      expect(results).toHaveLength(2)
      assertOK(results[0])
      expect(results[0].value).toBe('first')
      assertOK(results[1])
      expect(results[1].value).toBe('second')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })

    test('yields the result of every step, also when two steps return the same object', async () => {
      const failure = Result.error('busy')
      const step = vi.fn(() => failure)
      const execution = new Execution(step)
        .ifError(() => step)
        .ifOK(() => step)
        .ifError(() => step)

      const results: Array<unknown> = []
      for await (const result of execution) {
        results.push(result)
      }
      expect(step).toHaveBeenCalledTimes(3)
      expect(results).toEqual([failure, failure, failure])
    })

    test('yields an interruption that replaces the result of a skipped step', async () => {
      const execution = new Execution(() => Result.ok(1)).next(() => null)
      const results: Array<Result<unknown, unknown>> = []
      for await (const result of execution) {
        results.push(result)
        execution.abort('stop')
      }
      expect(results).toEqual([Result.ok(1), Result.error(expect.any(AbortInterruption))])
    })

    test('yields the same results when iterated again', async () => {
      const firstExecute = vi.fn(() => Promise.resolve(Result.ok('first')))
      const firstExecution = new Execution(firstExecute)

      const secondExecute = vi.fn(() => Promise.resolve(Result.ok('second')))
      const chainedExecution = firstExecution.next((result) => {
        assertOK(result)
        expect(result.value).toBe('first')
        return secondExecute
      })

      const results1: Array<Result<unknown, unknown>> = []
      const results2: Array<Result<unknown, unknown>> = []

      for await (const result of chainedExecution) {
        results1.push(result)
      }

      for await (const result of chainedExecution) {
        results2.push(result)
      }

      expect(results1).toHaveLength(2)
      assertOK(results1[0])
      expect(results1[0].value).toBe('first')
      assertOK(results1[1])
      expect(results1[1].value).toBe('second')

      expect(results2).toHaveLength(2)
      assertOK(results2[0])
      expect(results2[0].value).toBe('first')
      assertOK(results2[1])
      expect(results2[1].value).toBe('second')

      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(secondExecute).toHaveBeenCalledTimes(1)
    })
  })
})
