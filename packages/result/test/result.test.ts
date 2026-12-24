import { describe, expect, test } from 'vitest'

import { Result } from '../src/result.js'

class CustomError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CustomError'
  }
}

function failureOf<E>(result: Result<unknown, E>): E {
  if (result.ok) throw new Error('Expected a failure')
  return result.error
}

function okOf<V>(value: V): Result<V, 'gone'> {
  return Result.ok(value)
}

function goneOf<V>(): Result<V, 'gone'> {
  return Result.error('gone')
}

describe('Result', () => {
  describe('static methods', () => {
    describe('Result.ok', () => {
      test.each([
        ['a value', 'test'],
        ['null value', null],
        ['undefined value', undefined],
        ['complex object', { id: 1, name: 'test' }],
        ['number', 42],
        ['boolean', true],
      ])('creates a Result with %s', (_name, value) => {
        const result = Result.ok(value)
        expect(result.ok).toBe(true)
        expect(result.value).toBe(value)
      })

      test('an Error can be a value', () => {
        const value = new Error('x')
        const result = Result.ok(value)
        expect(result.ok).toBe(true)
        expect(result.value).toBe(value)
      })
    })

    describe('Result.error', () => {
      test.each([
        ['an error', new Error('test error')],
        ['custom error type', new CustomError('custom error')],
        ['TypeError', new TypeError('type error')],
        ['a literal reason', 'gone'],
        ['undefined', undefined],
      ])('creates a Result with %s', (_name, error) => {
        const result = Result.error(error)
        expect(result.ok).toBe(false)
        expect(result.error).toBe(error)
      })
    })

    describe('Result.is', () => {
      test('returns true for Result instances', () => {
        expect(Result.is(Result.ok('test'))).toBe(true)
      })

      test('returns true for error Result instances', () => {
        expect(Result.is(Result.error(new Error('test')))).toBe(true)
      })

      test('returns false for non-Result values', () => {
        expect(Result.is('test')).toBe(false)
        expect(Result.is(null)).toBe(false)
        expect(Result.is(undefined)).toBe(false)
        expect(Result.is({})).toBe(false)
        expect(Result.is([])).toBe(false)
        expect(Result.is(new Error('test'))).toBe(false)
        expect(Result.is({ ok: true, value: 1 })).toBe(false)
      })
    })

    describe('Result.attempt', () => {
      test('returns the value', () => {
        const result = Result.attempt(
          () => 1,
          () => 'failed',
        )
        expect(result).toEqual(Result.ok(1))
      })

      test('returns the matched error', () => {
        const thrown = new CustomError('boom')
        const result = Result.attempt(
          () => {
            throw thrown
          },
          (cause) => (cause instanceof CustomError ? cause : undefined),
        )
        expect(failureOf(result)).toBe(thrown)
      })

      test('returns a matched failure that is falsy', () => {
        const result = Result.attempt(
          () => {
            throw new Error('boom')
          },
          () => null,
        )
        expect(failureOf(result)).toBeNull()
      })

      test('throws the identical object when it is not matched', () => {
        const thrown = { reason: 'not an error' }
        let caught: unknown
        try {
          Result.attempt(
            () => {
              throw thrown
            },
            () => undefined,
          )
        } catch (error) {
          caught = error
        }
        expect(caught).toBe(thrown)
      })

      test.each([
        ['resolves', async () => 'bad'],
        ['rejects', () => Promise.reject(new Error('match failed'))],
      ])('throws a TypeError when match returns a promise that %s', (_name, match) => {
        const cause = new RangeError('unexpected')
        let caught: unknown
        try {
          Result.attempt(
            () => {
              throw cause
            },
            // @ts-expect-error match must be synchronous
            match,
          )
        } catch (error) {
          caught = error
        }
        expect(caught).toBeInstanceOf(TypeError)
        expect(caught).toMatchObject({ message: 'Expected match to be synchronous', cause })
      })
    })
  })

  describe('instance methods', () => {
    describe('ok', () => {
      test('acts as type guard for a value', () => {
        const result = okOf('test')
        expect(result.ok ? result.value : undefined).toBe('test')
      })

      test('acts as type guard for an error', () => {
        const result = goneOf<string>()
        expect(result.ok ? undefined : result.error).toBe('gone')
      })
    })

    describe('toOption', () => {
      test.each(['test', null, undefined, { id: 1, nested: { value: 'test' } }])(
        'returns Option.some for a value: %s',
        (value) => {
          const option = Result.ok(value).toOption()
          expect(option.isSome()).toBe(true)
          expect(option.orNull).toBe(value)
        },
      )

      test('returns Option.none for Result.error', () => {
        expect(Result.error('gone').toOption().isNone()).toBe(true)
      })
    })

    describe('or', () => {
      test('returns value for Result.ok', () => {
        expect(okOf('test').or('default')).toBe('test')
        expect(okOf('test').or(null)).toBe('test')
        expect(okOf(undefined).or(null)).toBe(undefined)
      })

      test('returns default value for Result.error', () => {
        expect(goneOf<string>().or('default')).toBe('default')
        expect(goneOf<string>().or(null)).toBe(null)
      })

      test('returns complex default value for Result.error', () => {
        const defaultObj = { id: 1, name: 'default' }
        expect(Result.error('gone').or(defaultObj)).toBe(defaultObj)
      })
    })

    describe('orThrow', () => {
      test('returns value for Result.ok', () => {
        expect(Result.ok('test').orThrow()).toBe('test')
      })

      test('throws the exact error instance for Result.error', () => {
        const error = new CustomError('test error')
        let caught: unknown
        try {
          Result.error(error).orThrow()
        } catch (thrown) {
          caught = thrown
        }
        expect(caught).toBe(error)
      })
    })

    describe('map', () => {
      test('applies function to value for Result.ok', () => {
        expect(okOf('test').map((value) => value.toUpperCase())).toEqual(Result.ok('TEST'))
      })

      test('returns the same object for Result.error', () => {
        const result = goneOf<string>()
        expect(result.map((value) => value.toUpperCase())).toBe(result)
      })

      test('keeps a returned Result as the value', () => {
        const mapped = Result.ok(1).map(() => Result.error('x'))
        expect(mapped.ok).toBe(true)
        expect(mapped.orThrow()).toEqual(Result.error('x'))
      })

      test('keeps a returned Error as the value', () => {
        const value = new Error('carried')
        expect(
          Result.ok(1)
            .map(() => value)
            .orThrow(),
        ).toBe(value)
      })

      test('handles complex transformation', () => {
        const mapped = Result.ok({ id: 1, name: 'test' }).map((obj) => ({
          ...obj,
          name: obj.name.toUpperCase(),
        }))
        expect(mapped).toEqual(Result.ok({ id: 1, name: 'TEST' }))
      })
    })

    describe('andThen', () => {
      test('continues with a returned Result.ok', () => {
        expect(okOf('test').andThen((value) => Result.ok(value.length))).toEqual(Result.ok(4))
      })

      test('continues with a returned Result.error', () => {
        const failure = Result.error('denied')
        expect(okOf('test').andThen(() => failure)).toBe(failure)
      })

      test('returns the same object for Result.error', () => {
        const result = goneOf<string>()
        expect(result.andThen((value) => Result.ok(value.length))).toBe(result)
      })
    })

    describe('mapError', () => {
      test('returns the same object for Result.ok', () => {
        const result = okOf('test')
        expect(result.mapError(() => 'other')).toBe(result)
      })

      test('transforms error for Result.error', () => {
        const mapped = Result.error(new CustomError('original')).mapError(
          (error) => new TypeError(`transformed: ${error.message}`),
        )
        const error = failureOf(mapped)
        expect(error).toBeInstanceOf(TypeError)
        expect(error.message).toBe('transformed: original')
      })

      test('keeps a returned Result as the error', () => {
        const mapped = goneOf<string>().mapError(() => Result.ok('not recovered'))
        expect(failureOf(mapped)).toEqual(Result.ok('not recovered'))
      })
    })

    describe('recover', () => {
      test('replaces a failure with a value, using the error', () => {
        const recovered = goneOf<string>().recover((error) => Result.ok(`was ${error}`))
        expect(recovered).toEqual(Result.ok('was gone'))
      })

      test('replaces a failure with another one', () => {
        expect(goneOf<string>().recover(() => Result.error('denied'))).toEqual(
          Result.error('denied'),
        )
      })

      test('returns the same object for Result.ok', () => {
        const result = okOf('test')
        expect(result.recover(() => Result.ok('fallback'))).toBe(result)
      })
    })

    describe('a throw in a callback goes through unchanged', () => {
      const thrown = { reason: 'not an error' }
      const fail = (): never => {
        throw thrown
      }

      test.each([
        ['map', () => okOf(1).map(fail)],
        ['andThen', () => okOf(1).andThen(fail)],
        ['mapError', () => goneOf<number>().mapError(fail)],
        ['recover', () => goneOf<number>().recover(fail)],
      ])('%s', (_name, run) => {
        let caught: unknown
        try {
          run()
        } catch (error) {
          caught = error
        }
        expect(caught).toBe(thrown)
      })
    })
  })

  describe('edge cases and integration', () => {
    test('chaining map operations', () => {
      const mapped = okOf('hello world')
        .map((str) => str.split(' '))
        .map((words) => words.join('-'))
        .map((str) => str.toUpperCase())
      expect(mapped).toEqual(Result.ok('HELLO-WORLD'))
    })

    test('chaining with Result.error in middle', () => {
      const mapped = okOf('hello world')
        .map((str) => str.split(' '))
        .andThen((words): Result<Array<string>, 'middle'> => {
          return words.length > 1 ? Result.error('middle') : Result.ok(words)
        })
        .map((words) => words.join('-'))
      expect(mapped).toEqual(Result.error('middle'))
    })

    test('a result is sent as plain data', () => {
      const value = { ok: true, value: { id: 1 } }
      const failure = { ok: false, error: 'gone' }
      expect(structuredClone(Result.ok({ id: 1 }))).toStrictEqual(value)
      expect(structuredClone(Result.error('gone'))).toStrictEqual(failure)
      expect(JSON.parse(JSON.stringify(Result.ok({ id: 1 })))).toStrictEqual(value)
      expect(JSON.parse(JSON.stringify(Result.error('gone')))).toStrictEqual(failure)
    })

    test('Result.ok with falsy values', () => {
      for (const value of [0, '', false, Number.NaN]) {
        expect(Result.ok(value).ok).toBe(true)
      }
    })

    test('error propagation through map chain', () => {
      const result = goneOf<string>()
      const mapped = result
        .map((value) => value.toUpperCase())
        .map((value) => value.split(''))
        .map((chars) => chars.join('-'))
      expect(mapped).toBe(result)
    })

    test('mapError chaining', () => {
      const mapped = Result.error(new Error('original error'))
        .mapError((error) => new Error(`level1: ${error.message}`))
        .mapError((error) => new Error(`level2: ${error.message}`))
        .mapError((error) => new Error(`level3: ${error.message}`))
      expect(() => mapped.orThrow()).toThrow('level3: level2: level1: original error')
    })

    test('recover from some errors only', () => {
      function recoverDatabase(error: Error): Result<string, Error> {
        return error.message.includes('database')
          ? Result.ok('fallback value')
          : Result.error(error)
      }
      const other = new Error('network error')
      expect(Result.error(new Error('database error')).recover(recoverDatabase)).toEqual(
        Result.ok('fallback value'),
      )
      expect(failureOf(Result.error(other).recover(recoverDatabase))).toBe(other)
    })
  })
})
