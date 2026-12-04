import { onAbort, raceSignal, ScheduledTimeout, TimeoutInterruption } from '@sozai/async'

import { claimLockFile, type LockEntry, reapLockFile } from './file.js'
import { isStale } from './liveness.js'
import { enterQueue } from './queue.js'
import { createLockRecord, retryBootIDRead } from './record.js'

export type FileLockOptions = {
  timeout?: number
  staleTimeout?: number
  retryDelay?: number
  maxRetryDelay?: number
  signal?: AbortSignal
}

export type FileLock = Disposable & {
  readonly path: string
  release(): void
}

const DEFAULT_TIMEOUT = 10_000
const DEFAULT_STALE_TIMEOUT = 60_000
const DEFAULT_RETRY_DELAY = 10
const DEFAULT_MAX_RETRY_DELAY = 250

type HeldLock = { path: string; entry: LockEntry }

const heldLocks = new Set<HeldLock>()
let exitHookInstalled = false

function trackHeldLock(held: HeldLock): void {
  heldLocks.add(held)
  if (!exitHookInstalled) {
    exitHookInstalled = true
    process.on('exit', () => {
      for (const { path, entry } of heldLocks) {
        reapLockFile(path, entry)
      }
    })
  }
}

function backoffDelay(attempt: number, retryDelay: number, maxRetryDelay: number): number {
  const ceiling = Math.min(retryDelay * 2 ** attempt, maxRetryDelay)
  return ceiling / 2 + Math.random() * (ceiling / 2)
}

function sleepFor(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe()
      resolve()
    }, delay)
    const unsubscribe = onAbort(signal, () => {
      clearTimeout(timer)
      reject(signal.reason)
    })
  })
}

export async function acquireFileLock(
  lockPath: string,
  options: FileLockOptions = {},
): Promise<FileLock> {
  const {
    timeout = DEFAULT_TIMEOUT,
    staleTimeout = DEFAULT_STALE_TIMEOUT,
    retryDelay = DEFAULT_RETRY_DELAY,
    maxRetryDelay = DEFAULT_MAX_RETRY_DELAY,
    signal,
  } = options

  retryBootIDRead()

  const tryLock = timeout === 0
  const timeoutMessage = `Timeout acquiring lock ${lockPath} after ${timeout}ms`

  using deadline = ScheduledTimeout.in(timeout, { message: timeoutMessage })
  const controller = new AbortController()
  const unsubscribeDeadline = onAbort(deadline.signal, () => {
    controller.abort(deadline.signal.reason)
  })
  const unsubscribeCaller = onAbort(signal, () => {
    controller.abort(signal?.reason)
  })

  const slot = enterQueue(lockPath)
  try {
    if (tryLock) {
      if (!slot.free) {
        throw new TimeoutInterruption({ message: timeoutMessage })
      }
      await slot.turn
    } else {
      await raceSignal(slot.turn, controller.signal)
    }

    const record = createLockRecord()
    let attempt = 0

    for (;;) {
      controller.signal.throwIfAborted()

      const result = claimLockFile(lockPath, record)
      if ('held' in result) {
        const held = { path: lockPath, entry: result.held }
        trackHeldLock(held)

        let released = false
        const release = (): void => {
          if (released) {
            return
          }
          released = true
          heldLocks.delete(held)
          reapLockFile(lockPath, held.entry)
          slot.release()
        }
        return { path: lockPath, release, [Symbol.dispose]: release }
      }

      const entry = result.conflict
      if (entry.inode != null && isStale(entry, staleTimeout)) {
        if (!tryLock) {
          await sleepFor(Math.random() * retryDelay, controller.signal)
        }
        if (reapLockFile(lockPath, entry)) {
          continue
        }
      }
      if (tryLock) {
        throw new TimeoutInterruption({ message: timeoutMessage })
      }
      await sleepFor(backoffDelay(attempt++, retryDelay, maxRetryDelay), controller.signal)
    }
  } catch (err) {
    slot.release()
    throw err
  } finally {
    unsubscribeDeadline()
    unsubscribeCaller()
  }
}

export async function withFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  options?: FileLockOptions,
): Promise<T> {
  const lock = await acquireFileLock(lockPath, options)
  try {
    return await fn()
  } finally {
    lock.release()
  }
}
