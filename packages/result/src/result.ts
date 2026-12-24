import type {
  AbortInterruption,
  CancelInterruption,
  DisposeInterruption,
  Interruption,
  TimeoutInterruption,
} from '@sozai/async'

import {
  ErrorResult as ErrorResultClass,
  matchError,
  OKResult as OKResultClass,
  ResultMethods,
} from './result-classes.js'

export type Synchronous<T> = T extends PromiseLike<unknown> ? never : T

export type SynchronousValue =
  | string
  | number
  | bigint
  | boolean
  | symbol
  | null
  | undefined
  // biome-ignore lint/suspicious/noConfusingVoidType: a function that returns nothing has this return type
  | void
  | (object & { then?: never })

type AnyInterruption =
  Interruption | AbortInterruption | CancelInterruption | DisposeInterruption | TimeoutInterruption

export type Uninterrupted<E> = [Extract<AnyInterruption, E> | Extract<E, Interruption>] extends [
  never,
]
  ? unknown
  : never

type OKResultConstructor = {
  new <V>(value: V): OKResult<V>
  readonly prototype: OKResult<unknown>
}

export type OKResult<V> = OKResultClass<V>

export const OKResult: OKResultConstructor = OKResultClass

type ErrorResultConstructor = {
  new <E>(error: E): ErrorResult<E>
  readonly prototype: ErrorResult<unknown>
}

export type ErrorResult<E> = ErrorResultClass<E>

export const ErrorResult: ErrorResultConstructor = ErrorResultClass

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
  attempt<V, const E, OwnV = SynchronousValue, OwnE = SynchronousValue>(
    fn: () => V & Synchronous<V> & Synchronous<OwnV>,
    match: (cause: unknown) => (E & Synchronous<E> & Synchronous<OwnE>) | undefined,
  ): Result<V, Exclude<E, undefined>> {
    try {
      return Result.ok<V>(fn())
    } catch (cause) {
      return matchError(cause, match)
    }
  },
}
