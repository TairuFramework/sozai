---
"@sozai/json": patch
---

Add `readJSON` and `checkInput`, which check data with a schema validator or a type guard and return a typed `Result`. The value is not changed: a validator that returns another value throws a `TypeError`. The `InvalidInputError` of a failure holds nothing from the input. It has a `schemaPath` for validators of `@sozai/schema`. `ReadJSONResult<T>` names the result type.
