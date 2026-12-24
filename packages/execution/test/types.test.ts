import { type Interruption, type RetryDecision, TimeoutInterruption } from '@sozai/async'
import { type CodedError, defineErrors, type RegistryError } from '@sozai/error'
import type { AsyncResult } from '@sozai/result'
import { Result } from '@sozai/result'
import { expect, test } from 'vitest'

import {
  type CategoryDecisions,
  type ExecuteContext,
  Execution,
  type ExecutionRetry,
  retryByCategory,
} from '../src/index.js'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

function expectType<Expected>() {
  return <Actual>(_value: Actual, same: Equal<Actual, Expected>): void => {
    expect(same).toBe(true)
  }
}

test('an execution is assignable to one with a wider value and more failures', async () => {
  const wider: Execution<unknown, 'gone' | 'late'> = new Execution<number, 'gone'>(() =>
    Result.ok(1),
  )
  expect(await wider).toEqual(Result.ok(1))

  const declared = new Execution<number, 'gone' | 'late'>(() => Result.ok(1))
  // @ts-expect-error a failure is missing
  const narrower: Execution<number, 'gone'> = declared
  expect(narrower).toBe(declared)
})

test('recover removes the failures and the interruptions', async () => {
  const execution = new Execution<number, 'gone'>(() => Result.error('gone'))

  const recovered = await execution.recover(() => Result.ok(undefined))
  expectType<Result<number | undefined, never>>()(recovered, true)
  expect(recovered).toEqual(Result.ok(undefined))

  const value = await execution.recover(() => Result.ok(undefined)).or(undefined)
  expectType<number | undefined>()(value, true)
  expect(value).toBeUndefined()
})

test('the value and the failures are inferred from the steps', async () => {
  const failing = new Execution(() => Result.error('gone'))
  expectType<Execution<never, 'gone'>>()(failing, true)

  const chained = new Execution(() => Result.ok(1)).ifOK(() => () => Result.error('late'))
  expectType<Execution<number, 'late'>>()(chained, true)
  expectType<Result<number, 'late' | Interruption>>()(await chained, true)

  const passed = new Execution(() => Result.ok(1)).next(() => null)
  expectType<Execution<number, never>>()(passed, true)

  const recovered = failing.ifError((error) => {
    expectType<'gone' | Interruption>()(error, true)
    return () => Result.ok('recovered')
  })
  expectType<Execution<string, 'gone'>>()(recovered, true)

  const mapped = new Execution<number, 'gone'>(() => Result.ok(1)).map(String)
  expectType<AsyncResult<string, 'gone' | Interruption>>()(mapped, true)
})

test('a step returns a declared result', async () => {
  // @ts-expect-error a plain value is not a result
  const plain = new Execution<number>(() => 1)
  await expect(plain.execute()).rejects.toThrow(TypeError)

  // @ts-expect-error a failure is not a value
  const hidden = new Execution<unknown, never>(() => Result.error('denied'))
  expect(await hidden).toEqual(Result.error('denied'))

  const error = new Error('x')
  // @ts-expect-error the failure is not declared
  const undeclared = new Execution<number>(() => Result.error(error))
  expect(await undeclared).toEqual(Result.error(error))

  const next = new Execution(() => Result.ok(1)).next<number, 'late'>(
    // @ts-expect-error the failure is not declared
    () => () => Result.error('denied'),
  )
  expect(await next).toEqual(Result.error('denied'))
})

test('or does not hide an interruption', async () => {
  const execution = new Execution<number, 'gone'>(() => Result.ok(1))

  // @ts-expect-error the execution may be interrupted
  expect(await execution.or(3)).toBe(1)

  // @ts-expect-error the execution may be interrupted
  expect(await execution.map(String).or(3)).toBe('1')

  const result = await execution
  // @ts-expect-error the execution may have been interrupted
  expect(result.or(3)).toBe(1)
})

test('an interruption must be handled next to the declared failures', async () => {
  function read(result: Result<number, 'gone' | Interruption>): 'gone' | undefined {
    if (result.ok) return undefined
    // @ts-expect-error the error may be an interruption
    return result.error
  }
  expect(read(await new Execution<number, 'gone'>(() => Result.error('gone')))).toBe('gone')
})

test('the iterator yields unknown results', async () => {
  for await (const result of new Execution<number, 'gone'>(() => Result.ok(1))) {
    expectType<Result<unknown, unknown>>()(result, true)
  }
})

test('instanceof does not hide the types', () => {
  const value: unknown = new Execution<number, 'gone'>(() => Result.ok(1))
  if (!(value instanceof Execution)) throw new Error('not an execution')
  expectType<Execution<unknown, unknown>>()(value, true)
  expect(Execution.name).toBe('Execution')
})

test('an execution can be subclassed with type arguments', async () => {
  class Load<V, E> extends Execution<V, E> {}
  const load = new Load<number, 'gone'>(() => Result.ok(1))
  expect(load).toBeInstanceOf(Execution)
  expectType<Result<number, 'gone' | Interruption>>()(await load, true)
})

type Failure = 'busy' | 'denied'

test('retryable decides about every failure', () => {
  const policy = { maxAttempts: 2 }
  const complete: ExecutionRetry<Failure> = {
    policy,
    retryable: (error) => {
      if (error instanceof TimeoutInterruption) return true
      switch (error) {
        case 'busy':
          return true
        case 'denied':
          return false
      }
    },
  }
  expect(complete.retryable('busy')).toBe(true)

  const incomplete: ExecutionRetry<Failure> = {
    policy,
    // @ts-expect-error a case is missing
    retryable: (error) => {
      if (error instanceof TimeoutInterruption) return true
      switch (error) {
        case 'busy':
          return true
      }
    },
  }
  expect(incomplete.retryable('denied')).toBeUndefined()

  const onlyBusy = (error: 'busy' | TimeoutInterruption) => error === 'busy'
  // @ts-expect-error a failure is not accepted
  const partial: ExecutionRetry<Failure> = { policy, retryable: onlyBusy }
  expect(partial.retryable('denied')).toBe(false)

  const noTimeout = (error: Failure) => error === 'busy'
  // @ts-expect-error a timeout is not accepted
  const untimed: ExecutionRetry<Failure> = { policy, retryable: noTimeout }
  expect(untimed.retryable('busy')).toBe(true)

  // @ts-expect-error retryable is required
  const undecided: ExecutionRetry<Failure> = { policy }
  expect(undecided.policy).toBe(policy)
})

test('the failures are inferred next to a retry', async () => {
  const retried = new Execution({
    execute: () => (Date.now() < 0 ? Result.ok(1) : Result.error('busy')),
    retry: {
      policy: { maxAttempts: 2 },
      retryable: (error) => {
        expectType<'busy' | TimeoutInterruption>()(error, true)
        return error === 'busy'
      },
      onRetry: ({ error }) => {
        expectType<'busy' | TimeoutInterruption>()(error, true)
      },
    },
  })
  expectType<Execution<number, 'busy'>>()(retried, true)
  expect(await retried).toEqual(Result.error('busy'))

  const onlyBusy = (error: 'busy' | TimeoutInterruption) => error === 'busy'
  const context: ExecuteContext<number, Failure> = {
    execute: () => Result.error('denied'),
    // @ts-expect-error a failure is not accepted
    retry: { policy: { maxAttempts: 2 }, retryable: onlyBusy },
  }
  expect(await new Execution(context)).toEqual(Result.error('denied'))
})

test('a step with a retry adds its failures to those of the chain', async () => {
  const policy = { maxAttempts: 2 }
  const first = new Execution<number, 'busy'>(() => Result.ok(1))

  const inferred = first.ifOK(() => ({
    execute: () => Result.error('late'),
    retry: {
      policy,
      retryable: (error) => {
        expectType<'late' | TimeoutInterruption>()(error, true)
        return false
      },
    },
  }))
  expectType<Execution<number, 'busy' | 'late'>>()(inferred, true)
  expect(await inferred).toEqual(Result.error('late'))

  const declared = first.ifOK<never, 'late'>(() => ({
    execute: () => Result.error('late'),
    retry: { policy, retryable: (error: 'late' | TimeoutInterruption) => error !== 'late' },
  }))
  expectType<Execution<number, 'busy' | 'late'>>()(declared, true)
  expect(await declared).toEqual(Result.error('late'))
})

const HubErrors = defineErrors('HB', {
  RATE: 'limited',
  DOWN: 'unavailable',
  LOST: 'outcomeUnknown',
})
type SendError = RegistryError<typeof HubErrors, 'RATE' | 'DOWN' | 'LOST'>

test('retryByCategory needs a decision for every category', () => {
  const retryable = retryByCategory<SendError>({
    limited: (error) => {
      expectType<'RATE'>()(error.reason, true)
      return true
    },
    unavailable: {
      local: (error) => {
        expectType<'DOWN'>()(error.reason, true)
        return true
      },
      received: false,
    },
    outcomeUnknown: false,
    attemptTimeout: false,
  })
  expectType<(error: SendError | TimeoutInterruption) => RetryDecision>()(retryable, true)
  expect(retryable(HubErrors.create('RATE'))).toBe(true)
  expect(retryable(HubErrors.create('DOWN'))).toBe(true)

  retryByCategory<CodedError<'X', 'limited' | 'denied'>>({
    limited: (error) => error.reason === 'X',
    denied: false,
    attemptTimeout: false,
  })

  // @ts-expect-error a category is missing
  retryByCategory<SendError>({ limited: true, unavailable: false, attemptTimeout: false })

  // @ts-expect-error attemptTimeout is missing
  retryByCategory<SendError>({ limited: true, unavailable: false, outcomeUnknown: false })

  retryByCategory<SendError>({
    limited: true,
    // @ts-expect-error unavailable needs a decision for each origin
    unavailable: true,
    outcomeUnknown: false,
    attemptTimeout: false,
  })

  retryByCategory<SendError>({
    limited: true,
    // @ts-expect-error unavailable needs a decision for each origin
    unavailable: () => true,
    outcomeUnknown: false,
    attemptTimeout: false,
  })

  retryByCategory<SendError>({
    limited: true,
    // @ts-expect-error a received error needs a decision
    unavailable: { local: true },
    outcomeUnknown: false,
    attemptTimeout: false,
  })

  retryByCategory<SendError>({
    limited: true,
    unavailable: false,
    outcomeUnknown: false,
    // @ts-expect-error the category does not occur
    denied: false,
    attemptTimeout: false,
  })

  // @ts-expect-error a wide error can have any category
  retryByCategory<CodedError>({ limited: true, attemptTimeout: false })
})

test('retryByCategory covers the failures of the execution', () => {
  const decisions: CategoryDecisions<RegistryError<typeof HubErrors, 'RATE'>> = {
    limited: true,
    attemptTimeout: false,
  }
  const onlyRate = retryByCategory(decisions)
  const context: ExecuteContext<number, SendError> = {
    execute: () => Result.ok(1),
    // @ts-expect-error the other failures are not covered
    retry: { policy: { maxAttempts: 2 }, retryable: onlyRate },
  }
  expect(context.retry?.retryable(HubErrors.create('RATE'))).toBe(true)
})
