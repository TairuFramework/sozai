import { TimeoutInterruption } from '@sozai/async'
import {
  CodedError,
  defineErrors,
  fromErrorObject,
  type RegistryError,
  toErrorObject,
} from '@sozai/error'
import { Result } from '@sozai/result'
import { expect, test, vi } from 'vitest'

import { type ExecuteFn, Execution, retryByCategory } from '../src/index.js'

const HubErrors = defineErrors('HB', {
  QUOTA: 'limited',
  RATE: 'limited',
  DOWN: 'unavailable',
  LOST: 'outcomeUnknown',
})

type SendError = RegistryError<typeof HubErrors, 'QUOTA' | 'RATE' | 'DOWN' | 'LOST'>

function received(error: SendError): SendError {
  const rebuilt = HubErrors.matchAny(
    fromErrorObject(toErrorObject(error)),
    'QUOTA',
    'RATE',
    'DOWN',
    'LOST',
  )
  if (rebuilt === undefined) throw new Error('not a hub error')
  return rebuilt
}

test('an entry can be split by the origin of the error', () => {
  const retryable = retryByCategory<SendError>({
    limited: { local: false, received: { afterMs: 20 } },
    unavailable: { local: true, received: false },
    outcomeUnknown: false,
    attemptTimeout: false,
  })
  expect(retryable(HubErrors.create('DOWN'))).toBe(true)
  expect(retryable(received(HubErrors.create('DOWN')))).toBe(false)
  expect(retryable(HubErrors.create('RATE'))).toBe(false)
  expect(retryable(received(HubErrors.create('RATE')))).toEqual({ afterMs: 20 })
  expect(retryable(HubErrors.create('LOST'))).toBe(false)
})

test('a decision can be a function of the error', () => {
  const limited = vi.fn((error: RegistryError<typeof HubErrors, 'QUOTA' | 'RATE'>) =>
    error.reason === 'RATE' ? { afterMs: 50 } : false,
  )
  const local = vi.fn(() => true)
  const retryable = retryByCategory<SendError>({
    limited,
    unavailable: { local, received: () => ({ afterMs: 5 }) },
    outcomeUnknown: false,
    attemptTimeout: false,
  })
  const rate = HubErrors.create('RATE')
  expect(retryable(rate)).toEqual({ afterMs: 50 })
  expect(limited.mock.calls[0][0]).toBe(rate)
  expect(retryable(HubErrors.create('QUOTA'))).toBe(false)

  const down = HubErrors.create('DOWN')
  expect(retryable(down)).toBe(true)
  expect(local).toHaveBeenCalledWith(down)
  expect(retryable(received(down))).toEqual({ afterMs: 5 })
})

test.each([true, false, { afterMs: 30 }])('a timeout follows attemptTimeout: %j', (decision) => {
  const retryable = retryByCategory<SendError>({
    limited: false,
    unavailable: false,
    outcomeUnknown: false,
    attemptTimeout: decision,
  })
  expect(retryable(new TimeoutInterruption())).toEqual(decision)
})

test('a category without a decision is not retried', () => {
  const retryable = retryByCategory<CodedError<string, 'limited'>>({
    limited: true,
    attemptTimeout: true,
  })
  const conflict = new CodedError({ code: 'HB06', data: { reason: 'STALE' } })
  // @ts-expect-error the category is not declared
  expect(retryable(conflict)).toBe(false)
})

test('an execution retries by category', async () => {
  const lost = HubErrors.create('LOST')
  const execute = vi
    .fn<ExecuteFn<number, SendError>>(() => Result.error(lost))
    .mockReturnValueOnce(Result.error(HubErrors.create('RATE')))
    .mockReturnValueOnce(Result.error(HubErrors.create('DOWN')))
  const result = await new Execution<number, SendError>({
    execute,
    retry: {
      policy: { maxAttempts: 5 },
      retryable: retryByCategory({
        limited: (error) => error.reason === 'RATE',
        unavailable: { local: true, received: false },
        outcomeUnknown: false,
        attemptTimeout: false,
      }),
    },
  })
  expect(result.ok ? undefined : result.error).toBe(lost)
  expect(execute).toHaveBeenCalledTimes(3)
})
