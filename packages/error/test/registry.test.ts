import { expect, test } from 'vitest'

import {
  CodedError,
  defineErrors,
  fromErrorObject,
  getErrorDetails,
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

test('copies constructor data', () => {
  const data = { reason: 'STALE', version: 1 }
  const error = new CodedError({ code: 'KB06', data })

  data.reason = 'OTHER'
  data.version = 2
  expect(error.data).toEqual({ reason: 'STALE', version: 1 })
})

test('freezes the exposed data', () => {
  const error = Errors.create('CATALOG_PULL_STALE')
  expect(() => {
    error.data.reason = 'OTHER'
  }).toThrow(TypeError)

  expect(Errors.is(error, 'CATALOG_PULL_STALE')).toBe(true)

  expect(error.reason).toBe('CATALOG_PULL_STALE')
})

test('omits cause when constructing directly without one', () => {
  const error = new CodedError({ code: 'KB06', data: { reason: 'STALE' } })
  expect(Object.hasOwn(error, 'cause')).toBe(false)
})

test.each([null, 0])('distinguishes an omitted registry cause from %j', (cause) => {
  const reason = 'CATALOG_PULL_STALE'
  expect(Errors.create(reason, { cause }).cause).toBe(cause)
  expect(Object.hasOwn(Errors.params(reason, {}), 'cause')).toBe(false)
  expect(Object.hasOwn(Errors.create(reason), 'cause')).toBe(false)
})

test('only the original registry parameters carry visibility', () => {
  const params = Errors.params('CATALOG_PULL_STALE')
  const forged = { ...Errors.params('VAULT_REPAIR_PENDING'), public: true }

  expect.soft(isPublicError(new CodedError({ ...params }))).toBe(false)
  expect.soft(isPublicError(new CodedError(JSON.parse(JSON.stringify(params))))).toBe(false)
  expect.soft(isPublicError(new CodedError(forged))).toBe(false)
  expect.soft(isPublicError(new CodedError(JSON.parse(JSON.stringify(forged))))).toBe(false)
})

test('freezes registry parameters and their data one level deep', () => {
  const nested = { version: 1 }
  const data = { nested }
  const params = Errors.params('CATALOG_PULL_STALE', { data })

  expect.soft(Object.isFrozen(params)).toBe(true)
  expect.soft(Object.isFrozen(params.data)).toBe(true)
  expect(Object.isFrozen(data)).toBe(false)
  expect(Object.isFrozen(nested)).toBe(false)
  expect(isPublicError(new CodedError(params))).toBe(true)
})

test('isDirect ignores errors inside wrappers', () => {
  const inner = Errors.create('CATALOG_PULL_STALE')
  expect(Errors.isDirect(inner, 'CATALOG_PULL_STALE')).toBe(true)
  expect(Errors.isDirect(inner, 'VAULT_REPAIR_PENDING')).toBe(false)
  for (const wrapper of [
    new Error('failed', { cause: inner }),
    new AggregateError([inner]),
    { extensions: inner },
    { originalError: inner },
  ]) {
    expect(Errors.is(wrapper, 'CATALOG_PULL_STALE')).toBe(true)
    expect(Errors.isDirect(wrapper, 'CATALOG_PULL_STALE')).toBe(false)
    expect(getErrorDetails(wrapper)).toBeUndefined()
  }
})

test('isDirect matches plain error objects only within the registry namespace', () => {
  const error = { code: 'KB06', message: 'Stale', data: { reason: 'CATALOG_PULL_STALE' } }
  expect(Errors.isDirect(error, 'VAULT_REPAIR_PENDING', 'CATALOG_PULL_STALE')).toBe(true)
  expect(Errors.isDirect({ ...error, code: 'KM06' }, 'CATALOG_PULL_STALE')).toBe(false)
  expect(getErrorDetails(error)).toEqual({
    error,
    code: error.code,
    namespace: 'KB',
    category: 'conflict',
    reason: error.data.reason,
    data: error.data,
  })
})
