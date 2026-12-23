---
"@sozai/flow-graph": patch
---

Recognise validation failures from an injected `validators` cache by their `issues` instead of by class. When the cache came from another installed copy of `@sozai/schema`, invalid flow input, callee input, resume values, event values and suspend events were accepted, and `move` did not refuse input that no longer matched.
