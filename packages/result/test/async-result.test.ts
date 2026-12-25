import { lazy } from '@sozai/async'
import { describe, expect, test } from 'vitest'

import { AsyncResult } from '../src/async-result.js'
import { Result } from '../src/result.js'

class CustomError extends Error {
  code: number
  constructor(message: string, code: number) {
    super(message)
    this.name = 'CustomError'
    this.code = code
  }
}

function failureOf<E>(result: Result<unknown, E>): E {
  if (result.ok) throw new Error('Expected a failure')
  return result.error
}

function okOf<V>(value: V): AsyncResult<V, 'gone'> {
  return AsyncResult.ok(value)
}

function goneOf<V>(): AsyncResult<V, 'gone'> {
  return AsyncResult.error('gone')
}

async function rejectionOf(promise: PromiseLike<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('Expected a rejection')
}

describe('AsyncResult', () => {
  describe('static methods', () => {
    describe('AsyncResult.ok', () => {
      test.each([
        ['a value', 'test'],
        ['null value', null],
        ['undefined value', undefined],
        ['complex object', { id: 1, name: 'test' }],
        ['number', 42],
        ['boolean', true],
        ['an Error', new Error('carried')],
      ])('creates an AsyncResult with %s', async (_name, value) => {
        const result = await AsyncResult.ok(value)
        expect(result.ok).toBe(true)
        expect(result.orThrow()).toBe(value)
      })
    })

    describe('AsyncResult.error', () => {
      test.each([
        ['an error', new Error('test error')],
        ['custom error type', new CustomError('custom error', 404)],
        ['TypeError', new TypeError('type error')],
        ['a literal reason', 'gone'],
        ['null', null],
        ['undefined', undefined],
      ])('creates an AsyncResult with %s', async (_name, error) => {
        const result = await AsyncResult.error(error)
        expect(result.ok).toBe(false)
        expect(failureOf(result)).toBe(error)
      })
    })

    describe('AsyncResult.attempt', () => {
      const thrown = new CustomError('boom', 500)
      const failures: Array<[string, () => Promise<number>]> = [
        ['a rejection', () => Promise.reject(thrown)],
        [
          'an async function that throws before its first await',
          async () => {
            throw thrown
          },
        ],
        [
          'a function that throws',
          () => {
            throw thrown
          },
        ],
      ]

      test('returns the value of a sync or async function', async () => {
        const match = () => 'failed'
        expect(await AsyncResult.attempt(() => 1, match)).toEqual(Result.ok(1))
        expect(await AsyncResult.attempt(async () => 1, match)).toEqual(Result.ok(1))
      })

      test.each(failures)('returns the matched error of %s', async (_name, fn) => {
        const result = await AsyncResult.attempt(fn, (cause) => {
          return cause instanceof CustomError ? cause : undefined
        })
        expect(failureOf(result)).toBe(thrown)
      })

      test.each(failures)('rejects with the identical object for %s', async (_name, fn) => {
        const attempted = AsyncResult.attempt(fn, () => undefined)
        expect(await rejectionOf(attempted)).toBe(thrown)
      })

      test.each([
        ['resolves', async () => 'bad'],
        ['rejects', () => Promise.reject(new Error('match failed'))],
      ])('rejects with a TypeError when match returns a promise that %s', async (_name, match) => {
        const cause = new RangeError('unexpected')
        const attempted = AsyncResult.attempt(
          () => Promise.reject(cause),
          // @ts-expect-error match must be synchronous
          match,
        )
        const error = await rejectionOf(attempted)
        expect(error).toBeInstanceOf(TypeError)
        expect(error).toMatchObject({ message: 'Expected match to be synchronous', cause })
      })
    })
  })

  describe('instance methods', () => {
    describe('or', () => {
      test('returns value for AsyncResult.ok', async () => {
        expect(await okOf('test').or('default')).toBe('test')
        expect(await okOf('test').or(null)).toBe('test')
      })

      test('returns default value for AsyncResult.error', async () => {
        expect(await goneOf<string>().or('default')).toBe('default')
        expect(await goneOf<string>().or(null)).toBe(null)
      })

      test('handles complex default values', async () => {
        const defaultObj = { id: 1, name: 'default' }
        expect(await AsyncResult.error('gone').or(defaultObj)).toBe(defaultObj)
      })
    })

    describe('orThrow', () => {
      test('returns value for AsyncResult.ok', async () => {
        expect(await AsyncResult.ok('test').orThrow()).toBe('test')
      })

      test('throws error for AsyncResult.error', async () => {
        const error = new Error('test error')
        expect(await rejectionOf(AsyncResult.error(error).orThrow())).toBe(error)
      })
    })

    describe('map', () => {
      test('applies function to value for AsyncResult.ok', async () => {
        expect(await okOf('test').map((value) => value.toUpperCase())).toEqual(Result.ok('TEST'))
      })

      test('returns the same result for AsyncResult.error', async () => {
        const failed = goneOf<string>()
        expect(await failed.map((value) => value.toUpperCase())).toBe(await failed)
      })

      test('handles function returning Promise', async () => {
        const mapped = okOf('123').map((str) => Promise.resolve(Number.parseInt(str, 10)))
        expect(await mapped).toEqual(Result.ok(123))
      })

      test('keeps a returned Result or AsyncResult as the value', async () => {
        const failure = Result.error('x')
        const sync = await AsyncResult.ok(1).map(() => failure)
        expect(sync.ok).toBe(true)
        expect(sync.orThrow()).toBe(failure)

        const async = await AsyncResult.ok(1).map(() => AsyncResult.error('x'))
        expect(async.ok).toBe(true)
        expect(async.orThrow()).toEqual(failure)
      })

      test('keeps a returned Error as the value', async () => {
        const value = new Error('carried')
        expect(
          await AsyncResult.ok(1)
            .map(() => value)
            .orThrow(),
        ).toBe(value)
      })

      test('handles complex transformation', async () => {
        const mapped = AsyncResult.ok({ id: 1, name: 'test' }).map((obj) => ({
          ...obj,
          name: obj.name.toUpperCase(),
        }))
        expect(await mapped).toEqual(Result.ok({ id: 1, name: 'TEST' }))
      })
    })

    describe('andThen', () => {
      test('continues with a Result, a promise of one or an AsyncResult', async () => {
        const asyncResult = okOf('test')
        expect(await asyncResult.andThen((value) => Result.ok(value.length))).toEqual(Result.ok(4))
        expect(await asyncResult.andThen(async (value) => Result.ok(value.length))).toEqual(
          Result.ok(4),
        )
        expect(await asyncResult.andThen((value) => AsyncResult.ok(value.length))).toEqual(
          Result.ok(4),
        )
      })

      test('continues with a failure', async () => {
        const failure = Result.error('denied')
        expect(await okOf('test').andThen(() => failure)).toBe(failure)
        expect(await okOf('test').andThen(() => AsyncResult.error('denied'))).toEqual(failure)
      })

      test('returns the same result for AsyncResult.error', async () => {
        const failed = goneOf<string>()
        expect(await failed.andThen((value) => Result.ok(value.length))).toBe(await failed)
      })
    })

    describe('mapError', () => {
      test('replaces the error', async () => {
        const replacement = new TypeError('replaced')
        const mapped = await AsyncResult.error(new Error('first')).mapError(() => replacement)
        expect(failureOf(mapped)).toBe(replacement)
      })

      test('handles function returning Promise', async () => {
        const mapped = goneOf<string>().mapError(async (error) => `was ${error}`)
        expect(await mapped).toEqual(Result.error('was gone'))
      })

      test('returns the same result for AsyncResult.ok', async () => {
        const succeeded = okOf('test')
        expect(await succeeded.mapError(() => 'other')).toBe(await succeeded)
      })
    })

    describe('recover', () => {
      test('recovers with a Result, a promise of one or an AsyncResult', async () => {
        const failed = goneOf<string>()
        const recovered = Result.ok('recovered value')
        expect(await failed.recover(() => Result.ok('recovered value'))).toEqual(recovered)
        expect(await failed.recover(async () => Result.ok('recovered value'))).toEqual(recovered)
        expect(await failed.recover(() => AsyncResult.ok('recovered value'))).toEqual(recovered)
      })

      test('replaces a failure with another one', async () => {
        const failed = goneOf<string>()
        expect(await failed.recover(() => Result.error('denied'))).toEqual(Result.error('denied'))
        expect(await failed.recover(() => AsyncResult.error('denied'))).toEqual(
          Result.error('denied'),
        )
      })

      test('uses error information in recovery', async () => {
        const recovered = AsyncResult.error(new CustomError('custom error', 404)).recover((error) =>
          AsyncResult.ok(`error ${error.code}: ${error.message}`),
        )
        expect(await recovered).toEqual(Result.ok('error 404: custom error'))
      })

      test('recovers from null and undefined errors', async () => {
        expect(await AsyncResult.error(null).recover((e) => Result.ok([e]))).toEqual(
          Result.ok([null]),
        )
        expect(await AsyncResult.error(undefined).recover((e) => Result.ok([e]))).toEqual(
          Result.ok([undefined]),
        )
      })

      test('returns the same result for AsyncResult.ok', async () => {
        const succeeded = okOf('test')
        expect(await succeeded.recover(() => Result.ok('fallback'))).toBe(await succeeded)
      })
    })

    describe('a throw in a callback rejects with it unchanged', () => {
      const thrown = { reason: 'not an error' }
      const fail = (): never => {
        throw thrown
      }

      test.each([
        ['map', () => okOf(1).map(fail)],
        ['andThen', () => okOf(1).andThen(fail)],
        ['mapError', () => goneOf<number>().mapError(fail)],
        ['recover', () => goneOf<number>().recover(fail)],
      ])('%s', async (_name, run) => {
        expect(await rejectionOf(run())).toBe(thrown)
      })

      test('and skips the callbacks after it', async () => {
        let called = false
        const chained = okOf(1)
          .map(fail)
          .recover(() => {
            called = true
            return Result.ok(2)
          })
        expect(await rejectionOf(chained)).toBe(thrown)
        expect(called).toBe(false)
      })
    })
  })

  describe('edge cases and integration', () => {
    test('chaining map operations', async () => {
      const mapped = okOf('hello world')
        .map((str) => str.split(' '))
        .map((words) => words.join('-'))
        .map((str) => str.toUpperCase())
      expect(await mapped).toEqual(Result.ok('HELLO-WORLD'))
    })

    test('chaining with AsyncResult.error in middle', async () => {
      const mapped = okOf('hello world')
        .map((str) => str.split(' '))
        .andThen((words): AsyncResult<Array<string>, 'middle'> => {
          return words.length > 1 ? AsyncResult.error('middle') : AsyncResult.ok(words)
        })
        .map((words) => words.join('-'))
      expect(await mapped).toEqual(Result.error('middle'))
    })

    test('error propagation through map chain', async () => {
      const failed = goneOf<string>()
      const mapped = failed
        .map((value) => value.toUpperCase())
        .map((value) => value.split(''))
        .map((chars) => chars.join('-'))
      expect(await mapped).toBe(await failed)
    })

    test('AsyncResult.ok with falsy values', async () => {
      for (const value of [0, '', false, Number.NaN]) {
        expect((await AsyncResult.ok(value)).ok).toBe(true)
      }
    })

    test('handles error result in constructor', async () => {
      const result = Result.error(new Error('constructor error'))
      expect(await new AsyncResult(Promise.resolve(result))).toBe(result)
    })
  })
})

describe('eager and lazy results', () => {
  class Task<V, E> extends AsyncResult<V, E> {
    constructor(run: () => Promise<Result<V, E>>) {
      super(lazy(run), { lazy: true })
    }
  }

  async function flush(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  test('an eager result runs its callbacks without being awaited', async () => {
    const calls: Array<number> = []
    AsyncResult.ok(1)
      .map((value) => value + 1)
      .map((value) => calls.push(value))
    await flush()
    expect(calls).toEqual([2])
  })

  test('a lazy result and those derived from it run only when awaited, once', async () => {
    const calls: Array<string> = []
    const task = new Task<number, 'gone'>(async () => {
      calls.push('run')
      return Result.error('gone')
    })
    const derived = task
      .map((value) => value + 1)
      .andThen((value) => Result.ok(value))
      .mapError((error) => {
        calls.push('mapError')
        return `was ${error}`
      })
      .recover((error) => {
        calls.push('recover')
        return Result.ok(error)
      })
    await flush()
    expect(calls).toEqual([])
    expect(derived).not.toBeInstanceOf(Task)

    expect(await derived).toEqual(Result.ok('was gone'))
    expect(await derived).toBe(await derived)
    expect(await task).toEqual(Result.error('gone'))
    expect(calls).toEqual(['run', 'mapError', 'recover'])
  })

  test('a lazy source that rejects runs once, however often it is awaited', async () => {
    const thrown = new Error('bug')
    let runs = 0
    const task = new Task<number, 'gone'>(async () => {
      runs++
      throw thrown
    })
    const derived = task.map((value) => value + 1)
    expect(await rejectionOf(task)).toBe(thrown)
    expect(await rejectionOf(task)).toBe(thrown)
    expect(await rejectionOf(derived)).toBe(thrown)
    expect(await rejectionOf(derived)).toBe(thrown)
    expect(runs).toBe(1)
  })

  test('a derived lazy result that is never awaited leaves no unhandled rejection', async () => {
    const unhandled: Array<unknown> = []
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const thrown = new Error('bug')
      const task = new Task<number, 'gone'>(() => Promise.reject(thrown))
      task.map((value) => value + 1).recover(() => Result.ok(0))
      expect(await rejectionOf(task)).toBe(thrown)
      await flush()
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  test.each([
    ['or', (task: Task<number, never>) => task.or(0)],
    ['orThrow', (task: Task<number, never>) => task.orThrow()],
  ])('%s starts a lazy result', async (_name, start) => {
    let runs = 0
    const promise = start(
      new Task<number, never>(async () => {
        runs++
        return Result.ok(1)
      }),
    )
    await flush()
    expect(runs).toBe(1)
    expect(await promise).toBe(1)
  })
})
