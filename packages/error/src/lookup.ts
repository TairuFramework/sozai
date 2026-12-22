import { codeParts, type ErrorCategory, type ErrorCodeParts } from './categories.js'
import type { ErrorData } from './codedError.js'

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
  const ancestors = new Set<object>()

  function visit(value: unknown): void {
    if (!isRecord(value) || ancestors.has(value)) {
      return
    }

    const details = codedDetails(value)
    if (details) {
      results.push(details)
      return
    }

    ancestors.add(value)
    visit(value.extensions)
    visit(value.originalError)
    visit(value.cause)
    if (Array.isArray(value.errors)) {
      value.errors.forEach(visit)
    }
    if (Array.isArray(value.graphQLErrors)) {
      value.graphQLErrors.forEach(visit)
    }
    ancestors.delete(value)
  }

  visit(error)
  return results
}

export function hasCategory(error: unknown, ...categories: Array<ErrorCategory>): boolean {
  return findCodedErrors(error).some(({ category }) => categories.includes(category))
}
