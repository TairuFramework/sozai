import { type Deferred, defer, onAbort } from '@sozai/async'

export type ChannelOptions = {
  highWaterMark?: number
}

export type Channel<T> = {
  readable: ReadableStream<T>
  writable: WritableStream<T>
  close: () => void
}

export function createChannel<T>(options: ChannelOptions = {}): Channel<T> {
  const { highWaterMark } = options

  let controller: ReadableStreamDefaultController<T>
  let closed = false
  let failure: { reason: unknown } | undefined
  let capacity: Deferred<void> | undefined

  function releaseCapacity(): void {
    capacity?.resolve()
    capacity = undefined
  }

  function rejectCapacity(reason: unknown): void {
    capacity?.reject(reason)
    capacity = undefined
  }

  const strategy = highWaterMark == null ? undefined : new CountQueuingStrategy({ highWaterMark })
  const readable = new ReadableStream<T>(
    {
      start(ctrl) {
        controller = ctrl
      },
      pull() {
        releaseCapacity()
      },
      cancel(reason) {
        closed = true
        failure ??= { reason }
        rejectCapacity(reason)
      },
    },
    strategy,
  )

  function close(): void {
    if (closed) {
      return
    }
    closed = true
    rejectCapacity(new Error('Stream closed'))
    try {
      controller.close()
    } catch {}
  }

  async function waitForCapacity(signal: AbortSignal): Promise<void> {
    while ((controller.desiredSize ?? 0) <= 0) {
      signal.throwIfAborted()
      capacity = defer<void>()
      const unsubscribe = onAbort(signal, () => {
        rejectCapacity(signal.reason)
      })
      try {
        await capacity.promise
      } finally {
        unsubscribe()
      }
      if (failure != null) {
        throw failure.reason
      }
    }
  }

  const writable = new WritableStream<T>({
    async write(msg, ctrl) {
      if (failure != null) {
        throw failure.reason
      }
      if (highWaterMark != null) {
        await waitForCapacity(ctrl.signal)
      }
      controller.enqueue(msg)
    },
    close() {
      if (failure != null) {
        throw failure.reason
      }
      close()
    },
    abort(reason) {
      if (closed) {
        return
      }
      closed = true
      controller.error(reason)
    },
  })

  return { readable, writable, close }
}
