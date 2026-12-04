import { defer } from './defer.js'
import { onAbort } from './on-abort.js'

export type MutexRunOptions = {
  signal?: AbortSignal
}

export type Mutex = {
  run<T>(fn: () => T | PromiseLike<T>, options?: MutexRunOptions): Promise<T>
}

function noop(): void {}

export function createMutex(): Mutex {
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
