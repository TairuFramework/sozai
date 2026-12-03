import { describe, expect, test } from 'vitest'

import { concatBytes, constantTimeEqual, equalBytes } from '../src/index.js'

for (const compare of [equalBytes, constantTimeEqual]) {
  describe(compare.name, () => {
    test('equal bytes', () => {
      expect(compare(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true)
    })

    test('unequal bytes at every position', () => {
      for (let index = 0; index < 3; index++) {
        const other = new Uint8Array([1, 2, 3])
        other[index] = 0
        expect(compare(new Uint8Array([1, 2, 3]), other)).toBe(false)
      }
    })

    test('different lengths', () => {
      expect(compare(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false)
      expect(compare(new Uint8Array([1]), new Uint8Array())).toBe(false)
      expect(compare(new Uint8Array(), new Uint8Array([1]))).toBe(false)
    })

    test('empty bytes', () => {
      expect(compare(new Uint8Array(), new Uint8Array())).toBe(true)
    })
  })
}

describe('concatBytes()', () => {
  test('zero parts creates a fresh empty array', () => {
    expect(concatBytes([])).toEqual(new Uint8Array())
    expect(concatBytes([])).not.toBe(concatBytes([]))
  })

  test('one part copies its bytes', () => {
    const part = new Uint8Array([1, 2])
    const result = concatBytes([part])
    expect(result).toEqual(part)
    expect(result.buffer).not.toBe(part.buffer)
    result[0] = 9
    expect(part[0]).toBe(1)
  })

  test('several parts including empty arrays and views never alias inputs', () => {
    const first = new Uint8Array([9, 1, 2, 9]).subarray(1, 3)
    const second = new Uint8Array([3, 4])
    const result = concatBytes([first, new Uint8Array(), second])
    expect(result).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(result.buffer).not.toBe(first.buffer)
    expect(result.buffer).not.toBe(second.buffer)
    first[0] = 8
    second[0] = 8
    expect(result).toEqual(new Uint8Array([1, 2, 3, 4]))
  })
})
