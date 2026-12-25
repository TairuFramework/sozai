import { describe, expect, test, vi } from 'vitest'

const { mockRandomUUID, mockGetRandomValues } = vi.hoisted(() => ({
  mockRandomUUID: vi.fn(() => 'mocked-uuid-value'),
  mockGetRandomValues: vi.fn(<T>(array: T): T => array),
}))
vi.mock('expo-crypto', () => ({
  randomUUID: mockRandomUUID,
  getRandomValues: mockGetRandomValues,
}))

import { createRuntime, expoRuntime, polyfill, polyfillCrypto } from '../src/index.js'

describe('expoRuntime', () => {
  test('wires getRandomID to expo-crypto randomUUID', () => {
    expect(expoRuntime.getRandomID).toBe(mockRandomUUID)
    expect(expoRuntime.getRandomID()).toBe('mocked-uuid-value')
    expect(mockRandomUUID).toHaveBeenCalledOnce()
  })

  test('wires getRandomValues to expo-crypto getRandomValues', () => {
    const array = new Uint8Array(4)
    expect(expoRuntime.getRandomValues(array)).toBe(array)
    expect(mockGetRandomValues).toHaveBeenCalledWith(array)
  })

  test('fetch delegates to globalThis.fetch at call time', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('spied'))
    try {
      const response = await expoRuntime.fetch('https://example.com')
      expect(spy).toHaveBeenCalledWith('https://example.com', undefined)
      expect(await response.text()).toBe('spied')
    } finally {
      spy.mockRestore()
    }
  })

  test('now reads Date.now at call time', () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_123)
    try {
      expect(expoRuntime.now()).toBe(1_700_000_000_123)
      expect(spy).toHaveBeenCalledOnce()
    } finally {
      spy.mockRestore()
    }
  })

  test('monotonicNow reads performance.now at call time', () => {
    const spy = vi.spyOn(performance, 'now').mockReturnValue(4_242.5)
    try {
      expect(expoRuntime.monotonicNow()).toBe(4_242.5)
      expect(spy).toHaveBeenCalledOnce()
    } finally {
      spy.mockRestore()
    }
  })
})

describe('createRuntime', () => {
  test('returns a fully resolved Runtime from the expo defaults', () => {
    const runtime = createRuntime()
    expect(runtime.fetch).toBe(expoRuntime.fetch)
    expect(runtime.getRandomID).toBe(expoRuntime.getRandomID)
    expect(runtime.getRandomValues).toBe(expoRuntime.getRandomValues)
    expect(runtime.now).toBe(expoRuntime.now)
    expect(runtime.monotonicNow).toBe(expoRuntime.monotonicNow)
  })

  test('clock overrides win over the expo defaults', () => {
    const now = () => 10
    const monotonicNow = () => 20
    const runtime = createRuntime({ now, monotonicNow })
    expect(runtime.now).toBe(now)
    expect(runtime.monotonicNow).toBe(monotonicNow)
    expect(runtime.fetch).toBe(expoRuntime.fetch)
  })

  test('overrides win and omitted entries fall back to the defaults', () => {
    const customFetch = vi.fn()
    const runtime = createRuntime({ fetch: customFetch as unknown as typeof globalThis.fetch })
    expect(runtime.fetch).toBe(customFetch)
    expect(runtime.getRandomID).toBe(expoRuntime.getRandomID)
    expect(runtime.getRandomValues).toBe(expoRuntime.getRandomValues)
  })
})

describe('runtime.scheduler', () => {
  test('wrapping or copying a runtime keeps its scheduler', () => {
    const runtime = createRuntime()
    expect(runtime.scheduler).toBeDefined()
    expect(createRuntime(runtime).scheduler).toBe(runtime.scheduler)
    expect({ ...runtime }.scheduler).toBe(runtime.scheduler)
  })

  test('each runtime gets its own scheduler', () => {
    const scheduler = createRuntime().scheduler
    expect(scheduler).toBeDefined()
    expect(createRuntime().scheduler).not.toBe(scheduler)
    expect(expoRuntime.scheduler).toBeDefined()
    expect(createRuntime().scheduler).not.toBe(expoRuntime.scheduler)
  })
})

describe('polyfillCrypto', () => {
  test('installs both functions when globalThis.crypto is absent', () => {
    vi.stubGlobal('crypto', undefined)
    try {
      polyfillCrypto()
      expect(globalThis.crypto.getRandomValues).toBe(mockGetRandomValues)
      expect(globalThis.crypto.randomUUID).toBe(mockRandomUUID)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('leaves existing functions in place when override is false', () => {
    const existingGetRandomValues = vi.fn()
    const existingRandomUUID = vi.fn()
    vi.stubGlobal('crypto', {
      getRandomValues: existingGetRandomValues,
      randomUUID: existingRandomUUID,
    })
    try {
      polyfillCrypto()
      expect(globalThis.crypto.getRandomValues).toBe(existingGetRandomValues)
      expect(globalThis.crypto.randomUUID).toBe(existingRandomUUID)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('replaces existing functions when override is true', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: vi.fn(),
      randomUUID: vi.fn(),
    })
    try {
      polyfillCrypto(true)
      expect(globalThis.crypto.getRandomValues).toBe(mockGetRandomValues)
      expect(globalThis.crypto.randomUUID).toBe(mockRandomUUID)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('installs only the missing function, keeping the present one', () => {
    const existingRandomUUID = vi.fn()
    vi.stubGlobal('crypto', { randomUUID: existingRandomUUID })
    try {
      polyfillCrypto()
      expect(globalThis.crypto.getRandomValues).toBe(mockGetRandomValues)
      expect(globalThis.crypto.randomUUID).toBe(existingRandomUUID)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('polyfill', () => {
  test('delegates to polyfillCrypto', () => {
    vi.stubGlobal('crypto', undefined)
    try {
      polyfill()
      expect(globalThis.crypto.getRandomValues).toBe(mockGetRandomValues)
      expect(globalThis.crypto.randomUUID).toBe(mockRandomUUID)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
