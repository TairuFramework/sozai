import type { Environment } from '@marcbachmann/cel-js'

import { ExpressionErrors } from './error-registry.js'

const MAX_RANGE = 10_000

const LOCAL_MINUTES = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/

type Ordered = bigint | number | string

export function registerFunctions(environment: Environment): void {
  const sync = { async: false }
  environment
    .registerFunction('range(int): list<int>', range, sync)
    .registerFunction('least(list): dyn', least, sync)
    .registerFunction('greatest(list): dyn', greatest, sync)
    .registerFunction('flatten(list): list', flatten, sync)
    .registerFunction('cleanText(string, int): string', cleanText, sync)
    .registerFunction('truncate(string, int): string', truncate, sync)
    .registerFunction('localMinutes(string): int', localMinutes, sync)
    .registerFunction('isTimestamp(string): bool', isTimestamp, sync)
    .registerFunction('isTimeZone(string): bool', isTimeZone, sync)
}

function range(length: bigint): Array<bigint> {
  if (length < 0n || length > MAX_RANGE) {
    throw ExpressionErrors.create('EXPRESSION_FAILED')
  }
  return Array.from({ length: Number(length) }, (_, index) => BigInt(index))
}

function least(list: Iterable<unknown>): Ordered {
  return pick(list, (item, best) => item < best)
}

function greatest(list: Iterable<unknown>): Ordered {
  return pick(list, (item, best) => item > best)
}

function pick(
  list: Iterable<unknown>,
  isBetter: (item: Ordered, best: Ordered) => boolean,
): Ordered {
  return toOrdered(list).reduce((best, item) => (isBetter(item, best) ? item : best))
}

function toOrdered(list: Iterable<unknown>): Array<Ordered> {
  const items = [...list]
  if (items.length > 0 && (items.every(isString) || items.every(isNumeric))) {
    return items
  }
  throw ExpressionErrors.create('EXPRESSION_FAILED')
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNumeric(value: unknown): value is bigint | number {
  return typeof value === 'bigint' || (typeof value === 'number' && !Number.isNaN(value))
}

function flatten(list: Iterable<unknown>): Array<unknown> {
  return [...list].flat()
}

function cleanText(value: string, max: bigint): string {
  const cleaned = removeTags(value)
    .replace(/[\p{Cc}\p{Z}]+/gu, ' ')
    .trim()
  return truncate(cleaned, max)
}

function removeTags(value: string): string {
  let text = ''
  let start = 0
  for (;;) {
    const open = value.indexOf('<', start)
    const close = open === -1 ? -1 : value.indexOf('>', open)
    if (close === -1) {
      return text + value.slice(start)
    }
    text += value.slice(start, open)
    start = close + 1
  }
}

function truncate(value: string, max: bigint): string {
  if (max < 0n) {
    throw ExpressionErrors.create('EXPRESSION_FAILED')
  }
  const cut = value.slice(0, Number(max))
  const splitsPair = cut.length < value.length && /[\uD800-\uDBFF]$/.test(cut)
  return splitsPair ? cut.slice(0, -1) : cut
}

function localMinutes(text: string): bigint {
  const time = LOCAL_MINUTES.test(text) ? parseLocalTime(`${text}:00`) : undefined
  if (time === undefined) {
    throw ExpressionErrors.create('EXPRESSION_FAILED')
  }
  return BigInt(time / 60_000)
}

function isTimestamp(text: string): boolean {
  const local = TIMESTAMP.exec(text)?.[1]
  return local !== undefined && parseLocalTime(local) !== undefined
}

function parseLocalTime(local: string): number | undefined {
  const time = Date.parse(`${local}Z`)
  const isReal = !Number.isNaN(time) && new Date(time).toISOString() === `${local}.000Z`
  return isReal ? time : undefined
}

function isTimeZone(text: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: text })
    return true
  } catch {
    return false
  }
}
