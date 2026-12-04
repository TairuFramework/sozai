import { hostname, uptime } from 'node:os'
import { describe, expect, test } from 'vitest'

import {
  createLockRecord,
  getBootAt,
  getBootID,
  getUptimeAt,
  isLockRecord,
  parseLockRecord,
  readBootID,
} from '../src/record.js'

function validRecord() {
  return {
    pid: 123,
    hostname: 'host-a',
    nonce: 'a1b2c3d4e5f60718',
    bootID: 'e6f0c1a2-0000-4000-8000-000000000000',
    bootAt: 1_000,
    startedAt: 2_000,
    uptimeAt: 3_000,
  }
}

describe('getBootAt()', () => {
  test('is in the past and within a plausible uptime window', () => {
    const bootAt = getBootAt()
    expect(bootAt).toBeLessThanOrEqual(Date.now())
    expect(Number.isFinite(bootAt)).toBe(true)
  })

  test('is stable across calls, within a second', () => {
    expect(Math.abs(getBootAt() - getBootAt())).toBeLessThan(1_000)
  })
})

describe('getUptimeAt()', () => {
  test('is the host uptime in milliseconds', () => {
    expect(Math.abs(getUptimeAt() - uptime() * 1000)).toBeLessThan(1_000)
  })

  test('is derived from os.uptime(), never from the wall clock', () => {
    const before = getUptimeAt()
    const realNow = Date.now
    try {
      Date.now = () => realNow() + 60 * 60 * 1000
      expect(Math.abs(getUptimeAt() - before)).toBeLessThan(1_000)
    } finally {
      Date.now = realNow
    }
  })
})

describe('getBootID()', () => {
  test('is stable across calls, and never throws on this host', () => {
    expect(getBootID()).toBe(getBootID())
    const read = readBootID()
    expect(getBootID()).toBe(read.status === 'ok' ? read.bootID : null)
  })

  test.runIf(process.platform === 'linux' || process.platform === 'darwin')(
    'reads a real boot ID from the real source on this host',
    () => {
      expect(readBootID()).toEqual({ status: 'ok', bootID: getBootID() })
    },
  )

  test.runIf(process.platform !== 'linux' && process.platform !== 'darwin')(
    'reports an unsupported platform as unsupported, never as a failed read',
    () => {
      expect(readBootID()).toEqual({ status: 'unsupported' })
    },
  )

  test.runIf(process.platform === 'linux' || process.platform === 'darwin')(
    'is a non-empty string on linux and darwin',
    () => {
      const bootID = getBootID()
      expect(typeof bootID).toBe('string')
      expect(bootID).not.toBe('')
    },
  )
})

describe('createLockRecord()', () => {
  test('describes this process on this host and this boot', () => {
    const record = createLockRecord()
    expect(record.pid).toBe(process.pid)
    expect(record.hostname).toBe(hostname())
    expect(record.bootID).toBe(getBootID())
    expect(Math.abs(record.bootAt - getBootAt())).toBeLessThan(1_000)
    expect(Math.abs(record.startedAt - Date.now())).toBeLessThan(1_000)
    expect(Math.abs(record.uptimeAt - getUptimeAt())).toBeLessThan(1_000)
    expect(isLockRecord(record)).toBe(true)
  })
})

describe('isLockRecord()', () => {
  test('accepts a conforming record', () => {
    expect(isLockRecord(validRecord())).toBe(true)
  })

  test('accepts a null bootID', () => {
    expect(isLockRecord({ ...validRecord(), bootID: null })).toBe(true)
  })

  test.each([
    ['null', null],
    ['a string', 'nope'],
    ['an array', []],
  ])('rejects %s', (_label, value) => {
    expect(isLockRecord(value)).toBe(false)
  })

  test.each([0, -1, -123, 1.5, Number.NaN])('rejects pid %p', (pid) => {
    expect(isLockRecord({ ...validRecord(), pid })).toBe(false)
  })

  test.each([
    ['missing hostname', { pid: 1, bootAt: 1, startedAt: 1 }],
    ['empty hostname', { ...validRecord(), hostname: '' }],
    ['non-string hostname', { ...validRecord(), hostname: 42 }],
    ['missing nonce', { ...validRecord(), nonce: undefined }],
    ['empty nonce', { ...validRecord(), nonce: '' }],
    ['non-string nonce', { ...validRecord(), nonce: 42 }],
    ['missing bootID', { ...validRecord(), bootID: undefined }],
    ['non-string, non-null bootID', { ...validRecord(), bootID: 42 }],
    ['empty bootID', { ...validRecord(), bootID: '' }],
    ['non-finite bootAt', { ...validRecord(), bootAt: Number.POSITIVE_INFINITY }],
    ['missing startedAt', { ...validRecord(), startedAt: undefined }],
    ['non-finite startedAt', { ...validRecord(), startedAt: Number.NaN }],
    ['missing uptimeAt', { ...validRecord(), uptimeAt: undefined }],
    ['non-finite uptimeAt', { ...validRecord(), uptimeAt: Number.POSITIVE_INFINITY }],
    ['non-number uptimeAt', { ...validRecord(), uptimeAt: '3000' }],
    ['negative uptimeAt', { ...validRecord(), uptimeAt: -1 }],
  ])('rejects %s', (_label, value) => {
    expect(isLockRecord(value)).toBe(false)
  })
})

describe('parseLockRecord()', () => {
  test('parses a conforming record', () => {
    expect(parseLockRecord(JSON.stringify(validRecord()))).toEqual(validRecord())
  })

  test.each([
    ['invalid JSON', '{ not json'],
    ['an empty file', ''],
    ['a non-conforming record', JSON.stringify({ pid: 0, hostname: 'h' })],
  ])('returns null for %s', (_label, raw) => {
    expect(parseLockRecord(raw)).toBeNull()
  })
})
