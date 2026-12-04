import { canonicalizeJSON, type JSONValue } from '@sozai/json'
import type { FromSchema } from 'json-schema-to-ts'

import type { Schema } from './types.js'
import {
  createValidatorFactory,
  type Validator,
  type ValidatorFactory,
  type ValidatorFactoryOptions,
} from './validation.js'

const DEFAULT_MAX_COMPILES = 256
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

export function createValidatorCache(options: ValidatorCacheOptions = {}): ValidatorCache {
  const maxCompiles = options.maxCompiles ?? DEFAULT_MAX_COMPILES
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  assertBound('maxCompiles', maxCompiles)
  assertBound('maxEntries', maxEntries)

  let factory: ValidatorFactory | undefined
  let generation = 0
  let compiles = 0
  let disposed = false
  const entries = new Map<string, Validator<unknown> | Error>()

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
        entries.delete(key)
        entries.set(key, hit)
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
        entry = factory.createValidator(JSON.parse(key) as Schema) as Validator<unknown>
      } catch (error) {
        entry = error instanceof Error ? error : new Error(String(error))
      } finally {
        compiles++
      }

      entries.set(key, entry)
      if (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value as string)
      }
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
