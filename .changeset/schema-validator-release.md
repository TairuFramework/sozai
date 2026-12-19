---
"@sozai/schema": patch
---

`createValidator` no longer keeps every compiled schema in memory for the life of the process. The shared Ajv instance is replaced after 256 compilations.
