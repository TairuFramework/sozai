import { logger } from './log.js'

export type TracestateEntry = { key: string; value: string }

const MAX_ENTRIES = 32
const MAX_HEADER_LENGTH = 512

const KEY_REGEX =
  /^[a-z][a-z0-9_\-*/]{0,255}$|^[a-z0-9][a-z0-9_\-*/]{0,240}@[a-z][a-z0-9_\-*/]{0,13}$/
const VALUE_REGEX = /^[\x20-\x2b\x2d-\x3c\x3e-\x7e]{0,255}[\x21-\x2b\x2d-\x3c\x3e-\x7e]$/

function isValidKey(key: string): boolean {
  return KEY_REGEX.test(key)
}

function isValidValue(value: string): boolean {
  return VALUE_REGEX.test(value)
}

export function formatTracestate(entries: Array<TracestateEntry>): string {
  const out: Array<string> = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (!isValidKey(entry.key) || !isValidValue(entry.value)) {
      logger.warn('dropping invalid tracestate member {key}', { key: entry.key })
      continue
    }
    if (seen.has(entry.key)) {
      logger.warn('dropping duplicate tracestate member {key}', { key: entry.key })
      continue
    }
    if (out.length >= MAX_ENTRIES) {
      logger.warn('tracestate exceeds 32 entries, dropping {key}', { key: entry.key })
      continue
    }
    seen.add(entry.key)
    out.push(`${entry.key}=${entry.value}`)
  }

  let length = 0
  const capped: Array<string> = []
  for (const member of out) {
    const additional = member.length + (capped.length > 0 ? 1 : 0)
    if (length + additional > MAX_HEADER_LENGTH) {
      logger.warn('tracestate header exceeds 512 characters, truncating from {key}', {
        key: member.slice(0, member.indexOf('=')),
      })
      break
    }
    capped.push(member)
    length += additional
  }

  return capped.join(',')
}

export function parseTracestate(header: string): Array<TracestateEntry> {
  const entries: Array<TracestateEntry> = []
  const seen = new Set<string>()
  for (const member of header.split(',')) {
    const trimmed = member.trim()
    if (trimmed === '') {
      continue
    }
    const eq = trimmed.indexOf('=')
    if (eq === -1) {
      continue
    }
    const key = trimmed.slice(0, eq)
    const value = trimmed.slice(eq + 1)
    if (!isValidKey(key) || !isValidValue(value)) {
      continue
    }
    if (seen.has(key)) {
      continue
    }
    if (entries.length >= MAX_ENTRIES) {
      break
    }
    seen.add(key)
    entries.push({ key, value })
  }
  return entries
}
