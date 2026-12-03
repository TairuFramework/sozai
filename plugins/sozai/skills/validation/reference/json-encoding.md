# @sozai/json encoding

## Exports

| Export          | Kind     | Description                                                      |
| --------------- | -------- | ---------------------------------------------------------------- |
| `canonicalStringify` | function | Serialise to canonical JSON, or throw when no JSON representation exists |
| `b64uFromJSON` | function | Encode JSON as Base64URL, using canonical serialisation by default |
| `b64uToJSON` | function | Decode Base64URL and parse JSON with a nesting limit |

## Example: JSON and Base64URL

```typescript
import { b64uFromJSON, b64uToJSON, canonicalStringify } from '@sozai/json'

// --- JSON ↔ Base64URL ---
type Entry = { ID: string; value: number }
const obj: Entry = { ID: 'abc', value: 42 }

const fast = b64uFromJSON(obj, false) // fast, insertion order
const canonical = b64uFromJSON(obj, true) // deterministic (RFC 8785)

b64uToJSON<Entry>(canonical) // { ID: 'abc', value: 42 }

// --- Canonical stringify for deterministic JSON ---
const a = { z: 1, a: 2 }
const b = { a: 2, z: 1 }
canonicalStringify(a) === canonicalStringify(b) // true -- keys sorted
```

`b64uToJSON` checks nesting before parsing. Payloads deeper than 128 levels throw
`Error('JSON exceeds maximum nesting depth of 128')`.

## Example: canonicalStringify error paths

`canonicalStringify` in `@sozai/json` uses canonical serialisation and throws a `TypeError` on values
`JSON.stringify` would silently mangle or reject: `'NaN is not allowed'`,
`'Infinity is not allowed'`, `'BigInt is not allowed'`, `'Circular reference detected'`.
Plain `JSON.stringify` (used by `b64uFromJSON` when `canonicalize` is `false`) instead silently
turns `NaN`/`Infinity` into `null`, so the two `b64uFromJSON` modes diverge on more than key order.

```typescript
import { canonicalStringify, b64uFromJSON } from '@sozai/json'

canonicalStringify({ a: Number.NaN }) // throws TypeError('NaN is not allowed')
b64uFromJSON({ a: Number.NaN }, false) // succeeds -- decodes back to { a: null }
```
