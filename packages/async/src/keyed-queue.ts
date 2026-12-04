import { defer } from './defer.js'

export type QueueSlot = {
  turn: Promise<void>
  free: boolean
  release: () => void
}

type QueueState = {
  tail: Promise<void>
  holding: number
}

export type KeyedQueue<TKey = unknown> = {
  get size(): number
  enter: (key: TKey) => QueueSlot
  run: <TResult>(key: TKey, fn: () => TResult | PromiseLike<TResult>) => Promise<TResult>
}

export function createKeyedQueue<TKey = unknown>(): KeyedQueue<TKey> {
  const queues = new Map<TKey, QueueState>()

  function enter(key: TKey): QueueSlot {
    const state = queues.get(key)
    const previous = state?.tail ?? Promise.resolve()
    const free = (state?.holding ?? 0) === 0

    const ticket = defer<void>()
    const current = previous.then(() => ticket.promise)
    if (state == null) {
      queues.set(key, { tail: current, holding: 1 })
    } else {
      state.tail = current
      state.holding += 1
    }

    let released = false
    return {
      turn: previous,
      free,
      release(): void {
        if (released) {
          return
        }
        released = true
        const entry = queues.get(key)
        if (entry != null) {
          entry.holding -= 1
        }
        ticket.resolve()
        void current.then(() => {
          if (queues.get(key)?.tail === current) {
            queues.delete(key)
          }
        })
      },
    }
  }

  return {
    get size(): number {
      return queues.size
    },

    enter,
    async run<TResult>(key: TKey, fn: () => TResult | PromiseLike<TResult>): Promise<TResult> {
      const slot = enter(key)
      try {
        await slot.turn
        return await fn()
      } finally {
        slot.release()
      }
    },
  }
}
