import { LRUCache } from '@sozai/cache'
import { canonicalizeJSON, type JSONValue, readJSON } from '@sozai/json'
import type { FromSchema } from 'json-schema-to-ts'

import type { Schema } from './types.js'
import {
  createValidatorFactory,
  DEFAULT_MAX_COMPILES,
  type Validator,
  type ValidatorFactory,
  type ValidatorFactoryOptions,
} from './validation.js'

const DEFAULT_MAX_ENTRIES = 64

export type ValidatorCacheOptions = {
  factory?: ValidatorFactoryOptions
  maxCompiles?: number
  maxEntries?: number
}

export type ValidatorCacheStats = {
  generation: number
  compiles: number
  entries: number
}

export type ValidatorCache = {
  get: <TSchema extends Schema, TValue = FromSchema<TSchema>>(schema: TSchema) => Validator<TValue>
  stats: () => ValidatorCacheStats
  clear: () => void
  dispose: () => void
  readonly disposed: boolean
}

function assertBound(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be an integer of at least 1, got ${value}`)
  }
}

function isSchema(value: unknown): value is Schema {
  return typeof value === 'boolean' || (typeof value === 'object' && value !== null)
}

export function createValidatorCache(options: ValidatorCacheOptions = {}): ValidatorCache {
  const maxCompiles = options.maxCompiles ?? DEFAULT_MAX_COMPILES
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  assertBound('maxCompiles', maxCompiles)
  assertBound('maxEntries', maxEntries)

  let factory: ValidatorFactory | undefined
  let generation = 0
  let compiles = 0
  let disposed = false
  const entries = new LRUCache<string, Validator<unknown> | Error>({ maxEntries })

  function reset(): void {
    factory?.dispose()
    factory = undefined
    entries.clear()
    compiles = 0
  }

  function unwrap<TValue>(entry: Validator<unknown> | Error): Validator<TValue> {
    if (entry instanceof Error) {
      throw entry
    }
    return entry as Validator<TValue>
  }

  return {
    get<TSchema extends Schema, TValue = FromSchema<TSchema>>(schema: TSchema): Validator<TValue> {
      if (disposed) {
        throw new Error('Validator cache is disposed')
      }

      const key = canonicalizeJSON(schema as unknown as JSONValue)
      const hit = entries.get(key)
      if (hit != null) {
        return unwrap<TValue>(hit)
      }

      if (factory != null && compiles >= maxCompiles) {
        reset()
        generation++
      }
      if (factory == null) {
        factory = createValidatorFactory(options.factory)
      }

      let entry: Validator<unknown> | Error
      try {
        const snapshot = readJSON({ text: key, check: isSchema })
        entry = factory.createValidator(snapshot.ok ? snapshot.value : schema) as Validator<unknown>
      } catch (error) {
        entry = error instanceof Error ? error : new Error(String(error))
      } finally {
        compiles++
      }

      entries.set(key, entry)
      return unwrap<TValue>(entry)
    },

    stats() {
      return { generation, compiles, entries: entries.size }
    },

    clear() {
      reset()
      generation = 0
    },

    dispose() {
      reset()
      generation = 0
      disposed = true
    },

    get disposed() {
      return disposed
    },
  }
}
