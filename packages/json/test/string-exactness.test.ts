import { describe, expect, test } from 'vitest'

import { canonicalize, canonicalizeJSON, type JSONValue } from '../src/index.js'

function originalEncodeString(value: string): string {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new TypeError('Lone UTF-16 surrogate is not allowed')
      }
      index++
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new TypeError('Lone UTF-16 surrogate is not allowed')
    }
  }
  return JSON.stringify(value)
}

const cases: Array<[string, string]> = [
  ['empty', ''],
  ['ASCII', 'plain ASCII 0123456789'],
  ['BMP non-ASCII', 'é日本語\u2028\u2029\ud7ff\ue000\uffff'],
  ['lowest valid pair', '\ud800\udc00'],
  ['highest valid pair', '\udbff\udfff'],
  ['pairs at start, middle and end', '\ud83d\ude02a\ud800\udfffz\udbff\udc00'],
  ['high at start', '\ud800ab'],
  ['high in middle', 'a\ud800b'],
  ['high at last index', 'ab\udbff'],
  ['low at start', '\udc00ab'],
  ['low in middle', 'a\udfffb'],
  ['low at end', 'ab\udc00'],
  ['single high', '\ud800'],
  ['single low', '\udfff'],
  ['high followed by high', '\ud800\udbff'],
  ['low followed by high', '\udc00\ud800'],
  ['pair followed by high', '\ud800\udc00\udbff'],
  ['pair followed by low', '\ud800\udc00\udfff'],
  ['high followed by pair', '\ud800\udbff\udfff'],
  ['low followed by pair', '\udc00\ud800\udfff'],
  ['control characters', String.fromCharCode(...Array.from({ length: 32 }, (_, unit) => unit))],
  ['quotes and escapes', '"\\/\b\f\n\r\t'],
  ['literal escape text', '\\ud800\\udc00'],
  ['long ASCII', 'a'.repeat(2_300_000)],
  ['long high at end', `${'a'.repeat(2_300_000)}\ud800`],
  ['long low at end', `${'a'.repeat(2_300_000)}\udfff`],
  ['long valid pair at end', `${'a'.repeat(2_300_000)}\ud800\udc00`],
]

for (const serialize of [canonicalize, canonicalizeJSON]) {
  describe(`${serialize.name} string exactness`, () => {
    test.each(cases)('%s matches the original encoder for values and keys', (_label, value) => {
      const inputs: Array<JSONValue> = [value, [value], { value }, { [value]: 1 }]
      let encoded: string

      try {
        encoded = originalEncodeString(value)
      } catch (error) {
        expect(error).toBeInstanceOf(TypeError)

        for (const input of inputs) {
          expect(() => serialize(input)).toThrow(TypeError)
          expect(() => serialize(input)).toThrow('Lone UTF-16 surrogate is not allowed')
        }

        expect(() => canonicalize({ [value]: undefined })).toThrow(
          new TypeError('Lone UTF-16 surrogate is not allowed'),
        )
        return
      }

      const outputs = [encoded, `[${encoded}]`, `{"value":${encoded}}`, `{${encoded}:1}`]

      for (const [index, input] of inputs.entries()) {
        expect(serialize(input)).toBe(outputs[index])
      }
    })
  })
}
