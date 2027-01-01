import { CodedError } from '@sozai/error'
import { expect, test } from 'vitest'

import {
  type CompileExpressionParams,
  compileExpression,
  type ExpressionRule,
  fromExpressionValue,
  toExpressionValue,
} from '../src/index.js'

function run(source: string, variables: Record<string, unknown> = {}): unknown {
  return fromExpressionValue(
    compileExpression({ source, variables: Object.keys(variables) }).evaluate(variables),
  )
}

function captureError(action: () => unknown): CodedError {
  try {
    action()
  } catch (error) {
    if (error instanceof CodedError) return error
    throw error
  }
  throw new Error('Expected an error')
}

test('evaluates the same expression with different variables', () => {
  const expression = compileExpression({ source: 'input.a + "!"', variables: ['input'] })
  expect(expression.evaluate({ input: { a: 'one' } })).toBe('one!')
  expect(expression.evaluate({ input: { a: 'two' } })).toBe('two!')
})

test('keeps the variables of expressions apart', () => {
  compileExpression({ source: 'first', variables: ['first'] })
  expect(() => compileExpression({ source: 'first', variables: ['second'] })).toThrow(
    expect.objectContaining({ reason: 'EXPRESSION_INVALID' }),
  )
})

test('builds objects and lists of mixed values', () => {
  const source = '{"name": input.name, "list": [1, "a", null, 1.5, true]}'
  expect(run(source, { input: { name: 'x' } })).toEqual({
    name: 'x',
    list: [1, 'a', null, 1.5, true],
  })
})

test('refuses an undeclared variable when compiling', () => {
  expect(() => compileExpression({ source: 'input.a', variables: [] })).toThrow(
    expect.objectContaining({ reason: 'EXPRESSION_INVALID' }),
  )
})

test.each([
  ['a syntax error', 'private_name +', []],
  ['an unknown function', 'private_name(1)', []],
  ['a function that is not in the list', '"private_name".matches("a")', []],
  ['a repeated key', '{"private_name": 1, "private_name": 2}', []],
  ['types that do not fit', '"private_name" + 1', []],
  ['a reserved variable name', '1', ['__proto__']],
  ['a variable name that CEL uses', '1', ['timestamp', 'string']],
  ['a repeated variable name', '1', ['private_name', 'private_name']],
])('refuses %s without showing it', (_, source, variables) => {
  const error = captureError(() => compileExpression({ source, variables }))
  expect(error).toMatchObject({ reason: 'EXPRESSION_INVALID' })
  expect(error.cause).toBeUndefined()
  expect(JSON.stringify(error.data)).not.toMatch(/private_name|__proto__/)
  expect(`${error.message}${error.stack}`).not.toMatch(/private_name|__proto__/)
})

test('refuses source over the limit', () => {
  expect(() => compileExpression({ source: '1+1+1', variables: [], maxCharacters: 4 })).toThrow(
    expect.objectContaining({ reason: 'EXPRESSION_INVALID' }),
  )
})

test.each<[ExpressionRule, string, Partial<CompileExpressionParams>?]>([
  ['length', '1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1', { maxCharacters: 10 }],
  ['syntax', '1 +'],
  ['syntax', ''],
  ['syntax', '"\\ud83d"'],
  ['syntax', '"\ud83d"'],
  ['syntax', '[1].map(1, 1)'],
  ['levels', `${'('.repeat(65)}1${')'.repeat(65)}`],
  ['operators', `1${' + 1'.repeat(65)}`],
  ['items', `[${'1,'.repeat(1_001)}]`],
  ['function', '"a".matches("a")'],
  ['function', 'other(1)'],
  ['function', 'input.string()'],
  ['key', '{"a": 1, "a": 2}'],
  ['key', '{"constructor": 1}'],
  ['key', '{input: 1}'],
  ['name', 'other'],
  ['name', 'int'],
  ['name', 'package'],
  ['name', '1', { variables: ['list'] }],
  ['type', '"a" + 1'],
  ['type', 'size(1)'],
  ['type', '1u'],
  ['type', 'b"a"'],
])('names the broken rule %s (%#)', (rule, source, params = {}) => {
  const error = captureError(() => compileExpression({ source, variables: ['input'], ...params }))
  expect(error.data).toEqual({ reason: 'EXPRESSION_INVALID', rule })
})

test('accepts source at the limit, and long source without a limit', () => {
  expect(compileExpression({ source: '1+1+1', variables: [], maxCharacters: 5 }).evaluate({})).toBe(
    3n,
  )
  expect(run(`1${' '.repeat(100_000)}`)).toBe(1)
})

test('an evaluation error carries no data', () => {
  const secret = 'private-value'
  const error = captureError(() => run('input.missing.x', { input: { secret } }))
  expect(error).toMatchObject({ reason: 'EXPRESSION_FAILED' })
  expect(error.cause).toBeUndefined()
  expect(`${error.message}${error.stack}`).not.toMatch(/private-value|input\.missing/)
})

test.each([
  'int(input.secret)',
  'double(input.secret)',
  'input[input.secret]',
  'input.secret + 1',
  'input.secret.substring(100)',
  'size(input.secret) / 0',
  'localMinutes(input.secret)',
])('%s fails without showing the value', (source) => {
  const error = captureError(() => run(source, { input: { secret: 'private-value' } }))
  expect(error).toMatchObject({ reason: 'EXPRESSION_FAILED' })
  expect(error.cause).toBeUndefined()
  expect(error.data).toEqual({ reason: 'EXPRESSION_FAILED' })
  expect(`${error.message}${error.stack}`).not.toMatch(/private-value|input/)
})

test.each(['constructor', '__proto__', 'prototype'])('cannot reach %s', (name) => {
  expect(() => run(`input.${name}`, { input: {} })).toThrow()
  expect(() => run(`input["${name}"]`, { input: {} })).toThrow(
    expect.objectContaining({ reason: 'EXPRESSION_FAILED' }),
  )
})

test.each(['constructor', '__proto__', 'prototype', 'size', 'get'])(
  'cannot reach %s of a converted value',
  (name) => {
    const input = toExpressionValue({ value: { a: 1 }, schema: {} })
    expect(() => run(`input.${name}`, { input })).toThrow()
    expect(() => run(`input["${name}"]`, { input })).toThrow(
      expect.objectContaining({ reason: 'EXPRESSION_FAILED' }),
    )
  },
)

test.each(['value', 'valueOf', 'constructor'])('a missing variable %s fails', (name) => {
  const expression = compileExpression({ source: name, variables: [name] })
  expect(() => expression.evaluate({})).toThrow(
    expect.objectContaining({ reason: 'EXPRESSION_FAILED' }),
  )
})

test.each(['input', '[input]', 'input.nested', 'input.nested + 1'])(
  '%s cannot be a promise',
  (source) => {
    const promise = Promise.resolve(1)
    const input = source.startsWith('input.nested') ? { nested: promise } : promise
    const expression = compileExpression({ source, variables: ['input'] })
    expect(() => expression.evaluate({ input })).toThrow(
      expect.objectContaining({ reason: 'EXPRESSION_FAILED' }),
    )
  },
)
