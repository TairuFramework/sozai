import { createTokenBucket, type TokenBucket } from '@sozai/async'

import type { RateLimit } from './types.js'

export type RateLimiter = {
  acquire(host: string, signal?: AbortSignal): Promise<void>
}

export function createRateLimiter(params: {
  rateLimit: RateLimit
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}): RateLimiter {
  const { requests, perMS } = params.rateLimit
  const buckets = new Map<string, TokenBucket>()

  return {
    acquire(host, signal) {
      let bucket = buckets.get(host)
      if (bucket === undefined) {
        bucket = createTokenBucket({
          rate: (requests * 1000) / perMS,
          burst: requests,
          now: params.now,
          sleep: params.sleep,
        })
        buckets.set(host, bucket)
      }
      return bucket.acquire(1, signal)
    },
  }
}
