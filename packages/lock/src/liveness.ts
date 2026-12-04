import { hostname, platform } from 'node:os'

import type { LockEntry } from './file.js'
import { getBootAt, getBootID, getUptimeAt, type LockRecord } from './record.js'

export const BOOT_TOLERANCE_MS = 30_000

export type Liveness = 'alive' | 'dead' | 'unknown'

function isSameBoot(record: LockRecord, bootID: string | null): boolean {
  if (bootID !== null && record.bootID !== null) {
    return record.bootID === bootID
  }
  return Math.abs(record.bootAt - getBootAt()) <= BOOT_TOLERANCE_MS
}

function bootIDProvesSamePIDNamespace(): boolean {
  return platform() === 'darwin'
}

function isSameBootAndPIDNamespace(record: LockRecord, bootID: string | null): boolean {
  if (bootID !== null && record.bootID !== null) {
    return (
      record.bootID === bootID && (bootIDProvesSamePIDNamespace() || record.hostname === hostname())
    )
  }
  return record.hostname === hostname() && isSameBoot(record, bootID)
}

export function checkLiveness(record: LockRecord): Liveness {
  if (!isSameBootAndPIDNamespace(record, getBootID())) {
    return 'unknown'
  }
  try {
    process.kill(record.pid, 0)
    return 'alive'
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ESRCH') {
      return 'dead'
    }
    return code === 'EPERM' ? 'alive' : 'unknown'
  }
}

export function isStale(entry: LockEntry, staleTimeout: number, now: number = Date.now()): boolean {
  const { record, mtimeMs } = entry
  if (record == null) {
    return mtimeMs == null || now - mtimeMs > staleTimeout
  }
  switch (checkLiveness(record)) {
    case 'alive':
      return false
    case 'dead':
      return true
    case 'unknown': {
      if (record.hostname !== hostname()) {
        return now - record.startedAt > staleTimeout
      }
      const age = getUptimeAt() - record.uptimeAt
      if (age < 0) {
        return now < record.startedAt || now - record.startedAt > staleTimeout
      }
      return age > staleTimeout
    }
  }
}
