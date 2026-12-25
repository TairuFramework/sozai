import {
  AbortInterruption,
  type Interruption,
  RetryExhaustedError,
  type RetryPolicy,
  TimeoutInterruption,
} from '@sozai/async'
import { Result } from '@sozai/result'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { type ExecuteFn, Execution, getRetryExhaustion } from '../src/index.js'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
})

afterEach(() => {
  vi.useRealTimers()
})

function hang(): Promise<never> {
  return new Promise(() => {})
}

async function failureOf<E>(execution: Execution<unknown, E>): Promise<E | Interruption> {
  const [result] = await Promise.all([execution.execute(), vi.runAllTimersAsync()])
  if (result.ok) throw new Error('Expected a failure')
  return result.error
}

function retried<E>(execute: ExecuteFn<number, E>, policy: RetryPolicy): Execution<number, E> {
  return new Execution<number, E>({ execute, retry: { policy, retryable: () => true } })
}

test('gives the exhaustion of the attempts when the last one timed out', async () => {
  const error = await failureOf(retried(hang, { maxAttempts: 2, attemptTimeoutMs: 50 }))
  const exhaustion = getRetryExhaustion(error)
  expect(exhaustion).toBeInstanceOf(RetryExhaustedError)
  expect(exhaustion).toMatchObject({ attempts: 2, reason: 'attempts' })
})

test('gives the exhaustion of the total time, with the last failure as its cause', async () => {
  const execute = vi.fn<ExecuteFn<number, 'busy'>>(hang).mockReturnValueOnce(Result.error('busy'))
  const error = await failureOf(retried(execute, { maxAttempts: 3, totalTimeoutMs: 100 }))
  const exhaustion = getRetryExhaustion(error)
  expect(exhaustion).toBeInstanceOf(RetryExhaustedError)
  expect(exhaustion).toMatchObject({ attempts: 2, reason: 'total_timeout', cause: 'busy' })
})

test('gives nothing for a declared failure that ended the attempts', async () => {
  const error = await failureOf(retried(() => Result.error('busy'), { maxAttempts: 2 }))
  expect(error).toBe('busy')
  expect(getRetryExhaustion(error)).toBeUndefined()
})

test('gives nothing for a timeout of the step or of an attempt that is not retried', async () => {
  const step = await failureOf(new Execution({ execute: hang, timeout: 50 }))
  const attempt = await failureOf(
    new Execution({
      execute: hang,
      retry: { policy: { maxAttempts: 2, attemptTimeoutMs: 50 }, retryable: () => false },
    }),
  )
  for (const error of [step, attempt]) {
    expect(error).toBeInstanceOf(TimeoutInterruption)
    expect(getRetryExhaustion(error)).toBeUndefined()
  }
})

test('gives nothing for a RetryExhaustedError that a step declares or throws', async () => {
  const exhausted = new RetryExhaustedError({ attempts: 2, reason: 'attempts' })
  const declared = await failureOf(new Execution(() => Result.error(exhausted)))
  expect(declared).toBe(exhausted)
  expect(getRetryExhaustion(declared)).toBeUndefined()

  const thrown = new Execution(() => {
    throw exhausted
  })
  const caught = await thrown.execute().catch((error: unknown) => error)
  expect(caught).toBe(exhausted)
  expect(getRetryExhaustion(caught)).toBeUndefined()
})

test('reports the retry of a nested execution whose timeout a step returns', async () => {
  const outer = retried(() => retried(hang, { maxAttempts: 2, attemptTimeoutMs: 50 }), {
    maxAttempts: 5,
  })
  expect(getRetryExhaustion(await failureOf(outer))).toMatchObject({
    attempts: 2,
    reason: 'attempts',
  })
})

const exhausted = new RetryExhaustedError({ attempts: 2, reason: 'attempts' })
const timeout = new TimeoutInterruption({ cause: exhausted })

test.each<[string, unknown]>([
  ['another interruption with the same cause', new AbortInterruption({ cause: exhausted })],
  ['another error with the same cause', new Error('x', { cause: exhausted })],
  ['a timeout around the timeout', new TimeoutInterruption({ cause: timeout })],
  ['a wrapped timeout', new Error('x', { cause: timeout })],
  ['a plain object', { name: 'TimeoutInterruption', cause: exhausted }],
  ['null', null],
  ['undefined', undefined],
])('gives nothing for %s', (_name, error) => {
  expect(getRetryExhaustion(error)).toBeUndefined()
})
