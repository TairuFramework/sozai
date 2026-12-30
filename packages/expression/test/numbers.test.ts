import type { JSONValue } from '@sozai/json'
import { expect, test } from 'vitest'

import { compileExpression, fromExpressionValue, toExpressionValue } from '../src/index.js'

const schema = {
  type: 'object',
  properties: {
    n: { type: 'integer' },
    d: { type: 'number' },
    rows: {
      type: 'array',
      items: { type: 'object', properties: { n: { type: 'integer' } } },
    },
  },
} as const

function run(source: string, variables: Record<string, unknown> = {}): unknown {
  return fromExpressionValue(
    compileExpression({ source, variables: Object.keys(variables) }).evaluate(variables),
  )
}

const failed = expect.objectContaining({ reason: 'EXPRESSION_FAILED' })
const unsafe = expect.objectContaining({ reason: 'EXPRESSION_NUMBER_UNSAFE' })

test('whole numbers work with whole-number literals at any depth', () => {
  const input = toExpressionValue({ value: { n: 1, d: 2, rows: [{ n: 3 }] }, schema })
  expect(run('input.n + 1', { input })).toBe(2)
  expect(run('input.rows[0].n + 1', { input })).toBe(4)
  expect(run('input.d + 1.0', { input })).toBe(3)
})

test('accepts the limits of the safe range and refuses beyond them, both ways', () => {
  const max = Number.MAX_SAFE_INTEGER
  expect(fromExpressionValue(toExpressionValue({ value: { n: max }, schema }))).toEqual({ n: max })
  expect(fromExpressionValue(toExpressionValue({ value: { n: -max }, schema }))).toEqual({
    n: -max,
  })
  expect(() => toExpressionValue({ value: { n: max + 1 }, schema })).toThrow(unsafe)
  expect(() => toExpressionValue({ value: { rows: [{ n: -max - 1 }] }, schema })).toThrow(unsafe)
  expect(() => run(`${max} + 1`)).toThrow(unsafe)
  expect(() => run(`{"a": [-${max} - 1]}`)).toThrow(unsafe)
  expect(() => run(`uint(${max}) + uint(1)`)).toThrow(unsafe)
})

test('a number stays a decimal unless its schema says integer', () => {
  const value = { a: 1, b: 1, c: 1, constructor: 1 }
  const input = toExpressionValue({
    value,
    schema: { type: 'object', properties: { b: true, c: { type: ['integer', 'number'] } } },
  })
  for (const name of ['a', 'b', 'c', 'constructor']) {
    expect(run(`input["${name}"] + 1.0`, { input })).toBe(2)
  }
})

test('whole numbers under additionalProperties are whole numbers at any depth', () => {
  const input = toExpressionValue({
    value: { named: 1, other: { n: 2, deep: [{ any: 3 }] } },
    schema: {
      type: 'object',
      properties: { named: { type: 'number' } },
      additionalProperties: {
        type: 'object',
        properties: { n: { type: 'integer' } },
        additionalProperties: {
          type: 'array',
          items: { type: 'object', additionalProperties: { type: 'integer' } },
        },
      },
    },
  })
  expect(run('input.named + 1.0', { input })).toBe(2)
  expect(run('input.other.n + 1', { input })).toBe(3)
  expect(run('input.other.deep[0].any + 1', { input })).toBe(4)
})

test('a field named in properties does not use additionalProperties', () => {
  const input = toExpressionValue({
    value: { named: 1, constructor: 1 },
    schema: { properties: { named: {} }, additionalProperties: { type: 'integer' } },
  })
  expect(run('input.named + 1.0', { input })).toBe(2)
  expect(run('input["constructor"] + 1', { input })).toBe(2)
})

test.each([true, false])('additionalProperties: %s leaves a decimal', (additionalProperties) => {
  const input = toExpressionValue({ value: { a: 1 }, schema: { additionalProperties } })
  expect(run('input.a + 1.0', { input })).toBe(2)
})

test('a whole number that may also be null is a whole number', () => {
  const nullable = { type: 'array', items: { type: ['integer', 'null'] } } as const
  const input = toExpressionValue({ value: [1, null], schema: nullable })
  expect(run('input[0] + 1', { input })).toBe(2)
  expect(run('input[1] == null', { input })).toBe(true)
})

test('refuses a fraction where the schema says integer, without showing it', () => {
  const convert = () => toExpressionValue({ value: { n: 1.25 }, schema })
  expect(convert).toThrow(unsafe)
  expect(convert).not.toThrow('1.25')
})

test('reads any field name, and gives it back as an own field', () => {
  const value: JSONValue = JSON.parse(
    '{"constructor": "a", "__proto__": {"polluted": true}, "toString": 1}',
  )
  const input = toExpressionValue({ value, schema: { type: 'object' } })
  expect(run('input["constructor"]', { input })).toBe('a')
  const result = run('input', { input })
  expect(JSON.stringify(result)).toBe(JSON.stringify(value))
  expect(result).not.toHaveProperty('polluted')
})

test('converted objects work with has, in, size, map and ==', () => {
  const input = toExpressionValue({ value: { n: 1, rows: [{ n: 3 }] }, schema })
  expect(run('has(input.n) && !has(input.d) && "n" in input && size(input) == 2', { input })).toBe(
    true,
  )
  expect(run('input.rows == [{"n": 3}]', { input })).toBe(true)
  expect(run('input.map(key, key)', { input })).toEqual(['n', 'rows'])
})

test('returns decimals, unsigned integers and objects with whole-number keys as JSON', () => {
  expect(run('[1.5, uint(2), {1: "a"}, {}, [], null]')).toEqual([1.5, 2, { 1: 'a' }, {}, [], null])
})

test.each([
  'b"abc"',
  'timestamp("2026-12-30T10:00:00Z")',
  'duration("1h")',
  'type(1)',
  'cel',
  'google',
  'double("nan")',
  '1.0 / 0.0',
  '{"nested": [duration("1h")]}',
])('%s is not JSON', (source) => {
  expect(() => run(source)).toThrow(failed)
})

test.each([
  ['undefined', undefined],
  ['a hole in a list', new Array(1)],
  ['a field without a value', { a: undefined }],
  ['a function', () => {}],
  ['a symbol', Symbol('a')],
  ['a set', new Set([1])],
  ['a map with other keys', new Map([[1n, 'a']])],
  ['a class instance', new URL('https://example.com')],
])('%s is not JSON', (_, value) => {
  expect(() => fromExpressionValue(value)).toThrow(failed)
})

test('refuses a number that JSON text can hold and JavaScript cannot', () => {
  expect(() => toExpressionValue({ value: JSON.parse('{"d": 1e400}'), schema })).toThrow(failed)
})

test('a value that is too deep or refers to itself fails with a package error', () => {
  let deep: JSONValue = 1
  for (let level = 0; level < 100_000; level++) deep = [deep]
  expect(() => toExpressionValue({ value: deep, schema: {} })).toThrow(failed)
  expect(() => fromExpressionValue(deep)).toThrow(failed)
  const loop: Array<unknown> = []
  loop.push(loop)
  expect(() => fromExpressionValue(loop)).toThrow(failed)
})
