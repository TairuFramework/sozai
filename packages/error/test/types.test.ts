import { expect, test } from 'vitest'

import {
  CodedError,
  type CodedErrorParams,
  defineErrors,
  type ErrorDefinitions,
  type ErrorRegistry,
  type RegistryError,
} from '../src/index.js'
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

test('a registry fits a wider registry type', () => {
  function has<Reasons extends ErrorDefinitions>(
    registry: ErrorRegistry<Reasons>,
    error: unknown,
    reason: keyof Reasons & string,
  ): boolean {
    return registry.is(error, reason)
  }
  expect(has(KM, KM.create('STALE'), 'STALE')).toBe(true)

  function namespaces(...registries: Array<ErrorRegistry<ErrorDefinitions>>): Array<string> {
    return registries.map(({ namespace }) => namespace)
  }
  expect(namespaces(KM, KB)).toEqual(['KM', 'KB'])

  const byName: Record<string, ErrorRegistry<ErrorDefinitions>> = { KM, KB }
  expect(byName.KB?.create('STALE').code).toBe('KB06')
})

test('instanceof CodedError narrows to the wide type', () => {
  function category(error: unknown): string | undefined {
    if (error instanceof CodedError) return error.category
  }
  expect(category(KM.create('STALE'))).toBe('conflict')

  function asRegistryError(error: unknown): RegistryError<typeof KB, 'STALE'> {
    // @ts-expect-error any coded error is not a KB error
    if (error instanceof CodedError) return error
    throw error
  }
  expect(asRegistryError(KM.create('STALE')).namespace).toBe('KM')

  function asNumber(error: unknown): number {
    // @ts-expect-error a reason is a string
    if (error instanceof CodedError) return error.reason
    return 0
  }
  expect(asNumber(KM.create('STALE'))).toBe('STALE')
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

test('match and matchAny need a reason', () => {
  const error = KM.create('STALE')
  // @ts-expect-error a reason is missing
  expect(KM.match(error)).toBeUndefined()
  // @ts-expect-error a reason is missing
  expect(KM.matchAny(error)).toBeUndefined()

  const reasons: Array<'STALE' | 'DOWN'> = []
  // @ts-expect-error the list may be empty
  expect(KM.match(error, ...reasons)).toBeUndefined()
})

test('a replaced code loses the category and the namespace', () => {
  const replaced = new CodedError({ ...KM.params('DOWN'), code: 'KB05' })
  // @ts-expect-error the code may have another category
  const category: 'unavailable' = replaced.category
  // @ts-expect-error the code may have another namespace
  const namespace: 'KM' = replaced.namespace
  const error: RegistryError<typeof KM, 'DOWN'> = new CodedError({
    ...KM.params('DOWN'),
    // @ts-expect-error the code may belong to another registry
    code: 'KB05',
  })
  expect([category, namespace, error.code]).toEqual(['notFound', 'KB', 'KB05'])

  const copied: RegistryError<typeof KM, 'DOWN'> = new CodedError({ ...KM.params('DOWN') })
  expect(copied.category).toBe('unavailable')
})

test('wide and hand-written params are accepted', () => {
  const written: CodedErrorParams = { code: 'KM08', data: { reason: 'DOWN' }, message: 'x' }
  const issued: CodedErrorParams = KM.params('DOWN')
  const code: string = KM.params('DOWN').code
  expect([new CodedError(written).code, new CodedError(issued).code, code]).toEqual([
    'KM08',
    'KM08',
    'KM08',
  ])

  class Wide extends CodedError {
    constructor(params: CodedErrorParams) {
      super({ ...params, message: 'wide' })
    }
  }
  expect(new Wide(KM.params('DOWN')).message).toBe('wide')
})
