import { hostname } from 'node:os'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { LockEntry } from '../src/file.js'
import { BOOT_TOLERANCE_MS, checkLiveness, isStale } from '../src/liveness.js'
import { getBootAt, getUptimeAt, type LockRecord } from '../src/record.js'

const { ourBootID, ourPlatform, bootIDReads } = vi.hoisted(() => ({
  ourBootID: { value: null as string | null },
  ourPlatform: { value: 'linux' as NodeJS.Platform },
  bootIDReads: { count: 0, answers: null as Array<string | null> | null },
}))
vi.mock('../src/record.js', async () => {
  const actual = await vi.importActual<typeof import('../src/record.js')>('../src/record.js')
  return {
    ...actual,
    getBootID: (): string | null => {
      const { count, answers } = bootIDReads
      bootIDReads.count = count + 1
      if (answers == null) {
        return ourBootID.value
      }
      return answers[Math.min(count, answers.length - 1)] ?? null
    },
  }
})
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os')
  return { ...actual, platform: () => ourPlatform.value }
})

const OUR_BOOT_ID = 'e6f0c1a2-0000-4000-8000-thisboot'
const PREVIOUS_BOOT_ID = 'e6f0c1a2-0000-4000-8000-lastboot'

function localRecord(overrides: Partial<LockRecord> = {}): LockRecord {
  return {
    pid: process.pid,
    hostname: hostname(),
    nonce: 'b2c3d4e5f6071829',
    bootID: ourBootID.value,
    bootAt: getBootAt(),
    startedAt: Date.now(),
    uptimeAt: getUptimeAt(),
    ...overrides,
  }
}

function unprovableLocalRecord(overrides: Partial<LockRecord> = {}): LockRecord {
  return localRecord({
    pid: 999_999,
    bootID: PREVIOUS_BOOT_ID,
    bootAt: getBootAt() - 10 * 60 * 60 * 1000,
    ...overrides,
  })
}

function entry(record: LockRecord | null, mtimeMs: number | null = Date.now()): LockEntry {
  return { record, inode: 42, mtimeMs }
}

beforeEach(() => {
  ourBootID.value = OUR_BOOT_ID
  ourPlatform.value = 'linux'
  bootIDReads.count = 0
  bootIDReads.answers = null
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('checkLiveness()', () => {
  test('alive: our own live pid, same host, same boot', () => {
    expect(checkLiveness(localRecord())).toBe('alive')
  })

  test('dead: a pid that no longer exists', () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      const err: NodeJS.ErrnoException = new Error('no such process')
      err.code = 'ESRCH'
      throw err
    })
    expect(checkLiveness(localRecord({ pid: 999_999 }))).toBe('dead')
  })

  test('alive: EPERM from the probe', () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      const err: NodeJS.ErrnoException = new Error('operation not permitted')
      err.code = 'EPERM'
      throw err
    })
    expect(checkLiveness(localRecord({ pid: 1 }))).toBe('alive')
  })

  test('unknown: a foreign hostname, without probing the pid', () => {
    const kill = vi.spyOn(process, 'kill')
    expect(checkLiveness(localRecord({ hostname: 'some-other-host' }))).toBe('unknown')
    expect(kill).not.toHaveBeenCalled()
  })

  test('matching boot IDs: the pid IS probed', () => {
    const kill = vi.spyOn(process, 'kill')
    expect(checkLiveness(localRecord({ bootID: OUR_BOOT_ID }))).toBe('alive')
    expect(kill).toHaveBeenCalledWith(process.pid, 0)
  })

  test('differing boot IDs: unknown, without probing the pid', () => {
    const kill = vi.spyOn(process, 'kill')
    expect(checkLiveness(localRecord({ bootID: PREVIOUS_BOOT_ID }))).toBe('unknown')
    expect(kill).not.toHaveBeenCalled()
  })

  test('matching boot IDs survive a wall-clock step that blows the bootAt tolerance apart', () => {
    const record = localRecord({
      bootID: OUR_BOOT_ID,
      bootAt: getBootAt() - 300_000,
    })
    expect(Math.abs(record.bootAt - getBootAt())).toBeGreaterThan(BOOT_TOLERANCE_MS)
    expect(checkLiveness(record)).toBe('alive')
  })

  describe('a renamed host', () => {
    test('darwin: a matching boot ID probes the pid, whatever the host is called now', () => {
      ourPlatform.value = 'darwin'
      const kill = vi.spyOn(process, 'kill')
      const record = localRecord({ bootID: OUR_BOOT_ID, hostname: 'the-name-it-had-at-claim-time' })

      expect(checkLiveness(record)).toBe('alive')
      expect(kill).toHaveBeenCalledWith(process.pid, 0)
    })

    test('linux: a matching boot ID under a different hostname is NOT probed (two containers)', () => {
      const kill = vi.spyOn(process, 'kill')
      const record = localRecord({ bootID: OUR_BOOT_ID, hostname: 'another-container' })

      expect(checkLiveness(record)).toBe('unknown')
      expect(kill).not.toHaveBeenCalled()
    })

    test('darwin: a DIFFERENT boot ID under a different hostname is still not probed', () => {
      ourPlatform.value = 'darwin'
      const kill = vi.spyOn(process, 'kill')
      const record = localRecord({ bootID: PREVIOUS_BOOT_ID, hostname: 'some-other-host' })

      expect(checkLiveness(record)).toBe('unknown')
      expect(kill).not.toHaveBeenCalled()
    })

    test.each(['darwin', 'linux'] as const)(
      '%s fallback: no boot ID plus a different hostname is not probed',
      (platform) => {
        ourPlatform.value = platform
        ourBootID.value = null
        const kill = vi.spyOn(process, 'kill')
        const record = localRecord({ bootID: null, hostname: 'some-other-host' })

        expect(checkLiveness(record)).toBe('unknown')
        expect(kill).not.toHaveBeenCalled()
      },
    )
  })

  describe('the bootAt fallback, where no boot ID is available', () => {
    test.each([
      ['the record has no boot ID', OUR_BOOT_ID, null],
      ['this process has no boot ID', null, PREVIOUS_BOOT_ID],
      ['neither side has one', null, null],
    ])(
      '%s: a boot time outside the tolerance is unknown, and the pid is not probed',
      (_label, processBootID, recordBootID) => {
        ourBootID.value = processBootID
        const kill = vi.spyOn(process, 'kill')
        const record = localRecord({
          bootID: recordBootID,
          bootAt: getBootAt() - BOOT_TOLERANCE_MS - 1_000,
        })
        expect(checkLiveness(record)).toBe('unknown')
        expect(kill).not.toHaveBeenCalled()
      },
    )

    test.each([
      ['the record has no boot ID', OUR_BOOT_ID, null],
      ['this process has no boot ID', null, PREVIOUS_BOOT_ID],
      ['neither side has one', null, null],
    ])(
      '%s: a boot time inside the tolerance is probed (clock drift is not a reboot)',
      (_label, processBootID, recordBootID) => {
        ourBootID.value = processBootID
        const record = localRecord({
          bootID: recordBootID,
          bootAt: getBootAt() - (BOOT_TOLERANCE_MS - 5_000),
        })
        expect(checkLiveness(record)).toBe('alive')
      },
    )
  })

  describe('the boot ID is read exactly once per decision', () => {
    test('the boot-ID path reads it once', () => {
      expect(checkLiveness(localRecord())).toBe('alive')
      expect(bootIDReads.count).toBe(1)
    })

    test('the fallback path reads it once, not once per comparison', () => {
      ourBootID.value = null
      expect(checkLiveness(localRecord({ bootID: null }))).toBe('alive')
      expect(bootIDReads.count).toBe(1)
    })

    test('a boot ID that becomes readable mid-decision cannot change the decision mid-flight', () => {
      bootIDReads.answers = [null, OUR_BOOT_ID]
      const record = localRecord({
        bootID: OUR_BOOT_ID,
        bootAt: getBootAt() - 10 * 60 * 60 * 1000,
      })

      expect(checkLiveness(record)).toBe('unknown')
      expect(bootIDReads.count).toBe(1)
    })
  })
})

describe('isStale()', () => {
  const now = 1_000_000
  const staleTimeout = 60_000

  test('a provably-live holder is never stale, however long it has held', () => {
    const record = localRecord({ startedAt: now - 24 * 60 * 60 * 1000 })
    expect(isStale(entry(record), staleTimeout, now)).toBe(false)
  })

  test('a provably-dead holder is stale immediately, whatever the TTL', () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      const err: NodeJS.ErrnoException = new Error('no such process')
      err.code = 'ESRCH'
      throw err
    })
    const record = localRecord({ pid: 999_999, startedAt: now })
    expect(isStale(entry(record), staleTimeout, now)).toBe(true)
  })

  test('a provably-live holder is never stale, whatever its recorded uptime claims', () => {
    const record = localRecord({
      startedAt: now - 24 * 60 * 60 * 1000,
      uptimeAt: getUptimeAt() + 60_000,
    })
    expect(isStale(entry(record), staleTimeout, now)).toBe(false)
  })

  test('an unprovable foreign holder is respected until the TTL expires', () => {
    const record = localRecord({ hostname: 'other-host', startedAt: now - 59_000 })
    expect(isStale(entry(record), staleTimeout, now)).toBe(false)
  })

  test('an unprovable foreign holder is stale once the TTL expires', () => {
    const record = localRecord({ hostname: 'other-host', startedAt: now - 61_000 })
    expect(isStale(entry(record), staleTimeout, now)).toBe(true)
  })

  test('a foreign holder is aged by the wall clock, never by its recorded uptime', () => {
    const record = localRecord({
      hostname: 'other-host',
      startedAt: now - 61_000,
      uptimeAt: getUptimeAt(),
    })
    expect(isStale(entry(record), staleTimeout, now)).toBe(true)
  })

  test("the reviewer's repro: a LIVE holder survives a +300s clock step at 61s of hold", () => {
    const record = localRecord({
      pid: process.pid,
      bootID: OUR_BOOT_ID,
      bootAt: getBootAt() - 300_000,
      startedAt: Date.now() - 361_000,
      uptimeAt: getUptimeAt() - 61_000,
    })

    expect(Math.abs(record.bootAt - getBootAt())).toBeGreaterThan(BOOT_TOLERANCE_MS)
    expect(checkLiveness(record)).toBe('alive')
    expect(isStale(entry(record), staleTimeout)).toBe(false)
  })

  test('darwin: a live holder is NOT reaped when the host is renamed under it', () => {
    ourPlatform.value = 'darwin'
    const record = localRecord({
      pid: process.pid,
      bootID: OUR_BOOT_ID,
      hostname: 'the-name-it-had-at-claim-time',
      startedAt: now - 10 * 60_000,
      uptimeAt: getUptimeAt() - 10 * 60_000,
    })
    expect(checkLiveness(record)).toBe('alive')
    expect(isStale(entry(record), staleTimeout, now)).toBe(false)
  })

  test('linux: the same renamed-host record is a different container, and the TTL applies', () => {
    const record = localRecord({
      pid: process.pid,
      bootID: OUR_BOOT_ID,
      hostname: 'another-container',
      startedAt: now - 10 * 60_000,
      uptimeAt: getUptimeAt() - 10 * 60_000,
    })
    expect(checkLiveness(record)).toBe('unknown')
    expect(isStale(entry(record), staleTimeout, now)).toBe(true)
  })

  test('the fallback path DOES reap a live holder past the TTL: the clock step still costs the lock', () => {
    ourBootID.value = null
    const record = localRecord({
      pid: process.pid,
      bootID: null,
      bootAt: getBootAt() - (BOOT_TOLERANCE_MS + 1_000),
      startedAt: Date.now() - 90_000,
      uptimeAt: getUptimeAt() - 90_000,
    })

    expect(checkLiveness(record)).toBe('unknown')
    expect(isStale(entry(record), staleTimeout)).toBe(true)
  })

  test('the fallback path reaps a live holder on a HOSTNAME CHANGE alone, with no clock step', () => {
    ourPlatform.value = 'darwin'
    ourBootID.value = null
    const record = localRecord({
      pid: process.pid,
      bootID: null,
      hostname: 'the-name-it-had-at-claim-time',
      bootAt: getBootAt(),
      startedAt: Date.now() - 90_000,
      uptimeAt: getUptimeAt() - 90_000,
    })

    expect(checkLiveness(record)).toBe('unknown')
    expect(isStale(entry(record), staleTimeout)).toBe(true)
  })

  test('a forward wall-clock step does not make a same-host holder stale', () => {
    const record = unprovableLocalRecord({
      startedAt: Date.now() - 60 * 60 * 1000,
      uptimeAt: getUptimeAt(),
    })
    expect(isStale(entry(record), staleTimeout)).toBe(false)
  })

  test('a same-host holder is respected until its MONOTONIC age reaches the TTL', () => {
    const record = unprovableLocalRecord({
      startedAt: Date.now() - 24 * 60 * 60 * 1000,
      uptimeAt: getUptimeAt() - (staleTimeout - 5_000),
    })
    expect(isStale(entry(record), staleTimeout)).toBe(false)
  })

  test('a same-host holder is stale once its monotonic age exceeds the TTL', () => {
    const record = unprovableLocalRecord({
      startedAt: Date.now(),
      uptimeAt: getUptimeAt() - (staleTimeout + 1_000),
    })
    expect(isStale(entry(record), staleTimeout)).toBe(true)
  })

  test('a same-host holder whose uptime predates ours, with the downtime a reboot leaves, is stale', () => {
    const record = unprovableLocalRecord({
      startedAt: Date.now() - (staleTimeout + 60_000),
      uptimeAt: getUptimeAt() + 60_000,
    })
    expect(isStale(entry(record), staleTimeout)).toBe(true)
  })

  test('a same-host holder claimed seconds ago is NOT reaped when the uptime merely ran backwards', () => {
    const record = unprovableLocalRecord({
      startedAt: Date.now() - 5_000,
      uptimeAt: getUptimeAt() + 60_000,
    })
    expect(isStale(entry(record), staleTimeout)).toBe(false)
  })

  test('a dead post-reboot holder is still reaped when the wall clock has run backwards past it', () => {
    const record = unprovableLocalRecord({
      startedAt: now + 60 * 60 * 1000,
      uptimeAt: getUptimeAt() + 60_000,
    })
    expect(isStale(entry(record), staleTimeout, now)).toBe(true)
  })

  test('a fast reboot (seconds of downtime) is reaped by the TTL, not at once', () => {
    const record = unprovableLocalRecord({
      startedAt: now - 10_000,
      uptimeAt: getUptimeAt() + 3_000,
    })

    expect(isStale(entry(record), staleTimeout, now)).toBe(false)
    expect(isStale(entry(record), staleTimeout, now + 51_000)).toBe(true)
  })

  test('a corrupt record is dated by the file mtime, and respected until the TTL expires', () => {
    expect(isStale(entry(null, now - 59_000), staleTimeout, now)).toBe(false)
    expect(isStale(entry(null, now - 61_000), staleTimeout, now)).toBe(true)
  })

  test('a vanished file is stale: there is nothing left to respect', () => {
    expect(isStale({ record: null, inode: null, mtimeMs: null }, staleTimeout, now)).toBe(true)
  })
})
