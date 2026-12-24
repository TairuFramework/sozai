import { AbortInterruption, type Interruption } from '@sozai/async'
import { defineErrors, type RegistryError } from '@sozai/error'
import { expect, test } from 'vitest'

import { AsyncResult, type ErrorResult, type OKResult, Result } from '../src/index.js'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

function expectType<Expected>() {
  return <Actual>(_value: Actual, same: Equal<Actual, Expected>): void => {
    expect(same).toBe(true)
  }
}

const StoreErrors = defineErrors('ST', { STALE: 'conflict', GONE: 'notFound' })
const OtherErrors = defineErrors('OT', { STALE: 'conflict' })

function numberOr<const E>(error: E): Result<number, E> {
  return Result.error(error)
}

type Stale = RegistryError<typeof StoreErrors, 'STALE'>
type StoreError = RegistryError<typeof StoreErrors, 'STALE' | 'GONE'>

// @ts-expect-error the failures must be named
export type WithoutFailures = Result<number>

// @ts-expect-error the failures must be named
export type AsyncWithoutFailures = AsyncResult<number>

test('value and error need a check', () => {
  function read(result: Result<number, 'gone'>): number | string {
    // @ts-expect-error the result may be a failure
    result.value
    // @ts-expect-error the result may be a success
    result.error
    return result.ok ? result.value : result.error
  }
  expect(read(Result.ok(1))).toBe(1)
  expect(read(Result.error('gone'))).toBe('gone')

  function readOther(result: Result<number, 'gone'>): void {
    if (result.ok) {
      // @ts-expect-error a success has no error
      result.error
    } else {
      // @ts-expect-error a failure has no value
      result.value
    }
  }
  expect(readOther).toBeTypeOf('function')
})

test('a failure passes through a function with another value type', () => {
  function load(id: number): Result<number, 'gone'> {
    return id === 0 ? Result.error('gone') : Result.ok(id)
  }
  function describe(id: number): Result<string, 'gone' | 'blank'> {
    const loaded = load(id)
    if (!loaded.ok) return loaded
    return loaded.value === 1 ? Result.error('blank') : Result.ok(`#${loaded.value}`)
  }
  expect(describe(0)).toEqual(Result.error('gone'))
  expect(describe(1)).toEqual(Result.error('blank'))
  expect(describe(2)).toEqual(Result.ok('#2'))
})

test('a result with a literal reason is assignable to a plain union', () => {
  const result: Result<number, 'gone'> = Result.ok(1)
  const plain: { ok: true; value: number } | { ok: false; error: 'gone' } = result
  expect({ ...plain }).toEqual({ ok: true, value: 1 })
})

test('a failure must be declared', () => {
  expectType<ErrorResult<'gone'>>()(Result.error('gone'), true)

  // @ts-expect-error another literal
  const literal: Result<number, 'a'> = Result.error('b')
  expect(literal.ok).toBe(false)

  const stale: Result<number, Stale> = Result.error(StoreErrors.create('STALE'))
  expect(stale.ok).toBe(false)

  // @ts-expect-error the same reason in another registry
  const coded: Result<number, Stale> = Result.error(OtherErrors.create('STALE'))
  expect(coded.ok).toBe(false)

  const declared: AsyncResult<number, 'denied'> = AsyncResult.ok(1).andThen(() =>
    Result.error('denied'),
  )
  // @ts-expect-error andThen adds a failure
  const undeclared: AsyncResult<number, never> = AsyncResult.ok(1).andThen(() =>
    Result.error('denied'),
  )
  expect([declared, undeclared]).toHaveLength(2)

  // @ts-expect-error andThen adds a failure
  const undeclaredSync: Result<number, never> = Result.ok(1).andThen(() => Result.error('denied'))
  expect(undeclaredSync.ok).toBe(false)
})

test('explicit type arguments cannot hide a failure', () => {
  function neverCalled(interrupted: Result<number, Interruption>) {
    // @ts-expect-error denied is not declared
    Result.ok(1).andThen<unknown>(() => Result.error('denied'))
    // @ts-expect-error denied is not declared
    AsyncResult.ok(1).andThen<unknown>(() => Result.error('denied'))
    // @ts-expect-error the result may hold an interruption
    interrupted.or<number, never, number>(3)
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('map keeps a returned result as the value', () => {
  expectType<Result<ErrorResult<'x'>, never>>()(
    Result.ok(1).map(() => Result.error('x')),
    true,
  )
  expectType<AsyncResult<ErrorResult<'x'>, never>>()(
    AsyncResult.ok(1).map(async () => Result.error('x')),
    true,
  )
})

test('methods on one side of the union do not invent the other side', () => {
  expectType<Result<string, never>>()(Result.ok(1).map(String), true)
  expectType<Result<never, string>>()(
    Result.error('gone').mapError((error): string => error),
    true,
  )
  expectType<number>()(Result.ok(1).or(null) ?? 0, true)
  expectType<null>()(Result.error('gone').or(null), true)
  expectType<Result<never, 'denied'>>()(
    Result.ok(1).andThen(() => Result.error('denied')),
    true,
  )
  expectType<AsyncResult<never, 'denied'>>()(
    AsyncResult.ok(1).andThen(() => Result.error('denied')),
    true,
  )
})

test('literal failures of callbacks are kept', () => {
  const failed = numberOr(new Error('x'))
  expectType<Result<number, 'late'>>()(
    failed.mapError(() => 'late'),
    true,
  )
  const attempted = Result.attempt(
    () => 1,
    (cause) => (cause instanceof TypeError ? 'type' : undefined),
  )
  expectType<Result<number, 'type'>>()(attempted, true)
  const attemptedAsync = AsyncResult.attempt(
    async () => 1,
    (cause) => (cause instanceof TypeError ? 'type' : undefined),
  )
  expectType<AsyncResult<number, 'type'>>()(attemptedAsync, true)
})

test('attempt takes its failures from match', () => {
  const loaded = AsyncResult.attempt(
    () => 1,
    (cause) => StoreErrors.match(cause, 'GONE', 'STALE'),
  )
  expectType<AsyncResult<number, StoreError>>()(loaded, true)
})

test('a callback may return several coded errors', () => {
  function save(result: Result<number, 'gone'>): Result<number, 'gone' | StoreError> {
    return result.andThen((value): Result<number, StoreError> => {
      if (value === 0) return Result.error(StoreErrors.create('STALE'))
      if (value === 1) return Result.error(StoreErrors.create('GONE'))
      return Result.ok(value)
    })
  }
  expect(save(Result.ok(2))).toEqual(Result.ok(2))
})

test('results widen and do not narrow', () => {
  function neverCalled(
    result: Result<number, 'gone'>,
    wideResult: Result<unknown, 'gone' | 'late'>,
    async: AsyncResult<number, 'gone'>,
    wideAsync: AsyncResult<number, 'gone' | 'late'>,
    unknownAsync: AsyncResult<unknown, 'gone'>,
  ) {
    const wider: Result<unknown, 'gone' | 'late'> = result
    const widerAsync: AsyncResult<unknown, 'gone' | 'late'> = async
    const interruptible: AsyncResult<number, 'gone' | Interruption> = async
    // @ts-expect-error late is not declared
    const narrower: Result<unknown, 'gone'> = wideResult
    // @ts-expect-error late is not declared
    const narrowerAsync: AsyncResult<number, 'gone'> = wideAsync
    // @ts-expect-error the value is not a number
    const numberAsync: AsyncResult<number, 'gone'> = unknownAsync
    return [wider, widerAsync, interruptible, narrower, narrowerAsync, numberAsync]
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('or needs failures that cannot hold an interruption', async () => {
  const literal = numberOr('gone')
  expectType<number>()(literal.or(3), true)
  const coded: Result<number, StoreError> = numberOr(StoreErrors.create('GONE'))
  expectType<number>()(coded.or(3), true)
  expectType<number | null>()(coded.or(null), true)
  const asyncCoded: AsyncResult<number, StoreError> = AsyncResult.error(StoreErrors.create('GONE'))
  expectType<number>()(await asyncCoded.or(3), true)

  function neverCalled<E>(
    error: Result<number, Error>,
    unknown: Result<number, unknown>,
    interruption: Result<number, Interruption | 'gone'>,
    parameter: Result<number, E>,
  ) {
    // @ts-expect-error an Error may be an interruption
    error.or(3)
    // @ts-expect-error unknown may be an interruption
    unknown.or(3)
    // @ts-expect-error an interruption is declared
    interruption.or(3)
    // @ts-expect-error a type parameter may be an interruption
    parameter.or(3)
  }
  expect(neverCalled).toBeTypeOf('function')

  async function neverCalledAsync<E>(
    error: AsyncResult<number, Error>,
    unknown: AsyncResult<number, unknown>,
    interruption: AsyncResult<number, Interruption | 'gone'>,
    parameter: AsyncResult<number, E>,
  ) {
    // @ts-expect-error an Error may be an interruption
    error.or(3)
    // @ts-expect-error unknown may be an interruption
    unknown.or(3)
    // @ts-expect-error an interruption is declared
    interruption.or(3)
    // @ts-expect-error an interruption is still declared after map
    interruption.map(String).or(3)
    const awaited = await interruption
    // @ts-expect-error an interruption is still declared after awaiting
    awaited.or(3)
    // @ts-expect-error a type parameter may be an interruption
    parameter.or(3)
  }
  expect(neverCalledAsync).toBeTypeOf('function')
})

test('recover removes the failures', async () => {
  const interrupted: AsyncResult<number, Interruption | 'gone'> = AsyncResult.error(
    new AbortInterruption(),
  )
  const recovered = interrupted.recover(() => Result.ok(undefined))
  expectType<AsyncResult<number | undefined, never>>()(recovered, true)
  expectType<Result<number | undefined, never>>()(await recovered, true)
  expectType<number | undefined>()(await recovered.or(undefined), true)

  const failed = numberOr('gone')
  const recoveredSync = failed.recover(() => Result.ok(undefined))
  expectType<Result<number | undefined, never>>()(recoveredSync, true)
})

test('orThrow needs failures that are errors', () => {
  function neverCalled(
    literal: Result<number, 'gone'>,
    literalAsync: AsyncResult<number, 'gone'>,
    coded: Result<number, StoreError>,
    codedAsync: AsyncResult<number, StoreError>,
  ) {
    // @ts-expect-error a literal cannot be thrown
    literal.orThrow()
    // @ts-expect-error a literal cannot be thrown
    literalAsync.orThrow()
    const value: number = coded.orThrow()
    const promise: Promise<number> = codedAsync.orThrow()
    return { value, promise }
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('Result.attempt refuses a function that returns a promise', () => {
  function neverCalled(maybeAsync: () => number | Promise<number>) {
    Result.attempt(
      // @ts-expect-error a rejection would be missed
      async () => 1,
      () => undefined,
    )
    // @ts-expect-error a rejection would be missed
    Result.attempt(maybeAsync, () => undefined)
    Result.attempt(
      // @ts-expect-error a rejection would be missed
      () => AsyncResult.ok(1),
      () => undefined,
    )
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('Result.is does not claim the types of the result', () => {
  const value: unknown = Result.ok(1)
  if (!Result.is(value)) throw new Error('Expected a result')
  expectType<OKResult<unknown> | ErrorResult<unknown>>()(value, true)
})
