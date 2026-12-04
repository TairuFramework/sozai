import { randomBytes } from 'node:crypto'
import {
  closeSync,
  fstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { type LockRecord, parseLockRecord } from './record.js'

export type LockEntry = {
  record: LockRecord | null
  inode: number | null
  mtimeMs: number | null
}

export type ClaimResult = { held: LockEntry } | { conflict: LockEntry }

const TEMP_RECORD_MAX_AGE_MS = 10_000

export function readLockEntry(lockPath: string): LockEntry {
  let fd: number
  try {
    fd = openSync(lockPath, 'r')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { record: null, inode: null, mtimeMs: null }
    }
    throw err
  }
  try {
    const stats = fstatSync(fd)
    return {
      record: parseLockRecord(readFileSync(fd, 'utf8')),
      inode: stats.ino,
      mtimeMs: stats.mtimeMs,
    }
  } finally {
    closeSync(fd)
  }
}

function writeTempRecord(
  lockPath: string,
  record: LockRecord,
): { tmpPath: string; entry: LockEntry } {
  const tmpPath = `${lockPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(tmpPath, JSON.stringify(record), { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  const stats = statSync(tmpPath)
  return { tmpPath, entry: { record, inode: stats.ino, mtimeMs: stats.mtimeMs } }
}

const TEMP_RECORD_SUFFIX = /^\.\d+\.[0-9a-f]{12}\.tmp$/

export function sweepTempRecords(lockPath: string): void {
  const lockName = basename(lockPath)
  const cutoff = Date.now() - TEMP_RECORD_MAX_AGE_MS
  try {
    for (const name of readdirSync(dirname(lockPath))) {
      if (!name.startsWith(lockName) || !TEMP_RECORD_SUFFIX.test(name.slice(lockName.length))) {
        continue
      }
      const tmpPath = join(dirname(lockPath), name)
      try {
        if (statSync(tmpPath).mtimeMs < cutoff) {
          rmSync(tmpPath, { force: true })
        }
      } catch {}
    }
  } catch {}
}

export function claimLockFile(lockPath: string, record: LockRecord): ClaimResult {
  mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 })
  const { tmpPath, entry } = writeTempRecord(lockPath, record)

  try {
    linkSync(tmpPath, lockPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'EEXIST' && code !== 'ENOENT') {
      throw err
    }
    return { conflict: readLockEntry(lockPath) }
  } finally {
    rmSync(tmpPath, { force: true })
  }

  sweepTempRecords(lockPath)

  return { held: entry }
}

function isSameLockFile(current: LockEntry, expected: LockEntry): boolean {
  if (current.inode == null || current.inode !== expected.inode) {
    return false
  }
  return expected.record == null
    ? current.record == null && current.mtimeMs === expected.mtimeMs
    : current.record?.nonce === expected.record.nonce
}

export function reapLockFile(lockPath: string, expected: LockEntry): boolean {
  try {
    if (!isSameLockFile(readLockEntry(lockPath), expected)) {
      return false
    }
    rmSync(lockPath)
    return true
  } catch {
    return false
  }
}
