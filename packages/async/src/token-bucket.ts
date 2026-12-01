import { onAbort } from './on-abort.js'
import { sleep as defaultSleep } from './utils.js'

/** Settings for {@link createTokenBucket}. */
export type TokenBucketParams = {
  /** Tokens added per second. Finite and greater than 0. */
  rate: number
  /** Capacity. The bucket starts full. Finite and greater than 0. */
  burst: number
  /**
   * Monotonic clock in milliseconds. Defaults to `performance.now()`.
   * Inject the runtime's `monotonicNow`; a wall clock jumps when the system time changes.
   */
  now?: () => number
  /**
   * Waits `ms` milliseconds. Defaults to `sleep` from this package. The signal is passed when
   * the sleep should stop early. An implementation may ignore it: the bucket never relies on the
   * sleep to reject an aborted acquire.
   */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

/** A FIFO token bucket: `burst` tokens at once, then `rate` per second. */
export type TokenBucket = {
  /**
   * Resolves once `cost` tokens (default 1) are taken. Callers are served strictly in call order,
   * so an acquire never overtakes an earlier one, and a cost of 0 still waits its turn.
   * Rejects with `signal.reason` if the signal aborts first; an aborted acquire takes no tokens.
   * Rejects with a `RangeError` when `cost` is negative, not finite, or larger than `burst`.
   */
  acquire(cost?: number, signal?: AbortSignal): Promise<void>
}

type Waiter = {
  cost: number
  resolve: () => void
  reject: (reason: unknown) => void
  unsubscribe: () => void
}

function assertPositiveFinite(value: number, field: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${field} must be finite and greater than 0`)
  }
}

/** Create a {@link TokenBucket}. Throws a `RangeError` for an invalid `rate` or `burst`. */
export function createTokenBucket(params: TokenBucketParams): TokenBucket {
  const { rate, burst } = params
  assertPositiveFinite(rate, 'rate')
  assertPositiveFinite(burst, 'burst')
  const now = params.now ?? (() => performance.now())
  const sleep = params.sleep ?? defaultSleep

  let tokens = burst
  let refilledAt = now()
  const waiters: Array<Waiter> = []
  let pumping = false
  // Wakes the pump's sleep when the head aborts, so the next head is re-evaluated.
  let wake: AbortController | undefined

  function refill(): void {
    const at = now()
    if (at > refilledAt) {
      tokens = Math.min(burst, tokens + ((at - refilledAt) * rate) / 1_000)
      refilledAt = at
    }
  }

  function remove(waiter: Waiter): number {
    const index = waiters.indexOf(waiter)
    if (index !== -1) {
      waiters.splice(index, 1)
      waiter.unsubscribe()
    }
    return index
  }

  // Tokens are taken only when the head is granted, so nothing is reserved for a waiter.
  async function pump(): Promise<void> {
    while (waiters.length > 0) {
      const head = waiters[0] as Waiter
      const controller = new AbortController()
      try {
        refill()
        if (head.cost <= tokens) {
          tokens -= head.cost
          remove(head)
          head.resolve()
          continue
        }
        wake = controller
        const ms = Math.ceil(((head.cost - tokens) * 1_000) / rate)
        const sleptFrom = refilledAt
        await sleep(ms, controller.signal)
        refill()
        // A full ceil'd wait covers the deficit exactly; only float residue can leave a shortfall.
        if (tokens < head.cost && refilledAt - sleptFrom >= ms) {
          tokens = head.cost
        }
      } catch (error) {
        if (!controller.signal.aborted && remove(head) === 0) {
          head.reject(error)
        }
      } finally {
        wake = undefined
      }
    }
    pumping = false
  }

  return {
    acquire(cost = 1, signal?: AbortSignal) {
      if (!Number.isFinite(cost) || cost < 0 || cost > burst) {
        return Promise.reject(
          new RangeError(`cost must be finite and between 0 and burst (${burst})`),
        )
      }
      if (signal?.aborted) {
        return Promise.reject(signal.reason)
      }
      if (waiters.length === 0) {
        refill()
        if (cost <= tokens) {
          tokens -= cost
          return Promise.resolve()
        }
      }
      return new Promise<void>((resolve, reject) => {
        const waiter: Waiter = { cost, resolve, reject, unsubscribe: () => {} }
        waiters.push(waiter)
        waiter.unsubscribe = onAbort(signal, () => {
          if (remove(waiter) === 0) {
            wake?.abort()
          }
          reject(signal?.reason)
        })
        if (!pumping) {
          pumping = true
          void pump()
        }
      })
    },
  }
}
