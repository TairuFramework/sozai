import { expect, test } from 'vitest'

import {
  CodedError,
  type CodedErrorParams,
  defineErrors,
  fromErrorObject,
  isLocalError,
  isPublicError,
  toErrorObject,
} from '../src/index.js'

const LOCAL = Symbol.for('@sozai/error/local')

const KM = defineErrors('KM', {
  STALE: 'conflict',
  LIMITED: { category: 'limited', public: true },
  DOWN: 'unavailable',
})
const KB = defineErrors('KB', { STALE: 'conflict', NOT_ALLOWED: 'denied', READ_ONLY: 'denied' })

class StaleError extends CodedError<'STALE', 'conflict', 'KM'> {}

class InternalError extends CodedError {
  constructor(params: CodedErrorParams) {
    super(params, { public: false })
  }
}

function receive(error: CodedError): CodedError {
  return fromErrorObject(JSON.parse(JSON.stringify(toErrorObject(error))))
}

test.each([
  ['created by the registry', KM.create('STALE')],
  ['a subclass built from registry params', new StaleError(KM.params('STALE'))],
  [
    'a local error with a received cause',
    KM.create('STALE', { cause: receive(KB.create('STALE')) }),
  ],
])('match and matchAny return a local error: %s', (_, error) => {
  expect(KM.match(error, 'STALE')).toBe(error)
  expect(KM.matchAny(error, 'STALE')).toBe(error)
})

test.each([
  ['rebuilt from an error object', receive(KM.create('STALE'))],
  ['built from spread params', new CodedError({ ...KM.params('STALE') })],
  [
    'a received error with a local cause',
    new CodedError({ ...toErrorObject(KM.create('STALE')), cause: KM.create('STALE') }),
  ],
])('only matchAny returns a received error: %s', (_, error) => {
  expect(KM.match(error, 'STALE')).toBeUndefined()
  expect(KM.matchAny(error, 'STALE')).toBe(error)
})

test.each([
  ['a plain error object', toErrorObject(KM.create('STALE'))],
  ['a wrapped error', new Error('x', { cause: KM.create('STALE') })],
  ['another reason', KM.create('DOWN')],
  ['another namespace', KB.create('STALE')],
  ['another category', new CodedError({ code: 'KM08', data: { reason: 'STALE' } })],
  [
    'an error with copied fields',
    Object.assign(new Error('x'), { code: 'KM06', data: { reason: 'STALE' }, reason: 'STALE' }),
  ],
  [
    'an error with copied fields but no category',
    Object.assign(new Error('x'), {
      code: 'KM06',
      data: { reason: 'STALE' },
      reason: 'STALE',
      namespace: 'KM',
    }),
  ],
  [
    'an error with copied fields but no namespace',
    Object.assign(new Error('x'), {
      code: 'KM06',
      data: { reason: 'STALE' },
      reason: 'STALE',
      category: 'conflict',
    }),
  ],
  ...[{ reason: 'DOWN' }, { category: 'denied' }, { namespace: 'KB' }].map(
    (wrong): [string, Error] => [
      `an error whose own ${Object.keys(wrong)} is wrong`,
      Object.defineProperty(
        Object.assign(new Error('x'), {
          code: 'KM06',
          data: { reason: 'STALE' },
          reason: 'STALE',
          category: 'conflict',
          namespace: 'KM',
          ...wrong,
        }),
        LOCAL,
        { value: true },
      ),
    ],
  ),
  ['undefined', undefined],
])('match and matchAny refuse %s', (_, error) => {
  expect(KM.match(error, 'STALE')).toBeUndefined()
  expect(KM.matchAny(error, 'STALE')).toBeUndefined()
})

test('a reason defined with a category and visibility matches', () => {
  const local = KM.create('LIMITED')
  const received = receive(local)
  expect(KM.match(local, 'LIMITED')).toBe(local)
  expect(KM.matchAny(local, 'LIMITED')).toBe(local)
  expect(KM.match(received, 'LIMITED')).toBeUndefined()
  expect(KM.matchAny(received, 'LIMITED')).toBe(received)
})

test('several reasons match any of them, with the type of each', () => {
  const error: unknown = KM.create('DOWN')
  const { match, matchAny } = KM
  const local: 'conflict' | 'unavailable' | undefined = match(error, 'STALE', 'DOWN')?.category
  const received: 'STALE' | 'DOWN' | undefined = matchAny(error, 'STALE', 'DOWN')?.reason
  expect(local).toBe('unavailable')
  expect(received).toBe('DOWN')
})

test('the class keeps its name', () => {
  expect(CodedError.name).toBe('CodedError')
  expect(KM.create('STALE').constructor).toBe(CodedError)
})

test('isLocalError looks at the error itself only', () => {
  const local = KM.create('STALE')
  const received = receive(local)
  expect(isLocalError(local)).toBe(true)
  expect(isLocalError(received)).toBe(false)
  expect(isLocalError(new Error('x', { cause: local }))).toBe(false)
  expect(isLocalError(KM.create('STALE', { cause: received }))).toBe(true)
  expect(isLocalError(undefined)).toBe(false)
})

test('the local mark is hidden from keys and JSON', () => {
  const params = KM.params('STALE')
  const error = KM.create('STALE')
  expect(isLocalError(params)).toBe(true)
  expect(Object.keys(params)).toEqual(['code', 'data', 'message'])
  expect(Object.keys(error)).toEqual(['name'])
  expect(JSON.parse(JSON.stringify(params))).toEqual({ code: 'KM06', data: { reason: 'STALE' } })
  expect(JSON.parse(JSON.stringify(error))).toEqual({ name: 'CodedError' })
  expect(Object.getOwnPropertySymbols({ ...params })).toEqual([])
  expect(Object.getOwnPropertySymbols({ ...error })).toEqual([])
})

test('a subclass can keep public params internal and still match', () => {
  const cause = new Error('private')
  const params = KM.params('LIMITED', { message: 'Slow down', data: { limit: 3 }, cause })
  const error = new InternalError(params)
  expect(isPublicError(params)).toBe(true)
  expect(isPublicError(error)).toBe(false)
  expect(isLocalError(error)).toBe(true)
  expect(KM.match(error, 'LIMITED')).toBe(error)
  expect(error).toMatchObject({ message: 'Slow down', data: { limit: 3 }, cause })
})

test.each([
  ['no options', undefined],
  ['empty options', {}],
])('public params stay public with %s', (_, options) => {
  const error = new CodedError(KM.params('LIMITED'), options)
  expect(isPublicError(error)).toBe(true)
  expect(isLocalError(error)).toBe(true)
})

test('params that no registry issued stay received with the option', () => {
  const error = new InternalError({ ...KM.params('LIMITED') })
  expect(isLocalError(error)).toBe(false)
  expect(isPublicError(error)).toBe(false)
  expect(KM.match(error, 'LIMITED')).toBeUndefined()
  expect(KM.matchAny(error, 'LIMITED')).toBe(error)
})

test('the option cannot make an error public', () => {
  // @ts-expect-error only false is accepted
  const internal = new CodedError(KM.params('STALE'), { public: true })
  expect(isPublicError(internal)).toBe(false)

  // @ts-expect-error only false is accepted
  const received = new CodedError({ ...KM.params('LIMITED') }, { public: true })
  expect(isPublicError(received)).toBe(false)
})
