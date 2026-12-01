import { defer } from './defer.js'
import { onAbort } from './on-abort.js'

export type MutexRunOptions = {
  /** Bounds the wait only: ignored once `fn` starts. */
  signal?: AbortSignal
}

/** A FIFO async serializer. A callback's rejection reaches only its caller. */
export type Mutex = {
  run<T>(fn: () => T | PromiseLike<T>, options?: MutexRunOptions): Promise<T>
}

function noop(): void {}

/**
 * Create a mutex whose `run` callbacks execute one at a time, in call order.
 *
 * Without a signal, `run` returns the chain promise itself: callers rely on the exact
 * microtask distance between holders to keep causal order (e.g. MLS epochs).
 */
export function createMutex(): Mutex {
  // Only ever resolves, so no caller can poison the queue for the ones behind it.
  let tail: Promise<unknown> = Promise.resolve()

  return {
    run<T>(fn: () => T | PromiseLike<T>, options?: MutexRunOptions): Promise<T> {
      const signal = options?.signal
      if (signal == null) {
        const result = tail.then(() => fn())
        tail = result.then(noop, noop)
        return result
      }
      if (signal.aborted) {
        return Promise.reject(signal.reason)
      }

      const outcome = defer<T>()
      let aborted = false
      const stop = onAbort(signal, () => {
        aborted = true
        outcome.reject(signal.reason)
      })
      // Same chain shape as the no-signal path, so waiters behind keep the same timing.
      const result = tail.then(() => {
        if (aborted) {
          return undefined as T
        }
        stop()
        return fn()
      })
      tail = result.then(noop, noop)
      result.then(outcome.resolve, outcome.reject)
      return outcome.promise
    },
  }
}
