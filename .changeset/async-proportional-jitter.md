---
"@sozai/async": patch
---

Widen `RetryBackoff.jitter` to `boolean | { ratio }`: `{ ratio }` scales the uncapped growth by `1 + ratio * (2 * random() - 1)` before the `maxMs` cap. Export `RetryJitter`, `getBackoffDelay()` and `assertRetryBackoff()`.
