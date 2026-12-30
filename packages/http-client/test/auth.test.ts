import { expect, test } from 'vitest'

import { apiKeyAuth, basicAuth, bearerAuth, noAuth } from '../src/index.js'

const target = () => ({ url: new URL('https://api.example.com/x?a=1'), headers: new Headers() })

test('bearerAuth sets the authorization header', async () => {
  const request = target()
  request.headers.set('authorization', 'old')
  await bearerAuth('t')(request)
  expect(request.headers.get('authorization')).toBe('Bearer t')
})

test('bearerAuth calls a token function on every apply', async () => {
  let calls = 0
  const auth = bearerAuth(async () => `t${++calls}`)
  const request = target()
  await auth(request)
  expect(request.headers.get('authorization')).toBe('Bearer t1')
  await auth(request)
  expect(request.headers.get('authorization')).toBe('Bearer t2')
  expect(calls).toBe(2)
})

test('bearerAuth accepts a synchronous token function', async () => {
  const request = target()
  await bearerAuth(() => 'sync')(request)
  expect(request.headers.get('authorization')).toBe('Bearer sync')
})

test('bearerAuth propagates token provider errors', async () => {
  const cause = new Error('Token unavailable')
  const request = target()
  await expect(
    bearerAuth(async () => {
      throw cause
    })(request),
  ).rejects.toBe(cause)
  expect(request.headers.has('authorization')).toBe(false)
})

test('apiKeyAuth in header', async () => {
  const request = target()
  request.headers.set('x-api-key', 'old')
  await apiKeyAuth({ in: 'header', name: 'x-api-key', value: 'k' })(request)
  expect(request.headers.get('x-api-key')).toBe('k')
})

test('apiKeyAuth in query replaces an existing parameter', async () => {
  const request = target()
  request.url.searchParams.append('key', 'old')
  request.url.searchParams.append('key', 'duplicate')
  await apiKeyAuth({ in: 'query', name: 'key', value: 'k' })(request)
  expect(request.url.searchParams.getAll('key')).toEqual(['k'])
  expect(request.url.searchParams.get('a')).toBe('1')
  expect([...request.headers]).toEqual([])
})

test.each([
  ['?q=a%20b&m=x,y%27~', '?q=a%20b&m=x,y%27~&k=1%2F2+3'],
  ['', '?k=1%2F2+3'],
  ['?flag&empty=&&%zz=%', '?flag&empty=&&%zz=%&k=1%2F2+3'],
  ['?a=%2B&k=old&b=c+d&k=old&%6b=old&b=~', '?a=%2B&k=1%2F2+3&b=c+d&b=~'],
  ['??k=kept&K=kept&kk=kept', '??k=kept&K=kept&kk=kept&k=1%2F2+3'],
])('apiKeyAuth keeps the query %j as written', async (query, expected) => {
  const request = target()
  request.url.search = query
  await apiKeyAuth({ in: 'query', name: 'k', value: '1/2 3' })(request)
  expect(request.url.search).toBe(expected)
})

test('apiKeyAuth encodes and finds a name with special characters', async () => {
  const request = target()
  request.url.search = '?a=~&api+key%26=old'
  await apiKeyAuth({ in: 'query', name: 'api key&', value: '=&#é' })(request)
  expect(request.url.search).toBe('?a=~&api+key%26=%3D%26%23%C3%A9')
})

test.each(['header', 'query'] as const)('apiKeyAuth rejects an empty name in %s', (location) => {
  expect(() => apiKeyAuth({ in: location, name: 'key', value: 'k' })).not.toThrow()
  expect(() => apiKeyAuth({ in: location, name: '', value: 'k' })).toThrow(TypeError)
})

test('noAuth changes nothing', async () => {
  const request = target()
  const href = request.url.href
  await noAuth(request)
  expect([...request.headers]).toEqual([])
  expect(request.url.href).toBe(href)
  request.headers.set('authorization', 'existing')
  await noAuth(request)
  expect([...request.headers]).toEqual([['authorization', 'existing']])
  expect(request.url.href).toBe(href)
})

test('basicAuth sets the authorization header from UTF-8 credentials', async () => {
  const request = target()
  request.headers.set('authorization', 'old')
  await basicAuth({ username: 'Aladdin', password: 'open sesame' })(request)
  expect(request.headers.get('authorization')).toBe('Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==')
  await basicAuth({ username: 'test', password: '123£' })(request)
  expect(request.headers.get('authorization')).toBe('Basic dGVzdDoxMjPCow==')
  await basicAuth({ username: 'user', password: '' })(request)
  expect(request.headers.get('authorization')).toBe('Basic dXNlcjo=')
})

test('basicAuth rejects invalid usernames and passwords', () => {
  expect(() => basicAuth({ username: '', password: 'p' })).toThrow(TypeError)
  expect(() => basicAuth({ username: 'a:b', password: 'p' })).toThrow(TypeError)
  expect(() => basicAuth({ username: 'a\nb', password: 'p' })).toThrow(TypeError)
  expect(() => basicAuth({ username: 'a', password: 'p\r\n' })).toThrow(TypeError)
  expect(() => basicAuth({ username: 'a', password: 'pa:ss' })).not.toThrow()
})
