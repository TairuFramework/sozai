import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

import { checkGolden, type GoldenCase } from '../../../scripts/golden.js'
import { decodeVarint, encodeVarint } from '../src/index.js'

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
