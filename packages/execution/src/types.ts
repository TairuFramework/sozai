import type { Interruption } from '@sozai/async'
import type { Result } from '@sozai/result'

export type ExecuteFn<V, E = never> = (
  signal: AbortSignal,
) => Result<V, E | Interruption> | PromiseLike<Result<V, E | Interruption>>

export type ExecuteContext<V, E = never> = {
  execute: ExecuteFn<V, E>
  cleanup?: () => void
  signal?: AbortSignal
  timeout?: number
}

export type Executable<V, E = never> =
  ExecuteFn<V, E> | ExecuteContext<V, E> | PromiseLike<ExecuteFn<V, E> | ExecuteContext<V, E>>

export type NextFn<V, OutV, E = never, OutE = never> = (
  result: Result<V, E | Interruption>,
) => Executable<OutV, OutE> | null

export type ExecutionOptions = {
  signal?: AbortSignal
  timeout?: number
}
