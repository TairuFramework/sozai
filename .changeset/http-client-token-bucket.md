---
"@sozai/http-client": patch
---

Rebuild the per-host rate limiter on `createTokenBucket` from `@sozai/async`: waiters are served one after another, so an injected `sleep` sees one wait per waiter, and an aborted wait moves later waiters up at once.
