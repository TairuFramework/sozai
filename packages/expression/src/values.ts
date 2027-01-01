import { ExpressionErrors } from './error-registry.js'

export function checkText(text: string): string {
  if (!text.isWellFormed()) {
    throw ExpressionErrors.create('EXPRESSION_FAILED')
  }
  return text
}

export function sortEntries<T>(entries: ReadonlyArray<[string, T]>): Array<[string, T]> {
  for (const [name] of entries) {
    checkText(name)
  }
  return entries.toSorted(([left], [right]) => compareCodePoints(left, right))
}

export function getSortedEntries(value: object): Array<[string, unknown]> | undefined {
  const entries = getEntries(value)
  return entries === undefined ? undefined : sortEntries(Array.from(entries, checkEntry))
}

export function sortKeys(value: unknown): unknown {
  const sorted = new Map<object, unknown>()

  const sort = (item: unknown): unknown => {
    if (typeof item === 'string') {
      return checkText(item)
    }
    if (typeof item !== 'object' || item === null) {
      return item
    }
    if (!sorted.has(item)) {
      sorted.set(item, sortObject(item))
    }
    return sorted.get(item)
  }
  const sortObject = (item: object): unknown => {
    if (Array.isArray(item)) {
      return Array.from(item, sort)
    }
    const entries = getSortedEntries(item)
    return entries === undefined
      ? item
      : new Map(entries.map(([name, field]) => [name, sort(field)]))
  }

  return sort(value)
}

function getEntries(value: object): Iterable<[unknown, unknown]> | undefined {
  if (value instanceof Map) {
    return value
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null ? Object.entries(value) : undefined
}

function checkEntry([name, value]: [unknown, unknown]): [string, unknown] {
  if (typeof name !== 'string') {
    throw ExpressionErrors.create('EXPRESSION_FAILED')
  }
  return [name, value]
}

function compareCodePoints(left: string, right: string): number {
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index++) {
    const leftUnit = left.charCodeAt(index)
    const rightUnit = right.charCodeAt(index)
    if (leftUnit !== rightUnit) {
      return toRank(leftUnit) - toRank(rightUnit)
    }
  }
  return left.length - right.length
}

function toRank(unit: number): number {
  return unit >= 0xd800 && unit <= 0xdfff ? unit + 0x10000 : unit
}
