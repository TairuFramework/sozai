import type { Interruption } from '@sozai/async'

import { Option } from './option.js'

export type Synchronous<T> = T extends PromiseLike<unknown> ? never : T

export type Uninterrupted<E> = [Interruption] extends [E]
  ? never
  : [Extract<E, Interruption>] extends [never]
    ? unknown
    : never

abstract class ResultMethods {
  map<V = never, E = never, OutV = never>(
    this: Result<V, E>,
    fn: (value: V) => OutV,
  ): Result<OutV, E> {
    return this.ok ? Result.ok(fn(this.value)) : this
  }

  andThen<V = never, E = never, OutV = never, OutE = never>(
    this: Result<V, E>,
    fn: (value: V) => Result<OutV, OutE>,
  ): Result<OutV, E | OutE> {
    return this.ok ? fn(this.value) : this
  }

  mapError<V = never, E = never, const OutE = never>(
    this: Result<V, E>,
    fn: (error: E) => OutE,
  ): Result<V, OutE> {
    return this.ok ? this : Result.error(fn(this.error))
  }

  recover<V = never, E = never, OutV = never, OutE = never>(
    this: Result<V, E>,
    fn: (error: E) => Result<OutV, OutE>,
  ): Result<V | OutV, OutE> {
    return this.ok ? this : fn(this.error)
  }

  or<V = never, E = never, D = never>(this: Result<V, E>, fallback: D & Uninterrupted<E>): V | D {
    return this.ok ? this.value : fallback
  }

  orThrow<V = never>(this: Result<V, Error>): V {
    if (this.ok) return this.value
    throw this.error
  }

  toOption<V = never>(this: Result<V, unknown>): Option<V> {
    return this.ok ? Option.some(this.value) : Option.none<V>()
  }
}

export class OKResult<V> extends ResultMethods {
  // biome-ignore lint/style/useNamingConvention: getters are lost when a result is cloned or serialized
  readonly ok = true as const
  // biome-ignore lint/style/useNamingConvention: getters are lost when a result is cloned or serialized
  readonly value: V

  constructor(value: V) {
    super()
    this.value = value
  }
}

export class ErrorResult<E> extends ResultMethods {
  // biome-ignore lint/style/useNamingConvention: getters are lost when a result is cloned or serialized
  readonly ok = false as const
  // biome-ignore lint/style/useNamingConvention: getters are lost when a result is cloned or serialized
  readonly error: E

  constructor(error: E) {
    super()
    this.error = error
  }
}

export type Result<V, E> = OKResult<V> | ErrorResult<E>

export const Result = {
  ok<V>(value: V): OKResult<V> {
    return new OKResult(value)
  },
  error<const E>(error: E): ErrorResult<E> {
    return new ErrorResult(error)
  },
  is(value: unknown): value is Result<unknown, unknown> {
    return value instanceof ResultMethods
  },
  attempt<V, const E>(
    fn: () => V & Synchronous<V>,
    match: (cause: unknown) => E | undefined,
  ): Result<V, E> {
    try {
      return Result.ok<V>(fn())
    } catch (cause) {
      const error = match(cause)
      if (error === undefined) throw cause
      return new ErrorResult(error)
    }
  },
}
