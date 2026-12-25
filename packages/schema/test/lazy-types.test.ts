import { checkInput, readJSON } from '@sozai/json'
import {
  createLazyValidator,
  type Schema,
  type Validator,
  type ValidatorOptions,
} from '@sozai/schema'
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

  test('infers unknown for draft 2020-12, unless the type is given', () => {
    const schema = { type: 'array', prefixItems: [{ type: 'number' }], items: false } as const
    const inferred = createLazyValidator(schema, { draft: '2020-12' })
    expectTypeOf(inferred).toEqualTypeOf<Validator<unknown>>()
    expectTypeOf(checkInput([1], inferred).orThrow()).toEqualTypeOf<unknown>()

    const given = createLazyValidator<Array<number>>(schema, { draft: '2020-12' })
    expectTypeOf(checkInput([1], given).orThrow()).toEqualTypeOf<Array<number>>()

    // @ts-expect-error nothing is derived from a draft 2020-12 schema
    const claimed: Validator<string> = createLazyValidator(schema, { draft: '2020-12' })
    expect(claimed([1])).toEqual({ value: [1] })

    const options: ValidatorOptions = { draft: '2020-12' }
    expectTypeOf(createLazyValidator(schema, options)).toEqualTypeOf<Validator<unknown>>()
    expectTypeOf(createLazyValidator(personSchema, { draft: '07' })).toEqualTypeOf<
      Validator<Person>
    >()
    expectTypeOf(createLazyValidator(personSchema, { allErrors: true })).toEqualTypeOf<
      Validator<Person>
    >()
  })

  test('gives one validator for a union of schemas', () => {
    const schema: { readonly type: 'number' } | { readonly type: 'string' } =
      Math.random() > 0.5 ? { type: 'number' } : { type: 'string' }
    const validator = createLazyValidator(schema)
    expectTypeOf(validator).toEqualTypeOf<Validator<string | number>>()
    const result = checkInput(1, validator)
    if (result.ok) expectTypeOf(result.value).toEqualTypeOf<string | number>()
    readJSON({ text: '1', check: validator })
  })

  test('refuses a validator type that the schema does not give', () => {
    // @ts-expect-error the schema describes a person
    const wrong: Validator<{ x: string }> = createLazyValidator(personSchema)
    expect(wrong({ age: 1 })).toEqual({ value: { age: 1 } })
  })
})
