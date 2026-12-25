import type { ErrorCategory } from './categories.js'
import {
  CodedError as CodedErrorClass,
  type CodedErrorOptions,
  type CodedErrorParams,
} from './coded-error-class.js'

export {
  type CodedErrorOptions,
  type CodedErrorParams,
  type ErrorData,
  type IssuedCode,
  type IssuedParams,
  isLocalError,
  isPublicError,
  LOCAL,
  PUBLIC,
} from './coded-error-class.js'

type CodedErrorConstructor = {
  new <
    Reason extends string = string,
    Category extends ErrorCategory = ErrorCategory,
    Namespace extends string = string,
  >(
    params: CodedErrorParams<Reason, Category, Namespace>,
    options?: CodedErrorOptions,
  ): CodedError<Reason, Category, Namespace>
  readonly prototype: CodedError
}

export type CodedError<
  Reason extends string = string,
  Category extends ErrorCategory = ErrorCategory,
  Namespace extends string = string,
> = CodedErrorClass<Reason, Category, Namespace>

export const CodedError: CodedErrorConstructor = CodedErrorClass
