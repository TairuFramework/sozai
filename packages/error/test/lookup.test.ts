import { expect, test, vi } from 'vitest'

import {
  CodedError,
  defineErrors,
  findCodedErrors,
  hasCategory,
  isPublicError,
} from '../src/index.js'

const coded = (code: string, reason: string) => ({ code, message: reason, data: { reason } })

test.each([
  ['itself', coded('KB04', 'A')],
  ['extensions', { message: 'x', extensions: { code: 'KB04', data: { reason: 'A' } } }],
  ['originalError', { originalError: coded('KB04', 'A') }],
  ['cause', new Error('x', { cause: coded('KB04', 'A') })],
  ['errors', { errors: [new Error('other'), coded('KB04', 'A')] }],
  ['graphQLErrors', { graphQLErrors: [{ extensions: coded('KB04', 'A') }] }],
])('finds an error in %s', (_name, error) => {
  expect(hasCategory(error, 'invalid', 'denied')).toBe(true)
  expect(findCodedErrors(error)).toMatchObject([{ code: 'KB04', reason: 'A', category: 'denied' }])
})

test('the outermost coded error wins on a branch', () => {
  const error = Object.assign(new Error('x'), coded('YS04', 'OUTER'), {
    cause: coded('KM08', 'INNER'),
  })
  expect(findCodedErrors(error).map((item) => item.reason)).toEqual(['OUTER'])
  expect(hasCategory(error, 'unavailable')).toBe(false)
})

test('any branch may match', () => {
  const error = { graphQLErrors: [coded('EK01', 'HANDLER_FAILED'), coded('KB06', 'STALE')] }
  expect(hasCategory(error, 'conflict')).toBe(true)
  expect(hasCategory(error, 'internal')).toBe(true)
})

test.each([
  null,
  undefined,
  'Close',
  'KB04',
  4,
  {},
  { code: 'KB04' },
  { code: 'ENOENT', data: { reason: 'A' } },
  { code: 'KB12', data: { reason: 'A' } },
  { code: 'KB04', data: { reason: 1 } },
])('ignores %j', (value) => {
  expect(hasCategory(value, 'denied')).toBe(false)
  expect(findCodedErrors(value)).toEqual([])
})

test('stops on cycles', () => {
  const error = new Error('x')
  error.cause = { errors: [error] }
  expect(hasCategory(error, 'internal')).toBe(false)
})

test('registry checks are limited to their namespace', () => {
  const Errors = defineErrors('KB', { A: 'denied' })
  expect(Errors.is(coded('KB04', 'A'), 'A')).toBe(true)
  expect(Errors.is(coded('EK04', 'A'), 'A')).toBe(false)
  expect(Errors.hasCategory(coded('EK04', 'A'), 'denied')).toBe(false)
})

test('works across two copies of the package', async () => {
  vi.resetModules()
  const other = await import('../src/index.js')
  const error = other.defineErrors('KB', { A: { category: 'denied', public: true } }).create('A')
  expect(error).not.toBeInstanceOf(CodedError)
  expect(isPublicError(error)).toBe(true)
  expect(hasCategory(error, 'denied')).toBe(true)
})

test('keeps branch order and visits shared errors on each branch', () => {
  const shared = coded('KB01', 'SHARED')
  const error = {
    graphQLErrors: [shared],
    errors: [shared, coded('KB02', 'LIST')],
    cause: coded('KB03', 'CAUSE'),
    originalError: coded('KB04', 'ORIGINAL'),
    extensions: coded('KB05', 'EXTENSIONS'),
  }
  expect(findCodedErrors(error).map((item) => item.reason)).toEqual([
    'EXTENSIONS',
    'ORIGINAL',
    'CAUSE',
    'SHARED',
    'LIST',
    'SHARED',
  ])
})

test('finds a coded error under 50,000 parsed causes', () => {
  const leaf = JSON.stringify(coded('KB04', 'LEAF'))
  const error: unknown = JSON.parse(`${'{"cause":'.repeat(50000)}${leaf}${'}'.repeat(50000)}`)

  expect(findCodedErrors(error).map((item) => item.reason)).toEqual(['LEAF'])
})

test('expands each container once across 50 shared levels', () => {
  let visits = 0
  let error: unknown = {
    get cause() {
      if (++visits > 1) {
        throw new Error('Repeated container')
      }

      return coded('KB04', 'LEAF')
    },
  }

  for (let index = 0; index < 50; index++) {
    error = { originalError: error, cause: error }
  }

  expect(findCodedErrors(error).map((item) => item.reason)).toEqual(['LEAF'])
})

test('expands each container once in a dense cycle', () => {
  const nodes: Array<{ errors: Array<unknown>; cause: unknown }> = []
  const leaf = coded('KB04', 'LEAF')

  for (let index = 0; index < 6; index++) {
    nodes.push({ errors: nodes, cause: leaf })
  }

  expect(findCodedErrors(nodes[0]).length).toBe(nodes.length)
})
