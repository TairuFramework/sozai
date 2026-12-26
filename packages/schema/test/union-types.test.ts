import { describe, expect, test, vi } from 'vitest'

import {
  createLazyValidator,
  createValidator,
  createValidatorCache,
  createValidatorFactory,
  type Schema,
  type Validator,
  type ValidatorOptions,
} from '../src/index.js'

const unionSchema = (): Schema => ({ type: ['string', 'integer'] })

function captureLogs(run: () => void): Array<unknown> {
  const spies = (['log', 'warn', 'error'] as const).map((name) => {
    return vi.spyOn(console, name).mockImplementation(() => {})
  })
  try {
    run()
    return spies.flatMap((spy) => spy.mock.calls)
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

const creators: Array<[string, (options: ValidatorOptions) => Validator<unknown>]> = [
  ['createValidator()', (options) => createValidator(unionSchema(), options)],
  ['createLazyValidator()', (options) => createLazyValidator(unionSchema(), options)],
  [
    'createValidatorFactory()',
    (options) => createValidatorFactory(options).createValidator(unionSchema()),
  ],
  [
    'createValidatorCache()',
    (options) => createValidatorCache({ factory: options }).get(unionSchema()),
  ],
]

const settings: Array<ValidatorOptions> = (['07', '2020-12'] as const).flatMap((draft) => {
  return [undefined, true, false, 'log' as const].map((strict) => ({ draft, strict }))
})

describe.each(creators)('a union type with %s', (_name, create) => {
  test.each(settings)('compiles without a message with %o', (options) => {
    const logs = captureLogs(() => {
      const validator = create(options)
      expect(validator('a').issues).toBeUndefined()
      expect(validator(1).issues).toBeUndefined()
      expect(validator(1.5).issues).toBeDefined()
    })
    expect(logs).toEqual([])
  })
})

describe('other strict warnings', () => {
  const untyped = (): Schema => ({ properties: { a: { type: 'string' } } })

  test.each([
    ['createValidator()', () => createValidator(untyped())],
    ['createLazyValidator()', () => createLazyValidator(untyped())({})],
    ['createValidatorFactory()', () => createValidatorFactory().createValidator(untyped())],
    ['createValidatorCache()', () => createValidatorCache().get(untyped())],
  ])('are still logged by %s', (_name, create) => {
    expect(captureLogs(create).join()).toContain('strictTypes')
  })
})
