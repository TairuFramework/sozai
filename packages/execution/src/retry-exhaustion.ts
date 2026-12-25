import { RetryExhaustedError, TimeoutInterruption } from '@sozai/async'

export function getRetryExhaustion(error: unknown): RetryExhaustedError | undefined {
  if (error instanceof TimeoutInterruption && error.cause instanceof RetryExhaustedError) {
    return error.cause
  }
}
