import { isPublicError } from '@sozai/error'
import { expect, test } from 'vitest'

import type { HTTPResponse } from '../src/index.js'
import { HTTPClientError } from '../src/index.js'

test('carries kind, sent, status, retryAfterMS, response and cause', () => {
  const cause = new Error('boom')
  const error = new HTTPClientError({
    kind: 'STATUS',
    sent: true,
    status: 429,
    retryAfterMS: 2000,
    cause,
  })
  expect(error).toBeInstanceOf(Error)
  expect(error.data).toStrictEqual({
    reason: 'HTTP_LIMITED',
    sent: true,
    status: 429,
    retryAfterMS: 2000,
  })
  expect(error.name).toBe('HTTPClientError')
  expect([error.kind, error.sent, error.status, error.retryAfterMS, error.cause]).toEqual([
    'STATUS',
    true,
    429,
    2000,
    cause,
  ])
})

test('defaults the message from the kind', () => {
  expect(new HTTPClientError({ kind: 'ORIGIN_REFUSED', sent: false }).message).toContain(
    'ORIGIN_REFUSED',
  )
})

test('preserves the response instance', () => {
  const bytes = new TextEncoder().encode('{"error":"rate limited"}')
  const response: HTTPResponse = {
    status: 429,
    statusText: 'Too Many Requests',
    ok: false,
    headers: new Headers({ 'retry-after': '2' }),
    url: 'https://example.com/',
    bytes: () => bytes,
    text: () => new TextDecoder().decode(bytes),
    json: () => JSON.parse(new TextDecoder().decode(bytes)),
  }
  const error = new HTTPClientError({ kind: 'STATUS', sent: true, response })
  expect(error.response).toBe(response)
})

test.each(['request refused', ''])('preserves the explicit message %j', (message) => {
  const error = new HTTPClientError({ kind: 'ORIGIN_REFUSED', sent: false, message })
  expect(error.message).toBe(message)
})

test('leaves omitted optional details undefined and preserves sent false', () => {
  const error = new HTTPClientError({ kind: 'ORIGIN_REFUSED', sent: false })
  expect(error.data).toStrictEqual({ reason: 'ORIGIN_REFUSED', sent: false })
  expect(error.sent).toBe(false)
  expect([error.status, error.retryAfterMS, error.response, error.cause]).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ])
})

test.each([
  ['INSECURE_URL', false, undefined, 'SZ02', 'INSECURE_URL'],
  ['ORIGIN_REFUSED', true, undefined, 'SZ02', 'ORIGIN_REFUSED'],
  ['ADDRESS_REFUSED', false, undefined, 'SZ02', 'ADDRESS_REFUSED'],
  ['TOO_MANY_REDIRECTS', true, undefined, 'SZ02', 'TOO_MANY_REDIRECTS'],
  ['RESPONSE_TOO_LARGE', true, 200, 'SZ02', 'RESPONSE_TOO_LARGE'],
  ['ABORTED', true, undefined, 'SZ10', 'ABORTED'],
  ['TIMEOUT', false, undefined, 'SZ08', 'TIMEOUT_BEFORE_SEND'],
  ['TIMEOUT', true, undefined, 'SZ09', 'TIMEOUT'],
  ['NETWORK', false, undefined, 'SZ08', 'NETWORK_BEFORE_SEND'],
  ['NETWORK', true, undefined, 'SZ09', 'NETWORK'],
  ['STATUS', true, 401, 'SZ03', 'HTTP_UNAUTHENTICATED'],
  ['STATUS', true, 403, 'SZ04', 'HTTP_DENIED'],
  ['STATUS', true, 404, 'SZ05', 'HTTP_NOT_FOUND'],
  ['STATUS', true, 429, 'SZ07', 'HTTP_LIMITED'],
  ['STATUS', true, 422, 'SZ02', 'HTTP_INVALID'],
  ['STATUS', true, 503, 'SZ09', 'HTTP_OUTCOME_UNKNOWN'],
] as const)('%s sent=%s status=%s is %s', (kind, sent, status, code, reason) => {
  const error = new HTTPClientError({ kind, sent, status })
  expect(error).toMatchObject({ kind, sent, status, code, reason })
  expect(isPublicError(error)).toBe(false)
})
