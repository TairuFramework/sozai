/// <reference lib="esnext.disposable" preserve="true" />
import { defer } from './defer.js'
import { DisposeInterruption } from './interruptions.js'
import { scheduleMicrotask } from './microtask.js'
import { onAbort } from './on-abort.js'

export type DisposerParams = {
  dispose?: (reason?: unknown) => Promise<void>
  onDisposeError?: (error: unknown) => void
  signal?: AbortSignal
}

export class Disposer extends AbortController implements AsyncDisposable {
  #deferred = defer<void>()
  #unsubscribeSignal: () => void = () => {}
  #pendingReason: unknown

  constructor(params: DisposerParams = {}) {
    super()

    let disposing = false
    this.signal.addEventListener(
      'abort',
      () => {
        this.#unsubscribeSignal()
        this.#pendingReason = undefined
        if (!disposing) {
          disposing = true
          if (params.dispose == null) {
            this.#deferred.resolve()
          } else {
            let disposal: Promise<void>
            try {
              disposal = params.dispose(this.signal.reason)
            } catch (error) {
              disposal = Promise.reject(error)
            }
            disposal.then(
              () => this.#deferred.resolve(),
              (error) => {
                try {
                  if (params.onDisposeError != null) {
                    params.onDisposeError(error)
                  } else {
                    console.warn('Disposer dispose callback rejected', error)
                  }
                } catch (handlerError) {
                  console.warn('Disposer onDisposeError handler threw', handlerError)
                } finally {
                  this.#deferred.resolve()
                }
              },
            )
          }
        }
      },
      { once: true },
    )
    const signal = params.signal
    if (signal?.aborted) {
      this.#pendingReason = signal.reason
      scheduleMicrotask(() => void this.dispose(signal.reason))
    } else {
      this.#unsubscribeSignal = onAbort(signal, () => void this.dispose(signal?.reason))
    }
  }

  get disposed(): Promise<void> {
    return this.#deferred.promise
  }

  dispose(reason?: unknown): Promise<void> {
    this.abort(reason ?? this.#pendingReason ?? new DisposeInterruption())
    return this.#deferred.promise
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.dispose()
  }
}
