import { defineErrors } from '@sozai/error'

export const HTTPClientErrors = defineErrors('SZ', {
  INSECURE_URL: 'invalid',
  ORIGIN_REFUSED: 'invalid',
  ADDRESS_REFUSED: 'invalid',
  TOO_MANY_REDIRECTS: 'invalid',
  RESPONSE_TOO_LARGE: 'invalid',
  ABORTED: 'cancelled',
  TIMEOUT_BEFORE_SEND: 'unavailable',
  TIMEOUT: 'outcomeUnknown',
  NETWORK_BEFORE_SEND: 'unavailable',
  NETWORK: 'outcomeUnknown',
  HTTP_UNAUTHENTICATED: 'unauthenticated',
  HTTP_DENIED: 'denied',
  HTTP_NOT_FOUND: 'notFound',
  HTTP_LIMITED: 'limited',
  HTTP_INVALID: 'invalid',
  HTTP_OUTCOME_UNKNOWN: 'outcomeUnknown',
})
