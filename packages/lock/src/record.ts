import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { hostname, platform, uptime } from 'node:os'

export type LockRecord = {
  pid: number
  hostname: string
  nonce: string
  bootID: string | null
  bootAt: number
  startedAt: number
  uptimeAt: number
}

const LINUX_BOOT_ID_PATH = '/proc/sys/kernel/random/boot_id'
const DARWIN_SYSCTL_PATH = '/usr/sbin/sysctl'
const DARWIN_BOOT_ID_OID = 'kern.bootsessionuuid'

export type BootIDRead =
  | { status: 'ok'; bootID: string }
  | { status: 'unsupported' }
  | { status: 'failed' }

function readSource(raw: string): BootIDRead {
  const bootID = raw.trim()
  return bootID === '' ? { status: 'failed' } : { status: 'ok', bootID }
}

export function readBootID(): BootIDRead {
  try {
    switch (platform()) {
      case 'linux':
        return readSource(readFileSync(LINUX_BOOT_ID_PATH, 'utf8'))
      case 'darwin':
        return readSource(
          execFileSync(DARWIN_SYSCTL_PATH, ['-n', DARWIN_BOOT_ID_OID], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 1_000,
          }),
        )
      default:
        return { status: 'unsupported' }
    }
  } catch {
    return { status: 'failed' }
  }
}

let cachedBootID: string | null | undefined
let failedReads = 0
const MAX_BOOT_ID_READ_ATTEMPTS = 2

export function getBootID(): string | null {
  while (cachedBootID === undefined) {
    const read = readBootID()
    switch (read.status) {
      case 'ok':
        cachedBootID = read.bootID
        break
      case 'unsupported':
        cachedBootID = null
        break
      case 'failed':
        failedReads += 1
        if (failedReads >= MAX_BOOT_ID_READ_ATTEMPTS) {
          cachedBootID = null
        }
        break
    }
  }
  return cachedBootID
}

export function retryBootIDRead(): void {
  if (cachedBootID === null && failedReads > 0) {
    cachedBootID = undefined
    failedReads = 0
  }
}

export function getBootAt(): number {
  return Date.now() - uptime() * 1000
}

export function getUptimeAt(): number {
  return uptime() * 1000
}

export function createLockRecord(): LockRecord {
  return {
    pid: process.pid,
    hostname: hostname(),
    nonce: randomBytes(8).toString('hex'),
    bootID: getBootID(),
    bootAt: getBootAt(),
    startedAt: Date.now(),
    uptimeAt: getUptimeAt(),
  }
}

export function isLockRecord(value: unknown): value is LockRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const record = value as Record<string, unknown>
  return (
    typeof record.pid === 'number' &&
    Number.isInteger(record.pid) &&
    record.pid > 0 &&
    typeof record.hostname === 'string' &&
    record.hostname !== '' &&
    typeof record.nonce === 'string' &&
    record.nonce !== '' &&
    (record.bootID === null || (typeof record.bootID === 'string' && record.bootID !== '')) &&
    typeof record.bootAt === 'number' &&
    Number.isFinite(record.bootAt) &&
    typeof record.startedAt === 'number' &&
    Number.isFinite(record.startedAt) &&
    typeof record.uptimeAt === 'number' &&
    Number.isFinite(record.uptimeAt) &&
    record.uptimeAt >= 0
  )
}

export function parseLockRecord(raw: string): LockRecord | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return isLockRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}
