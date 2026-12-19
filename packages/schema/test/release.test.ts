import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'vitest'

import { createValidator, type Schema, ValidationError } from '../src/index.js'

setFlagsFromString('--expose_gc')
const collectGarbage: () => void = runInNewContext('gc')

async function collectAll(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setImmediate(resolve))
    collectGarbage()
  }
}

function compileUnreferenced(count: number): Array<WeakRef<object>> {
  return Array.from({ length: count }, (_, index) => {
    const schema = {
      type: 'object',
      properties: { [`field${index}`]: { type: 'string', maxLength: index + 1 } },
    } satisfies Schema
    createValidator(schema)
    return new WeakRef<object>(schema)
  })
}

describe('createValidator() memory', () => {
  test('releases the schemas of validators that are no longer used', async () => {
    const refs = compileUnreferenced(2_000)
    await collectAll()
    const kept = refs.filter((ref) => ref.deref() != null)
    expect(kept.length).toBeLessThanOrEqual(256)
  })

  test('keeps a validator working and cached after many other compilations', () => {
    const schema = { type: 'object', properties: { id: { type: 'integer' } } } as const
    const validator = createValidator(schema)
    compileUnreferenced(600)
    expect(createValidator(schema)).toBe(validator)
    expect(validator({ id: 1 })).toEqual({ value: { id: 1 } })
    expect(validator({ id: 'one' })).toBeInstanceOf(ValidationError)
  })
})
