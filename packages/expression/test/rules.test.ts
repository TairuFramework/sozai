import type { JSONValue } from '@sozai/json'
import { expect, test } from 'vitest'

import { compileExpression, fromExpressionValue, toExpressionValue } from '../src/index.js'

const invalid = expect.objectContaining({ reason: 'EXPRESSION_INVALID' })
const failed = expect.objectContaining({ reason: 'EXPRESSION_FAILED' })

function compile(source: string) {
  return compileExpression({ source, variables: ['input'] })
}

function evaluate(source: string, input: unknown = null): unknown {
  return compile(source).evaluate({ input })
}

test.each([
  'bool("true")',
  'bytes("a")',
  'cel.bind(x, 1, x)',
  'duration("1h")',
  'dyn(1)',
  'timestamp("2026-12-30T10:00:00Z")',
  'type(1)',
  'uint(1)',
  '"a".lastIndexOf("a")',
  '"A".lowerAscii()',
  '"a".matches("^a")',
  '"a".replace("a", "b")',
  '"a,b".split(",")',
  '"a".upperAscii()',
  'input.at(0)',
  'input.base64()',
  'input.getHours()',
  'input.hex()',
  'input.json()',
  '[1].map(x, dyn(x))',
  '[1].filter(x, uint(x) == uint(1))',
  'has(input.a) && bool(input.a)',
  '{"a": [uint(1)]}',
  'input[string(uint(1))]',
])('%s uses a function that is not in the list', (source) => {
  expect(() => compile(source)).toThrow(invalid)
})

test.each([
  'input.string()',
  'input.int()',
  'input.cleanText(1)',
  'contains("ab", "a")',
  'trim(" a")',
  'join(["a"])',
])('%s uses a listed function in the wrong form', (source) => {
  expect(() => compile(source)).toThrow(invalid)
})

test.each(['b"abc"', '1u', '[1, 0x1fu]', 'int', 'type', 'cel', 'google', 'input == list'])(
  '%s uses a type that JSON does not have',
  (source) => {
    expect(() => compile(source)).toThrow(invalid)
  },
)

test('names of refused functions are allowed in texts, comments and fields', () => {
  expect(evaluate('input.type + "matches(1) uint(1)" // dyn(1)', { type: 'a' })).toBe(
    'amatches(1) uint(1)',
  )
})

test.each([
  ['twice the same key', '{"a": 1, "a": 2}'],
  ['the same key written in two ways', `{"a": 1, "b": 2, '\\u0061': 3}`],
  ['a repeated key in a nested map', '[1].map(x, {"a": {"b": x, "b": x}})'],
  ['the key constructor', '{"constructor": 1}'],
  ['the key __proto__', '{"__proto__": 1}'],
  ['the key prototype', '{"a": {"prototype": 1}}'],
  ['a computed key', '{input.a: 1}'],
  ['a key joined from texts', '{"con" + "structor": 1}'],
  ['a key that is not a text', '{1: "a"}'],
])('refuses a map with %s', (_, source) => {
  expect(() => compile(source)).toThrow(invalid)
})

test('accepts the same key in different maps', () => {
  expect(fromExpressionValue(evaluate('{"a": {"a": 1}, "b": [{"a": 2}]}'))).toEqual({
    a: { a: 1 },
    b: [{ a: 2 }],
  })
})

test.each([
  ['parentheses', `${'('.repeat(64)}1${')'.repeat(64)}`],
  ['lists', `${'['.repeat(64)}1${']'.repeat(64)}`],
  ['maps', `${'{"a": '.repeat(64)}1${'}'.repeat(64)}`],
  ['calls', `${'string('.repeat(64)}"a"${')'.repeat(64)}`],
  ['conditionals in the last branch', `${'true ? 1 : '.repeat(64)}1`],
  ['conditionals in the first branch', `${'true ? '.repeat(64)}1${' : 1'.repeat(64)}`],
  ['fields', `input${'.a'.repeat(64)}`],
  ['calls on a value', `"a"${'.trim()'.repeat(64)}`],
  ['indexes, which take two levels each', `${'input['.repeat(32)}0${']'.repeat(32)}`],
  ['an argument at the end of calls on a value', `"a"${'.trim()'.repeat(62)}.contains("a")`],
])('accepts 64 levels of %s and refuses 65', (_, source) => {
  expect(() => compile(source)).not.toThrow()
  expect(() => compile(`(${source})`)).toThrow(invalid)
})

test('levels side by side do not add up', () => {
  const part = `${'['.repeat(63)}1${']'.repeat(63)}`
  expect(() => compile(`[${part}, ${part}]`)).not.toThrow()
})

type Repeat = (count: number) => string

const chains: Array<[string, Repeat]> = [
  ['calls on a value', (count) => `"a"${'.trim()'.repeat(count)}`],
  ['fields', (count) => `input${'.a'.repeat(count)}`],
  ['+', (count) => `1${' + 1'.repeat(count)}`],
  ['&&', (count) => `true${' && true'.repeat(count)}`],
  ['||', (count) => `true${' || true'.repeat(count)}`],
  ['!', (count) => `${'!'.repeat(count)}true`],
  ['-', (count) => `${'-'.repeat(count)}1`],
  ['different operators', (count) => `-1 * 1${' + 1'.repeat(count - 3)} == 1`],
  [
    'operators in and after parentheses',
    (count) => `(1${' + 1'.repeat(8)})${' + 1'.repeat(count - 8)}`,
  ],
  ['operators after a conditional', (count) => `(true ? 1 : 2)${' + 1'.repeat(count - 1)}`],
]

test.each(chains)('accepts a chain of 64 %s and refuses 65', (_, repeat) => {
  expect(() => compile(repeat(64))).not.toThrow()
  expect(() => compile(repeat(65))).toThrow(invalid)
})

test('operators in the arguments of a call are a chain of their own', () => {
  const sum = `1${' + 1'.repeat(64)}`
  expect(evaluate(`size(range(${sum})) + size([${sum}])`)).toBe(66n)
})

test.each(['(', '[', '{', '!', '-', '[1].map(x, ', 'true ? 1 : ', 'size(', 'input['])(
  '4,000 characters of %s are refused',
  (text) => {
    const open = text.repeat(Math.ceil(4_000 / text.length)).slice(0, 4_000)
    expect(() => compile(open)).toThrow(invalid)
  },
)

test.each([
  ['parentheses', `${'('.repeat(1_999)}1${')'.repeat(1_999)}`],
  ['lists', `${'['.repeat(1_999)}1${']'.repeat(1_999)}`],
  ['negations', `${'!'.repeat(3_996)}true`],
  ['minus signs', `${'-'.repeat(3_999)}1`],
  ['additions', `1${'+1'.repeat(1_999)}`],
  ['fields', `input${'.a'.repeat(1_997)}`],
])('a complete expression of 4,000 characters of %s is refused', (_, source) => {
  expect(() => compile(source)).toThrow(invalid)
})

test('refuses source with half of a surrogate pair', () => {
  expect(() => compile('"\ud83d" == "a"')).toThrow(invalid)
})

const KEYS_IN_ORDER = ['', '10', '9', 'B', 'a', 'ab', 'é', '\uffee', '😀', '😁']

function toRecord(names: Array<string>): Record<string, JSONValue> {
  return Object.fromEntries(names.map((name) => [name, 1]))
}

test('a converted value has its keys in the order of code points at every depth', () => {
  const record = toRecord(KEYS_IN_ORDER.toReversed())
  const input = toExpressionValue({ value: { list: [record], ...record }, schema: {} })
  expect(evaluate('input.list[0].map(key, key)', input)).toEqual(KEYS_IN_ORDER)
  expect(evaluate('input.map(key, key).filter(key, key != "list")', input)).toEqual(KEYS_IN_ORDER)
})

test('a result has its keys in the order of code points when the next expression reads it', () => {
  const entries = KEYS_IN_ORDER.toReversed().map((name) => `"${name}": 1`)
  const map = `{${entries.join(', ')}}`
  const step = evaluate(`{"list": [${map}], "map": ${map}}`)
  expect(evaluate('input.list[0].map(key, key)', step)).toEqual(KEYS_IN_ORDER)
  expect(evaluate('input.map.map(key, key)', step)).toEqual(KEYS_IN_ORDER)
  expect(evaluate('input.map(key, key)', step)).toEqual(['list', 'map'])
})

test('whole numbers in a result stay whole numbers', () => {
  const step = evaluate('{"b": [1], "a": {"n": 2, "d": 2.0}}')
  expect(evaluate('input.b[0] + input.a.n', step)).toBe(3n)
  expect(evaluate('input.a.d + 1.0', step)).toBe(3)
})

test('a list that holds itself many times is sorted once', () => {
  let step = evaluate('[{"b": 1, "a": 2}]')
  for (let count = 0; count < 200; count++) {
    step = evaluate('[input, input]', step)
  }
  expect(evaluate('size(input)', step)).toBe(2n)
})

test.each([
  ['a text', '\ud83d'],
  ['a field', { a: ['b\ude00'] }],
  ['a field name', { '\ude00\ud83d': 1 }],
])('half of a surrogate pair in %s is refused both ways', (_, value) => {
  expect(() => toExpressionValue({ value, schema: {} })).toThrow(failed)
  expect(() => fromExpressionValue(value)).toThrow(failed)
})

test.each(['"a😀b".substring(2)', '["a😀b".substring(0, 2)]', '{"a": {"b": "😀".substring(1)}}'])(
  '%s fails, because its result has half of a surrogate pair',
  (source) => {
    expect(() => evaluate(source)).toThrow(failed)
  },
)

test('whole surrogate pairs are kept', () => {
  expect(evaluate('"a😀b".substring(1, 3)')).toBe('😀')
})
