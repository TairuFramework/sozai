import { equals } from 'uint8arrays'
import { describe, expect, test } from 'vitest'

import {
  b64uFromJSON,
  b64uFromUTF,
  b64uToJSON,
  b64uToUTF,
  canonicalStringify,
  fromB32,
  fromB64,
  fromB64atob,
  fromB64U,
  fromB64Uatob,
  fromUTF,
  toB32,
  toB64,
  toB64U,
  toUTF,
} from '../src/index.js'

describe('toB32() / fromB32()', () => {
  test('matches the lowercase unpadded RFC 4648 vectors', () => {
    for (const [text, encoded] of [
      ['', ''],
      ['f', 'my'],
      ['fo', 'mzxq'],
      ['foo', 'mzxw6'],
      ['foob', 'mzxw6yq'],
      ['fooba', 'mzxw6ytb'],
      ['foobar', 'mzxw6ytboi'],
    ] as const) {
      const bytes = fromUTF(text)
      expect(toB32(bytes)).toBe(encoded)
      expect(fromB32(encoded)).toEqual(bytes)
    }
  })

  test('round-trips random byte arrays of lengths 0 through 40', () => {
    for (let length = 0; length <= 40; length++) {
      const bytes = crypto.getRandomValues(new Uint8Array(length))
      const encoded = toB32(bytes)
      expect(encoded).toMatch(/^[a-z2-7]*$/)
      expect(encoded.length).toBe(Math.ceil((length * 8) / 5))
      expect(equals(fromB32(encoded), bytes)).toBe(true)
    }
  })

  test('rejects invalid characters in both modes without trimming', () => {
    for (const encoded of [
      'MZXQ',
      'my======',
      ' my',
      'my ',
      'm y',
      'my\n',
      '\tmy',
      ' ',
      'm1',
      'm0',
      'm8',
      'm!',
      'mé',
    ]) {
      expect(() => fromB32(encoded)).toThrow(new Error('Invalid base32 encoding'))
      expect(() => fromB32(encoded, { strict: false })).toThrow(
        new Error('Invalid base32 encoding'),
      )
    }
  })

  test('rejects impossible unpadded lengths in both modes', () => {
    for (const encoded of ['m', 'mzx', 'mzxw6y', 'aaaaaaaaa', 'aaaaaaaaaaa', 'aaaaaaaaaaaaaa']) {
      expect(() => fromB32(encoded)).toThrow(new Error('Invalid base32 encoding'))
      expect(() => fromB32(encoded, { strict: false })).toThrow(
        new Error('Invalid base32 encoding'),
      )
    }
  })

  test('rejects non-zero unused bits by default and in explicit strict mode', () => {
    for (const encoded of ['mz', 'mzxr', 'mzxw7', 'mzxw6yr', 'mzxw6ytboj']) {
      expect(() => fromB32(encoded)).toThrow(new Error('Invalid base32 encoding'))
      expect(() => fromB32(encoded, { strict: true })).toThrow(new Error('Invalid base32 encoding'))
    }
  })

  test('ignores non-zero unused bits when strict is false', () => {
    expect(fromB32('mz', { strict: false })).toEqual(fromUTF('f'))
    expect(fromB32('mzxr', { strict: false })).toEqual(fromUTF('fo'))
    expect(fromB32('mzxw7', { strict: false })).toEqual(fromUTF('foo'))
    expect(fromB32('mzxw6yr', { strict: false })).toEqual(fromUTF('foob'))
    expect(fromB32('mzxw6ytboj', { strict: false })).toEqual(fromUTF('foobar'))
  })
})

test('bytes to base64 encoding and decoding', () => {
  const bytes = new Uint8Array([1, 2, 3])
  const encoded = toB64(bytes)
  const decoded = fromB64(encoded)
  expect(equals(decoded, bytes)).toBe(true)
})

describe('toB64() padding', () => {
  test('emits no padding when byte length is multiple of 3', () => {
    expect(toB64(new Uint8Array([1, 2, 3]))).toBe('AQID')
  })

  test('emits single = when byte length mod 3 === 2', () => {
    expect(toB64(new Uint8Array([104, 105]))).toBe('aGk=')
  })

  test('emits double == when byte length mod 3 === 1', () => {
    expect(toB64(new Uint8Array([97]))).toBe('YQ==')
  })

  test('output matches strict base64 regex', () => {
    const re = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
    expect(re.test(toB64(new Uint8Array([1, 2, 3])))).toBe(true)
    expect(re.test(toB64(new Uint8Array([104, 105])))).toBe(true)
    expect(re.test(toB64(new Uint8Array([97])))).toBe(true)
  })
})

test('bytes to base64url encoding and decoding', () => {
  const bytes = new Uint8Array([1, 2, 3])
  const encoded = toB64U(bytes)
  const decoded = fromB64U(encoded)
  expect(equals(decoded, bytes)).toBe(true)
})

describe('toB64U() output', () => {
  test('emits no padding when byte length is a multiple of 3', () => {
    expect(toB64U(new Uint8Array([1, 2, 3]))).toBe('AQID')
  })

  test('emits no padding when byte length mod 3 === 2', () => {
    expect(toB64U(new Uint8Array([104, 105]))).toBe('aGk')
  })

  test('emits no padding when byte length mod 3 === 1', () => {
    expect(toB64U(new Uint8Array([97]))).toBe('YQ')
  })

  test('uses the URL-safe alphabet', () => {
    expect(toB64U(new Uint8Array([0xfb, 0xff]))).toBe('-_8')
  })

  test('output matches the strict unpadded base64url regex', () => {
    const re = /^[A-Za-z0-9_-]*$/
    expect(re.test(toB64U(new Uint8Array([1, 2, 3])))).toBe(true)
    expect(re.test(toB64U(new Uint8Array([104, 105])))).toBe(true)
    expect(re.test(toB64U(new Uint8Array([97])))).toBe(true)
    expect(re.test(toB64U(new Uint8Array([0xfb, 0xff])))).toBe(true)
  })

  test('round-trips through fromB64U at every residue length', () => {
    for (const bytes of [
      new Uint8Array([1, 2, 3]),
      new Uint8Array([104, 105]),
      new Uint8Array([97]),
    ]) {
      expect(equals(fromB64U(toB64U(bytes)), bytes)).toBe(true)
    }
  })
})

test('UTF string to base64url encoding and decoding', () => {
  const text = 'foo bar'
  const encoded = b64uFromUTF(text)
  const decoded = b64uToUTF(encoded)
  expect(decoded).toBe(text)
})

test('JSON to base64url encoding and decoding', () => {
  const data = { foo: 'bar' }
  const encoded = b64uFromJSON(data)
  const decoded = b64uToJSON(encoded)
  expect(decoded).toEqual(data)
})

describe('fromB64U()', () => {
  test('rejects input containing whitespace', () => {
    expect(() => fromB64U('aGVs bG8')).toThrow('Invalid base64url')
  })

  test('accepts input containing padding characters', () => {
    const bytes = new Uint8Array([104, 101, 108, 108, 111])
    expect(equals(fromB64U('aGVsbG8='), bytes)).toBe(true)
    expect(equals(fromB64U('aGk='), new Uint8Array([104, 105]))).toBe(true)
    expect(equals(fromB64U('YQ=='), new Uint8Array([97]))).toBe(true)
  })

  test('rejects input with padding in invalid position', () => {
    expect(() => fromB64U('aGVs=bG8')).toThrow('Invalid base64url')
    expect(() => fromB64U('aGVsbG8===')).toThrow('Invalid base64url')
  })

  test('rejects input containing standard base64 characters', () => {
    expect(() => fromB64U('aGVs+G8')).toThrow('Invalid base64url')
    expect(() => fromB64U('aGVs/G8')).toThrow('Invalid base64url')
  })

  test('rejects input containing invalid characters', () => {
    expect(() => fromB64U('aGVs!G8')).toThrow('Invalid base64url')
    expect(() => fromB64U('aGVs@bG8#')).toThrow('Invalid base64url')
  })

  test('accepts valid base64url input', () => {
    const bytes = new Uint8Array([72, 101, 108, 108, 111])
    const encoded = toB64U(bytes)
    expect(() => fromB64U(encoded)).not.toThrow()
  })

  test('accepts empty string', () => {
    expect(() => fromB64U('')).not.toThrow()
  })

  test('rejects a padding count that does not match dataLength % 4', () => {
    expect(() => fromB64U('YQ=')).toThrow('Invalid base64url')
    expect(() => fromB64U('A')).toThrow('Invalid base64url')
  })
})

describe('b64uToJSON()', () => {
  test('rejects deeply nested JSON exceeding depth limit', () => {
    const depth = 200
    const nested = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`
    const encoded = b64uFromUTF(nested)
    expect(() => b64uToJSON(encoded)).toThrow('exceeds maximum nesting depth')
  })

  test('rejects JSON at exactly depth 129', () => {
    const depth = 129
    const nested = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`
    const encoded = b64uFromUTF(nested)
    expect(() => b64uToJSON(encoded)).toThrow('exceeds maximum nesting depth')
  })

  test('accepts JSON at exactly depth 128', () => {
    const depth = 128
    const nested = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`
    const encoded = b64uFromUTF(nested)
    expect(b64uToJSON(encoded)).toBeDefined()
  })

  test('accepts JSON within depth limit', () => {
    const obj = { a: { b: { c: { d: 'value' } } } }
    const encoded = b64uFromJSON(obj)
    expect(b64uToJSON(encoded)).toEqual(obj)
  })
})

describe('canonicalStringify()', () => {
  test('produces deterministic key ordering', () => {
    const a = canonicalStringify({ z: 1, a: 2 })
    const b = canonicalStringify({ a: 2, z: 1 })
    expect(a).toBe(b)
    expect(a).toBe('{"a":2,"z":1}')
  })

  test('handles nested objects with deterministic ordering', () => {
    const result = canonicalStringify({ b: { d: 1, c: 2 }, a: 3 })
    expect(result).toBe('{"a":3,"b":{"c":2,"d":1}}')
  })

  test('handles arrays (preserves order)', () => {
    const result = canonicalStringify({ items: [3, 1, 2] })
    expect(result).toBe('{"items":[3,1,2]}')
  })

  test('handles primitive values', () => {
    expect(canonicalStringify('hello')).toBe('"hello"')
    expect(canonicalStringify(42)).toBe('42')
    expect(canonicalStringify(true)).toBe('true')
    expect(canonicalStringify(null)).toBe('null')
  })

  test('emits parseable JSON for a nested function', () => {
    const serialized = canonicalStringify({ a: () => {}, b: 1 })
    expect(serialized).toBe('{"b":1}')
    expect(JSON.parse(serialized)).toEqual({ b: 1 })
  })

  test('throws a TypeError on values with no canonical representation', () => {
    expect(() => canonicalStringify({ a: Number.NaN })).toThrow(TypeError)
    expect(() => canonicalStringify({ a: Number.NaN })).toThrow('NaN is not allowed')
    expect(() => canonicalStringify({ a: 1n })).toThrow(TypeError)
    expect(() => canonicalStringify({ a: 1n })).toThrow('BigInt is not allowed')
    expect(() => canonicalStringify({ a: Number.POSITIVE_INFINITY })).toThrow(TypeError)
    expect(() => canonicalStringify({ a: Number.POSITIVE_INFINITY })).toThrow(
      'Infinity is not allowed',
    )
  })

  test('throws a TypeError on a circular reference', () => {
    const value: Record<string, unknown> = {}
    value.self = value
    expect(() => canonicalStringify(value)).toThrow(TypeError)
    expect(() => canonicalStringify(value)).toThrow('Circular reference detected')
  })

  test('still throws when the value itself is not serializable', () => {
    expect(() => canonicalStringify(undefined)).toThrow(
      'Value has no canonical JSON representation',
    )
  })
})

describe('fromUTF() / toUTF()', () => {
  test('round-trips ASCII text', () => {
    const text = 'hello world'
    expect(toUTF(fromUTF(text))).toBe(text)
  })

  test('round-trips Unicode text', () => {
    const text = 'caf\u00e9 \u00fc\u00f1\u00efc\u00f6d\u00e9'
    expect(toUTF(fromUTF(text))).toBe(text)
  })

  test('round-trips multibyte characters', () => {
    const text = '\u4f60\u597d\u4e16\u754c'
    expect(toUTF(fromUTF(text))).toBe(text)
  })

  test('handles empty string', () => {
    const bytes = fromUTF('')
    expect(bytes.length).toBe(0)
    expect(toUTF(bytes)).toBe('')
  })

  test('fromUTF returns Uint8Array', () => {
    expect(fromUTF('test')).toBeInstanceOf(Uint8Array)
  })

  test('toUTF returns string', () => {
    expect(typeof toUTF(new Uint8Array([116, 101, 115, 116]))).toBe('string')
    expect(toUTF(new Uint8Array([116, 101, 115, 116]))).toBe('test')
  })

  test('round-trips a leading BOM instead of silently stripping it', () => {
    expect(toUTF(fromUTF('﻿hello'))).toBe('﻿hello')
  })

  test('round-trips a string that is only a BOM', () => {
    expect(toUTF(fromUTF('﻿'))).toBe('﻿')
  })

  test('base64url round-trip preserves a leading BOM', () => {
    expect(b64uToUTF(b64uFromUTF('﻿x'))).toBe('﻿x')
  })
})

describe('b64uFromJSON() canonicalize parameter', () => {
  test('canonicalize=true (default) produces deterministic output', () => {
    const a = b64uFromJSON({ z: 1, a: 2 })
    const b = b64uFromJSON({ a: 2, z: 1 })
    expect(a).toBe(b)
  })

  test('canonicalize=false uses standard JSON.stringify', () => {
    const result = b64uFromJSON({ z: 1, a: 2 }, false)
    const decoded = b64uToUTF(result)
    // JSON.stringify preserves insertion order
    expect(decoded).toBe('{"z":1,"a":2}')
  })

  test('canonicalize=true reorders keys', () => {
    const result = b64uFromJSON({ z: 1, a: 2 }, true)
    const decoded = b64uToUTF(result)
    expect(decoded).toBe('{"a":2,"z":1}')
  })
})

describe('toUTF() strictness', () => {
  test('throws on a lone invalid byte', () => {
    expect(() => toUTF(new Uint8Array([0xff]))).toThrow(TypeError)
  })

  test('throws on a truncated multibyte sequence rather than substituting U+FFFD', () => {
    expect(() => toUTF(new Uint8Array([0xc3, 0x28]))).toThrow(TypeError)
  })

  test('invalid UTF-8 propagates through b64uToUTF', () => {
    // '_w' is toB64U(new Uint8Array([0xff]))
    expect(() => b64uToUTF('_w')).toThrow(TypeError)
  })

  test('invalid UTF-8 propagates through b64uToJSON', () => {
    expect(() => b64uToJSON('_w')).toThrow(TypeError)
  })
})

describe('canonicalStringify() non-serializable values', () => {
  test('throws on undefined', () => {
    expect(() => canonicalStringify(undefined)).toThrow(TypeError)
  })

  test('throws on a function', () => {
    expect(() => canonicalStringify(() => {})).toThrow(TypeError)
  })

  test('throws on a symbol', () => {
    expect(() => canonicalStringify(Symbol('nope'))).toThrow(TypeError)
  })

  test('b64uFromJSON throws rather than encoding an empty string', () => {
    expect(() => b64uFromJSON(undefined as unknown as Record<string, unknown>)).toThrow(TypeError)
  })

  test('still drops object keys whose value is undefined', () => {
    expect(canonicalStringify({ a: undefined, b: 1 })).toBe('{"b":1}')
  })
})

describe('fromB64()', () => {
  test('rejects input containing embedded whitespace', () => {
    // Both paths silently strip the space and decode anyway without the guard.
    // Embedded whitespace is a corruption signal, unlike surrounding whitespace, which is
    // trimmed before validation.
    expect(() => fromB64('aGVs bG8=')).toThrow('Invalid base64')
  })

  test('tolerates surrounding whitespace', () => {
    // Real-world shapes: a trailing newline from a file/env var, and leading+trailing spaces.
    const bytes = new Uint8Array([104, 101, 108, 108, 111])
    expect(equals(fromB64('aGVsbG8=\n'), bytes)).toBe(true)
    expect(equals(fromB64('  aGVsbG8=  '), bytes)).toBe(true)
  })

  test('rejects input containing an embedded newline', () => {
    // Line-wrapped/PEM-style base64. Rejecting it is intentional.
    expect(() => fromB64('aGVs\nbG8=')).toThrow('Invalid base64')
  })

  test('rejects input containing base64url characters', () => {
    expect(() => fromB64('aGVs-bG8')).toThrow('Invalid base64')
    expect(() => fromB64('aGVs_bG8')).toThrow('Invalid base64')
  })

  test('rejects input containing invalid characters', () => {
    expect(() => fromB64('aGVs!bG8')).toThrow('Invalid base64')
    expect(() => fromB64('aGVs@bG8#')).toThrow('Invalid base64')
  })

  test('rejects input with padding in an invalid position', () => {
    expect(() => fromB64('aGVs=bG8')).toThrow('Invalid base64')
    expect(() => fromB64('aGVsbG8===')).toThrow('Invalid base64')
  })

  test('accepts padded standard base64', () => {
    expect(equals(fromB64('AQID'), new Uint8Array([1, 2, 3]))).toBe(true)
    expect(equals(fromB64('aGk='), new Uint8Array([104, 105]))).toBe(true)
    expect(equals(fromB64('YQ=='), new Uint8Array([97]))).toBe(true)
  })

  test('accepts the standard alphabet', () => {
    expect(equals(fromB64('+/8='), new Uint8Array([0xfb, 0xff]))).toBe(true)
  })

  test('accepts an empty string', () => {
    expect(() => fromB64('')).not.toThrow()
  })

  test('rejects whitespace-only input', () => {
    // Distinct from the empty string: trimming must not turn a non-empty, meaningless input
    // into a silently accepted empty result.
    expect(() => fromB64('   ')).toThrow('Invalid base64')
    expect(() => fromB64('\n')).toThrow('Invalid base64')
    expect(() => fromB64('\t')).toThrow('Invalid base64')
  })

  test('rejects a padding count that does not match dataLength % 4', () => {
    // The old regex checked alphabet and padding *shape* but not that the padding count
    // matched the data length, so these leaked past the guard and threw the decoder's own
    // error (SyntaxError / DOMException) instead of the documented Error.
    expect(() => fromB64('AB=')).toThrow('Invalid base64')
    expect(() => fromB64('A')).toThrow('Invalid base64')
    expect(() => fromB64('A==')).toThrow('Invalid base64')
    expect(() => fromB64('=')).toThrow('Invalid base64')
    expect(() => fromB64('AAAAA')).toThrow('Invalid base64')
  })
})

describe('canonical encoding enforcement', () => {
  const urlAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

  // Replace the last character of `encoded` with every alphabet character in turn, keeping the
  // ones that still decode to `bytes` under a lenient decode. That set is the malleability
  // class: distinct strings a decoder cannot tell apart.
  function variantsOf(encoded: string, bytes: Uint8Array): Array<string> {
    return Array.from(urlAlphabet, (char) => encoded.slice(0, -1) + char).filter((variant) => {
      try {
        return equals(fromB64U(variant, { strict: false }), bytes)
      } catch {
        return false
      }
    })
  }

  test('a one-byte tail has 16 lenient spellings and one canonical one', () => {
    const bytes = new Uint8Array([97])
    const encoded = toB64U(bytes)
    const variants = variantsOf(encoded, bytes)

    expect(variants).toHaveLength(16)
    expect(variants.filter((variant) => variant === encoded)).toHaveLength(1)
    for (const variant of variants) {
      if (variant === encoded) {
        expect(equals(fromB64U(variant), bytes)).toBe(true)
      } else {
        expect(() => fromB64U(variant)).toThrow('Invalid base64url')
      }
    }
  })

  test('a two-byte tail has 4 lenient spellings and one canonical one', () => {
    const bytes = new Uint8Array([104, 105])
    const encoded = toB64U(bytes)
    const variants = variantsOf(encoded, bytes)

    expect(variants).toHaveLength(4)
    for (const variant of variants) {
      if (variant === encoded) {
        expect(equals(fromB64U(variant), bytes)).toBe(true)
      } else {
        expect(() => fromB64U(variant)).toThrow('Invalid base64url')
      }
    }
  })

  test('a three-byte tail has no spare bits, so nothing to reject', () => {
    const bytes = new Uint8Array([1, 2, 3])
    const encoded = toB64U(bytes)
    expect(variantsOf(encoded, bytes)).toEqual([encoded])
    expect(equals(fromB64U(encoded), bytes)).toBe(true)
  })

  test('an Ed25519-shaped signature is malleable 16 ways without strict', () => {
    // 64 bytes leaves a one-byte tail, which is what made a base64url signature string unsafe
    // to use as an identity: all 16 spellings verify, but each is a distinct string.
    const signature = new Uint8Array(64).fill(7)
    const encoded = toB64U(signature)
    const variants = variantsOf(encoded, signature)

    expect(variants).toHaveLength(16)
    expect(variants.filter((variant) => variant !== encoded)).toHaveLength(15)
    for (const variant of variants) {
      expect(equals(fromB64U(variant, { strict: false }), signature)).toBe(true)
    }
  })

  test('strict: false restores the lenient decode', () => {
    expect(equals(fromB64U('YR', { strict: false }), new Uint8Array([97]))).toBe(true)
    expect(equals(fromB64('YR==', { strict: false }), new Uint8Array([97]))).toBe(true)
  })

  test('fromB64 enforces canonicality over the standard alphabet', () => {
    expect(() => fromB64('YR==')).toThrow('Invalid base64')
    expect(() => fromB64('aGm=')).toThrow('Invalid base64')
    expect(equals(fromB64('YQ=='), new Uint8Array([97]))).toBe(true)
    expect(equals(fromB64('aGk='), new Uint8Array([104, 105]))).toBe(true)
  })

  test('padding is a separate axis that strict does not collapse', () => {
    // Both spellings are canonical in their unused bits, so both decode under strict. A caller
    // needing one spelling per value has to re-encode; `strict` alone will not give it that.
    const bytes = new Uint8Array([97])
    expect(equals(fromB64U('YQ'), bytes)).toBe(true)
    expect(equals(fromB64U('YQ=='), bytes)).toBe(true)
    expect(toB64U(fromB64U('YQ'))).toBe(toB64U(fromB64U('YQ==')))
  })

  test('surrounding whitespace is still trimmed before the strict check', () => {
    expect(equals(fromB64('  YQ==  '), new Uint8Array([97]))).toBe(true)
    expect(() => fromB64('  YR==  ')).toThrow('Invalid base64')
  })
})

// Node 24 ships no `Uint8Array` base64 methods, so the codec runs the `atob` fallback there for
// real — every other test in this file exercises that path end to end on Node 24, and the native
// path on Node 26. The two tests below instead *delete* the natives to force the fallback on a
// runtime that has them; there is nothing to delete on Node 24, so they are skipped there rather
// than failing (or, worse, silently no-opping into a test that asserts nothing).
const HAS_NATIVE_BASE64 =
  typeof Uint8Array.prototype.toBase64 === 'function' && typeof Uint8Array.fromBase64 === 'function'

describe('atob fallback path', () => {
  test('fromB64atob decodes padded standard base64', () => {
    expect(equals(fromB64atob('AQID'), new Uint8Array([1, 2, 3]))).toBe(true)
    expect(equals(fromB64atob('YQ=='), new Uint8Array([97]))).toBe(true)
  })

  test('fromB64Uatob decodes unpadded base64url', () => {
    expect(equals(fromB64Uatob('YQ'), new Uint8Array([97]))).toBe(true)
    expect(equals(fromB64Uatob('aGk'), new Uint8Array([104, 105]))).toBe(true)
  })

  test('fromB64Uatob still decodes padded base64url', () => {
    expect(equals(fromB64Uatob('YQ=='), new Uint8Array([97]))).toBe(true)
  })

  test('fromB64Uatob maps the URL-safe alphabet', () => {
    expect(equals(fromB64Uatob('-_8'), new Uint8Array([0xfb, 0xff]))).toBe(true)
  })

  test.skipIf(!HAS_NATIVE_BASE64)(
    'the encode fallback produces the same unpadded output as the native path',
    () => {
      const cases = [
        new Uint8Array([1, 2, 3]),
        new Uint8Array([104, 105]),
        new Uint8Array([97]),
        new Uint8Array([0xfb, 0xff]),
      ]
      const native = cases.map((bytes) => toB64U(bytes))

      const descriptor = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64')
      if (descriptor == null) {
        throw new Error('expected a native toBase64 to remove')
      }
      Reflect.deleteProperty(Uint8Array.prototype, 'toBase64')
      try {
        expect(typeof Uint8Array.prototype.toBase64).not.toBe('function')
        expect(cases.map((bytes) => toB64U(bytes))).toEqual(native)
        expect(native).toEqual(['AQID', 'aGk', 'YQ', '-_8'])
      } finally {
        Object.defineProperty(Uint8Array.prototype, 'toBase64', descriptor)
      }
    },
  )

  test.skipIf(!HAS_NATIVE_BASE64)(
    'the decode fallback (fromB64atob / fromB64Uatob) actually runs and is correct',
    () => {
      // The test above only ever deletes the encode *method* (Uint8Array.prototype.toBase64).
      // It never deletes the decode *static* (Uint8Array.fromBase64), so fromB64/fromB64U always
      // took the native branch and src/index.ts's fromB64atob(trimmed)/fromB64Uatob(...) lines
      // never executed. Deleting both natives here forces the fallback decode path to run.
      const toBase64Descriptor = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64')
      const fromBase64Descriptor = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64')
      if (toBase64Descriptor == null || fromBase64Descriptor == null) {
        throw new Error('expected native toBase64/fromBase64 to remove')
      }
      Reflect.deleteProperty(Uint8Array.prototype, 'toBase64')
      Reflect.deleteProperty(Uint8Array, 'fromBase64')
      try {
        expect(typeof Uint8Array.prototype.toBase64).not.toBe('function')
        expect(typeof Uint8Array.fromBase64).not.toBe('function')

        const bytes = new Uint8Array([104, 101, 108, 108, 111])
        // atob() strips ASCII whitespace itself, so this alone doesn't prove trimming is
        // load-bearing — fromB64atob(trimmed) and fromB64atob(base64) are indistinguishable here.
        expect(equals(fromB64('  aGVsbG8=  '), bytes)).toBe(true)
        // NBSP is stripped by trim() but rejected by atob() — this only passes if the trimmed
        // string is what reaches the fallback decoder.
        expect(equals(fromB64(' aGVsbG8= '), bytes)).toBe(true)
        expect(equals(fromB64U('aGVsbG8='), bytes)).toBe(true)
        expect(equals(fromB64U('aGVsbG8'), bytes)).toBe(true)

        expect(() => fromB64('aGVs bG8=')).toThrow('Invalid base64')
        expect(() => fromB64U('aGVs bG8')).toThrow('Invalid base64url')
      } finally {
        Object.defineProperty(Uint8Array.prototype, 'toBase64', toBase64Descriptor)
        Object.defineProperty(Uint8Array, 'fromBase64', fromBase64Descriptor)
      }
    },
  )
})

// The fallback path runs on React Native's Hermes, which ships no `Uint8Array` base64 methods.
// Node's `Buffer` is an independent oracle on every Node version.
function withoutNativeBase64(run: () => void): void {
  const toBase64Descriptor = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64')
  const fromBase64Descriptor = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64')
  Reflect.deleteProperty(Uint8Array.prototype, 'toBase64')
  Reflect.deleteProperty(Uint8Array, 'fromBase64')
  try {
    expect(typeof Uint8Array.prototype.toBase64).not.toBe('function')
    expect(typeof Uint8Array.fromBase64).not.toBe('function')
    run()
  } finally {
    if (toBase64Descriptor != null) {
      Object.defineProperty(Uint8Array.prototype, 'toBase64', toBase64Descriptor)
    }
    if (fromBase64Descriptor != null) {
      Object.defineProperty(Uint8Array, 'fromBase64', fromBase64Descriptor)
    }
  }
}

function patternBytes(length: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(length)
  for (let index = 0; index < length; index++) {
    bytes[index] = (index * 131 + seed * 17 + (index >>> 8)) & 0xff
  }
  return bytes
}

function fallbackCases(): Array<Uint8Array> {
  const cases: Array<Uint8Array> = []
  for (let length = 0; length <= 70; length++) {
    cases.push(patternBytes(length, length))
  }
  for (const length of [4095, 4096, 4097, 8191, 8192, 8193, 1024, 32 * 1024, 32 * 1024 + 7]) {
    cases.push(patternBytes(length, length))
  }
  cases.push(Uint8Array.from({ length: 256 }, (_, index) => index))
  cases.push(Uint8Array.from({ length: 256 }, (_, index) => 255 - index))
  // A view into a larger buffer: only its own bytes may be encoded.
  cases.push(patternBytes(6000, 3).subarray(5, 4106))
  return cases
}

describe('base64 fallback path matches Buffer', () => {
  test('toB64 and toB64U encode every case like Buffer', () => {
    withoutNativeBase64(() => {
      for (const bytes of fallbackCases()) {
        const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        expect(toB64(bytes)).toBe(buffer.toString('base64'))
        expect(toB64U(bytes)).toBe(buffer.toString('base64url'))
      }
    })
  })

  test('fromB64 and fromB64U decode every case like Buffer', () => {
    withoutNativeBase64(() => {
      for (const bytes of fallbackCases()) {
        const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const padded = buffer.toString('base64')
        const unpadded = buffer.toString('base64url')
        expect(equals(fromB64(padded), bytes)).toBe(true)
        expect(equals(fromB64U(unpadded), bytes)).toBe(true)
        expect(equals(fromB64U(padded.replace(/\+/g, '-').replace(/\//g, '_')), bytes)).toBe(true)
      }
    })
  })

  test('the decode seams return plain byte arrays', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index)
    const encoded = Buffer.from(bytes).toString('base64')
    const decoded = fromB64atob(encoded)
    expect(decoded).toBeInstanceOf(Uint8Array)
    expect(decoded.byteOffset).toBe(0)
    expect(equals(decoded, bytes)).toBe(true)
    expect(equals(fromB64Uatob(Buffer.from(bytes).toString('base64url')), bytes)).toBe(true)
  })
})
