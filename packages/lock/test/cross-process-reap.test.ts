import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { readLockEntry } from '../src/file.js'
import { acquireFileLock } from '../src/lock.js'

const run = promisify(execFile)

const FOREVER_CHILD = fileURLToPath(new URL('./fixtures/lock-child-forever.ts', import.meta.url))
const EXIT_CHILD = fileURLToPath(new URL('./fixtures/lock-child-exit.ts', import.meta.url))

let dir: string
let lockPath: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sozai-lock-reap-'))
  lockPath = join(dir, 'store.lock')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test("a genuinely SIGKILLed holder's lockfile is reaped promptly by the real pid probe, not the TTL", async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', FOREVER_CHILD, lockPath], {
    stdio: 'ignore',
    timeout: 8_000,
    killSignal: 'SIGKILL',
  })

  try {
    await vi.waitFor(
      () => {
        const entry = readLockEntry(lockPath)
        if (entry.record?.pid !== child.pid) {
          throw new Error('lockfile not yet claimed by the child')
        }
      },
      { timeout: 5_000, interval: 20 },
    )

    child.kill('SIGKILL')
    await once(child, 'exit')

    const start = Date.now()
    const lock = await acquireFileLock(lockPath, { timeout: 5_000, staleTimeout: 60_000 })
    const elapsed = Date.now() - start

    expect(elapsed).toBeLessThan(3_000)
    expect(readLockEntry(lockPath).record?.pid).toBe(process.pid)
    lock.release()
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
  }
}, 20_000)

test('a child that exits via process.exit(0) without releasing has its lockfile cleaned by the exit hook', async () => {
  await run(process.execPath, ['--import', 'tsx', EXIT_CHILD, lockPath], { timeout: 8_000 })

  expect(() => readFileSync(lockPath, 'utf8')).toThrow()
}, 20_000)
