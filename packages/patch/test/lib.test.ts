import { describe, expect, test } from 'vitest'

import { applyPatches, PatchError, type PatchOperation } from '../src/index.js'

describe('applyPatches()', () => {
  test('should apply add operations', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    applyPatches(data, [{ op: 'add', path: '/foo/baz', value: 2 }])
    expect(data).toEqual({ foo: { bar: 1, baz: 2 } })
  })

  describe('set operations', () => {
    test('should apply on existing path', () => {
      const data: Record<string, unknown> = { foo: { bar: 1, baz: 1 } }
      applyPatches(data, [{ op: 'set', path: '/foo/baz', value: 2 }])
      expect(data).toEqual({ foo: { bar: 1, baz: 2 } })
    })

    test('should apply on non-existent path', () => {
      const data: Record<string, unknown> = { foo: { bar: 1 } }
      applyPatches(data, [{ op: 'set', path: '/foo/baz', value: 2 }])
      expect(data).toEqual({ foo: { bar: 1, baz: 2 } })
    })

    test('should set values on arrays', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'set', path: '/items/1', value: 99 }])
      expect(data.items).toEqual([1, 99, 3])
    })
  })

  test('should apply remove operations', () => {
    const data: Record<string, unknown> = { foo: { bar: 1, baz: 2 } }
    applyPatches(data, [{ op: 'remove', path: '/foo/baz' }])
    expect(data).toEqual({ foo: { bar: 1 } })
  })

  test('should apply replace operations', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    applyPatches(data, [{ op: 'replace', path: '/foo/bar', value: 2 }])
    expect(data).toEqual({ foo: { bar: 2 } })
  })

  test('should apply copy operations', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    applyPatches(data, [{ op: 'copy', from: '/foo/bar', path: '/foo/baz' }])
    expect(data).toEqual({ foo: { bar: 1, baz: 1 } })
  })

  test('should apply move operations', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    applyPatches(data, [{ op: 'move', from: '/foo/bar', path: '/foo/baz' }])
    expect(data).toEqual({ foo: { baz: 1 } })
  })

  test('should apply multiple operations in sequence', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    applyPatches(data, [
      { op: 'add', path: '/foo/baz', value: 2 },
      { op: 'replace', path: '/foo/bar', value: 3 },
      { op: 'remove', path: '/foo/baz' },
    ])
    expect(data).toEqual({ foo: { bar: 3 } })
  })

  test('should throw on invalid operations', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    // @ts-expect-error invalid operation
    expect(() => applyPatches(data, [{ op: 'invalid', path: '/foo/bar' }])).toThrow(PatchError)
  })

  test('should throw on non-existent paths for replace/remove', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() => applyPatches(data, [{ op: 'replace', path: '/foo/baz', value: 2 }])).toThrow(
      PatchError,
    )
    expect(() => applyPatches(data, [{ op: 'remove', path: '/foo/baz' }])).toThrow(PatchError)
  })

  test('should not throw on non-existent paths for replace/remove if strict is false', () => {
    const replaceData: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() =>
      applyPatches(replaceData, [{ op: 'replace', path: '/foo/baz', value: 2 }], false),
    ).not.toThrow()

    const removeData: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() =>
      applyPatches(removeData, [{ op: 'remove', path: '/foo/baz' }], false),
    ).not.toThrow()
    expect(removeData).toEqual({ foo: { bar: 1 } })
  })

  test('non-strict remove of a missing leaf key is a no-op', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() =>
      applyPatches(data, [{ op: 'remove', path: '/foo/nonexistent' }], false),
    ).not.toThrow()
    expect(data).toEqual({ foo: { bar: 1 } })
  })

  test('non-strict remove of a missing parent path does not crash', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() => applyPatches(data, [{ op: 'remove', path: '/foo/nope/bar' }], false)).not.toThrow()
    expect(data).toEqual({ foo: { bar: 1 } })
  })

  test('non-strict remove of a 3+ level missing parent path is a no-op', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() => applyPatches(data, [{ op: 'remove', path: '/foo/a/b/c' }], false)).not.toThrow()
    expect(data).toEqual({ foo: { bar: 1 } })
  })

  test('non-strict copy with missing from does not throw and creates no target', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() =>
      applyPatches(data, [{ op: 'copy', from: '/foo/nonexistent', path: '/foo/baz' }], false),
    ).not.toThrow()
    expect(data).toEqual({ foo: { bar: 1 } })
  })

  test('non-strict move with missing from does not throw and leaves data unchanged', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() =>
      applyPatches(data, [{ op: 'move', from: '/foo/nonexistent', path: '/foo/baz' }], false),
    ).not.toThrow()
    expect(data).toEqual({ foo: { bar: 1 } })
  })

  test('should replace on existing object key for add (RFC)', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    applyPatches(data, [{ op: 'add', path: '/foo/bar', value: 2 }])
    expect(data).toEqual({ foo: { bar: 2 } })
  })

  test('should not throw on existing paths for add if strict is false', () => {
    const data: Record<string, unknown> = { foo: { bar: 1 } }
    expect(() =>
      applyPatches(data, [{ op: 'add', path: '/foo/bar', value: 2 }], false),
    ).not.toThrow()
  })

  describe('test operations', () => {
    test('should pass when values match exactly', () => {
      const data: Record<string, unknown> = { foo: { bar: 1, baz: 'test' } }
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo/bar', value: 1 }])).not.toThrow()
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/foo/baz', value: 'test' }]),
      ).not.toThrow()
    })

    test('should pass for null values', () => {
      const data: Record<string, unknown> = { foo: null }
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo', value: null }])).not.toThrow()
    })

    test('should pass for array elements', () => {
      const data: Record<string, unknown> = { items: [1, 'two', null] }
      expect(() => applyPatches(data, [{ op: 'test', path: '/items/0', value: 1 }])).not.toThrow()
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/items/1', value: 'two' }]),
      ).not.toThrow()
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/items/2', value: null }]),
      ).not.toThrow()
    })

    test('should pass for nested objects', () => {
      const data: Record<string, unknown> = { user: { name: 'John', age: 30 } }
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/user/name', value: 'John' }]),
      ).not.toThrow()
    })

    test('should fail when values do not match', () => {
      const data: Record<string, unknown> = { foo: { bar: 1 } }
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo/bar', value: 2 }])).toThrow(
        PatchError,
      )
      try {
        applyPatches(data, [{ op: 'test', path: '/foo/bar', value: 2 }])
      } catch (error) {
        expect((error as PatchError).code).toBe('TEST_FAILED')
      }
    })

    test('should fail for type mismatches', () => {
      const data: Record<string, unknown> = { foo: 1 }
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo', value: '1' }])).toThrow(
        PatchError,
      )
    })

    test('should fail for null vs undefined', () => {
      const data: Record<string, unknown> = { foo: null }
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo', value: undefined }])).toThrow(
        PatchError,
      )
    })

    test('should fail when path does not exist', () => {
      const data: Record<string, unknown> = { foo: { bar: 1 } }
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo/baz', value: 1 }])).toThrow(
        PatchError,
      )
      try {
        applyPatches(data, [{ op: 'test', path: '/foo/baz', value: 1 }])
      } catch (error) {
        expect((error as PatchError).code).toBe('PATH_NOT_FOUND')
      }
    })

    test('should handle NaN values correctly', () => {
      const data: Record<string, unknown> = { foo: Number.NaN }
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/foo', value: Number.NaN }]),
      ).not.toThrow()
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo', value: 0 }])).toThrow(PatchError)
    })

    test('treats +0 and -0 as equal (JSON equality)', () => {
      const data: Record<string, unknown> = { foo: +0 }
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo', value: +0 }])).not.toThrow()
      expect(() => applyPatches(data, [{ op: 'test', path: '/foo', value: -0 }])).not.toThrow()
    })

    test('passes on deep-equal objects and arrays', () => {
      const data: Record<string, unknown> = { a: { x: [1, 2], y: 'z' } }
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/a', value: { x: [1, 2], y: 'z' } }]),
      ).not.toThrow()
    })

    test('fails on deep-unequal objects', () => {
      const data: Record<string, unknown> = { a: { x: [1, 2] } }
      expect(() => applyPatches(data, [{ op: 'test', path: '/a', value: { x: [1, 3] } }])).toThrow(
        PatchError,
      )
    })

    test('should abort entire patch on test failure', () => {
      const data: Record<string, unknown> = { foo: 1, bar: 2 }
      expect(() =>
        applyPatches(data, [
          { op: 'test', path: '/foo', value: 1 },
          { op: 'test', path: '/bar', value: 3 },
          { op: 'replace', path: '/foo', value: 99 },
        ]),
      ).toThrow(PatchError)
      expect(data.foo).toBe(1)
    })
  })

  describe('atomicity', () => {
    test('mutation before a later failure leaves input unchanged', () => {
      const data: Record<string, unknown> = { foo: 1, bar: 2 }
      expect(() =>
        applyPatches(data, [
          { op: 'replace', path: '/foo', value: 99 },
          { op: 'test', path: '/bar', value: 3 },
        ]),
      ).toThrow(PatchError)
      expect(data).toEqual({ foo: 1, bar: 2 })
    })
  })

  describe('root path operations', () => {
    test('test on the whole document (empty pointer) passes on match', () => {
      const data: Record<string, unknown> = { original: 'value' }
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '', value: { original: 'value' } }]),
      ).not.toThrow()
    })

    test('test on the whole document fails on mismatch', () => {
      const data: Record<string, unknown> = { original: 'value' }
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '', value: { original: 'other' } }]),
      ).toThrow(PatchError)
    })

    test('mutating the root is rejected clearly', () => {
      const data: Record<string, unknown> = { a: 1 }
      expect(() => applyPatches(data, [{ op: 'replace', path: '', value: { b: 2 } }])).toThrow(
        'Root mutation unsupported',
      )
      expect(data).toEqual({ a: 1 })
    })
  })

  describe('empty string property keys', () => {
    test('should handle empty string keys in objects', () => {
      const data: Record<string, unknown> = { '': 'empty key', foo: 'bar' }
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/', value: 'empty key' }]),
      ).not.toThrow()

      applyPatches(data, [{ op: 'replace', path: '/', value: 'new value' }])
      expect(data['']).toBe('new value')
    })

    test('should add properties with empty string keys', () => {
      const data: Record<string, unknown> = { foo: 'bar' }
      applyPatches(data, [{ op: 'add', path: '/', value: 'empty key value' }])
      expect(data['']).toBe('empty key value')
    })
  })

  describe('advanced JSON Pointer escape sequences', () => {
    test('should handle complex escape sequences', () => {
      const data: Record<string, unknown> = {
        'a/b': 'slash value',
        'c~d': 'tilde value',
        'e~f/g': 'mixed value',
        '~/~': 'multiple escapes',
      }

      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/a~1b', value: 'slash value' }]),
      ).not.toThrow()
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/c~0d', value: 'tilde value' }]),
      ).not.toThrow()
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/e~0f~1g', value: 'mixed value' }]),
      ).not.toThrow()
      expect(() =>
        applyPatches(data, [{ op: 'test', path: '/~0~1~0', value: 'multiple escapes' }]),
      ).not.toThrow()
    })

    test('should handle nested objects with special characters', () => {
      const data: Record<string, unknown> = {
        'special/chars': {
          '~tilde': 'value',
          '/slash': 'another',
        },
      }

      applyPatches(data, [{ op: 'replace', path: '/special~1chars/~0tilde', value: 'updated' }])
      expect((data['special/chars'] as Record<string, unknown>)['~tilde']).toBe('updated')
    })
  })

  describe('array operations', () => {
    test('should add elements to arrays', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'add', path: '/items/3', value: 4 }])
      expect(data.items).toEqual([1, 2, 3, 4])
    })

    test('should remove elements from arrays', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'remove', path: '/items/1' }])
      expect(data.items).toEqual([1, 3])
    })

    test('should replace elements in arrays', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'replace', path: '/items/1', value: 99 }])
      expect(data.items).toEqual([1, 99, 3])
    })

    test('should handle multiple array operations in sequence', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [
        { op: 'add', path: '/items/3', value: 4 },
        { op: 'replace', path: '/items/0', value: 10 },
        { op: 'remove', path: '/items/2' },
      ])
      expect(data.items).toEqual([10, 2, 4])
    })

    test('should handle nested arrays', () => {
      const data: Record<string, unknown> = {
        matrix: [
          [1, 2],
          [3, 4],
        ],
      }
      applyPatches(data, [{ op: 'replace', path: '/matrix/0/1', value: 99 }])
      expect(data.matrix).toEqual([
        [1, 99],
        [3, 4],
      ])
    })

    test('should handle arrays with objects', () => {
      const data: Record<string, unknown> = { users: [{ name: 'John' }, { name: 'Jane' }] }
      applyPatches(data, [{ op: 'replace', path: '/users/0/name', value: 'Bob' }])
      expect((data.users as Array<Record<string, unknown>>)[0]?.name).toBe('Bob')
    })

    test('should throw on invalid array index for add', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      expect(() => applyPatches(data, [{ op: 'add', path: '/items/10', value: 4 }])).toThrow(
        PatchError,
      )
    })

    test('should throw on negative array index', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      expect(() => applyPatches(data, [{ op: 'add', path: '/items/-1', value: 4 }])).toThrow(
        PatchError,
      )
    })
  })

  describe('add insert semantics', () => {
    test('inserts before an existing index', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'add', path: '/items/1', value: 99 }])
      expect(data.items).toEqual([1, 99, 2, 3])
    })

    test('appends with the - token', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'add', path: '/items/-', value: 4 }])
      expect(data.items).toEqual([1, 2, 3, 4])
    })

    test('append at index === length still works', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'add', path: '/items/3', value: 4 }])
      expect(data.items).toEqual([1, 2, 3, 4])
    })

    test('set overwrites an index (no insert)', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'set', path: '/items/1', value: 99 }])
      expect(data.items).toEqual([1, 99, 3])
    })
  })

  describe('op-aware array bounds', () => {
    test('remove at index === length throws (reaches deletePath bound)', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      let caught: unknown
      try {
        applyPatches(data, [{ op: 'remove', path: '/items/3' }], false)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(PatchError)
      expect((caught as PatchError).code).toBe('INVALID_INDEX')
      expect(data.items).toEqual([1, 2, 3])
    })

    test('replace at index === length throws (does not append)', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      expect(() =>
        applyPatches(data, [{ op: 'replace', path: '/items/3', value: 9 }], false),
      ).toThrow(PatchError)
      expect(data.items).toEqual([1, 2, 3])
    })
  })

  describe('copy operations edge cases', () => {
    test('should throw when source path does not exist', () => {
      const data: Record<string, unknown> = { foo: { bar: 1 } }
      expect(() =>
        applyPatches(data, [{ op: 'copy', from: '/foo/nonexistent', path: '/foo/baz' }]),
      ).toThrow(PatchError)
      try {
        applyPatches(data, [{ op: 'copy', from: '/foo/nonexistent', path: '/foo/baz' }])
      } catch (error) {
        expect((error as PatchError).code).toBe('PATH_NOT_FOUND')
      }
    })

    test('should copy nested objects', () => {
      const data: Record<string, unknown> = { original: { nested: { value: 42 } } }
      applyPatches(data, [{ op: 'copy', from: '/original/nested', path: '/copy' }])
      expect(data.copy).toEqual({ value: 42 })
    })

    test('should copy array elements', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'copy', from: '/items/1', path: '/backup' }])
      expect(data.backup).toBe(2)
    })

    test('should copy between arrays', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'copy', from: '/items/0', path: '/items/3' }])
      expect(data.items).toEqual([1, 2, 3, 1])
    })
  })

  describe('move operations edge cases', () => {
    test('should throw when source path does not exist', () => {
      const data: Record<string, unknown> = { foo: { bar: 1 } }
      expect(() =>
        applyPatches(data, [{ op: 'move', from: '/foo/nonexistent', path: '/foo/baz' }]),
      ).toThrow(PatchError)
      try {
        applyPatches(data, [{ op: 'move', from: '/foo/nonexistent', path: '/foo/baz' }])
      } catch (error) {
        expect((error as PatchError).code).toBe('PATH_NOT_FOUND')
      }
    })

    test('should move nested objects', () => {
      const data: Record<string, unknown> = { original: { nested: { value: 42 } } }
      applyPatches(data, [{ op: 'move', from: '/original/nested', path: '/moved' }])
      expect(data.moved).toEqual({ value: 42 })
      expect((data.original as Record<string, unknown>).nested).toBeUndefined()
    })

    test('should move array elements', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'move', from: '/items/1', path: '/backup' }])
      expect(data.backup).toBe(2)
      expect(data.items).toEqual([1, 3])
    })

    test('should move between arrays', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      applyPatches(data, [{ op: 'move', from: '/items/0', path: '/items/2' }])
      expect(data.items).toEqual([2, 3, 1])
    })

    test('should move properties within same object', () => {
      const data: Record<string, unknown> = { a: 1, b: 2 }
      applyPatches(data, [{ op: 'move', from: '/a', path: '/c' }])
      expect(data).toEqual({ b: 2, c: 1 })
    })
  })

  describe('copy/move reference safety', () => {
    test('copy produces an independent subtree', () => {
      const data: Record<string, unknown> = { src: { n: 1 }, dst: {} }
      applyPatches(data, [{ op: 'copy', from: '/src', path: '/dst/copied' }])
      applyPatches(data, [{ op: 'replace', path: '/src/n', value: 2 }])
      expect((data.dst as Record<string, Record<string, unknown>>).copied?.n).toBe(1)
    })

    test('move rejects moving into own descendant', () => {
      const data: Record<string, unknown> = { a: { b: { c: 1 } } }
      expect(() => applyPatches(data, [{ op: 'move', from: '/a', path: '/a/b/moved' }])).toThrow(
        PatchError,
      )
    })

    test('move with identical from and path is a permitted no-op (RFC 6902 §4.4)', () => {
      const data: Record<string, unknown> = { a: { b: 1 } }
      expect(() => applyPatches(data, [{ op: 'move', from: '/a', path: '/a' }])).not.toThrow()
      expect(data).toEqual({ a: { b: 1 } })
    })
  })

  describe('prototype safety', () => {
    test('an own __proto__ member round-trips without mutating the prototype', () => {
      const data = JSON.parse('{"__proto__":{"polluted":true},"a":1}') as Record<string, unknown>
      applyPatches(data, [{ op: 'replace', path: '/a', value: 2 }])

      expect(Object.hasOwn(data, '__proto__')).toBe(true)
      expect(Object.getOwnPropertyDescriptor(data, '__proto__')?.value).toEqual({ polluted: true })
      expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
      expect(data.a).toBe(2)
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    })
  })

  describe('error handling edge cases', () => {
    test('should throw PatchError with correct code for invalid paths', () => {
      const data: Record<string, unknown> = { foo: 1 }
      try {
        applyPatches(data, [{ op: 'replace', path: '/bar', value: 2 }])
      } catch (error) {
        expect(error).toBeInstanceOf(PatchError)
        expect((error as PatchError).code).toBe('PATH_NOT_FOUND')
        expect((error as PatchError).name).toBe('PatchError')
      }
    })

    test('add on existing object key replaces without error', () => {
      const data: Record<string, unknown> = { foo: 1 }
      applyPatches(data, [{ op: 'add', path: '/foo', value: 2 }])
      expect(data.foo).toBe(2)
    })

    test('should throw PatchError with correct code for invalid index', () => {
      const data: Record<string, unknown> = { items: [1, 2, 3] }
      try {
        applyPatches(data, [{ op: 'add', path: '/items/10', value: 4 }])
      } catch (error) {
        expect(error).toBeInstanceOf(PatchError)
        expect((error as PatchError).code).toBe('INVALID_INDEX')
      }
    })

    test('should throw PatchError with correct code for invalid operation', () => {
      const data: Record<string, unknown> = { foo: 1 }
      try {
        // @ts-expect-error invalid operation
        applyPatches(data, [{ op: 'unknown', path: '/foo' }])
      } catch (error) {
        expect(error).toBeInstanceOf(PatchError)
        expect((error as PatchError).code).toBe('INVALID_OPERATION')
      }
    })

    test('should handle deeply nested path errors', () => {
      const data: Record<string, unknown> = { a: { b: { c: 1 } } }
      expect(() => applyPatches(data, [{ op: 'replace', path: '/a/b/c/d', value: 2 }])).toThrow(
        PatchError,
      )
    })
  })

  describe('complex real-world scenarios', () => {
    test('should handle mix of operations on nested structures', () => {
      const data: Record<string, unknown> = {
        user: { name: 'John', age: 30 },
        items: [1, 2, 3],
      }
      applyPatches(data, [
        { op: 'replace', path: '/user/name', value: 'Jane' },
        { op: 'add', path: '/user/email', value: 'jane@example.com' },
        { op: 'remove', path: '/items/1' },
        { op: 'add', path: '/items/2', value: 4 },
      ])
      expect(data).toEqual({
        user: { name: 'Jane', age: 30, email: 'jane@example.com' },
        items: [1, 3, 4],
      })
    })

    test('should handle operations that build up structure', () => {
      const data: Record<string, unknown> = {}
      applyPatches(
        data,
        [
          { op: 'add', path: '/user', value: {} },
          { op: 'add', path: '/user/name', value: 'John' },
          { op: 'add', path: '/user/items', value: [] },
          { op: 'add', path: '/user/items/0', value: 1 },
        ],
        false,
      )
      expect(data).toEqual({
        user: { name: 'John', items: [1] },
      })
    })

    test('should handle boolean operations', () => {
      const data: Record<string, unknown> = { active: true }
      applyPatches(data, [{ op: 'replace', path: '/active', value: false }])
      expect(data.active).toBe(false)
    })

    test('should handle null values in patches', () => {
      const data: Record<string, unknown> = { value: 'something' }
      applyPatches(data, [{ op: 'replace', path: '/value', value: null }])
      expect(data.value).toBe(null)
    })
  })
})

describe('failed patches', () => {
  const secret = 'private text'

  function patchError(patch: PatchOperation, strict: boolean): PatchError {
    const data = { text: secret, none: null, count: 1234 }
    try {
      applyPatches(data, [patch], strict)
    } catch (error) {
      expect(error).toBeInstanceOf(PatchError)
      expect(data).toEqual({ text: secret, none: null, count: 1234 })
      return error as PatchError
    }
    throw new Error('expected the patch to fail')
  }

  test.each<[PatchOperation, boolean, string]>([
    [{ op: 'add', path: '/text/a', value: 1 }, true, 'Cannot set /text/a'],
    [{ op: 'set', path: '/text/length', value: 1 }, true, 'Cannot set /text/length'],
    [{ op: 'set', path: '/count/a', value: 1 }, true, 'Cannot set /count/a'],
    [{ op: 'set', path: '/none/a', value: 1 }, true, 'Cannot set /none/a'],
    [{ op: 'copy', from: '/count', path: '/text/a' }, true, 'Cannot set /text/a'],
    [{ op: 'move', from: '/count', path: '/text/a' }, true, 'Cannot set /text/a'],
    [{ op: 'replace', path: '/text/0', value: 'x' }, false, 'Cannot set /text/0'],
    [{ op: 'remove', path: '/text/length' }, false, 'Cannot remove /text/length'],
    [{ op: 'remove', path: '/none/a' }, false, 'Cannot remove /none/a'],
  ])('%j reports the path without the value', (patch, strict, message) => {
    const error = patchError(patch, strict)
    expect(error.code).toBe('INVALID_TARGET')
    expect(error.message).toContain(message)
    expect(error.message).not.toContain(secret)
    expect(error.message).not.toContain('1234')
  })

  test('a failed test operation reports the path without either value', () => {
    const error = patchError({ op: 'test', path: '/text', value: 'guess' }, true)
    expect(error.code).toBe('TEST_FAILED')
    expect(error.message).toBe('Test operation failed at path /text')
  })
})
