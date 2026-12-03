import { b64uFromUTF, b64uToUTF } from '@sozai/codec'
import { describe, expect, test } from 'vitest'

import { b64uFromJSON, b64uToJSON, canonicalStringify } from '../src/index.js'

test('JSON to base64url encoding and decoding', () => {
  const data = { foo: 'bar' }
  const encoded = b64uFromJSON(data)
  const decoded = b64uToJSON(encoded)
  expect(decoded).toEqual(data)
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

test('invalid UTF-8 propagates through b64uToJSON', () => {
  expect(() => b64uToJSON('_w')).toThrow(TypeError)
})
