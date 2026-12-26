import type { Result } from '@sozai/result'
import { describe, expect, expectTypeOf, test } from 'vitest'

import {
  type CheckValidator,
  checkInput,
  type InvalidInputError,
  JSONErrors,
  readJSON,
} from '../src/index.js'

type Person = { age: number }

const isPerson = (value: unknown): value is Person =>
  typeof value === 'object' && value !== null && 'age' in value && typeof value.age === 'number'

const isAnything = (_value: unknown): _value is unknown => true

const nest = (depth: number) => '['.repeat(depth) + ']'.repeat(depth)

function failureOf<T>(result: Result<T, InvalidInputError>): InvalidInputError {
  if (result.ok) throw new Error('Expected a failure')
  return result.error
}

describe('checkInput()', () => {
  test('returns the same value that the check accepted', () => {
    const value = { age: 1, extra: true }
    expect(checkInput(value, isPerson).orThrow()).toBe(value)
  })

  test('throws when a validator returns another value', () => {
    const validator: CheckValidator<Person> = () => ({ value: { age: 2 } })
    let thrown: unknown
    try {
      checkInput({ age: 1 }, validator)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toStrictEqual(new TypeError('A check must not change the value'))
    expect(() => readJSON({ text: '{"age":1}', check: validator })).toThrow(
      'A check must not change the value',
    )
  })

  test('accepts a validator that returns NaN for NaN', () => {
    const validator: CheckValidator<number> = (value) => ({ value: value as number })
    expect(checkInput(Number.NaN, validator).orThrow()).toBeNaN()
  })

  test('a guard that fails has no schemaPath', () => {
    const error = failureOf(checkInput({ age: 'one' }, isPerson))
    expect(JSONErrors.is(error, 'INVALID_INPUT')).toBe(true)
    expect(error.message).toBe('Invalid input')
    expect(error.data).toStrictEqual({ reason: 'INVALID_INPUT', problem: 'shape' })
    expect('cause' in error).toBe(false)
  })

  test.each([1, 'yes', {}, null, undefined])(
    'a check that returns %j rejects the value',
    (returned) => {
      const check = (() => returned) as unknown as CheckValidator<unknown>
      expect(failureOf(checkInput({}, check)).data.problem).toBe('shape')
    },
  )

  test('a validator with an empty list of issues rejects the value', () => {
    const validator: CheckValidator<unknown> = () => ({ issues: [] })
    expect(failureOf(checkInput({}, validator)).data).toStrictEqual({
      reason: 'INVALID_INPUT',
      problem: 'shape',
    })
  })

  test.each([undefined, null, 'text', {}, { schemaPath: 1 }])(
    'ignores issue details %j without a schema path',
    (details) => {
      const validator: CheckValidator<unknown> = () => ({
        issues: [{ message: 'no', details }],
      })
      expect(failureOf(checkInput({}, validator)).data).toStrictEqual({
        reason: 'INVALID_INPUT',
        problem: 'shape',
      })
    },
  )

  test.each([{ schemaPath: 'private-value' }, 'private-value'])(
    'takes no schema path from the details %j of another validator',
    (details) => {
      const validator: CheckValidator<unknown> = () => ({ issues: [{ message: 'no', details }] })
      expect(failureOf(checkInput({}, validator)).data).toStrictEqual({
        reason: 'INVALID_INPUT',
        problem: 'shape',
      })
    },
  )

  test('runs no getter on the issue of another validator', () => {
    let reads = 0
    const issue = {
      message: 'no',
      get details(): unknown {
        reads++
        throw new Error('private-value')
      },
    }
    const validator: CheckValidator<unknown> = () => ({ issues: [issue] })
    expect(failureOf(checkInput({}, validator)).data.problem).toBe('shape')
    expect(reads).toBe(0)
  })

  const marker = Symbol.for('@sozai/schema:schemaPath')

  test('takes the schema path from an own data property of the marker', () => {
    const issue = Object.defineProperty({ message: 'no' }, marker, { value: '#/type' })
    const validator: CheckValidator<unknown> = () => ({ issues: [issue] })
    expect(failureOf(checkInput({}, validator)).data.schemaPath).toBe('#/type')
  })

  test.each([
    [
      'a proxy that answers every property',
      () =>
        new Proxy(
          { message: 'no' },
          { get: (target, key) => Reflect.get(target, key) ?? 'private-value' },
        ),
    ],
    [
      'an inherited marker',
      () => Object.assign(Object.create({ [marker]: 'private-value' }), { message: 'no' }),
    ],
    [
      'a marker that is a getter',
      () => ({
        message: 'no',
        get [marker](): string {
          throw new Error('private-value')
        },
      }),
    ],
    ['a marker that is no string', () => ({ message: 'no', [marker]: { private: 'value' } })],
  ])('takes no schema path from %s', (_name, createIssue) => {
    const validator: CheckValidator<unknown> = () => ({ issues: [createIssue()] })
    expect(failureOf(checkInput({}, validator)).data).toStrictEqual({
      reason: 'INVALID_INPUT',
      problem: 'shape',
    })
  })

  test('an error thrown by the check itself is not caught', () => {
    const thrown = new Error('check failed')
    const check = (_value: unknown): _value is unknown => {
      throw thrown
    }
    expect(() => checkInput({}, check)).toThrow(thrown)
    expect(() => readJSON({ text: '{}', check })).toThrow(thrown)
  })

  test('infers the type from a guard', () => {
    expectTypeOf(checkInput({ age: 1 }, isPerson).orThrow()).toEqualTypeOf<Person>()
    expectTypeOf(readJSON({ text: '{"age":1}', check: isPerson }).orThrow()).toEqualTypeOf<Person>()
  })
})

describe('readJSON()', () => {
  test('returns the parsed value that the check accepted', () => {
    let checked: unknown
    const check = (value: unknown): value is Person => {
      checked = value
      return isPerson(value)
    }
    const value = readJSON({ text: '{"age":1}', check }).orThrow()
    expect(value).toBe(checked)
    expect(value).toEqual({ age: 1 })
  })

  test('passes the text null to the check', () => {
    const isNull = (value: unknown): value is null => value === null
    expect(readJSON({ text: 'null', check: isNull }).orThrow()).toBeNull()
    expect(failureOf(readJSON({ text: 'null', check: isPerson })).data.problem).toBe('shape')
  })

  test.each(['', '{', 'secret-text{'])('reports bad syntax in %j', (text) => {
    const error = failureOf(readJSON({ text, check: isAnything }))
    expect(error.message).toBe('Invalid input')
    expect(error.data).toStrictEqual({ reason: 'INVALID_INPUT', problem: 'syntax' })
    expect('cause' in error).toBe(false)
  })

  test('a reviver that throws is a syntax problem', () => {
    const reviver = () => {
      throw new Error('secret')
    }
    const error = failureOf(readJSON({ text: '1', check: isAnything, reviver }))
    expect(error.data.problem).toBe('syntax')
    expect('cause' in error).toBe(false)
  })

  test('bytes from a reviver reach the check', () => {
    const isBytes = (value: unknown): value is { bytes: Uint8Array } =>
      typeof value === 'object' &&
      value !== null &&
      'bytes' in value &&
      value.bytes instanceof Uint8Array
    const reviver = (key: string, value: unknown) =>
      key === 'bytes' ? Uint8Array.from(value as Array<number>) : value
    const value = readJSON({ text: '{"bytes":[1,2]}', check: isBytes, reviver }).orThrow()
    expect(value.bytes).toEqual(Uint8Array.from([1, 2]))
  })

  test('maxDepth applies only when given', () => {
    const text = nest(200)
    expect(readJSON({ text, check: isAnything }).ok).toBe(true)
    const error = failureOf(readJSON({ text, check: isAnything, maxDepth: 128 }))
    expect(error.data.problem).toBe('syntax')
    expect(readJSON({ text: nest(128), check: isAnything, maxDepth: 128 }).ok).toBe(true)
  })

  test('a maxDepth that is not finite means the default limit, as in parse', () => {
    const maxDepth = Number.NaN
    expect(readJSON({ text: nest(129), check: isAnything, maxDepth }).ok).toBe(false)
  })

  test.each(['__proto__', 'constructor'])('protoKeys strip and reject work on %s', (key) => {
    const text = `{"a":{"${key}":1,"b":2}}`
    const allowed = readJSON({ text, check: isAnything }).orThrow()
    expect(Object.hasOwn((allowed as { a: object }).a, key)).toBe(true)
    const stripped = readJSON({ text, check: isAnything, protoKeys: 'strip' }).orThrow()
    expect(stripped).toStrictEqual({ a: { b: 2 } })
    const error = failureOf(readJSON({ text, check: isAnything, protoKeys: 'reject' }))
    expect(error.data.problem).toBe('syntax')
  })

  test.each(['allow', 'strip', 'reject'] as const)(
    'calls the reviver with a key and a value only, with protoKeys %s',
    (protoKeys) => {
      const calls: Array<{ holder: unknown; count: number }> = []
      function reviver(this: unknown, ...args: [string, unknown]) {
        calls.push({ holder: this, count: args.length })
        return args[1]
      }
      readJSON({ text: '{"a":1}', check: isAnything, protoKeys, reviver }).orThrow()
      expect(calls).toStrictEqual([
        { holder: undefined, count: 2 },
        { holder: undefined, count: 2 },
      ])
    },
  )

  test('protoKeys apply before the reviver', () => {
    const keys: Array<string> = []
    const reviver = (key: string, value: unknown) => {
      keys.push(key)
      return value
    }
    const text = '{"constructor":1,"a":2}'
    readJSON({ text, check: isAnything, protoKeys: 'strip', reviver }).orThrow()
    expect(keys).toEqual(['a', ''])
  })
})
