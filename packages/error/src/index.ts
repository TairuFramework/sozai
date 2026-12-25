export type { ErrorCategory, ErrorCodeParts, ParsedErrorCode } from './categories.js'
export {
  CodedError,
  type CodedErrorOptions,
  type CodedErrorParams,
  type ErrorData,
  type IssuedCode,
  type IssuedParams,
  isLocalError,
  isPublicError,
} from './coded-error.js'
export {
  codedDetails as getErrorDetails,
  type ErrorDetails,
  findCodedErrors,
  hasCategory,
} from './lookup.js'
export * from './registry.js'
export * from './serialize.js'
