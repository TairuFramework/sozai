import { b64uFromUTF, b64uToUTF } from '@sozai/codec'

/** Not a JSON.stringify drop-in: rejects non-finite numbers and lone surrogates. */
export function canonicalize(value: unknown): string | undefined {
  return encodeMember(value, '', new Set())
}

export type JSONValue =
  | null
  | boolean
  | number
  | string
  | Array<JSONValue>
  | { [key: string]: JSONValue }

export function isJSONValue(value: unknown): value is JSONValue {
  return checkJSONValue(value, new Set())
}

export function toJSONValue(value: unknown): JSONValue {
  const result = coerceJSONMember(value, '', new Set())
  return result === undefined ? 'undefined' : result
}

function stringifyFallback(value: unknown): string {
  try {
    return String(value)
  } catch {
    return '[unrenderable]'
  }
}

function coerceJSONMember(
  value: unknown,
  key: string,
  ancestors: Ancestors,
): JSONValue | undefined {
  try {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      return value
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null
    }
    if (value === undefined) {
      return undefined
    }
    if (typeof value !== 'object') {
      return stringifyFallback(value)
    }
    if (ancestors.has(value)) {
      return '[circular]'
    }
    ancestors.add(value)
    try {
      const toJSON = (value as { toJSON?: unknown }).toJSON
      if (typeof toJSON === 'function') {
        const replacement: unknown = toJSON.call(value, key)

        if (replacement !== value) {
          return coerceJSONMember(replacement, key, ancestors)
        }
      }
      if (value instanceof Number || value instanceof String || value instanceof Boolean) {
        return coerceJSONMember(value.valueOf(), key, ancestors)
      }
      if (Array.isArray(value)) {
        const result: Array<JSONValue> = []
        const length = value.length
        for (let index = 0; index < length; index++) {
          result.push(coerceJSONProperty(value, String(index), ancestors) ?? null)
        }
        return result
      }
      const result: { [key: string]: JSONValue } = {}
      for (const name of Object.keys(value)) {
        const member = coerceJSONProperty(value, name, ancestors)
        if (member !== undefined) {
          // Assignment would invoke the inherited __proto__ setter.
          Object.defineProperty(result, name, {
            value: member,
            enumerable: true,
            configurable: true,
            writable: true,
          })
        }
      }
      return result
    } finally {
      ancestors.delete(value)
    }
  } catch {
    return stringifyFallback(value)
  }
}

function coerceJSONProperty(
  value: object,
  key: string,
  ancestors: Ancestors,
): JSONValue | undefined {
  try {
    return coerceJSONMember((value as Record<string, unknown>)[key], key, ancestors)
  } catch (error) {
    return stringifyFallback(error)
  }
}

function checkJSONValue(value: unknown, ancestors: Ancestors): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true
  }

  if (typeof value === 'number') {
    return Number.isFinite(value)
  }

  if (typeof value !== 'object' || ancestors.has(value)) {
    return false
  }

  const isArray = Array.isArray(value)
  const prototype = Object.getPrototypeOf(value)

  if (!isArray && prototype !== Object.prototype && prototype !== null) {
    return false
  }

  if (Object.getOwnPropertySymbols(value).length > 0) {
    return false
  }

  const names = Object.getOwnPropertyNames(value)

  if (isArray && names.length !== value.length + 1) {
    return false
  }

  for (const name of names) {
    if (isArray && name === 'length') {
      continue
    }

    const descriptor = Object.getOwnPropertyDescriptor(value, name)
    // Getters can return different values on later reads.
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      return false
    }
  }

  ancestors.add(value)

  try {
    if (isArray) {
      for (let index = 0; index < value.length; index++) {
        if (!Object.hasOwn(value, index) || !checkJSONValue(value[index], ancestors)) {
          return false
        }
      }

      return true
    }

    return Object.values(value).every((item) => checkJSONValue(item, ancestors))
  } finally {
    ancestors.delete(value)
  }
}

export function canonicalizeJSON(value: JSONValue): string {
  if (!isJSONValue(value)) {
    throw new TypeError('Expected a JSON value')
  }

  return canonicalize(value) as string
}

type Ancestors = Set<object>

function encodeMember(member: unknown, key: string, ancestors: Ancestors): string | undefined {
  return typeof member === 'object' && member !== null
    ? encodeReference(member, key, ancestors)
    : encodeScalar(member)
}

function encodeScalar(scalar: unknown): string | undefined {
  switch (typeof scalar) {
    case 'string':
      return encodeString(scalar)
    case 'number':
      return encodeNumber(scalar)
    case 'bigint':
      throw new TypeError('BigInt is not allowed')
    default:
      return JSON.stringify(scalar)
  }
}

function encodeString(value: string): string {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new TypeError('Lone UTF-16 surrogate is not allowed')
      }
      index++
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new TypeError('Lone UTF-16 surrogate is not allowed')
    }
  }
  return JSON.stringify(value)
}

function encodeNumber(number: number): string {
  if (Number.isNaN(number)) {
    throw new TypeError('NaN is not allowed')
  }
  if (!Number.isFinite(number)) {
    throw new TypeError('Infinity is not allowed')
  }

  return JSON.stringify(number) as string
}

function encodeReference(reference: object, key: string, ancestors: Ancestors): string | undefined {
  if (ancestors.has(reference)) {
    throw new TypeError('Circular reference detected')
  }
  ancestors.add(reference)
  try {
    return encodeReferenceBody(reference, key, ancestors)
  } finally {
    ancestors.delete(reference)
  }
}

function encodeReferenceBody(
  reference: object,
  key: string,
  ancestors: Ancestors,
): string | undefined {
  const toJSON = (reference as { toJSON?: unknown }).toJSON
  if (typeof toJSON === 'function') {
    const replacement = (toJSON as (key: string) => unknown).call(reference, key)
    return encodeMember(replacement, key, ancestors)
  }
  if (reference instanceof Boolean || reference instanceof Number || reference instanceof String) {
    return encodeScalar(reference.valueOf())
  }
  return Array.isArray(reference)
    ? encodeArray(reference, ancestors)
    : encodeObject(reference as Record<string, unknown>, ancestors)
}

function encodeArray(array: Array<unknown>, ancestors: Ancestors): string {
  const elements: Array<string> = []
  // Array.prototype.map skips holes and would emit invalid JSON.
  for (let index = 0; index < array.length; index++) {
    elements.push(encodeMember(array[index], String(index), ancestors) ?? 'null')
  }
  return `[${elements.join(',')}]`
}

function encodeObject(object: Record<string, unknown>, ancestors: Ancestors): string {
  // Code-point sorting would violate RFC 8785 UTF-16 key ordering.
  const keys = Object.keys(object).sort()
  const members: Array<string> = []
  for (const key of keys) {
    const encodedKey = encodeString(key)

    const encoded = encodeMember(object[key], key, ancestors)

    if (encoded !== undefined) {
      members.push(`${encodedKey}:${encoded}`)
    }
  }
  return `{${members.join(',')}}`
}

const DEFAULT_MAX_DEPTH = 128

const PROTO_KEYS = new Set(['__proto__', 'constructor'])

export type ProtoKeysMode = 'allow' | 'strip' | 'reject'

export type ParseOptions = {
  /** Non-finite limits must not disable the depth guard. */
  maxDepth?: number
  /** Defaults to allow; use strip or reject before merging untrusted data into objects. */
  protoKeys?: ProtoKeysMode
}

export function parse<T = unknown>(json: string, options: ParseOptions = {}): T {
  const { maxDepth, protoKeys = 'allow' } = options
  // NaN and Infinity must not disable the depth guard.
  checkDepth(json, Number.isFinite(maxDepth) ? Math.floor(maxDepth as number) : DEFAULT_MAX_DEPTH)
  if (protoKeys === 'allow') {
    return JSON.parse(json) as T
  }
  return JSON.parse(json, (key, value) => {
    if (PROTO_KEYS.has(key)) {
      if (protoKeys === 'reject') {
        throw new TypeError(`Forbidden key: ${key}`)
      }

      return undefined
    }
    return value
  }) as T
}

function checkDepth(json: string, maxDepth: number): void {
  let depth = 0
  let inString = false
  let isEscaped = false
  for (let i = 0; i < json.length; i++) {
    const char = json[i]
    if (isEscaped) {
      isEscaped = false
      continue
    }
    if (inString) {
      if (char === '\\') isEscaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === '{' || char === '[') {
      depth++
      if (depth > maxDepth) {
        throw new Error(`JSON exceeds maximum nesting depth of ${maxDepth}`)
      }
    } else if (char === '}' || char === ']') {
      depth--
    }
  }
}

/** Reject undefined results to prevent silently encoding an empty string downstream. */
export function canonicalStringify(value: unknown): string {
  const serialized = canonicalize(value)
  if (serialized === undefined) {
    throw new TypeError('Value has no canonical JSON representation')
  }
  return serialized
}

/** Disabling canonicalization silently converts NaN and Infinity to null. */
export function b64uFromJSON(value: Record<string, unknown>, canonicalize = true): string {
  return b64uFromUTF(canonicalize ? canonicalStringify(value) : JSON.stringify(value))
}

export function b64uToJSON<T = Record<string, unknown>>(base64url: string): T {
  return parse<T>(b64uToUTF(base64url))
}
