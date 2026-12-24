import { onAbort } from '@sozai/async'
import type { Logger } from '@sozai/log'

export type UnsubscribeFunction = () => void

export type ListenerOptions<Data> = {
  filter?: (data: Data) => boolean
  signal?: AbortSignal
}

export type DatalessEventNames<Events extends Record<string, unknown>> = {
  [Key in keyof Events]: Events[Key] extends void ? Key : never
}[keyof Events]

export type EventEmitterOptions = {
  logger?: Logger
}

export type EventsSource<Events extends Record<string, unknown>> = {
  on<Name extends keyof Events>(
    name: Name,
    listener: (data: Events[Name]) => void | Promise<void>,
    options?: ListenerOptions<Events[Name]>,
  ): UnsubscribeFunction
  once<Name extends keyof Events>(
    name: Name,
    options?: ListenerOptions<Events[Name]>,
  ): Promise<Events[Name]>
  readable<Name extends keyof Events>(
    name: Name,
    options?: ListenerOptions<Events[Name]>,
  ): ReadableStream<Events[Name]>
}

export type EventsSink<Events extends Record<string, unknown>> = {
  listenerCount<Name extends keyof Events>(name: Name): number
  emit<Name extends DatalessEventNames<Events>>(name: Name): Promise<void>
  emit<Name extends keyof Events>(name: Name, data: Events[Name]): Promise<void>
  fire<Name extends DatalessEventNames<Events>>(name: Name): void
  fire<Name extends keyof Events>(name: Name, data: Events[Name]): void
  writable<Name extends keyof Events>(name: Name): WritableStream<Events[Name]>
}

export class EventEmitter<Events extends Record<string, unknown>>
  implements EventsSource<Events>, EventsSink<Events>
{
  #listeners = new Map<keyof Events, Set<(data: unknown) => void | Promise<void>>>()
  #logger?: Logger

  constructor(options?: EventEmitterOptions) {
    this.#logger = options?.logger
  }

  listenerCount<Name extends keyof Events>(name: Name): number {
    return this.#listeners.get(name)?.size ?? 0
  }

  on<Name extends keyof Events>(
    name: Name,
    listener: (data: Events[Name]) => void | Promise<void>,
    options?: ListenerOptions<Events[Name]>,
  ): UnsubscribeFunction {
    const filter = options?.filter
    const wrappedListener = filter
      ? (data: unknown) => {
          if (filter(data as Events[Name])) {
            return listener(data as Events[Name])
          }
        }
      : (data: unknown) => {
          return listener(data as Events[Name])
        }

    let listeners = this.#listeners.get(name)
    if (!listeners) {
      listeners = new Set()
      this.#listeners.set(name, listeners)
    }
    listeners.add(wrappedListener)

    const off = () => {
      listeners.delete(wrappedListener)
      if (listeners.size === 0 && this.#listeners.get(name) === listeners) {
        this.#listeners.delete(name)
      }
    }

    onAbort(options?.signal, off)
    return off
  }

  once<Name extends keyof Events>(
    name: Name,
    options?: ListenerOptions<Events[Name]>,
  ): Promise<Events[Name]> {
    return new Promise((resolve, reject) => {
      const signal = options?.signal
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      let unsubscribeAbort: () => void = () => {}
      const off = this.on(
        name,
        (data) => {
          off()
          unsubscribeAbort()
          resolve(data)
        },
        { filter: options?.filter },
      )
      unsubscribeAbort = onAbort(signal, () => {
        off()
        reject(signal?.reason)
      })
    })
  }

  emit<Name extends DatalessEventNames<Events>>(name: Name): Promise<void>
  emit<Name extends keyof Events>(name: Name, data: Events[Name]): Promise<void>
  async emit<Name extends keyof Events>(name: Name, data?: Events[Name]): Promise<void> {
    const listeners = this.#listeners.get(name)
    if (!listeners || listeners.size === 0) return
    const results = await Promise.allSettled(
      [...listeners].map((fn) => {
        try {
          return fn(data)
        } catch (err) {
          return Promise.reject(err)
        }
      }),
    )
    const errors = results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => r.reason)
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors)
  }

  fire<Name extends DatalessEventNames<Events>>(name: Name): void
  fire<Name extends keyof Events>(name: Name, data: Events[Name]): void
  fire<Name extends keyof Events>(name: Name, data?: Events[Name]): void {
    void this.emit(name as Name, data as Events[Name]).catch((error) => {
      this.#logger?.warn('Event listener failed during fire()', { name, error })
    })
  }

  readable<Name extends keyof Events>(
    name: Name,
    options: ListenerOptions<Events[Name]> = {},
  ): ReadableStream<Events[Name]> {
    const abortController = new AbortController()
    const signal = options.signal
      ? AbortSignal.any([options.signal, abortController.signal])
      : abortController.signal

    let isClosed = false
    let unsubscribeAbort: () => void = () => {}
    return new ReadableStream({
      start: (controller) => {
        if (signal.aborted) {
          isClosed = true
          controller.close()
          return
        }
        const off = this.on(
          name,
          (data) => {
            if (!isClosed) controller.enqueue(data)
          },
          { filter: (data) => !isClosed && (options.filter?.(data) ?? true), signal },
        )
        unsubscribeAbort = onAbort(signal, () => {
          off()
          if (!isClosed) {
            isClosed = true
            controller.close()
          }
        })
      },
      cancel() {
        isClosed = true
        unsubscribeAbort()
        abortController.abort()
      },
    })
  }

  writable<Name extends keyof Events>(name: Name): WritableStream<Events[Name]> {
    return new WritableStream({
      write: async (data) => {
        await this.emit(name, data)
      },
    })
  }
}
