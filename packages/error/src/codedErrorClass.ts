import { codeParts, type ErrorCategory, type ErrorCodeParts } from './categories.js'
import type { CodedError as PublicCodedError } from './codedError.js'

export type ErrorData<Reason extends string = string> = Record<string, unknown> & { reason: Reason }

declare const ISSUED: unique symbol

type Issued<Category extends ErrorCategory, Namespace extends string> = [
  ErrorCategory,
  string,
] extends [Category, Namespace]
  ? unknown
  : { readonly [ISSUED]: { category: Category; namespace: Namespace } }

export type IssuedParams<
  Reason extends string,
  Category extends ErrorCategory,
  Namespace extends string,
> = {
  readonly [ISSUED]: { category: Category; namespace: Namespace }
  code: string
  data: ErrorData<Reason>
  message?: string
  cause?: unknown
}

export type CodedErrorParams<
  Reason extends string = string,
  Category extends ErrorCategory = ErrorCategory,
  Namespace extends string = string,
> = Issued<Category, Namespace> & {
  code: string
  data: ErrorData<Reason>
  message?: string
  cause?: unknown
}

export const LOCAL = Symbol.for('@sozai/error/local')
export const PUBLIC = Symbol.for('@sozai/error/public')

export class CodedError<
  Reason extends string = string,
  Category extends ErrorCategory = ErrorCategory,
  Namespace extends string = string,
> extends Error {
  #parts: ErrorCodeParts
  #data: ErrorData

  constructor(params: CodedErrorParams<Reason, Category, Namespace>) {
    const parts = codeParts(params.code, params.data?.reason)
    if (!parts) {
      throw new TypeError('Expected a valid error code and a string reason')
    }

    super(params.message ?? parts.reason, params)
    this.name = 'CodedError'
    this.#parts = parts
    this.#data = Object.freeze({ ...params.data, reason: parts.reason })

    if (isLocalError(params)) {
      Object.defineProperty(this, LOCAL, { value: true })
    }

    if (isPublicError(params)) {
      Object.defineProperty(this, PUBLIC, { value: true })
    }
  }

  get code(): string {
    return this.#parts.code
  }

  get namespace(): Namespace {
    return this.#parts.namespace as Namespace
  }

  get category(): Category {
    return this.#parts.category as Category
  }

  get reason(): Reason {
    return this.#parts.reason as Reason
  }

  get data(): ErrorData {
    return this.#data
  }
}

function hasMark(value: unknown, mark: symbol): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.getOwnPropertyDescriptor(value, mark)?.value === true
  )
}

export function isLocalError(error: unknown): boolean {
  return hasMark(error, LOCAL)
}

export function isPublicError(error: unknown): error is PublicCodedError {
  return hasMark(error, PUBLIC)
}
