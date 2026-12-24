import { lazy, toPromise } from '@sozai/async'

import type { AsyncResultOptions, AsyncResult as PublicAsyncResult } from './async-result.js'
import type { Result, Uninterrupted } from './result.js'
import { ErrorResult, matchError, OKResult } from './result-classes.js'

declare const NO_CALLBACK: unique symbol

type NoCallback<T, TResult> =
  ((value: T) => (TResult | PromiseLike<TResult>) & { [NO_CALLBACK]: never }) | null | undefined

export class AsyncResult<V, E> implements PromiseLike<Result<V, E>> {
  static ok<V>(value: V): PublicAsyncResult<V, never> {
    return new AsyncResult<V, never>(Promise.resolve(new OKResult(value)))
  }

  static error<const E>(error: E): PublicAsyncResult<never, E> {
    return new AsyncResult<never, E>(Promise.resolve(new ErrorResult(error)))
  }

  static attempt<V, const E>(
    fn: () => V | PromiseLike<V>,
    match: (cause: unknown) => E | undefined,
  ): PublicAsyncResult<Awaited<V>, Exclude<E, undefined>> {
    return new AsyncResult<Awaited<V>, Exclude<E, undefined>>(
      toPromise(async () => new OKResult(await fn())).catch((cause) => matchError(cause, match)),
    )
  }

  #lazy: boolean
  #promise: Promise<Result<V, E>>

  constructor(promise: Promise<Result<V, E>>, options: AsyncResultOptions = {}) {
    this.#lazy = options.lazy ?? false
    this.#promise = promise
  }

  #derive<OutV, OutE>(
    fn: (result: Result<V, E>) => Promise<Result<OutV, OutE>>,
  ): PublicAsyncResult<OutV, OutE> {
    const run = () => this.#promise.then(fn)
    return new AsyncResult(this.#lazy ? lazy(run) : run(), { lazy: this.#lazy })
  }

  // biome-ignore lint/suspicious/noThenProperty: expected behavior
  then<TResult1 = never, TResult2 = never>(
    onfulfilled?: NoCallback<Result<V, E>, TResult1>,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null | undefined,
  ): Promise<Result<V, E> | TResult1 | TResult2>
  // biome-ignore lint/suspicious/noThenProperty: expected behavior
  then<TResult1, TResult2 = never>(
    onfulfilled: ((value: Result<V, E>) => TResult1 | PromiseLike<TResult1>) | null | undefined,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null | undefined,
  ): Promise<TResult1 | TResult2>
  // biome-ignore lint/suspicious/noThenProperty: expected behavior
  then<TResult1 = Result<V, E>, TResult2 = never>(
    onfulfilled?: ((value: Result<V, E>) => TResult1 | PromiseLike<TResult1>) | null | undefined,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null | undefined,
  ): Promise<TResult1 | TResult2> {
    return this.#promise.then(onfulfilled, onrejected)
  }

  map<OutV>(fn: (value: V) => OutV | PromiseLike<OutV>): PublicAsyncResult<Awaited<OutV>, E> {
    return this.#derive<Awaited<OutV>, E>(async (result) => {
      return result.ok ? new OKResult(await fn(result.value)) : result
    })
  }

  andThen<OutV = never, OutE = never>(
    fn: (value: V) => Result<OutV, OutE> | PromiseLike<Result<OutV, OutE>>,
  ): PublicAsyncResult<OutV, E | OutE> {
    return this.#derive<OutV, E | OutE>(async (result) => {
      return result.ok ? await fn(result.value) : result
    })
  }

  mapError<const OutE>(
    fn: (error: E) => OutE | PromiseLike<OutE>,
  ): PublicAsyncResult<V, Awaited<OutE>> {
    return this.#derive<V, Awaited<OutE>>(async (result) => {
      return result.ok ? result : new ErrorResult(await fn(result.error))
    })
  }

  recover<OutV = never, OutE = never>(
    fn: (error: E) => Result<OutV, OutE> | PromiseLike<Result<OutV, OutE>>,
  ): PublicAsyncResult<V | OutV, OutE> {
    return this.#derive<V | OutV, OutE>(async (result) => {
      return result.ok ? result : await fn(result.error)
    })
  }

  or<OwnV, OwnE, D>(
    this: PublicAsyncResult<OwnV, OwnE>,
    fallback: D & Uninterrupted<OwnE>,
  ): Promise<OwnV | D> {
    return this.then((result) => result.or(fallback))
  }

  orThrow<OwnV>(this: PublicAsyncResult<OwnV, Error>): Promise<OwnV> {
    return this.then((result) => result.orThrow())
  }
}
