---
"@sozai/schema": patch
---

Validators are synchronous: compiling an async schema throws. The message is `Async schemas are not supported`, unless Ajv throws its own error for an invalid schema first.

Issues carry their schema path for `@sozai/json`.
