import { CodedError } from '@sozai/error'
import { getHTTPStatusCategory } from '@sozai/http-util'

import { HTTPClientErrors } from './error-registry.js'
import type { HTTPClientErrorKind, HTTPClientErrorParams, HTTPResponse } from './types.js'

type HTTPClientErrorReason = keyof typeof HTTPClientErrors.definitions

function getReason({ kind, sent, status }: HTTPClientErrorParams): HTTPClientErrorReason {
  switch (kind) {
    case 'TIMEOUT':
      return sent ? kind : 'TIMEOUT_BEFORE_SEND'
    case 'NETWORK':
      return sent ? kind : 'NETWORK_BEFORE_SEND'
    case 'STATUS':
      if (status === undefined) return 'HTTP_OUTCOME_UNKNOWN'
      switch (getHTTPStatusCategory(status)) {
        case 'unauthenticated':
          return 'HTTP_UNAUTHENTICATED'
        case 'denied':
          return 'HTTP_DENIED'
        case 'notFound':
          return 'HTTP_NOT_FOUND'
        case 'limited':
          return 'HTTP_LIMITED'
        case 'invalid':
          return 'HTTP_INVALID'
        default:
          return 'HTTP_OUTCOME_UNKNOWN'
      }
    default:
      return kind
  }
}

export class HTTPClientError extends CodedError {
  #kind: HTTPClientErrorKind
  #sent: boolean
  #status?: number
  #retryAfterMS?: number
  #response?: HTTPResponse

  constructor(params: HTTPClientErrorParams) {
    const { sent, status, retryAfterMS } = params
    super(
      HTTPClientErrors.params(getReason(params), {
        message: params.message ?? params.kind,
        cause: params.cause,
        data: {
          sent,
          ...(status === undefined ? {} : { status }),
          ...(retryAfterMS === undefined ? {} : { retryAfterMS }),
        },
      }),
    )
    this.name = 'HTTPClientError'
    this.#kind = params.kind
    this.#sent = params.sent
    this.#status = params.status
    this.#retryAfterMS = params.retryAfterMS
    this.#response = params.response
  }

  get kind(): HTTPClientErrorKind {
    return this.#kind
  }

  get sent(): boolean {
    return this.#sent
  }

  get status(): number | undefined {
    return this.#status
  }

  get retryAfterMS(): number | undefined {
    return this.#retryAfterMS
  }

  get response(): HTTPResponse | undefined {
    return this.#response
  }
}
