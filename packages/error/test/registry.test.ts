import { expect, test } from 'vitest'

import {
  CodedError,
  defineErrors,
  fromErrorObject,
  isPublicError,
  toErrorObject,
} from '../src/index.js'

const Errors = defineErrors('KB', {
  VAULT_REPAIR_PENDING: 'unavailable',
  CATALOG_PULL_STALE: { category: 'conflict', public: true },
})

test('create derives the code from the reason', () => {
  const cause = new Error('private')
  const error = Errors.create('CATALOG_PULL_STALE', {
    message: 'Stale',
    data: { modelID: 'm' },
    cause,
  })
  expect(error).toMatchObject({
    code: 'KB06',
    namespace: 'KB',
    category: 'conflict',
    reason: 'CATALOG_PULL_STALE',
    message: 'Stale',
    data: { reason: 'CATALOG_PULL_STALE', modelID: 'm' },
    cause,
  })
})

test('data cannot replace the reason', () => {
  const error = Errors.create('CATALOG_PULL_STALE', { data: { reason: 'OTHER' } })
  expect(error.reason).toBe('CATALOG_PULL_STALE')
})

test('only registries mark errors public, and serialising loses the mark', () => {
  const error = Errors.create('CATALOG_PULL_STALE')
  expect(isPublicError(error)).toBe(true)
  expect(isPublicError(Errors.create('VAULT_REPAIR_PENDING'))).toBe(false)
  expect(isPublicError(new Error('wrapper', { cause: error }))).toBe(false)
  const received = fromErrorObject(JSON.parse(JSON.stringify(toErrorObject(error))))
  expect(received).toMatchObject({ code: 'KB06', reason: 'CATALOG_PULL_STALE' })
  expect(isPublicError(received)).toBe(false)
  expect(Object.getOwnPropertySymbols({ ...error })).toEqual([])
})

test('a subclass built from registry params keeps the code and visibility', () => {
  class StaleError extends CodedError {}
  const error = new StaleError(Errors.params('CATALOG_PULL_STALE'))
  expect(error.code).toBe('KB06')
  expect(isPublicError(error)).toBe(true)
})

test('rejects invalid codes, reasons and namespaces', () => {
  expect(() => new CodedError({ code: 'KB00', data: { reason: 'A' } })).toThrow(TypeError)
  expect(() => new CodedError({ code: 'KB01', data: JSON.parse('{"reason":1}') })).toThrow(
    TypeError,
  )
  expect(() => defineErrors('Kb', { A: 'internal' })).toThrow(TypeError)
  expect(() => defineErrors('KB', { lower: 'internal' })).toThrow(TypeError)
})

test('defaults the message to the reason', () => {
  expect(Errors.create('VAULT_REPAIR_PENDING')).toMatchObject({
    name: 'CodedError',
    message: 'VAULT_REPAIR_PENDING',
    code: 'KB08',
  })
})
