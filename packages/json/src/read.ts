import { Result } from '@sozai/result'

import { type InvalidInputError, JSONErrors } from './error-registry.js'
import { checkDepth, createReviver, type ParseOptions, resolveMaxDepth } from './parse.js'

export type CheckIssue = { readonly message: string }

export type CheckValidator<T> = (
  value: unknown,
) =>
  | { readonly value: T; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<CheckIssue> }

export type Check<T> = CheckValidator<T> | ((value: unknown) => value is T)

export type ReadJSONParams<T> = ParseOptions & {
  text: string
  check: Check<T>
  reviver?: (key: string, value: unknown) => unknown
}

export type ReadJSONResult<T> = Result<T, InvalidInputError>

type Problem = 'syntax' | 'shape'

const SCHEMA_PATH = Symbol.for('@sozai/schema:schemaPath')

export function readJSON<T>(params: ReadJSONParams<T>): ReadJSONResult<T> {
  const { text, check, reviver, maxDepth, protoKeys = 'allow' } = params
  let value: unknown
  try {
    if (maxDepth !== undefined) {
      checkDepth(text, resolveMaxDepth(maxDepth))
    }
    value = JSON.parse(text, createReviver(protoKeys, reviver))
  } catch {
    return invalidInput('syntax')
  }
  return checkInput(value, check)
}

export function checkInput<T>(value: unknown, check: Check<T>): ReadJSONResult<T> {
  const checked: unknown = check(value)
  if (isSuccess(checked)) {
    assertUnchanged(value, checked.value)
    return Result.ok(value as T)
  }
  if (checked === true) {
    return Result.ok(value as T)
  }
  return invalidInput('shape', getSchemaPath(checked))
}

function isSuccess(checked: unknown): checked is { value: unknown } {
  if (typeof checked !== 'object' || checked === null) {
    return false
  }
  return !('issues' in checked && checked.issues !== undefined) && 'value' in checked
}

function assertUnchanged(value: unknown, checked: unknown): void {
  if (!Object.is(checked, value)) {
    throw new TypeError('A check must not change the value')
  }
}

function getSchemaPath(checked: unknown): string | undefined {
  const issues = getProperty(checked, 'issues')
  const issue: unknown = Array.isArray(issues) ? issues[0] : undefined
  if (typeof issue !== 'object' || issue === null) {
    return undefined
  }
  const schemaPath: unknown = Object.getOwnPropertyDescriptor(issue, SCHEMA_PATH)?.value
  return typeof schemaPath === 'string' ? schemaPath : undefined
}

function getProperty(target: unknown, name: string): unknown {
  return typeof target === 'object' && target !== null
    ? (target as Record<string, unknown>)[name]
    : undefined
}

function invalidInput<T>(problem: Problem, schemaPath?: string): ReadJSONResult<T> {
  const data = schemaPath === undefined ? { problem } : { problem, schemaPath }
  return Result.error(JSONErrors.create('INVALID_INPUT', { message: 'Invalid input', data }))
}
