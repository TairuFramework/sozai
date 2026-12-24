import { lazy, toPromise } from '@sozai/async'

import { ErrorResult, Result, type Uninterrupted } from './result.js'

export type AsyncResultOptions = {
  lazy?: boolean
}

export class AsyncResult<V, E> implements PromiseLike<Result<V, E>> {
  static ok<V>(value: V): AsyncResult<V, never> {
    return new AsyncResult<V, never>(Promise.resolve(Result.ok(value)))
  }

  static error<const E>(error: E): AsyncResult<never, E> {
    return new AsyncResult<never, E>(Promise.resolve(Result.error(error)))
  }

  static attempt<V, const E>(
    fn: () => V | PromiseLike<V>,
    match: (cause: unknown) => E | undefined,
  ): AsyncResult<V, E> {
    return new AsyncResult<V, E>(
      toPromise(fn).then(
        (value) => Result.ok(value),
        (cause) => {
          const error = match(cause)
          if (error === undefined) throw cause
          return new ErrorResult(error)
        },
      ),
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
  ): AsyncResult<OutV, OutE> {
    const run = () => this.#promise.then(fn)
    return new AsyncResult(this.#lazy ? lazy(run) : run(), { lazy: this.#lazy })
  }

  // biome-ignore lint/suspicious/noThenProperty: expected behavior
  then<TResult1 = Result<V, E>, TResult2 = never>(
    onfulfilled?: ((value: Result<V, E>) => TResult1 | PromiseLike<TResult1>) | null | undefined,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null | undefined,
  ): Promise<TResult1 | TResult2> {
    return this.#promise.then(onfulfilled, onrejected)
  }

  map<OutV>(fn: (value: V) => OutV | PromiseLike<OutV>): AsyncResult<OutV, E> {
    return this.#derive<OutV, E>(async (result) => {
      return result.ok ? Result.ok(await fn(result.value)) : result
    })
  }

  andThen<OutV = never, OutE = never>(
    fn: (value: V) => Result<OutV, OutE> | PromiseLike<Result<OutV, OutE>>,
  ): AsyncResult<OutV, E | OutE> {
    return this.#derive<OutV, E | OutE>(async (result) => {
      return result.ok ? await fn(result.value) : result
    })
  }

  mapError<const OutE>(fn: (error: E) => OutE | PromiseLike<OutE>): AsyncResult<V, OutE> {
    return this.#derive<V, OutE>(async (result) => {
      return result.ok ? result : new ErrorResult(await fn(result.error))
    })
  }

  recover<OutV = never, OutE = never>(
    fn: (error: E) => Result<OutV, OutE> | PromiseLike<Result<OutV, OutE>>,
  ): AsyncResult<V | OutV, OutE> {
    return this.#derive<V | OutV, OutE>(async (result) => {
      return result.ok ? result : await fn(result.error)
    })
  }

  or<OwnV, OwnE, D>(
    this: AsyncResult<OwnV, OwnE>,
    fallback: D & Uninterrupted<OwnE>,
  ): Promise<OwnV | D> {
    return this.then((result) => result.or(fallback))
  }

  orThrow<OwnV>(this: AsyncResult<OwnV, Error>): Promise<OwnV> {
    return this.then((result) => result.orThrow())
  }
}
