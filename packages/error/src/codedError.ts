import { codeParts, type ErrorCategory, type ErrorCodeParts } from './categories.js'

export type ErrorData = Record<string, unknown> & { reason: string }

export type CodedErrorParams = {
  code: string
  data: ErrorData
  message?: string
  cause?: unknown
  public?: boolean
}

const PUBLIC = Symbol.for('@sozai/error/public')

export class CodedError extends Error {
  #parts: ErrorCodeParts
  #data: ErrorData

  constructor(params: CodedErrorParams) {
    const parts = codeParts(params.code, params.data?.reason)
    if (!parts) {
      throw new TypeError('Expected a valid error code and a string reason')
    }

    super(params.message ?? parts.reason, { cause: params.cause })
    this.name = 'CodedError'
    this.#parts = parts
    this.#data = params.data

    if (params.public === true) {
      Object.defineProperty(this, PUBLIC, { value: true })
    }
  }

  get code(): string {
    return this.#parts.code
  }

  get namespace(): string {
    return this.#parts.namespace
  }

  get category(): ErrorCategory {
    return this.#parts.category
  }

  get reason(): string {
    return this.#data.reason
  }

  get data(): ErrorData {
    return this.#data
  }
}

export function isPublicError(error: unknown): error is CodedError {
  return (
    typeof error === 'object' &&
    error !== null &&
    Object.getOwnPropertyDescriptor(error, PUBLIC)?.value === true
  )
}
