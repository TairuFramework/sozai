import { onAbort } from './on-abort.js'
import { sleep as defaultSleep } from './utils.js'

export type TokenBucketParams = {
  rate: number
  burst: number
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export type TokenBucket = {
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
