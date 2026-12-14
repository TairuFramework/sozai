export type LRUCacheParams<K, V> = {
  maxEntries: number
  maxWeight?: number
  weigh?: (key: K, value: V) => number
}

export class LRUCache<K, V> {
  #entries = new Map<K, { value: V }>()
  #weights?: Map<K, number>
  #weight = 0
  #maxEntries: number
  #maxWeight: number
  #weigh?: (key: K, value: V) => number

  constructor(params: LRUCacheParams<K, V>) {
    if (!Number.isInteger(params.maxEntries) || params.maxEntries < 1) {
      throw new RangeError('maxEntries must be an integer of at least 1')
    }
    if (params.maxWeight !== undefined && params.maxWeight < 0) {
      throw new RangeError('maxWeight must be nonnegative')
    }
    if ((params.maxWeight === undefined) !== (params.weigh === undefined)) {
      throw new TypeError('maxWeight and weigh must be provided together')
    }
    this.#maxEntries = params.maxEntries
    this.#maxWeight = params.maxWeight ?? Number.POSITIVE_INFINITY
    this.#weigh = params.weigh
    if (params.weigh !== undefined) {
      this.#weights = new Map()
    }
  }

  get size(): number {
    return this.#entries.size
  }

  get(key: K): V | undefined {
    const entry = this.#entries.get(key)
    if (entry === undefined) {
      return undefined
    }
    this.#entries.delete(key)
    this.#entries.set(key, entry)
    return entry.value
  }

  has(key: K): boolean {
    return this.#entries.has(key)
  }

  set(key: K, value: V): boolean {
    const weight = this.#weigh?.(key, value) ?? 0
    this.delete(key)
    if (weight > this.#maxWeight) {
      return false
    }
    this.#entries.set(key, { value })
    this.#weights?.set(key, weight)
    this.#weight += weight
    while (this.size > this.#maxEntries || this.#weight > this.#maxWeight) {
      const oldest = this.#entries.keys().next()
      if (oldest.done) {
        break
      }
      this.delete(oldest.value)
    }
    return true
  }

  delete(key: K): boolean {
    if (!this.#entries.delete(key)) {
      return false
    }
    this.#weight -= this.#weights?.get(key) ?? 0
    this.#weights?.delete(key)
    return true
  }

  clear(): void {
    this.#entries.clear()
    this.#weights?.clear()
    this.#weight = 0
  }
}
