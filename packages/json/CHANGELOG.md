# @sozai/json

## 0.4.2

### Patch Changes

- Add `readJSON` and `checkInput`, which check data with a schema validator or a type guard and return a typed `Result`. The value is not changed: a validator that returns another value throws a `TypeError`. The `InvalidInputError` of a failure holds nothing from the input. For validators of `@sozai/schema` it has a `schemaPath`, the path of Ajv's first diagnostic, which may not resolve through references. `ReadJSONResult<T>` names the result type. The types of the package need the ES2022 library and the `AbortSignal` types, from `DOM` or from the Node types.

## 0.4.1

### Patch Changes

- Speed up canonical string and key encoding without changing Unicode validation or JSON output.

## 0.4.0

### Minor Changes

- Add canonicalStringify, b64uFromJSON and b64uToJSON from @sozai/codec. Use @sozai/codec for base64url and UTF-8 encoding.

### Patch Changes

- Updated dependencies:
  - @sozai/codec@0.5.0

## 0.3.0

### Minor Changes

- Add toJSONValue, which coerces any value to a JSONValue per property without throwing: values with no JSON form become strings and ancestor cycles become "[circular]".

## 0.2.0

### Minor Changes

- Add the `JSONValue` type, a strict `isJSONValue` guard and `canonicalizeJSON`.

  `isJSONValue` accepts only values that round-trip through JSON exactly: finite numbers, plain objects and dense arrays, without accessors, symbol keys, `toJSON` or cycles. `canonicalizeJSON` serialises such a value canonically and always returns a string, throwing a `TypeError` otherwise.

## 0.1.1

### Patch Changes

- Make cycle detection O(1) per node in `canonicalize`.

  Ancestors were tracked in an array and tested with `Array.prototype.includes`, so every visited node scanned the whole enclosing chain and canonicalization was quadratic in nesting depth. They are tracked in a `Set` now. Measured on a linear chain of nested objects, going from depth 1000 to depth 4000 cost the array 8.3x and the `Set` 4.3x.

  No behaviour change. The encoder only ever asks whether a reference is enclosing -- never which one or how deep -- so nothing depended on the array's ordering, and the `Set` keeps the same add-on-enter / remove-on-exit discipline that makes the gate uniform across every object reference. A reference still cannot be added twice: the second attempt is a cycle and throws first.

  Nesting depth remains bounded by stack exhaustion rather than by an explicit limit, as before.

## 0.1.0

### Minor Changes

- f7335f2: New `@sozai/json` package: RFC 8785 canonical JSON serialization and depth-limited, optionally
  prototype-safe parsing, with no runtime dependencies. `@sozai/codec` now uses it and drops the
  `canonicalize` dependency.

  This fixes invalid JSON output for values with no JSON representation. `canonicalize@3.0.0`
  emitted a bare `undefined` token for a nested function (`{"a":undefined}`), an elided element for
  one inside an array (`[,1]` for a sparse hole), and the same bare token when a `toJSON` method
  returned `undefined` — so `b64uFromJSON` could encode, and a caller could sign, a payload that
  `JSON.parse` rejects. All three now match `JSON.stringify`: the key is omitted in objects and the
  element becomes `null` in arrays.

  Also aligned with `JSON.stringify`: boxed primitives are unwrapped (`new Number(5)` serializes as
  `5`, not `{}`), each property is read exactly once, so getters fire once, and a `toJSON` method is
  now called with the property key rather than no arguments — `{ k: { toJSON: (key) => String(key) } }`
  was `'{"k":"undefined"}'` and is now `'{"k":"k"}'`, which is user-visible for any custom `toJSON`
  that inspects its arguments.

  Breaking for anyone matching on error identity: `canonicalStringify` now throws `TypeError`
  rather than `Error` for `NaN`, `Infinity` and circular references, and reports
  `'BigInt is not allowed'` rather than `'Do not know how to serialize a BigInt'`. Messages for the
  first three are unchanged, and `TypeError extends Error`, so `instanceof Error` checks still hold.
