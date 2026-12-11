import { describe, expect, test } from 'vitest'

import { fromB64, fromB64U } from '../src/index.js'

const LENGTH = 8_000_000

const codecs = [
  {
    name: 'fromB64()',
    decode: fromB64,
    extra: '+',
    message: 'Invalid base64 encoding',
    loose: /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}(?:==)?|[A-Za-z0-9+/]{3}=?)?$/,
    strict:
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw](?:==)?|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=?)?$/,
  },
  {
    name: 'fromB64U()',
    decode: fromB64U,
    extra: '-',
    message: 'Invalid base64url encoding',
    loose: /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}(?:==)?|[A-Za-z0-9_-]{3}=?)?$/,
    strict:
      /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-][AQgw](?:==)?|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048]=?)?$/,
  },
]

function accepts(decode: () => Uint8Array): boolean {
  try {
    decode()
    return true
  } catch {
    return false
  }
}

function wordsUpTo(alphabet: Array<string>, length: number): Array<string> {
  const words = ['']
  let previous = ['']
  for (let size = 1; size <= length; size++) {
    previous = previous.flatMap((word) => alphabet.map((character) => word + character))
    words.push(...previous)
  }
  return words
}

describe.each(codecs)('$name', ({ decode, extra, message, loose, strict }) => {
  test.each([true, false])('decodes millions of characters (strict %s)', (isStrict) => {
    expect(decode('A'.repeat(LENGTH), { strict: isStrict })).toHaveLength((LENGTH / 4) * 3)
    expect(decode(`${'A'.repeat(LENGTH)}AA==`, { strict: isStrict })).toHaveLength(
      (LENGTH / 4) * 3 + 1,
    )
  })

  test('rejects an invalid character inside millions of characters', () => {
    const half = 'A'.repeat(LENGTH / 2)
    for (const invalid of ['!', '=', '\n']) {
      expect(() => decode(`${half}${invalid}AAA${half}`)).toThrow(message)
    }
  })

  test('accepts exactly the grouped base64 grammar', () => {
    const words = wordsUpTo(['A', 'B', extra, '=', '!'], 6)
    const wrong = words.filter(
      (word) =>
        accepts(() => decode(word)) !== strict.test(word) ||
        accepts(() => decode(word, { strict: false })) !== loose.test(word),
    )
    expect(wrong).toEqual([])
  })
})
