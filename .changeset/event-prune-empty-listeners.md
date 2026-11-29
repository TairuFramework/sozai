---
"@sozai/event": patch
---

`EventEmitter` drops an event name's listener set once its last listener unsubscribes, so emitters used with many short-lived event names no longer grow without bound. Delivery and `listenerCount` are unchanged.
