import { expect, test } from 'vitest'

import {
  defineErrors,
  formatErrorCode,
  fromErrorObject,
  isErrorObject,
  isPublicError,
  parseErrorCode,
  toErrorObject,
} from '../src/index.js'

test('the stored form round-trips at exactly 64 characters', () => {
  const reason = 'A'.repeat(59)
  const stored = formatErrorCode(defineErrors('KB', { [reason]: 'invalid' }).create(reason))
  expect(stored).toHaveLength(64)
  expect(parseErrorCode(stored)).toEqual({
    code: 'KB02',
    namespace: 'KB',
    category: 'invalid',
    reason,
  })
  expect(() => defineErrors('KB', { [`${reason}A`]: 'invalid' })).toThrow(TypeError)
})

test.each(['invalid_grant', 'KB06:', 'KB12:X', 'KB00:X', 'KB06:lower', ''])(
  'does not parse %j',
  (value) => expect(parseErrorCode(value)).toBeUndefined(),
)

test('only serialises the wire fields and discards peer visibility and cause', () => {
  const error = defineErrors('KB', { A: { category: 'unsupported', public: true } }).create('A', {
    cause: new Error('private'),
  })
  const value = toErrorObject(error)
  expect(value).toEqual({ code: 'KB11', message: 'A', data: { reason: 'A' } })
  expect(isErrorObject(value)).toBe(true)
  expect(isErrorObject({ ...value, message: 1 })).toBe(false)
  expect(isErrorObject({ cause: value })).toBe(false)
  const peer = { ...value, public: true, cause: error }
  const received = fromErrorObject(peer)
  expect(received.cause).toBeUndefined()
  expect(isPublicError(received)).toBe(false)
})

test.each(['A'.repeat(60), 'lower', ''])('stores only the code for peer reason %j', (reason) => {
  expect(formatErrorCode({ code: 'KB06', data: { reason } })).toBe('KB06')
})

test('parses a stored code without a reason', () => {
  const stored = formatErrorCode({ code: 'KB06', data: { reason: 'private text' } })

  expect(parseErrorCode(stored)).toEqual({ code: 'KB06', namespace: 'KB', category: 'conflict' })
})

test('refuses to store an invalid code', () => {
  expect(() => formatErrorCode({ code: 'KB12', data: { reason: 'A' } })).toThrow(TypeError)
})
