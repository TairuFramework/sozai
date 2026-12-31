import { CodedError } from '@sozai/error'

import { type PatchErrorReason, PatchErrors } from './error-registry.js'
import type { PatchOperation } from './schemas.js'

type StructuredCloneFn = <T>(value: T) => T
const structuredClone: StructuredCloneFn = (
  globalThis as unknown as { structuredClone: StructuredCloneFn }
).structuredClone

export class PatchError extends CodedError {
  constructor(message: string, reason: PatchErrorReason) {
    super(PatchErrors.params(reason, { message }))
    this.name = 'PatchError'
  }
}

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const ARRAY_INDEX_RE = /^(0|[1-9]\d*)$/

function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || Object.is(a, b)
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (sameValueZero(a, b)) {
    return true
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false
  }
  const aArray = Array.isArray(a)
  if (aArray !== Array.isArray(b)) {
    return false
  }
  if (aArray) {
    const aArr = a as Array<unknown>
    const bArr = b as Array<unknown>
    return aArr.length === bArr.length && aArr.every((v, i) => deepEqual(v, bArr[i]))
  }
  const aObj = a as Record<string, unknown>
  const bObj = b as Record<string, unknown>
  const aKeys = Object.keys(aObj)
  return (
    aKeys.length === Object.keys(bObj).length &&
    aKeys.every((k) => Object.hasOwn(bObj, k) && deepEqual(aObj[k], bObj[k]))
  )
}

function assertValidPath(path: string): void {
  if (path !== '' && !path.startsWith('/')) {
    throw new PatchError('Path must start with /', 'INVALID_PATH')
  }
}

function isProperPrefix(from: string, path: string): boolean {
  return path.startsWith(`${from}/`)
}

function assertPathExists(obj: unknown, path: string): void {
  const value = getPath(obj, path)
  if (value === undefined) {
    throw new PatchError(`Path ${path} does not exist`, 'PATH_NOT_FOUND')
  }
}

export function parsePath(path: string): Array<string | number> {
  assertValidPath(path)
  if (path === '') {
    return []
  }
  return path
    .slice(1)
    .split('/')
    .map((key) => {
      const unescaped = key.replace(/~1/g, '/').replace(/~0/g, '~')
      if (FORBIDDEN_SEGMENTS.has(unescaped)) {
        throw new PatchError(`Forbidden path segment: ${unescaped}`, 'INVALID_PATH')
      }
      if (unescaped === '' || unescaped === '-') {
        return unescaped
      }
      return ARRAY_INDEX_RE.test(unescaped) && Number.isSafeInteger(Number(unescaped))
        ? Number(unescaped)
        : unescaped
    })
}

function getMember(value: unknown, key: string | number): unknown {
  if (Array.isArray(value)) {
    const index = Number(key)
    return ARRAY_INDEX_RE.test(String(key)) && index < value.length && Object.hasOwn(value, index)
      ? value[index]
      : undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return undefined
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined
}

export function getPath(obj: unknown, path: string): unknown {
  return parsePath(path).reduce<unknown>(getMember, obj)
}

export type SetPathParams = {
  obj: Record<string, unknown> | Array<unknown>
  path: string
  value: unknown
  shouldExist?: boolean
  insert?: boolean
  allowAppend?: boolean
}

export function setPath({
  obj,
  path,
  value,
  shouldExist = false,
  insert = false,
  allowAppend = true,
}: SetPathParams): void {
  const keys = parsePath(path)
  const lastKey = keys.pop()
  if (lastKey === undefined) {
    throw new PatchError('Root mutation unsupported', 'INVALID_PATH')
  }
  const target = keys.reduce<unknown>((acc, key) => {
    if (acc === undefined) {
      throw new PatchError(`Path ${path} does not exist`, 'PATH_NOT_FOUND')
    }
    return getMember(acc, key)
  }, obj)

  if (target === undefined) {
    throw new PatchError(`Path ${path} does not exist`, 'PATH_NOT_FOUND')
  }

  if (Array.isArray(target)) {
    if (lastKey === '-') {
      if (!allowAppend) {
        throw new PatchError('Append token not allowed here', 'INVALID_INDEX')
      }
      target.push(value)
      return
    }
    if (!ARRAY_INDEX_RE.test(String(lastKey))) {
      throw new PatchError('Array index must be a number', 'INVALID_INDEX')
    }
    const index = Number(lastKey)
    const max = allowAppend ? target.length : target.length - 1
    if (index < 0 || index > max) {
      throw new PatchError(
        `Array index ${lastKey} out of bounds (length: ${target.length})`,
        'INVALID_INDEX',
      )
    }
    if (insert) {
      target.splice(index, 0, value)
    } else if (index === target.length) {
      target.push(value)
    } else {
      target[index] = value
    }
  } else {
    if (typeof target !== 'object' || target === null) {
      throw new PatchError(`Cannot set ${path}: parent is not an object or array`, 'INVALID_TARGET')
    }
    if (shouldExist && !Object.hasOwn(target, lastKey)) {
      throw new PatchError(`Path ${path} does not exist`, 'PATH_NOT_FOUND')
    }
    const targetObj = target as Record<string, unknown>
    targetObj[lastKey as string] = value
  }
}

export function deletePath(
  obj: Record<string, unknown> | Array<unknown>,
  path: string,
  strict = true,
): void {
  const keys = parsePath(path)
  const lastKey = keys.pop()
  if (lastKey === undefined) {
    throw new PatchError('Root mutation unsupported', 'INVALID_PATH')
  }
  const target = keys.reduce<unknown>((acc, key) => {
    if (acc === undefined) {
      if (strict) {
        throw new PatchError(`Path ${path} does not exist`, 'PATH_NOT_FOUND')
      }
      return undefined
    }
    return getMember(acc, key)
  }, obj)

  if (target === undefined) {
    if (strict) {
      throw new PatchError(`Path ${path} does not exist`, 'PATH_NOT_FOUND')
    }
    return
  }

  if (Array.isArray(target)) {
    if (!ARRAY_INDEX_RE.test(String(lastKey))) {
      throw new PatchError('Array index must be a number', 'INVALID_INDEX')
    }
    const index = Number(lastKey)
    if (index < 0 || index >= target.length) {
      throw new PatchError(
        `Array index ${lastKey} out of bounds (length: ${target.length})`,
        'INVALID_INDEX',
      )
    }
    target.splice(index, 1)
  } else {
    if (target === null) {
      throw new PatchError(`Cannot remove ${path}: parent is null`, 'INVALID_TARGET')
    }
    const exists = Object.hasOwn(target, lastKey)
    if (exists && typeof target === 'string') {
      throw new PatchError(`Cannot remove ${path}: member is read-only`, 'INVALID_TARGET')
    }
    if (!exists && strict) {
      throw new PatchError(`Path ${path} does not exist`, 'PATH_NOT_FOUND')
    }
    const targetObj = target as Record<string, unknown>
    delete targetObj[lastKey as string]
  }
}

export function applyPatches(
  data: Record<string, unknown>,
  patches: Array<PatchOperation>,
  strict = true,
): void {
  const working = structuredClone(data)
  for (const patch of patches) {
    switch (patch.op) {
      case 'add':
        setPath({
          obj: working,
          path: patch.path,
          value: patch.value,
          insert: true,
          allowAppend: true,
        })
        break
      case 'replace':
        if (strict) {
          assertPathExists(working, patch.path)
        }
        setPath({
          obj: working,
          path: patch.path,
          value: patch.value,
          shouldExist: strict,
          allowAppend: false,
        })
        break
      case 'set':
        setPath({ obj: working, path: patch.path, value: patch.value, allowAppend: true })
        break
      case 'remove':
        if (strict) {
          assertPathExists(working, patch.path)
        }
        deletePath(working, patch.path, strict)
        break
      case 'copy': {
        if (strict) {
          assertPathExists(working, patch.from)
        }
        const value = getPath(working, patch.from)
        if (value === undefined) {
          if (strict) {
            throw new PatchError(`Source path ${patch.from} does not exist`, 'PATH_NOT_FOUND')
          }
          break
        }
        setPath({
          obj: working,
          path: patch.path,
          value: structuredClone(value),
          insert: true,
          allowAppend: true,
        })
        break
      }
      case 'move': {
        if (isProperPrefix(patch.from, patch.path)) {
          throw new PatchError(
            `Cannot move ${patch.from} into its own descendant ${patch.path}`,
            'INVALID_PATH',
          )
        }
        if (strict) {
          assertPathExists(working, patch.from)
        }
        const value = getPath(working, patch.from)
        if (value === undefined) {
          if (strict) {
            throw new PatchError(`Source path ${patch.from} does not exist`, 'PATH_NOT_FOUND')
          }
          break
        }
        deletePath(working, patch.from, strict)
        setPath({ obj: working, path: patch.path, value, insert: true, allowAppend: true })
        break
      }
      case 'test': {
        assertPathExists(working, patch.path)
        const value = getPath(working, patch.path)
        if (!deepEqual(value, patch.value)) {
          throw new PatchError(`Test operation failed at path ${patch.path}`, 'TEST_FAILED')
        }
        break
      }
      default:
        // @ts-expect-error never type
        throw new PatchError(`Unknown operation: ${patch.op}`, 'INVALID_OPERATION')
    }
  }
  for (const key of Object.keys(data)) {
    delete data[key]
  }
  for (const key of Object.keys(working)) {
    Object.defineProperty(data, key, {
      value: (working as Record<string, unknown>)[key],
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
}
