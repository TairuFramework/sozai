---
"@sozai/async": patch
---

Add `createTokenBucket({ rate, burst, now?, sleep? })`, a FIFO token bucket whose `acquire(cost?, signal?)` takes tokens only when a waiter is served, so an aborted acquire takes nothing.
