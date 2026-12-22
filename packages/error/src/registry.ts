import { codeFor, type ErrorCategory, REASON_PATTERN } from './categories.js'
import { CodedError, type CodedErrorParams, PUBLIC } from './codedError.js'
import { codedDetails, findCodedErrors } from './lookup.js'

export type ErrorDefinition = ErrorCategory | { category: ErrorCategory; public?: boolean }
export type ErrorDefinitions = Record<string, ErrorDefinition>
export type CreateErrorOptions = {
  message?: string
  data?: Record<string, unknown>
  cause?: unknown
}
export type ErrorRegistry<Reasons extends ErrorDefinitions> = {
  namespace: string
  definitions: Reasons
  params(reason: keyof Reasons & string, options?: CreateErrorOptions): CodedErrorParams
  create(reason: keyof Reasons & string, options?: CreateErrorOptions): CodedError
  is(error: unknown, ...reasons: Array<keyof Reasons & string>): boolean
  isDirect(error: unknown, ...reasons: Array<keyof Reasons & string>): boolean
  hasCategory(error: unknown, ...categories: Array<ErrorCategory>): boolean
}

export function defineErrors<const Reasons extends ErrorDefinitions>(
  namespace: string,
  reasons: Reasons,
): ErrorRegistry<Reasons> {
  if (typeof namespace !== 'string' || !/^[A-Z]{2}$/.test(namespace)) {
    throw new TypeError('Expected a two-letter uppercase namespace')
  }

  for (const reason of Object.keys(reasons)) {
    if (!REASON_PATTERN.test(reason)) {
      throw new TypeError(`Invalid error reason: ${reason}`)
    }
  }

  function params(reason: keyof Reasons & string, options?: CreateErrorOptions): CodedErrorParams {
    const definition: ErrorDefinition | undefined = reasons[reason]
    if (!definition) {
      throw new TypeError(`Unknown error reason: ${reason}`)
    }

    const category = typeof definition === 'string' ? definition : definition.category
    const result = {
      code: codeFor(namespace, category),
      data: Object.freeze({ ...options?.data, reason }),
      message: options?.message,
      ...(options && 'cause' in options ? { cause: options.cause } : {}),
    }

    if (typeof definition === 'object' && definition.public === true) {
      Object.defineProperty(result, PUBLIC, { value: true })
    }

    return Object.freeze(result)
  }

  return {
    namespace,
    definitions: reasons,
    params,
    create(reason, options) {
      return new CodedError(params(reason, options))
    },
    is(error, ...matches) {
      return findCodedErrors(error).some((item) => {
        return item.namespace === namespace && matches.some((reason) => reason === item.reason)
      })
    },
    isDirect(error, ...matches) {
      const item = codedDetails(error)
      return item?.namespace === namespace && matches.some((reason) => reason === item.reason)
    },
    hasCategory(error, ...categories) {
      return findCodedErrors(error).some((item) => {
        return item.namespace === namespace && categories.includes(item.category)
      })
    },
  }
}
