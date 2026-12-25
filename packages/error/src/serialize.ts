import { codeParts, type ParsedErrorCode, REASON_PATTERN } from './categories.js'
import { CodedError, type ErrorData } from './coded-error.js'
import { codedDetails } from './lookup.js'

export type ErrorObject = { code: string; message: string; data: ErrorData }

export function isErrorObject(value: unknown): value is ErrorObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string' &&
    codedDetails(value) !== undefined
  )
}

export function toErrorObject(error: CodedError): ErrorObject {
  return { code: error.code, message: error.message, data: error.data }
}

export function fromErrorObject({ code, message, data }: ErrorObject): CodedError {
  return new CodedError({ code, message, data })
}

export function formatErrorCode(value: Pick<ErrorObject, 'code' | 'data'>): string {
  if (!codeParts(value.code)) throw new TypeError('Expected a valid error code')

  const { reason } = value.data
  return REASON_PATTERN.test(reason) ? `${value.code}:${reason}` : value.code
}

export function parseErrorCode(value: string): ParsedErrorCode | undefined {
  if (value.length === 4) return codeParts(value)

  const reason = value.slice(5)
  if (value[4] === ':' && REASON_PATTERN.test(reason)) {
    return codeParts(value.slice(0, 4), reason)
  }
}
