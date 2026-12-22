---
"@sozai/error": patch
"@sozai/http-client": patch
"@sozai/http-util": patch
"@sozai/patch": patch
---

Add shared error categories, typed registries and serialisation in `@sozai/error`.
Use `registry.isDirect` and `getErrorDetails` to check only the outer error.
Map HTTP statuses to error categories in `@sozai/http-util`.
Move the former `HTTPClientError.code` values to `kind` and the former `PatchError.code` values to `reason`.
Both classes now expose shared error codes.
