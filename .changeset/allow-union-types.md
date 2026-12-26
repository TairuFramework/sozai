---
"@sozai/schema": patch
---

A union type such as `{ type: ['string', 'integer'] }` compiles without a strict mode message, or an error under `strict: true`.
