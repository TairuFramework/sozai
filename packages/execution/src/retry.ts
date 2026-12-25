import { Interruption, RetryExhaustedError, retry, TimeoutInterruption } from '@sozai/async'
import { Result } from '@sozai/result'
import type { Runtime } from '@sozai/runtime'

import type { ExecutionRetry } from './types.js'

class FailedAttempt<E> extends Error {
  #failure: E

  constructor(failure: E) {
    super('Attempt failed')
    this.#failure = failure
  }

  get failure(): E {
    return this.#failure
  }
}

class StoppedAttempt extends Error {
  #settle: () => Result<never, Interruption>

  constructor(settle: () => Result<never, Interruption>) {
    super('Attempt stopped')
    this.#settle = settle
  }

  settle(): Result<never, Interruption> {
    return this.#settle()
  }
}

function stopWithError(error: unknown): StoppedAttempt {
  return new StoppedAttempt(() => {
    throw error
  })
}

function guard<T>(callback: () => T): T {
  try {
    return callback()
  } catch (error) {
    throw stopWithError(error)
  }
}

export type AttemptFn<V, E> = (signal: AbortSignal) => Promise<Result<V, E | Interruption>>

export async function runWithRetry<V, E>(
  attempt: AttemptFn<V, E>,
  params: ExecutionRetry<E>,
  signal: AbortSignal,
  runtime: Runtime,
): Promise<Result<V, E | Interruption>> {
  let attemptSignal: AbortSignal | undefined
  let last: { error: E | TimeoutInterruption } | undefined

  const runAttempt = async (current: AbortSignal): Promise<Result<V, E | Interruption>> => {
    if (current.aborted) throw current.reason
    attemptSignal = current

    let result: Result<V, E | Interruption>
    try {
      result = await attempt(current)
    } catch (error) {
      throw stopWithError(error)
    }
    if (result.ok) return result
    const { error } = result
    if (error instanceof Interruption) {
      throw new StoppedAttempt(() => Result.error(error))
    }
    throw new FailedAttempt<E>(error)
  }

  const getFailure = (cause: unknown): { error: E | TimeoutInterruption } | undefined => {
    if (cause instanceof FailedAttempt) return { error: cause.failure }
    if (cause instanceof TimeoutInterruption && cause === attemptSignal?.reason) {
      return { error: cause }
    }
  }

  try {
    return await retry(({ signal }) => runAttempt(signal), {
      policy: params.policy,
      signal,
      now: () => runtime.monotonicNow(),
      retryable: (cause) => {
        const failure = getFailure(cause)
        if (failure === undefined) return false
        last = failure
        return guard(() => params.retryable(failure.error)) ?? false
      },
      onRetry: ({ attempt, delayMs, error: cause }) => {
        const failure = getFailure(cause)
        if (failure !== undefined && !signal.aborted) {
          guard(() => params.onRetry?.({ attempt, delayMs, error: failure.error }))
        }
      },
    })
  } catch (caught) {
    if (caught instanceof StoppedAttempt) return caught.settle()
    if (!(caught instanceof RetryExhaustedError)) {
      const failure = getFailure(caught)
      if (failure === undefined) throw caught
      return Result.error(failure.error)
    }

    const { attempts, message, reason } = caught
    if (reason === 'attempts' && last && !(last.error instanceof TimeoutInterruption)) {
      return Result.error(last.error)
    }
    const cause = last ? last.error : caught.cause
    return Result.error(
      new TimeoutInterruption({
        message,
        cause: new RetryExhaustedError({ attempts, reason, cause }),
      }),
    )
  }
}
