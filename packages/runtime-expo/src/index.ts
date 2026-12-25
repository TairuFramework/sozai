import { createRuntimeFactory, type GetRandomValues, type Runtime } from '@sozai/runtime'
import { getRandomValues, randomUUID } from 'expo-crypto'

function defaultFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return globalThis.fetch(input, init)
}

function defaultNow(): number {
  return Date.now()
}

function defaultMonotonicNow(): number {
  return performance.now()
}

export const createRuntime = createRuntimeFactory({
  fetch: defaultFetch,
  getRandomID: randomUUID,
  getRandomValues: getRandomValues as GetRandomValues,
  now: defaultNow,
  monotonicNow: defaultMonotonicNow,
})

export const expoRuntime: Runtime = createRuntime()

export function polyfillCrypto(override = false) {
  if (typeof globalThis.crypto === 'undefined') {
    globalThis.crypto = {} as Crypto
  }
  if (override || typeof globalThis.crypto.getRandomValues !== 'function') {
    globalThis.crypto.getRandomValues = getRandomValues as Crypto['getRandomValues']
  }
  if (override || typeof globalThis.crypto.randomUUID !== 'function') {
    globalThis.crypto.randomUUID = randomUUID as Crypto['randomUUID']
  }
}

export function polyfill(override = false) {
  polyfillCrypto(override)
}
