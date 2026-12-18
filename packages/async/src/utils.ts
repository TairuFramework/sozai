import { onAbort } from './on-abort.js'

export type MaybePromise<T> = T | PromiseLike<T>

export function toPromise<T = unknown>(execute: () => T | PromiseLike<T>): Promise<T> {
  return Promise.resolve().then(() => execute())
}

export function raceSignal<T>(promise: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      const unsubscribe = onAbort(signal, () => reject(signal.reason))
      promise.then(unsubscribe, unsubscribe)
    }),
  ])
}

export async function sleep(delay: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }

    let unsubscribe = () => {}
    const timeout = setTimeout(() => {
      unsubscribe()
      resolve()
    }, delay)
    unsubscribe = onAbort(signal, () => {
      clearTimeout(timeout)
      reject(signal?.reason)
    })
  })
}
