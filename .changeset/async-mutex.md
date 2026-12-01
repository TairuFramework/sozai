---
"@sozai/async": patch
---

Add `createMutex()`, a FIFO async serializer whose `run(fn, { signal? })` delivers a callback's rejection only to its caller; `signal` bounds the wait only, so an aborted waiter never runs and passes its slot on.
