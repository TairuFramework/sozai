import { codeParts, type ErrorCategory, type ErrorCodeParts } from './categories.js'
import type { ErrorData } from './coded-error.js'

export type ErrorDetails = ErrorCodeParts & { data: ErrorData; error: unknown }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function codedDetails(error: unknown): ErrorDetails | undefined {
  if (!isRecord(error)) {
    return
  }

  const data = error.data
  if (!isRecord(data)) {
    return
  }

  const parts = codeParts(error.code, data.reason)
  if (parts) {
    return { ...parts, data: data as ErrorData, error }
  }
}

export function findCodedErrors(error: unknown): Array<ErrorDetails> {
  const results: Array<ErrorDetails> = []
  const visited = new Set<object>()
  const stack = [error]

  while (stack.length > 0) {
    const value = stack.pop()
    if (!isRecord(value) || visited.has(value)) {
      continue
    }

    const details = codedDetails(value)
    if (details) {
      results.push(details)
      continue
    }

    visited.add(value)
    for (const children of [value.graphQLErrors, value.errors]) {
      if (Array.isArray(children)) {
        for (let index = children.length - 1; index >= 0; index--) {
          stack.push(children[index])
        }
      }
    }

    stack.push(value.cause, value.originalError, value.extensions)
  }

  return results
}

export function hasCategory(error: unknown, ...categories: Array<ErrorCategory>): boolean {
  return findCodedErrors(error).some(({ category }) => categories.includes(category))
}
