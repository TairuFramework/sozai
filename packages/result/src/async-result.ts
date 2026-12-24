import { AsyncResult as AsyncResultClass } from './async-result-class.js'
import type { Result, Synchronous, SynchronousValue } from './result.js'

export type AsyncResultOptions = {
  lazy?: boolean
}

type AsyncResultConstructor = {
  new <V, E>(promise: Promise<Result<V, E>>, options?: AsyncResultOptions): AsyncResult<V, E>
  readonly prototype: AsyncResult<unknown, unknown>
  ok<V>(value: V): AsyncResult<V, never>
  error<const E>(error: E): AsyncResult<never, E>
  attempt<V, const E, OwnE = SynchronousValue>(
    fn: () => V | PromiseLike<V>,
    match: (cause: unknown) => (E & Synchronous<E> & Synchronous<OwnE>) | undefined,
  ): AsyncResult<Awaited<V>, Exclude<E, undefined>>
}

export type AsyncResult<V, E> = AsyncResultClass<V, E>

export const AsyncResult: AsyncResultConstructor = AsyncResultClass
