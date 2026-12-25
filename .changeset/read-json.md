---
"@sozai/json": patch
---

Add `readJSON` and `checkInput`, which check data with a schema validator or a type guard and return a typed `Result`. The value is not changed: a validator that returns another value throws a `TypeError`. The `InvalidInputError` of a failure holds nothing from the input. For validators of `@sozai/schema` it has a `schemaPath`, the path of Ajv's first diagnostic, which may not resolve through references. `ReadJSONResult<T>` names the result type. The types of the package need the ES2022 library and the `AbortSignal` types, from `DOM` or from the Node types.
