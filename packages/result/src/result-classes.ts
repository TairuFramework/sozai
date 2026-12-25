import { Option } from './option.js'
import type { Result, Uninterrupted } from './result.js'

export abstract class ResultMethods {
  map<V = never, E = never, OutV = never>(
    this: Result<V, E>,
    fn: (value: V) => OutV,
  ): Result<OutV, E> {
    return this.ok ? new OKResult(fn(this.value)) : this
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
    return this.ok ? this : new ErrorResult(fn(this.error))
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

  toOption<V = never, E = never>(this: Result<V, E & Uninterrupted<E>>): Option<V> {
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

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
    'then' in value &&
    typeof value.then === 'function'
  )
}

export function matchError<E>(
  cause: unknown,
  match: (cause: unknown) => E | undefined,
): ErrorResult<Exclude<E, undefined>> {
  const error = match(cause)
  if (error === undefined) throw cause
  if (isPromiseLike(error)) {
    Promise.resolve(error).catch(() => {})
    throw new TypeError('Expected match to be synchronous', { cause })
  }
  return new ErrorResult(error as Exclude<E, undefined>)
}
