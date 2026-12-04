import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { TimeoutInterruption } from '@sozai/async'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { claimLockFile, readLockEntry } from '../src/file.js'
import { TimeoutInterruption as LockTimeoutInterruption } from '../src/index.js'
import { acquireFileLock, withFileLock } from '../src/lock.js'
import { getBootAt, getBootID, getUptimeAt, type LockRecord } from '../src/record.js'

const { HOST_UPTIME_SECONDS } = vi.hoisted(() => ({ HOST_UPTIME_SECONDS: 60 * 60 }))
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os')
  return { ...actual, uptime: () => HOST_UPTIME_SECONDS }
})

let dir: string
let lockPath: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sozai-lock-'))
  lockPath = join(dir, 'store.lock')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.doUnmock('../src/file.js')
  vi.doUnmock('../src/record.js')
  vi.resetModules()
  rmSync(dir, { recursive: true, force: true })
})

function unprovableHolder(startedAt: number): LockRecord {
  const age = Date.now() - startedAt
  const uptimeAt = getUptimeAt() - age
  if (uptimeAt < 0) {
    throw new Error(
      `unprovableHolder: a holder aged ${age}ms cannot exist on a host up for ${getUptimeAt()}ms. Raise HOST_UPTIME_SECONDS.`,
    )
  }
  return {
    pid: 999_999,
    hostname: hostname(),
    nonce: randomBytes(8).toString('hex'),
    bootID: 'f1c0de00-0000-4000-8000-notourboot',
    bootAt: getBootAt() - 10 * 60 * 60 * 1000,
    startedAt,
    uptimeAt,
  }
}

describe('acquireFileLock()', () => {
  test('acquires a free lock and writes a record', async () => {
    const lock = await acquireFileLock(lockPath)

    expect(lock.path).toBe(lockPath)
    expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)

    lock.release()
    expect(readLockEntry(lockPath).record).toBeNull()
  })

  test('resets the boot-ID retry budget before it builds a record', async () => {
    vi.resetModules()
    const retryBootIDRead = vi.fn()
    const createLockRecord = vi.fn()
    vi.doMock('../src/record.js', async () => {
      const actual = await vi.importActual<typeof import('../src/record.js')>('../src/record.js')
      retryBootIDRead.mockImplementation(actual.retryBootIDRead)
      createLockRecord.mockImplementation(actual.createLockRecord)
      return { ...actual, retryBootIDRead, createLockRecord }
    })
    const { acquireFileLock: acquireWithSpiedRecord } = await import('../src/lock.js')

    const lock = await acquireWithSpiedRecord(lockPath, { timeout: 1_000 })
    lock.release()

    expect(retryBootIDRead).toHaveBeenCalledTimes(1)
    expect(createLockRecord).toHaveBeenCalledTimes(1)
    expect(retryBootIDRead.mock.invocationCallOrder[0] as number).toBeLessThan(
      createLockRecord.mock.invocationCallOrder[0] as number,
    )
  })

  test('release is idempotent and never removes a lock that is not ours', async () => {
    const lock = await acquireFileLock(lockPath)
    lock.release()

    claimLockFile(lockPath, unprovableHolder(Date.now()))
    const holder = readLockEntry(lockPath).record

    lock.release()

    expect(readLockEntry(lockPath).record).toEqual(holder)
  })

  test('works as a Disposable', async () => {
    {
      using lock = await acquireFileLock(lockPath)
      expect(lock.path).toBe(lockPath)
      expect(readLockEntry(lockPath).record).not.toBeNull()
    }
    expect(readLockEntry(lockPath).record).toBeNull()
  })

  test('reaps a dead holder and takes the lock', async () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      const err: NodeJS.ErrnoException = new Error('no such process')
      err.code = 'ESRCH'
      throw err
    })
    claimLockFile(lockPath, {
      pid: 999_999,
      hostname: hostname(),
      nonce: randomBytes(8).toString('hex'),
      bootID: getBootID(),
      bootAt: getBootAt(),
      startedAt: Date.now(),
      uptimeAt: getUptimeAt(),
    })

    const lock = await acquireFileLock(lockPath, { timeout: 1_000 })
    expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
    lock.release()
  })

  test('waits a jitter before reaping a stale holder, so waiters do not reap in lockstep', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    claimLockFile(lockPath, unprovableHolder(Date.now() - 61_000))

    const start = Date.now()
    const lock = await acquireFileLock(lockPath, {
      timeout: 1_000,
      staleTimeout: 60_000,
      retryDelay: 200,
    })
    const elapsed = Date.now() - start

    expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
    expect(elapsed).toBeGreaterThanOrEqual(60)
    lock.release()
  })

  test('a try-lock reaps a stale holder without the jitter', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    claimLockFile(lockPath, unprovableHolder(Date.now() - 61_000))

    const start = Date.now()
    const lock = await acquireFileLock(lockPath, {
      timeout: 0,
      staleTimeout: 60_000,
      retryDelay: 400,
    })
    const elapsed = Date.now() - start

    expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
    expect(elapsed).toBeLessThan(100)
    lock.release()
  })

  test('reaps an unprovable holder once its TTL has expired', async () => {
    claimLockFile(lockPath, unprovableHolder(Date.now() - 61_000))

    const lock = await acquireFileLock(lockPath, { timeout: 1_000, staleTimeout: 60_000 })
    expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
    lock.release()
  })

  test('reaps a corrupt record once its TTL has expired', async () => {
    claimLockFile(lockPath, unprovableHolder(Date.now()))
    writeFileSync(lockPath, '{ not json')
    const longAgo = new Date(Date.now() - 61_000)
    utimesSync(lockPath, longAgo, longAgo)

    const lock = await acquireFileLock(lockPath, { timeout: 1_000, staleTimeout: 60_000 })
    expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
    lock.release()
  })

  test('times out rather than taking a lock from a holder within its TTL', async () => {
    claimLockFile(lockPath, unprovableHolder(Date.now()))
    const holder = readLockEntry(lockPath).record

    await expect(
      acquireFileLock(lockPath, { timeout: 100, staleTimeout: 60_000 }),
    ).rejects.toBeInstanceOf(TimeoutInterruption)

    expect(readLockEntry(lockPath).record).toEqual(holder)
  })

  test('reports a misconfigured path immediately, not as a held lock', async () => {
    mkdirSync(lockPath, { recursive: true })

    const acquiring = acquireFileLock(lockPath, { timeout: 5_000 })
    await expect(acquiring).rejects.toThrow(/EISDIR|EPERM|EACCES/)
    await expect(acquiring).rejects.not.toBeInstanceOf(TimeoutInterruption)
  })

  test('rejects with a TimeoutInterruption importable from the package entrypoint', async () => {
    claimLockFile(lockPath, unprovableHolder(Date.now()))

    await expect(
      acquireFileLock(lockPath, { timeout: 100, staleTimeout: 60_000 }),
    ).rejects.toBeInstanceOf(LockTimeoutInterruption)
  })

  test('rejects with the caller reason when the signal aborts mid-wait', async () => {
    claimLockFile(lockPath, unprovableHolder(Date.now()))
    const controller = new AbortController()
    const reason = new Error('caller gave up')

    const acquiring = acquireFileLock(lockPath, { timeout: 5_000, signal: controller.signal })
    setTimeout(() => controller.abort(reason), 20)

    await expect(acquiring).rejects.toBe(reason)
  })

  describe('timeout: 0 (try-lock)', () => {
    test('acquires an uncontended lock', async () => {
      const lock = await acquireFileLock(lockPath, { timeout: 0 })
      expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
      lock.release()
    })

    test('reaps a stale holder and takes the lock, without waiting', async () => {
      claimLockFile(lockPath, unprovableHolder(Date.now() - 61_000))

      const lock = await acquireFileLock(lockPath, { timeout: 0, staleTimeout: 60_000 })
      expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
      lock.release()
    })

    test('throws rather than backing off against a live holder, in the same tick', async () => {
      claimLockFile(lockPath, unprovableHolder(Date.now()))
      const holder = readLockEntry(lockPath).record
      let timerFired = false
      setTimeout(() => {
        timerFired = true
      }, 0)

      await expect(
        acquireFileLock(lockPath, { timeout: 0, staleTimeout: 60_000 }),
      ).rejects.toBeInstanceOf(TimeoutInterruption)

      expect(timerFired).toBe(false)
      expect(readLockEntry(lockPath).record).toEqual(holder)
    })

    test('throws rather than queueing behind an in-process holder, in the same tick', async () => {
      const held = await acquireFileLock(lockPath)
      let timerFired = false
      setTimeout(() => {
        timerFired = true
      }, 0)

      await expect(acquireFileLock(lockPath, { timeout: 0 })).rejects.toBeInstanceOf(
        TimeoutInterruption,
      )

      expect(timerFired).toBe(false)
      held.release()
    })

    test('acquires a lock its in-process predecessor has already released', async () => {
      const held = await acquireFileLock(lockPath)
      held.release()
      expect(readLockEntry(lockPath).record).toBeNull()

      const lock = await acquireFileLock(lockPath, { timeout: 0 })
      expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
      lock.release()
    })

    test('a try-lock loop acquires on every iteration', async () => {
      for (let index = 0; index < 3; index++) {
        const lock = await acquireFileLock(lockPath, { timeout: 0 })
        expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
        lock.release()
      }
    })

    test('releases its queue slot when it throws, so the next caller is not stranded', async () => {
      const held = await acquireFileLock(lockPath)
      await expect(acquireFileLock(lockPath, { timeout: 0 })).rejects.toBeInstanceOf(
        TimeoutInterruption,
      )

      const successor = acquireFileLock(lockPath, { timeout: 1_000 })
      held.release()

      const lock = await successor
      expect(lock.path).toBe(lockPath)
      lock.release()
    })
  })

  test('leaves no timer running once the acquisition has rejected', async () => {
    claimLockFile(lockPath, unprovableHolder(Date.now()))

    const realSetTimeout = globalThis.setTimeout
    const realClearTimeout = globalThis.clearTimeout
    const pending = new Map<unknown, number>()
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      delay?: number,
    ): NodeJS.Timeout => {
      const handle = realSetTimeout(fn, delay)
      if ((delay ?? 0) >= 1_000) {
        pending.set(handle, delay as number)
      }
      return handle
    }) as typeof globalThis.setTimeout)
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((handle: NodeJS.Timeout): void => {
      pending.delete(handle)
      realClearTimeout(handle)
    }) as typeof globalThis.clearTimeout)

    const controller = new AbortController()
    const acquiring = acquireFileLock(lockPath, {
      timeout: 30_000,
      staleTimeout: 60_000,
      retryDelay: 20_000,
      maxRetryDelay: 20_000,
      signal: controller.signal,
    })
    await new Promise((resolve) => realSetTimeout(resolve, 20))
    controller.abort(new Error('gave up'))
    await expect(acquiring).rejects.toThrow('gave up')

    expect([...pending.values()]).toEqual([])
  })

  test('leaves no timer running after a successful acquire and release', async () => {
    vi.useFakeTimers()
    try {
      const lock = await acquireFileLock(lockPath, { timeout: 30_000 })
      lock.release()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  test('releases its queue slot when its own timeout fires while still queued, so the next caller is not stranded', async () => {
    const held = await acquireFileLock(lockPath)

    await expect(acquireFileLock(lockPath, { timeout: 50 })).rejects.toBeInstanceOf(
      TimeoutInterruption,
    )

    held.release()
    const lock = await acquireFileLock(lockPath, { timeout: 1_000 })
    expect(lock.path).toBe(lockPath)
    lock.release()
  })

  test('releases its queue slot when claimLockFile throws mid-loop, so the next caller is not stranded', async () => {
    vi.resetModules()
    let throwOnce = true
    vi.doMock('../src/file.js', async () => {
      const actual = await vi.importActual<typeof import('../src/file.js')>('../src/file.js')
      return {
        ...actual,
        claimLockFile: (path: string, record: LockRecord) => {
          if (throwOnce) {
            throwOnce = false
            const err: NodeJS.ErrnoException = new Error('EACCES: permission denied')
            err.code = 'EACCES'
            throw err
          }
          return actual.claimLockFile(path, record)
        },
      }
    })

    const { acquireFileLock: acquireWithFaultyClaim } = await import('../src/lock.js')

    await expect(acquireWithFaultyClaim(lockPath, { timeout: 1_000 })).rejects.toThrow('EACCES')

    const lock = await acquireWithFaultyClaim(lockPath, { timeout: 1_000 })
    expect(lock.path).toBe(lockPath)
    lock.release()
  })

  test('an abandoned waiter does not strand the next caller in this process', async () => {
    const held = await acquireFileLock(lockPath)
    const controller = new AbortController()

    const abandoned = acquireFileLock(lockPath, { timeout: 5_000, signal: controller.signal })
    const successor = acquireFileLock(lockPath, { timeout: 5_000 })

    controller.abort(new Error('gave up'))
    await expect(abandoned).rejects.toThrow('gave up')

    held.release()
    const lock = await successor
    expect(lock.path).toBe(lockPath)
    lock.release()
  })
})

describe('withFileLock()', () => {
  test('runs the critical section under the lock and releases after it', async () => {
    const result = await withFileLock(lockPath, async () => {
      expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
      return 'done'
    })

    expect(result).toBe('done')
    expect(readLockEntry(lockPath).record).toBeNull()
  })

  test('releases the lock when the critical section throws, and rethrows', async () => {
    const failure = new Error('boom')

    await expect(withFileLock(lockPath, () => Promise.reject(failure))).rejects.toBe(failure)
    expect(readLockEntry(lockPath).record).toBeNull()
  })

  test('does NOT run the critical section when acquisition times out', async () => {
    claimLockFile(lockPath, unprovableHolder(Date.now()))
    const fn = vi.fn(() => Promise.resolve('ran'))

    await expect(
      withFileLock(lockPath, fn, { timeout: 100, staleTimeout: 60_000 }),
    ).rejects.toBeInstanceOf(TimeoutInterruption)

    expect(fn).not.toHaveBeenCalled()
  })

  test('serializes concurrent callers in this process without interleaving', async () => {
    const events: Array<string> = []
    const section = (id: string) =>
      withFileLock(lockPath, async () => {
        events.push(`enter ${id}`)
        await new Promise((resolve) => setTimeout(resolve, 10))
        events.push(`exit ${id}`)
      })

    await Promise.all([section('a'), section('b'), section('c')])

    expect(events).toEqual(['enter a', 'exit a', 'enter b', 'exit b', 'enter c', 'exit c'])
  })

  test('the timeout bounds acquisition only, never the critical section', async () => {
    const result = await withFileLock(
      lockPath,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 60))
        return 'finished'
      },
      { timeout: 20 },
    )

    expect(result).toBe('finished')
  })
})
