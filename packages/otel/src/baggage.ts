import {
  type Baggage,
  type BaggageEntryMetadata,
  baggageEntryMetadataFromString,
  propagation,
} from '@opentelemetry/api'

import { logger } from './log.js'

export type BaggageProperty = { key: string; value?: string }
export type BaggageEntry = { key: string; value: string; properties?: Array<BaggageProperty> }

const TOKEN_REGEX = /^[a-zA-Z0-9!#$%&'*+\-.^_`|~]+$/

function isToken(key: string): boolean {
  return TOKEN_REGEX.test(key)
}

function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

function safeEncode(value: string): string | undefined {
  try {
    return encodeURIComponent(value)
  } catch {
    return undefined
  }
}

export function formatBaggage(entries: Array<BaggageEntry>): string {
  const out: Array<string> = []
  for (const entry of entries) {
    if (!isToken(entry.key)) {
      logger.warn('dropping invalid baggage member {key}', { key: entry.key })
      continue
    }
    const encodedValue = safeEncode(entry.value)
    if (encodedValue === undefined) {
      logger.warn('dropping baggage member with un-encodable value {key}', { key: entry.key })
      continue
    }
    let member = `${entry.key}=${encodedValue}`
    for (const prop of entry.properties ?? []) {
      if (!isToken(prop.key)) {
        logger.warn('dropping invalid baggage property {key}', { key: prop.key })
        continue
      }
      if (prop.value === undefined) {
        member += `;${prop.key}`
      } else {
        const encodedProp = safeEncode(prop.value)
        if (encodedProp === undefined) {
          logger.warn('dropping baggage property with un-encodable value {key}', { key: prop.key })
          continue
        }
        member += `;${prop.key}=${encodedProp}`
      }
    }
    out.push(member)
  }
  return out.join(',')
}

function parseProperties(segments: Array<string>): Array<BaggageProperty> {
  const properties: Array<BaggageProperty> = []
  for (const raw of segments) {
    const prop = raw.trim()
    if (prop === '') {
      continue
    }
    const pEq = prop.indexOf('=')
    if (pEq === -1) {
      if (!isToken(prop)) {
        continue
      }
      properties.push({ key: prop })
    } else {
      const pKey = prop.slice(0, pEq).trim()
      const pVal = safeDecode(prop.slice(pEq + 1).trim())
      if (!isToken(pKey) || pVal === undefined) {
        continue
      }
      properties.push({ key: pKey, value: pVal })
    }
  }
  return properties
}

export function parseBaggage(header: string): Array<BaggageEntry> {
  const entries: Array<BaggageEntry> = []
  const seen = new Set<string>()
  for (const member of header.split(',')) {
    const parts = member.split(';')
    const kv = (parts[0] as string).trim()
    if (kv === '') {
      continue
    }
    const eq = kv.indexOf('=')
    if (eq === -1) {
      continue
    }
    const key = kv.slice(0, eq).trim()
    const rawValue = kv.slice(eq + 1).trim()
    if (!isToken(key)) {
      continue
    }
    if (seen.has(key)) {
      continue
    }
    const value = safeDecode(rawValue)
    if (value === undefined) {
      continue
    }
    const properties = parseProperties(parts.slice(1))
    const entry: BaggageEntry = { key, value }
    if (properties.length > 0) {
      entry.properties = properties
    }
    seen.add(key)
    entries.push(entry)
  }
  return entries
}

export function baggageToEntries(baggage: Baggage): Array<BaggageEntry> {
  return baggage.getAllEntries().map(([key, e]) => {
    const entry: BaggageEntry = { key, value: e.value }
    if (e.metadata != null) {
      const properties = parseProperties(e.metadata.toString().split(';'))
      if (properties.length > 0) {
        entry.properties = properties
      }
    }
    return entry
  })
}

function propertiesToMetadata(properties: Array<BaggageProperty>): string {
  const out: Array<string> = []
  for (const prop of properties) {
    if (!isToken(prop.key)) {
      logger.warn('dropping invalid baggage property {key}', { key: prop.key })
      continue
    }
    if (prop.value === undefined) {
      out.push(prop.key)
    } else {
      const encoded = safeEncode(prop.value)
      if (encoded === undefined) {
        logger.warn('dropping baggage property with un-encodable value {key}', { key: prop.key })
        continue
      }
      out.push(`${prop.key}=${encoded}`)
    }
  }
  return out.join(';')
}

export function entriesToBaggage(entries: Array<BaggageEntry>): Baggage {
  const record = Object.create(null) as Record<
    string,
    { value: string; metadata?: BaggageEntryMetadata }
  >
  for (const entry of entries) {
    if (!isToken(entry.key)) {
      logger.warn('dropping invalid baggage member {key}', { key: entry.key })
      continue
    }
    if (entry.key in record) {
      continue
    }
    const tail = entry.properties ? propertiesToMetadata(entry.properties) : ''
    record[entry.key] =
      tail === ''
        ? { value: entry.value }
        : { value: entry.value, metadata: baggageEntryMetadataFromString(tail) }
  }
  return propagation.createBaggage(record)
}
