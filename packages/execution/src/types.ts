import type { Interruption, RetryDecision, RetryPolicy, TimeoutInterruption } from '@sozai/async'
import type { Result } from '@sozai/result'
import type { Runtime } from '@sozai/runtime'

export type ExecuteFn<V, E = never> = (
  signal: AbortSignal,
) => Result<V, E | Interruption> | PromiseLike<Result<V, E | Interruption>>

export type ExecutionRetry<E> = {
  policy: RetryPolicy
  retryable: (error: E | TimeoutInterruption) => RetryDecision
  onRetry?: (event: { attempt: number; delayMs: number; error: E | TimeoutInterruption }) => void
}

export type ExecuteContext<V, E = never> = {
  execute: ExecuteFn<V, E>
  cleanup?: () => void
  signal?: AbortSignal
  timeout?: number
  retry?: ExecutionRetry<E>
  then?: never
}

export type Executable<V, E = never> =
  ExecuteFn<V, E> | ExecuteContext<V, E> | PromiseLike<ExecuteFn<V, E> | ExecuteContext<V, E>>

export type NextFn<V, OutV, E = never, OutE = never> = (
  result: Result<V, E | Interruption>,
) => Executable<OutV, OutE> | null

export type ExecutionOptions = {
  runtime?: Runtime
  signal?: AbortSignal
  timeout?: number
}
