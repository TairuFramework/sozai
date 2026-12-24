import { expect, test } from 'vitest'

import { CodedError, defineErrors, type RegistryError } from '../src/index.js'
import type { Published } from './fixtures/published-registry.js'

const KM = defineErrors('KM', {
  STALE: 'conflict',
  LIMITED: { category: 'limited', public: true },
  DOWN: 'unavailable',
})
const KB = defineErrors('KB', { STALE: 'conflict', NOT_ALLOWED: 'denied', READ_ONLY: 'denied' })

class NotAllowed extends CodedError<'NOT_ALLOWED' | 'READ_ONLY', 'denied', 'KB'> {}

// @ts-expect-error the registry does not define TYPO
export type Unknown = RegistryError<typeof KM, 'STALE' | 'TYPO'>

test('a registry error names its reason, category and namespace', () => {
  const down: RegistryError<typeof KM, 'DOWN'> = new CodedError(KM.params('DOWN'))
  const reason: 'DOWN' = down.reason
  const category: 'unavailable' = down.category
  const namespace: 'KM' = down.namespace
  expect([reason, category, namespace]).toEqual(['DOWN', 'unavailable', 'KM'])

  const limited: 'limited' = KM.create('LIMITED').category
  expect(limited).toBe('limited')

  // @ts-expect-error the same reason in another registry
  const otherRegistry: RegistryError<typeof KB, 'STALE'> = KM.create('STALE')
  expect(otherRegistry.namespace).toBe('KM')
})

test('a union of reasons narrows in a switch', () => {
  function byReason(error: RegistryError<typeof KM, 'STALE' | 'DOWN'>): 'conflict' | 'unavailable' {
    switch (error.reason) {
      case 'STALE':
        return error.category
      case 'DOWN':
        return error.category
    }
  }
  expect(byReason(KM.create('STALE'))).toBe('conflict')
  expect(byReason(KM.create('DOWN'))).toBe('unavailable')

  // @ts-expect-error DOWN is not handled
  function missing(error: RegistryError<typeof KM, 'STALE' | 'DOWN'>): number {
    switch (error.reason) {
      case 'STALE':
        return 1
    }
  }
  expect(missing(KM.create('DOWN'))).toBeUndefined()

  // @ts-expect-error unavailable is not handled
  function missingCategory(error: RegistryError<typeof KM, 'STALE' | 'DOWN'>): number {
    switch (error.category) {
      case 'conflict':
        return 1
    }
  }
  expect(missingCategory(KM.create('DOWN'))).toBeUndefined()
})

test('only registry params claim a category or namespace', () => {
  const raw: CodedError = new CodedError({ code: 'KM08', data: { reason: 'DOWN' } })
  expect(raw.category).toBe('unavailable')

  // @ts-expect-error raw params cannot claim a category or namespace
  new CodedError<'DOWN', 'denied', 'KB'>({ code: 'KM08', data: { reason: 'DOWN' } })
})

test('a subclass accepts only params of its own reasons', () => {
  expect(new NotAllowed(KB.params('READ_ONLY')).reason).toBe('READ_ONLY')

  // @ts-expect-error STALE is not one of its reasons
  new NotAllowed(KB.params('STALE'))
})

test('a registry type published with one argument stays typed', () => {
  function neverCalled(registry: typeof Published, error: unknown) {
    registry.is(error, 'STALE')
    // @ts-expect-error the published registry does not define NOPE
    registry.is(error, 'NOPE')
    // @ts-expect-error a registry that became any would be accepted here
    const n: number = registry
    return n
  }
  expect(neverCalled).toBeTypeOf('function')
})
