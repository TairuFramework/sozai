import { describe, expect, it } from 'vitest'

import { LRUCache } from '../src/index.js'

describe('LRUCache', () => {
  it('evicts least recently used past maxEntries', () => {
    const cache = new LRUCache<string, number>({ maxEntries: 2 })
    expect(cache.set('a', 1)).toBe(true)
    cache.set('b', 2)
    expect(cache.get('a')).toBe(1)
    cache.set('c', 3)
    expect(cache.has('b')).toBe(false)
    expect(cache.get('a')).toBe(1)
    expect(cache.get('c')).toBe(3)
    expect(cache.size).toBe(2)
    expect(cache.get('missing')).toBeUndefined()
  })

  it('has does not promote', () => {
    const cache = new LRUCache<string, number>({ maxEntries: 2 })
    cache.set('a', 1)
    cache.set('b', 2)
    expect(cache.has('a')).toBe(true)
    cache.set('c', 3)
    expect(cache.has('a')).toBe(false)
    expect(cache.get('b')).toBe(2)
  })

  it('set refreshes recency and replaces value', () => {
    const cache = new LRUCache<string, number>({ maxEntries: 2 })
    cache.set('a', 1)
    cache.set('b', 2)
    expect(cache.set('a', 10)).toBe(true)
    cache.set('c', 3)
    expect(cache.get('a')).toBe(10)
    expect(cache.has('b')).toBe(false)
    expect(cache.size).toBe(2)
  })

  it('weight budget evicts oldest until under maxWeight', () => {
    const cache = new LRUCache<string, number>({
      maxEntries: 10,
      maxWeight: 10,
      weigh: (key) => key.length,
    })
    cache.set('aaaa', 1)
    cache.set('bbbb', 2)
    cache.set('cccc', 3)
    expect(cache.has('aaaa')).toBe(false)
    expect(cache.size).toBe(2)
    cache.set('ddddddddd', 4)
    expect(cache.has('bbbb')).toBe(false)
    expect(cache.has('cccc')).toBe(false)
    expect(cache.get('ddddddddd')).toBe(4)
    expect(cache.size).toBe(1)
  })

  it('oversized entry is not stored and returns false', () => {
    const cache = new LRUCache<string, number>({
      maxEntries: 2,
      maxWeight: 10,
      weigh: (_key, value) => value,
    })
    cache.set('a', 4)
    expect(cache.set('b', 11)).toBe(false)
    expect(cache.has('b')).toBe(false)
    expect(cache.get('a')).toBe(4)
    expect(cache.set('a', 11)).toBe(false)
    expect(cache.has('a')).toBe(false)
    expect(cache.size).toBe(0)
    cache.set('c', 10)
    expect(cache.get('c')).toBe(10)
  })

  it('replacing an entry re-weighs it without double counting', () => {
    const cache = new LRUCache<string, number>({
      maxEntries: 10,
      maxWeight: 10,
      weigh: (_key, value) => value,
    })
    for (let value = 1; value <= 5; value++) {
      cache.set('a', value)
    }
    cache.set('b', 5)
    expect(cache.get('a')).toBe(5)
    expect(cache.get('b')).toBe(5)
    expect(cache.size).toBe(2)
    cache.set('a', 6)
    expect(cache.has('b')).toBe(false)
    cache.set('c', 4)
    expect(cache.get('a')).toBe(6)
    expect(cache.get('c')).toBe(4)
    cache.set('a', 1)
    cache.set('d', 5)
    expect(cache.size).toBe(3)
  })

  it('delete and clear keep weight exact', () => {
    const cache = new LRUCache<string, number>({
      maxEntries: 10,
      maxWeight: 10,
      weigh: (_key, value) => value,
    })
    cache.set('a', 5)
    cache.set('b', 5)
    expect(cache.delete('a')).toBe(true)
    expect(cache.delete('a')).toBe(false)
    cache.set('c', 5)
    expect(cache.get('b')).toBe(5)
    expect(cache.get('c')).toBe(5)
    cache.clear()
    expect(cache.size).toBe(0)
    expect(cache.has('b')).toBe(false)
    cache.set('d', 5)
    cache.set('e', 5)
    expect(cache.get('d')).toBe(5)
    expect(cache.get('e')).toBe(5)
  })

  it('throwing weigh leaves cache unchanged', () => {
    const cache = new LRUCache<string, number>({
      maxEntries: 2,
      maxWeight: 10,
      weigh: (_key, value) => {
        if (value < 0) {
          throw new Error('weight failed')
        }
        return value
      },
    })
    cache.set('a', 4)
    cache.set('b', 4)
    expect(() => cache.set('a', -1)).toThrow('weight failed')
    expect(() => cache.set('c', -1)).toThrow('weight failed')
    expect(cache.size).toBe(2)
    expect(cache.has('a')).toBe(true)
    expect(cache.has('b')).toBe(true)
    cache.set('c', 6)
    expect(cache.has('a')).toBe(false)
    expect(cache.get('b')).toBe(4)
    expect(cache.get('c')).toBe(6)
  })

  it('supports undefined keys and values while preserving recency', () => {
    const cache = new LRUCache<string | undefined, number | undefined>({ maxEntries: 2 })
    cache.set(undefined, undefined)
    cache.set('b', 2)
    expect(cache.get(undefined)).toBeUndefined()
    cache.set('c', 3)
    expect(cache.has(undefined)).toBe(true)
    expect(cache.has('b')).toBe(false)
    cache.set('d', 4)
    expect(cache.has(undefined)).toBe(false)
  })

  it('enforces both bounds and accepts zero weight', () => {
    const cache = new LRUCache<string, number>({
      maxEntries: 2,
      maxWeight: 0,
      weigh: (_key, value) => value,
    })
    cache.set('a', 0)
    cache.set('b', 0)
    cache.set('c', 0)
    expect(cache.has('a')).toBe(false)
    expect(cache.size).toBe(2)
    expect(cache.set('d', 1)).toBe(false)
  })

  it.each([0, 1.5])('rejects invalid maxEntries %s', (maxEntries) => {
    expect(() => new LRUCache({ maxEntries })).toThrow(RangeError)
  })

  it('rejects negative maxWeight', () => {
    expect(() => new LRUCache({ maxEntries: 1, maxWeight: -1, weigh: () => 1 })).toThrow(RangeError)
  })

  it('rejects maxWeight without weigh', () => {
    expect(() => new LRUCache({ maxEntries: 1, maxWeight: 10 })).toThrow()
  })

  it('rejects weigh without maxWeight', () => {
    expect(() => new LRUCache({ maxEntries: 1, weigh: () => 1 })).toThrow()
  })
})
