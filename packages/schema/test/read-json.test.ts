import { inspect } from 'node:util'
import { toErrorObject } from '@sozai/error'
import { checkInput, type InvalidInputError, readJSON } from '@sozai/json'
import { describe, expect, expectTypeOf, test } from 'vitest'

import {
  createValidator,
  type FromSchema,
  type Schema,
  ValidationErrorObject,
  type Validator,
} from '../src/index.js'

const personSchema = {
  type: 'object',
  properties: { age: { type: 'number' } },
  required: ['age'],
  additionalProperties: false,
} as const satisfies Schema

type Person = { age: number }

const validatePerson: Validator<Person> = createValidator(personSchema)

function failureOf(text: string): InvalidInputError {
  const result = readJSON({ text, check: validatePerson })
  if (result.ok) throw new Error('Expected a failure')
  return result.error
}

describe('readJSON() with a schema validator', () => {
  test('returns the same value that the check accepted', () => {
    const value = { age: 1 }
    expect(checkInput(value, validatePerson).orThrow()).toBe(value)
    expect(readJSON({ text: '{"age":1}', check: validatePerson }).orThrow()).toEqual(value)
  })

  test('reports a wrong shape with the schema path', () => {
    expect(failureOf('{"age":"one"}').data).toStrictEqual({
      reason: 'INVALID_INPUT',
      problem: 'shape',
      schemaPath: '#/properties/age/type',
    })
    expect('cause' in failureOf('{"age":"one"}')).toBe(false)
  })

  test.each([
    '{"secret-key":"secret-value"}',
    '{"age":1,"secret-key":"secret-value"}',
    '{"age":"secret-value"}',
    'secret-text{',
  ])('keeps the input out of the error for %s', (text) => {
    const error = failureOf(text)
    expect('cause' in error).toBe(false)
    expect(String(error)).not.toContain('secret')
    expect(JSON.stringify(toErrorObject(error))).not.toContain('secret')
    expect(error.stack).not.toContain('secret')
    expect(inspect(error, { depth: 9 })).not.toContain('secret')
  })

  test('takes no schema path from an issue made with the public constructor', () => {
    const issue = new ValidationErrorObject({
      keyword: 'type',
      instancePath: '',
      params: {},
      schemaPath: 'private-value',
    })
    const validator: Validator<Person> = () => ({ issues: [issue] })
    const result = checkInput({ age: 1 }, validator)
    expect(result.ok ? undefined : result.error.data).toStrictEqual({
      reason: 'INVALID_INPUT',
      problem: 'shape',
    })
  })

  test('infers the type from a validator', () => {
    const fromSchema = createValidator(personSchema)
    expectTypeOf(checkInput({ age: 1 }, validatePerson).orThrow()).toEqualTypeOf<Person>()
    expectTypeOf(
      readJSON({ text: '{"age":1}', check: validatePerson }).orThrow(),
    ).toEqualTypeOf<Person>()
    expectTypeOf(checkInput({ age: 1 }, fromSchema).orThrow()).toEqualTypeOf<
      FromSchema<typeof personSchema>
    >()
  })
})
