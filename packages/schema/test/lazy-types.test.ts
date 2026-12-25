import { checkInput, readJSON } from '@sozai/json'
import { createLazyValidator, type Schema, type Validator } from '@sozai/schema'
import { describe, expect, expectTypeOf, test } from 'vitest'

const personSchema = {
  type: 'object',
  properties: { age: { type: 'number' } },
  required: ['age'],
  additionalProperties: false,
} as const satisfies Schema

type Person = { age: number }

describe('types of createLazyValidator() in the built package', () => {
  test('fits where a validator type is expected', () => {
    const annotated: Validator<Person> = createLazyValidator(personSchema)
    const satisfied = createLazyValidator(personSchema) satisfies Validator<Person>
    const returned = (): Validator<Person> => createLazyValidator(personSchema)
    const pass = (validator: Validator<Person>) => validator
    for (const validator of [
      annotated,
      satisfied,
      returned(),
      pass(createLazyValidator(personSchema)),
    ]) {
      expect(validator({ age: 1 })).toEqual({ value: { age: 1 } })
    }
  })

  test('infers the value of checkInput() and readJSON()', () => {
    const checked = checkInput({ age: 1 }, createLazyValidator(personSchema)).orThrow()
    expectTypeOf(checked).toEqualTypeOf<Person>()
    const read = readJSON({ text: '{"age":1}', check: createLazyValidator(personSchema) }).orThrow()
    expectTypeOf(read).toEqualTypeOf<Person>()
  })

  test('infers the type of a schema written inline', () => {
    const value = checkInput(
      'a',
      createLazyValidator({ type: 'string', enum: ['a', 'b'] }),
    ).orThrow()
    expectTypeOf(value).toEqualTypeOf<'a' | 'b'>()
  })

  test('infers the type of a schema with anyOf', () => {
    const validator = createLazyValidator({ anyOf: [{ type: 'string' }, { type: 'number' }] })
    expectTypeOf(validator).toEqualTypeOf<Validator<string | number>>()
    const annotated: Validator<string | number> = createLazyValidator({
      anyOf: [{ type: 'string' }, { type: 'number' }],
    })
    expect(annotated(1)).toEqual({ value: 1 })
  })

  test('infers the type of nested objects and arrays', () => {
    type List = { items: Array<{ tags?: Array<string> }> }
    const validator: Validator<List> = createLazyValidator({
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { tags: { type: 'array', items: { type: 'string' } } },
            additionalProperties: false,
          },
        },
      },
      required: ['items'],
      additionalProperties: false,
    })
    const value = checkInput({ items: [] }, validator).orThrow()
    expectTypeOf(value).toEqualTypeOf<List>()
  })

  test('refuses a validator type that the schema does not give', () => {
    // @ts-expect-error the schema describes a person
    const wrong: Validator<{ x: string }> = createLazyValidator(personSchema)
    expect(wrong({ age: 1 })).toEqual({ value: { age: 1 } })
  })
})
