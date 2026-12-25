---
"@sozai/schema": patch
---

Validators are synchronous: compiling an async schema throws. The message is `Async schemas are not supported`, unless the schema is refused for another reason first.

Issues carry their schema path for `@sozai/json`.
