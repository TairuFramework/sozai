import type { ErrorCategory } from '@sozai/error'

export function getHTTPStatusCategory(status: number): ErrorCategory {
  switch (status) {
    case 401:
      return 'unauthenticated'
    case 403:
      return 'denied'
    case 404:
      return 'notFound'
    case 429:
      return 'limited'
    case 408:
      return 'outcomeUnknown'
    default:
      return status >= 400 && status < 500 ? 'invalid' : 'outcomeUnknown'
  }
}
