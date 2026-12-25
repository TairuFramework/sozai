import {
  AbortInterruption,
  CancelInterruption,
  type Interruption,
  TimeoutInterruption,
} from '@sozai/async'
import { defineErrors, type RegistryError } from '@sozai/error'
import { expect, test } from 'vitest'

import {
  AsyncResult,
  ErrorResult,
  OKResult,
  type Option,
  Result,
  type Synchronous,
} from '../src/index.js'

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

test('instanceof leaves the value and the error unknown', () => {
  function neverCalled(value: unknown, result: Result<number, 'gone'>) {
    if (value instanceof OKResult) {
      expectType<OKResult<unknown>>()(value, true)
      // @ts-expect-error the value is unknown
      const wrong: number = value.value
      return wrong
    }
    if (value instanceof ErrorResult) {
      expectType<ErrorResult<unknown>>()(value, true)
      // @ts-expect-error the error is unknown
      const wrong: string = value.error
      return wrong
    }
    if (value instanceof AsyncResult) {
      expectType<AsyncResult<unknown, unknown>>()(value, true)
      // @ts-expect-error the failure may be an interruption
      value.or(3)
    }
    if (result instanceof OKResult) {
      expectType<OKResult<number>>()(result, true)
    }
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('the classes keep their names and accept type arguments', () => {
  expect([OKResult.name, ErrorResult.name, AsyncResult.name]).toEqual([
    'OKResult',
    'ErrorResult',
    'AsyncResult',
  ])

  class Task<V> extends AsyncResult<V, 'gone' | Interruption> {}
  const task = new Task<number>(Promise.resolve(Result.ok(1)))
  const wider: AsyncResult<unknown, 'gone' | 'late' | Interruption> = task
  expect(wider).toBeInstanceOf(AsyncResult)
})

test('or refuses a type that only one interruption class fits', () => {
  function neverCalled(
    timeout: Result<number, { name: 'TimeoutInterruption' }>,
    abort: Result<number, { name: 'AbortInterruption' }>,
    cancel: Result<number, { name: 'CancelInterruption' }>,
    dispose: Result<number, { name: 'DisposeInterruption' }>,
    subclass: Result<number, TimeoutInterruption | 'gone'>,
    other: Result<number, { name: 'NotFound' }>,
  ) {
    // @ts-expect-error a TimeoutInterruption fits
    timeout.or(3)
    // @ts-expect-error an AbortInterruption fits
    abort.or(3)
    // @ts-expect-error a CancelInterruption fits
    cancel.or(3)
    // @ts-expect-error a DisposeInterruption fits
    dispose.or(3)
    // @ts-expect-error a TimeoutInterruption is declared
    subclass.or(3)
    return other.or(3)
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('toOption needs failures that cannot hold an interruption', () => {
  expectType<Option<number>>()(numberOr('gone').toOption(), true)
  expectType<Option<number>>()(numberOr(StoreErrors.create('GONE')).toOption(), true)
  expectType<Option<number>>()(Result.ok(1).toOption(), true)
  expectType<Option<never>>()(Result.error('gone').toOption(), true)

  function neverCalled<E>(
    error: Result<number, Error>,
    unknown: Result<number, unknown>,
    interruption: Result<number, Interruption | 'gone'>,
    timeout: Result<number, TimeoutInterruption>,
    parameter: Result<number, E>,
  ) {
    // @ts-expect-error an Error may be an interruption
    error.toOption()
    // @ts-expect-error unknown may be an interruption
    unknown.toOption()
    // @ts-expect-error an interruption is declared
    interruption.toOption()
    // @ts-expect-error a TimeoutInterruption is declared
    timeout.toOption()
    // @ts-expect-error a type parameter may be an interruption
    parameter.toOption()
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('attempt refuses a match that may return a promise', () => {
  function neverCalled(
    maybeAsync: (cause: unknown) => 'bad' | Promise<'bad'> | undefined,
    promiseLike: (cause: unknown) => PromiseLike<'bad'>,
  ) {
    const fn = () => 1
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt(fn, async (cause) => (cause instanceof SyntaxError ? 'bad' : undefined))
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt(fn, async (cause) => (cause instanceof SyntaxError ? 'bad' : undefined))
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt(fn, async () => {})
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt(fn, async () => {})
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt(fn, maybeAsync)
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt(fn, maybeAsync)
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt(fn, promiseLike)
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt(fn, promiseLike)
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt(fn, () => AsyncResult.ok(1))
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt(fn, () => AsyncResult.ok(1))
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('attempt refuses an async match behind explicit type arguments', () => {
  function neverCalled() {
    const fn = () => 1
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt<number, unknown>(fn, async () => 'bad')
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt<number, unknown>(fn, async () => 'bad')
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt<number, object>(fn, async () => 'bad')
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt<number, object>(fn, async () => 'bad')
    // @ts-expect-error an unexpected error would be hidden
    Result.attempt<number, Promise<string>>(fn, async () => 'bad')
    // @ts-expect-error an unexpected error would be hidden
    AsyncResult.attempt<number, Promise<string>>(fn, async () => 'bad')

    const match = (cause: unknown) => StoreErrors.match(cause, 'GONE', 'STALE')
    expectType<Result<number, StoreError>>()(Result.attempt<number, StoreError>(fn, match), true)
    expectType<AsyncResult<number, StoreError>>()(
      AsyncResult.attempt<number, StoreError>(fn, match),
      true,
    )
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('attempt infers the failure of an ordinary match', () => {
  function neverCalled(
    never: (cause: unknown) => never,
    any: (cause: unknown) => ReturnType<typeof JSON.parse>,
    unknown: (cause: unknown) => unknown,
  ) {
    const fn = () => 1
    const coded = (cause: unknown) => StoreErrors.match(cause, 'GONE')
    type Gone = RegistryError<typeof StoreErrors, 'GONE'>
    expectType<Result<number, Gone>>()(Result.attempt(fn, coded), true)
    expectType<AsyncResult<number, Gone>>()(AsyncResult.attempt(fn, coded), true)

    const sync = Result.attempt(fn, (cause) => {
      if (cause instanceof TypeError) return 'type'
      if (cause instanceof RangeError) return 'range'
    })
    expectType<Result<number, 'type' | 'range'>>()(sync, true)
    const async = AsyncResult.attempt(fn, (cause) => {
      if (cause instanceof TypeError) return 'type'
      if (cause instanceof RangeError) return 'range'
    })
    expectType<AsyncResult<number, 'type' | 'range'>>()(async, true)

    expectType<Result<number, never>>()(Result.attempt(fn, never), true)
    expectType<AsyncResult<number, never>>()(AsyncResult.attempt(fn, never), true)
    expectType<Result<number, ReturnType<typeof any>>>()(Result.attempt(fn, any), true)
    expectType<AsyncResult<number, ReturnType<typeof any>>>()(AsyncResult.attempt(fn, any), true)
    expectType<Result<number, unknown>>()(Result.attempt(fn, unknown), true)
    expectType<AsyncResult<number, unknown>>()(AsyncResult.attempt(fn, unknown), true)

    const wrapped = Result.attempt(fn, (cause) => ({ cause }))
    expectType<Result<number, { readonly cause: unknown }>>()(wrapped, true)
    const wrappedAsync = AsyncResult.attempt(fn, (cause) => ({ cause }))
    expectType<AsyncResult<number, { readonly cause: unknown }>>()(wrappedAsync, true)
  }
  expect(neverCalled).toBeTypeOf('function')
})

test('a match that never matches declares no failure', () => {
  const none = () => undefined
  expectType<Result<number, never>>()(
    Result.attempt(() => 1, none),
    true,
  )
  expectType<AsyncResult<number, never>>()(
    AsyncResult.attempt(() => 1, none),
    true,
  )
})

test('match may take its failures from the expected type', () => {
  function attemptAll<const E>(match: (cause: unknown) => Synchronous<E> | undefined) {
    const sync: Result<number, E> = Result.attempt(() => 1, match)
    const async: AsyncResult<number, E> = AsyncResult.attempt(() => 1, match)
    return { sync, async }
  }
  const attempted = attemptAll((cause) => (cause ? 'gone' : undefined))
  expectType<Result<number, 'gone'>>()(attempted.sync, true)
  expectType<AsyncResult<number, 'gone'>>()(attempted.async, true)
  expect(attempted.sync).toEqual(Result.ok(1))
  // @ts-expect-error an unexpected error would be hidden
  attemptAll(async () => 'gone')

  function attemptAny<E>(match: (cause: unknown) => E | undefined) {
    // @ts-expect-error a type parameter may be a promise
    Result.attempt(() => 1, match)
    // @ts-expect-error a type parameter may be a promise
    AsyncResult.attempt(() => 1, match)
  }
  expect(attemptAny).toBeTypeOf('function')

  const sync: Result<number, { reason: 'gone' }> = Result.attempt(
    () => 1,
    (cause) => (cause ? { reason: 'gone' } : undefined),
  )
  const async: AsyncResult<number, { reason: 'gone' }> = AsyncResult.attempt(
    () => 1,
    (cause) => (cause ? { reason: 'gone' } : undefined),
  )
  expect(sync.ok).toBe(true)
  expect(async).toBeInstanceOf(AsyncResult)
})

test('or refuses a subclass of an interruption with members of its own', () => {
  class SlowInterruption extends TimeoutInterruption {
    waitedMs = 5
  }
  const slow = numberOr(new SlowInterruption())
  // @ts-expect-error a subclass of TimeoutInterruption is declared
  expect(slow.or(3)).toBe(3)
  // @ts-expect-error a subclass of TimeoutInterruption is declared
  expect(slow.toOption().orNull).toBeNull()
})

test('then without a callback keeps the failures', async () => {
  const busy: AsyncResult<number, 'busy'> = AsyncResult.error('busy')
  expectType<Promise<Result<number, 'busy'>>>()(busy.then(), true)
  expectType<Promise<Result<number, 'busy'>>>()(busy.then(null), true)
  expectType<Promise<Result<number, 'busy'>>>()(busy.then(undefined, null), true)

  // @ts-expect-error busy is declared
  const promise: Promise<Result<number, never>> = busy.then()
  // @ts-expect-error busy is declared
  const fromNull: Promise<Result<number, never>> = busy.then(null)
  // @ts-expect-error busy is declared
  const fromUndefined: Promise<Result<number, never>> = busy.then(undefined, () => Result.ok(1))
  // @ts-expect-error busy is declared
  const awaited: Result<number, never> = await busy.then()
  expect(await Promise.all([promise, fromNull, fromUndefined])).toEqual([awaited, awaited, awaited])

  type Hidden = Result<number, never>
  // @ts-expect-error busy is declared
  const explicit: Promise<Hidden> = busy.then<Hidden>()
  // @ts-expect-error busy is declared
  const explicitNull: Promise<Hidden> = busy.then<Hidden>(null)
  // @ts-expect-error busy is declared
  const explicitUndefined: Promise<Hidden> = busy.then<Hidden>(undefined)
  // @ts-expect-error two type arguments need a callback
  const explicitBoth: Promise<Hidden> = busy.then<Hidden, never>()
  expect(await Promise.all([explicit, explicitNull, explicitUndefined, explicitBoth])).toHaveLength(
    4,
  )
})

test('then with a callback gives what the callbacks return', async () => {
  const busy: AsyncResult<number, 'busy'> = AsyncResult.error('busy')
  expectType<Promise<boolean>>()(
    busy.then((result) => {
      expectType<Result<number, 'busy'>>()(result, true)
      return result.ok
    }),
    true,
  )
  expectType<Promise<number | string>>()(
    busy.then(
      async () => 1,
      () => 'thrown',
    ),
    true,
  )
  expectType<Promise<Result<number, 'busy'> | string>>()(
    busy.then(undefined, () => 'thrown'),
    true,
  )
  expect(await busy.then(null, () => 'thrown')).toEqual(Result.error('busy'))

  const literal: Promise<'a' | 'b'> = busy.then(() => 'a')
  const field: Promise<{ status: 'a' | 'b' }> = busy.then(() => ({ status: 'a' }))
  const tuple: Promise<[number, string]> = busy.then((result) => [result.ok ? 1 : 2, 'x'])
  expect(await Promise.all([literal, field, tuple])).toEqual(['a', { status: 'a' }, [2, 'x']])
})

test('an async result can be used like a promise of its result', async () => {
  type Expected = Result<number, 'busy'>
  const busy: AsyncResult<number, 'busy'> = AsyncResult.error('busy')
  const text = AsyncResult.ok('x')

  expectType<Expected>()(await busy, true)
  expectType<Awaited<typeof busy>>()(await busy, true)
  expectType<[Expected, Result<string, never>]>()(await Promise.all([busy, text]), true)
  expectType<Array<Expected>>()(await Promise.all([busy].map((result) => result)), true)
  expectType<Expected>()(await Promise.race([busy]), true)
  expectType<Expected>()(await Promise.resolve(busy), true)

  const like: PromiseLike<Expected> = busy
  const returned = async () => busy
  const declared = async (): Promise<Expected> => busy
  expectType<Promise<Expected>>()(returned(), true)
  // @ts-expect-error busy is declared
  const hidden: PromiseLike<Result<number, never>> = busy
  // @ts-expect-error busy is declared
  const hiddenReturn = async (): Promise<Result<number, never>> => busy
  expect(await Promise.all([like, returned(), declared(), hidden, hiddenReturn()])).toEqual(
    Array.from({ length: 5 }, () => Result.error('busy')),
  )
})

test('a promise in a generic callback is awaited in the type', async () => {
  function replace<E>(error: E) {
    return AsyncResult.error('busy').mapError(() => error)
  }
  const replaced = replace(Promise.resolve(new CancelInterruption()))
  expectType<AsyncResult<never, CancelInterruption>>()(replaced, true)
  // @ts-expect-error the awaited failure is an interruption
  expect(await replaced.or(3)).toBe(3)

  function put<V>(value: V) {
    return AsyncResult.ok('x').map(() => value)
  }
  expectType<AsyncResult<number, never>>()(put(Promise.resolve(1)), true)
  expect(await put(Promise.resolve(1))).toEqual(Result.ok(1))

  function load<V>(value: V) {
    return AsyncResult.attempt(
      () => value,
      () => undefined,
    )
  }
  expectType<AsyncResult<number, never>>()(load(Promise.resolve(1)), true)
  expect(await load(Promise.resolve(1))).toEqual(Result.ok(1))
})

test('Result.attempt refuses an async function behind explicit type arguments', () => {
  function neverCalled(typed: () => void, opaque: () => unknown) {
    const none = () => undefined
    // @ts-expect-error a rejection would be missed
    Result.attempt<unknown, never>(async () => 1, none)
    // @ts-expect-error a rejection would be missed
    Result.attempt<void, never>(async () => {}, none)
    expectType<Result<void, never>>()(Result.attempt(typed, none), true)
    expectType<Result<void, never>>()(Result.attempt<void, never>(typed, none), true)
    expectType<Result<void, never>>()(
      Result.attempt<void, never>(() => {}, none),
      true,
    )
    expectType<Result<unknown, never>>()(Result.attempt(opaque, none), true)
    expectType<Result<unknown, never>>()(
      Result.attempt<unknown, never>(() => new Map(), none),
      true,
    )
    expectType<Result<number, 'x'>>()(
      Result.attempt<number, 'x'>(
        () => 1,
        () => 'x',
      ),
      true,
    )
  }
  expect(neverCalled).toBeTypeOf('function')
})
