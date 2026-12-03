---
"@sozai/codec": minor
---

Remove encodeVarint, decodeVarint and DecodedVarint; use @sozai/bytes. Remove canonicalStringify, b64uFromJSON and b64uToJSON; use @sozai/json. Make fromB64atob and fromB64Uatob private. Keep encoding utilities dependency-free.
