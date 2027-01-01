import { expect, test, vi } from 'vitest'

import { createValidatorCache, createValidatorFactory, type Schema } from '../src/index.js'

const createRegExp = (pattern: string) => new RegExp(`^(?:${pattern})$`, 'iu')
const whole = { type: 'string', pattern: 'a|b' } as const satisfies Schema

test('compiles every pattern of a schema with createRegExp', () => {
  const spy = vi.fn(createRegExp)
  const factory = createValidatorFactory({ createRegExp: spy })
  const validator = factory.createValidator<Schema, unknown>({
    type: 'object',
    properties: { name: whole },
    patternProperties: { id: { type: 'number' } },
  })
  expect(validator({ name: 'B', id: 1, ids: 'x' }).issues).toBeUndefined()
  expect(validator({ name: 'ab' }).issues).toHaveLength(1)
  expect(validator({ ID: 'x' }).issues).toHaveLength(1)
  expect(spy.mock.calls).toEqual(expect.arrayContaining([['a|b'], ['id']]))
})

test('keeps the pattern as written in the issue', () => {
  const factory = createValidatorFactory({ createRegExp })
  const { issues = [] } = factory.createValidator(whole)('c')
  expect(issues[0]?.message).toContain('"a|b"')
})

test('is used by the factories of a cache, and by no other factory', () => {
  const cache = createValidatorCache({ factory: { createRegExp } })
  expect(cache.get(whole)('ab').issues).toHaveLength(1)
  expect(createValidatorFactory().createValidator(whole)('ab').issues).toBeUndefined()
})

test('an error from createRegExp makes the schema invalid', () => {
  const factory = createValidatorFactory({
    createRegExp: () => {
      throw new Error('refused')
    },
  })
  expect(() => factory.createValidator(whole)).toThrow('refused')
})
