import { expect, test } from 'vitest'

import { compileExpression, fromExpressionValue } from '../src/index.js'

function run(source: string): unknown {
  return fromExpressionValue(compileExpression({ source, variables: [] }).evaluate({}))
}

test.each([
  ['range(3)', [0, 1, 2]],
  ['range(0)', []],
  ['size(range(10000))', 10_000],
  ['range(3).map(i, i + 1)', [1, 2, 3]],
  ['least([3, 1, 2])', 1],
  ['greatest([3, 1, 2])', 3],
  ['least([2, 1.5, 3])', 1.5],
  ['greatest([2, 1.5, 3])', 3],
  ['least([3, 1]) + 1', 2],
  ['greatest(["a", "c", "b"])', 'c'],
  ['flatten([[1], [2, [3]]])', [1, 2, [3]]],
  ['flatten([1, [2]])', [1, 2]],
  ['cleanText("<b>a</b>  b\\u0007 ", 10)', 'a b'],
  ['cleanText("a\\u0007b\\u00a0\\n c", 10)', 'a b c'],
  ['cleanText("abcdef", 3)', 'abc'],
  ['truncate(" <b>", 3)', ' <b'],
  ['truncate("abc", 0)', ''],
  ['truncate("abc", 10)', 'abc'],
  ['truncate("a😀", 2)', 'a'],
  ['cleanText("a😀b", 3)', 'a😀'],
  ['localMinutes("1970-01-02T00:01")', 1441],
  ['localMinutes("1970-01-01T00:00") + 1', 1],
  ['isTimestamp("2026-11-06T08:32:00")', true],
  ['isTimestamp("2026-02-30T08:32:00")', false],
  ['isTimestamp("2026-11-06T08:32:00.5+01:00")', true],
  ['isTimestamp("2026-11-06T08:32:00Z")', true],
  ['isTimestamp("2028-02-29T23:59:59")', true],
  ['isTimestamp("2026-11-06T24:00:00")', false],
  ['isTimestamp("2026-11-06T08:32:60")', false],
  ['isTimestamp("2026-11-06T08:32:00+24:00")', false],
  ['isTimestamp("2026-11-06T08:32:00+01:60")', false],
  ['isTimestamp("2026-11-06T08:32")', false],
  ['isTimestamp("2026-11-06T08:32:00\\n")', false],
  ['isTimeZone("Europe/London")', true],
  ['isTimeZone("+01:00")', true],
  ['isTimeZone("Mars/Base")', false],
  ['isTimeZone("")', false],
  ['["a", "b"].join(",")', 'a,b'],
  ['"abc".substring(1)', 'bc'],
  ['"abc".indexOf("c")', 2],
])('%s', (source, expected) => {
  expect(run(source)).toEqual(expected)
})

test.each([
  'range(10001)',
  'range(-1)',
  'least([])',
  'greatest([])',
  'least([1, "a"])',
  'least([true])',
  'greatest([1.0, double("nan")])',
  'truncate("abc", -1)',
  'cleanText("abc", -1)',
  'cleanText([null, "a"][0], 1)',
  'localMinutes("2026-02-30T10:00")',
  'localMinutes("2026-12-30T24:00")',
  'localMinutes("2026-12-30T10:00Z")',
  'localMinutes("2026-13-01T10:00")',
])('%s fails', (source) => {
  expect(() => run(source)).toThrow(expect.objectContaining({ reason: 'EXPRESSION_FAILED' }))
})

const CLEANED: Array<[string, string]> = [
  ['', ''],
  ['a', 'a'],
  ['<b>a</b>', 'a'],
  ['<>a<>', 'a'],
  ['a<b', 'a<b'],
  ['a>b', 'a>b'],
  ['a<', 'a<'],
  ['<', '<'],
  ['>', '>'],
  ['<b>a<', 'a<'],
  ['<b>a<i', 'a<i'],
  ['<<b>a', 'a'],
  ['<a<b>c>d', 'c>d'],
  ['a<b<c', 'a<b<c'],
  ['><a>', '>'],
  ['<<a>b>c<', 'b>c<'],
  ['<a\n\u0000b>c', 'c'],
  ['<scr<x>ipt>a', 'ipt>a'],
  ['a <b> c', 'a c'],
  ['<b>😀</b>😀<', '😀😀<'],
  ['\ufeff a\u2028b\u3000 ', 'a b'],
]

test.each(CLEANED)('cleanText of %j is %j', (text, expected) => {
  const expression = compileExpression({ source: 'cleanText(text, 100)', variables: ['text'] })
  expect(expression.evaluate({ text })).toBe(expected)
})

test('cleanText takes a time that grows with the length only', () => {
  const expression = compileExpression({ source: 'cleanText(text, 10)', variables: ['text'] })
  const start = performance.now()
  expect(expression.evaluate({ text: '<'.repeat(200_000) })).toBe('<<<<<<<<<<')
  expect(performance.now() - start).toBeLessThan(100)
})
