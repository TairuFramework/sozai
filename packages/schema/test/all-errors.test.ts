import { checkInput } from '@sozai/json'
import { Ajv } from 'ajv'
import { describe, expect, test, vi } from 'vitest'

import {
  createLazyValidator,
  createStandardValidator,
  createValidator,
  createValidatorCache,
  createValidatorFactory,
  type Schema,
  type ValidationErrorObject,
  type Validator,
} from '../src/index.js'

const createSchema = (): Schema => ({ type: 'array', items: { type: 'number' } })

const wrongItems = Array.from({ length: 1000 }, () => 'no')

function countIssues(validator: Validator<unknown>, value: unknown = wrongItems): number {
  return validator(value).issues?.length ?? 0
}

describe('the allErrors option', () => {
  test.each([
    ['createValidator()', () => createValidator(createSchema())],
    [
      'createStandardValidator()',
      () => createStandardValidator(createSchema())['~standard'].validate,
    ],
    ['createValidatorFactory()', () => createValidatorFactory().createValidator(createSchema())],
    ['createValidatorCache()', () => createValidatorCache().get(createSchema())],
  ])('is on by default in %s', (_name, create) => {
    expect(countIssues(create() as Validator<unknown>)).toBe(1000)
  })

  test.each([
    ['createValidator()', () => createValidator(createSchema(), { allErrors: false })],
    [
      'createStandardValidator()',
      () => createStandardValidator(createSchema(), { allErrors: false })['~standard'].validate,
    ],
    [
      'createValidatorFactory()',
      () => createValidatorFactory({ allErrors: false }).createValidator(createSchema()),
    ],
    [
      'createValidatorCache()',
      () => createValidatorCache({ factory: { allErrors: false } }).get(createSchema()),
    ],
    ['createLazyValidator()', () => createLazyValidator(createSchema())],
  ])('stops at the first broken rule with %s', (_name, create) => {
    expect(countIssues(create() as Validator<unknown>)).toBe(1)
  })

  test('reads no item after the first broken one', () => {
    let reads = 0
    const items: Array<unknown> = ['no']
    Object.defineProperty(items, 1, {
      enumerable: true,
      get() {
        reads++
        return 'no'
      },
    })
    const count = countIssues(createLazyValidator(createSchema()), items)
    expect(reads).toBe(0)
    expect(count).toBe(1)
  })

  test('gives the issues of each branch of a compound rule', () => {
    const validator = createLazyValidator({ anyOf: [{ type: 'number' }, { type: 'string' }] })
    expect(countIssues(validator, false)).toBe(3)
  })

  test('can be turned on for createLazyValidator()', () => {
    expect(countIssues(createLazyValidator(createSchema(), { allErrors: true }))).toBe(1000)
  })

  test('stays off for createLazyValidator() when given as undefined', () => {
    expect(countIssues(createLazyValidator(createSchema(), { allErrors: undefined }))).toBe(1)
  })

  test.each([
    [true, false],
    [false, true],
  ])('gives one validator per value, %s then %s', (first, second) => {
    const schema = createSchema()
    const validators = [first, second].map((allErrors) => createValidator(schema, { allErrors }))
    expect(validators[0]).not.toBe(validators[1])
    expect(validators.map((validator) => countIssues(validator))).toEqual(
      [first, second].map((allErrors) => (allErrors ? 1000 : 1)),
    )
  })

  test('does not change the schema path of checkInput()', () => {
    const schema: Schema = {
      type: 'object',
      properties: { age: { type: 'number' } },
      required: ['age'],
    }
    const paths = [true, false].map((allErrors) => {
      const result = checkInput({ age: 'no' }, createValidator(schema, { allErrors }))
      return result.ok ? undefined : result.error.data.schemaPath
    })
    expect(paths).toEqual(['#/properties/age/type', '#/properties/age/type'])
  })
})

describe('errors after a check', () => {
  test('are not kept on the compiled function', () => {
    const compile = vi.spyOn(Ajv.prototype, 'compile')
    try {
      const validator = createValidator(createSchema())
      expect(countIssues(validator)).toBe(1000)
      const check = compile.mock.results[0]?.value as { errors?: unknown }
      expect(check.errors).toBeNull()
    } finally {
      compile.mockRestore()
    }
  })

  test('are complete on each call of a schema with references', () => {
    const validator = createValidator({
      type: 'object',
      $defs: {
        node: {
          type: 'object',
          properties: { value: { type: 'number' }, next: { $ref: '#/$defs/node' } },
        },
      },
      properties: { first: { $ref: '#/$defs/node' }, second: { $ref: '#/$defs/node' } },
    })
    const value = { first: { value: 'no', next: { value: 'no' } }, second: { value: 'no' } }
    expect(countIssues(validator, value)).toBe(3)
    expect(countIssues(validator, value)).toBe(3)
  })

  test('are right when the validator is called while it runs', () => {
    const validator = createValidator({
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
    })
    let inner = 0
    const value = {
      a: 'no',
      get b() {
        inner = countIssues(validator, { a: 'no' })
        return 'no'
      },
    }
    expect(countIssues(validator, value)).toBe(2)
    expect(inner).toBe(1)
  })

  test('are right when a validator with references is called while it runs', () => {
    const validator = createValidator({
      type: 'object',
      $defs: {
        node: {
          type: 'object',
          properties: { value: { type: 'number' }, next: { $ref: '#/$defs/node' } },
        },
      },
      properties: { a: { $ref: '#/$defs/node' }, b: { type: 'number' } },
    })
    let inner = 0
    const value = {
      a: { value: 'no' },
      get b() {
        inner = countIssues(validator, { a: { value: 'no', next: { value: 'no' } } })
        return 'no'
      },
    }
    const issues = validator(value).issues ?? []
    expect(inner).toBe(2)
    expect(issues.map((issue) => (issue as ValidationErrorObject).details.schemaPath)).toEqual([
      '#/properties/value/type',
      '#/properties/b/type',
    ])
  })
})
