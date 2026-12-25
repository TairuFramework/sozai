import { codeFor, type ErrorCategory, REASON_PATTERN } from './categories.js'
import { CodedError, type IssuedParams, isLocalError, LOCAL, PUBLIC } from './coded-error.js'
import { codedDetails, findCodedErrors } from './lookup.js'

export type ErrorDefinition = ErrorCategory | { category: ErrorCategory; public?: boolean }
export type ErrorDefinitions = Record<string, ErrorDefinition>
export type CreateErrorOptions = {
  message?: string
  data?: Record<string, unknown>
  cause?: unknown
}

type CategoryOf<Definition extends ErrorDefinition> = Definition extends {
  category: infer Category extends ErrorCategory
}
  ? Category
  : Extract<Definition, ErrorCategory>

type ReasonOf<Reasons extends ErrorDefinitions> = keyof Reasons & string

type ParamsOf<
  Reasons extends ErrorDefinitions,
  Namespace extends string,
  Reason extends ReasonOf<Reasons>,
> = { [R in Reason]: IssuedParams<R, CategoryOf<Reasons[R]>, Namespace> }[Reason]

type ErrorOf<
  Reasons extends ErrorDefinitions,
  Namespace extends string,
  Reason extends ReasonOf<Reasons>,
> = { [R in Reason]: CodedError<R, CategoryOf<Reasons[R]>, Namespace> }[Reason]

export type RegistryError<
  Registry extends { definitions: ErrorDefinitions; namespace: string },
  Reason extends keyof Registry['definitions'] & string,
> = ErrorOf<Registry['definitions'], Registry['namespace'], Reason>

export type ErrorRegistry<Reasons extends ErrorDefinitions, Namespace extends string = string> = {
  namespace: Namespace
  definitions: Reasons
  params<const Reason extends ReasonOf<Reasons>>(
    reason: Reason,
    options?: CreateErrorOptions,
  ): ParamsOf<Reasons, Namespace, Reason>
  create<const Reason extends ReasonOf<Reasons>>(
    reason: Reason,
    options?: CreateErrorOptions,
  ): ErrorOf<Reasons, Namespace, Reason>
  match<const Reason extends ReasonOf<Reasons>>(
    error: unknown,
    ...reasons: [Reason, ...Array<Reason>]
  ): ErrorOf<Reasons, Namespace, Reason> | undefined
  matchAny<const Reason extends ReasonOf<Reasons>>(
    error: unknown,
    ...reasons: [Reason, ...Array<Reason>]
  ): ErrorOf<Reasons, Namespace, Reason> | undefined
  is(error: unknown, ...reasons: Array<ReasonOf<Reasons>>): boolean
  isDirect(error: unknown, ...reasons: Array<ReasonOf<Reasons>>): boolean
  hasCategory(error: unknown, ...categories: Array<ErrorCategory>): boolean
}

export function defineErrors<
  const Reasons extends ErrorDefinitions,
  const Namespace extends string = string,
>(namespace: Namespace, reasons: Reasons): ErrorRegistry<Reasons, Namespace> {
  if (typeof namespace !== 'string' || !/^[A-Z]{2}$/.test(namespace)) {
    throw new TypeError('Expected a two-letter uppercase namespace')
  }

  for (const reason of Object.keys(reasons)) {
    if (!REASON_PATTERN.test(reason)) {
      throw new TypeError(`Invalid error reason: ${reason}`)
    }
  }

  function categoryOf(reason: ReasonOf<Reasons>): ErrorCategory | undefined {
    const definition: ErrorDefinition | undefined = reasons[reason]
    return typeof definition === 'object' ? definition.category : definition
  }

  function params<const Reason extends ReasonOf<Reasons>>(
    reason: Reason,
    options?: CreateErrorOptions,
  ): ParamsOf<Reasons, Namespace, Reason> {
    const definition: ErrorDefinition | undefined = reasons[reason]
    const category = categoryOf(reason)
    if (!category) {
      throw new TypeError(`Unknown error reason: ${reason}`)
    }

    const result = {
      code: codeFor(namespace, category),
      data: Object.freeze({ ...options?.data, reason }),
      message: options?.message,
      ...(options && 'cause' in options ? { cause: options.cause } : {}),
    }

    Object.defineProperty(result, LOCAL, { value: true })
    if (typeof definition === 'object' && definition.public === true) {
      Object.defineProperty(result, PUBLIC, { value: true })
    }

    return Object.freeze(result) as ParamsOf<Reasons, Namespace, Reason>
  }

  function isMatch<Reason extends ReasonOf<Reasons>>(
    error: unknown,
    matches: Array<Reason>,
  ): error is ErrorOf<Reasons, Namespace, Reason> {
    if (!(error instanceof Error)) return false

    const item = codedDetails(error)
    const match = matches.find((reason) => reason === item?.reason)
    return (
      match !== undefined &&
      item?.namespace === namespace &&
      item.category === categoryOf(match) &&
      'reason' in error &&
      error.reason === item.reason &&
      'category' in error &&
      error.category === item.category &&
      'namespace' in error &&
      error.namespace === item.namespace
    )
  }

  return {
    namespace,
    definitions: reasons,
    params,
    create(reason, options) {
      return new CodedError(params(reason, options))
    },
    match(error, ...matches) {
      return isLocalError(error) && isMatch(error, matches) ? error : undefined
    },
    matchAny(error, ...matches) {
      return isMatch(error, matches) ? error : undefined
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
