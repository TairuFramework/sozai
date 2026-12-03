import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

import { checkGolden, type GoldenCase } from '../../../scripts/golden.js'
import {
  concatBytes,
  constantTimeEqual,
  decodeVarint,
  encodeVarint,
  equalBytes,
} from '../src/index.js'

const dir = dirname(fileURLToPath(import.meta.url))

function varintCases(): Array<GoldenCase> {
  const cases: Array<GoldenCase> = []
  for (const value of [0, 127, 128, 16383, 16384, Number.MAX_SAFE_INTEGER]) {
    const encoded = encodeVarint(value)
    cases.push({
      name: `varint-${value}`,
      input: { value },
      expected: { hex: Buffer.from(encoded).toString('hex'), decoded: decodeVarint(encoded) },
    })
  }
  return cases
}

test('golden: varints', () => checkGolden(join(dir, 'golden/varints.json'), varintCases()))

function byteCases(): Array<GoldenCase> {
  const comparisons = [
    { name: 'equal', a: '010203', b: '010203' },
    { name: 'unequal-first', a: '010203', b: '000203' },
    { name: 'unequal-middle', a: '010203', b: '010003' },
    { name: 'unequal-last', a: '010203', b: '010200' },
    { name: 'different-lengths', a: '01', b: '0100' },
    { name: 'empty-right', a: '01', b: '' },
    { name: 'empty-left', a: '', b: '01' },
    { name: 'empty-both', a: '', b: '' },
    { name: 'high-bits', a: '0080ff', b: '0080ff' },
    { name: 'repeated-differences', a: '0000', b: 'ffff' },
  ]
  const cases: Array<GoldenCase> = comparisons.map(({ name, a, b }) => {
    const left = Buffer.from(a, 'hex')
    const right = Buffer.from(b, 'hex')
    return {
      name: `compare-${name}`,
      input: { a, b },
      expected: {
        equalBytes: equalBytes(left, right),
        constantTimeEqual: constantTimeEqual(left, right),
      },
    }
  })
  for (const { name, parts } of [
    { name: 'zero', parts: [] },
    { name: 'one', parts: ['0102'] },
    { name: 'several-with-empty', parts: ['0102', '', '0304'] },
    { name: 'all-empty', parts: ['', ''] },
    { name: 'high-bits', parts: ['00', '80ff'] },
  ]) {
    cases.push({
      name: `concat-${name}`,
      input: { parts },
      expected: {
        hex: Buffer.from(concatBytes(parts.map((hex) => Buffer.from(hex, 'hex')))).toString('hex'),
      },
    })
  }
  return cases
}

test('golden: bytes', () => checkGolden(join(dir, 'golden/bytes.json'), byteCases()))
