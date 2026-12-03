# @sozai/json

Canonical JSON serialisation (RFC 8785) and hardened parsing.

## Installation

```sh
pnpm add @sozai/json
```

## Usage

```ts
import { canonicalize, parse } from '@sozai/json'

// Deterministic output regardless of insertion order -- for signing and content addressing.
canonicalize({ z: 1, a: 2 }) // '{"a":2,"z":1}'

// Returns undefined when the value itself has no JSON representation.
canonicalize(undefined) // undefined

// Throws a TypeError on NaN, Infinity, BigInt and circular references.

// Strict variant for values that must round-trip exactly: always returns a string.
import { canonicalizeJSON, isJSONValue, type JSONValue } from '@sozai/json'

isJSONValue({ a: [1, null] }) // true
isJSONValue(new Date()) // false: class instances, toJSON, holes and accessors are rejected
canonicalizeJSON({ z: 1, a: 2 }) // '{"a":2,"z":1}', throws a TypeError on non-JSON values

// Depth-limited parsing, checked before JSON.parse runs.
parse('{"a":1}') // { a: 1 }
parse(deeplyNested, { maxDepth: 32 })

// Optional guard for keys that pollute prototypes when the result is merged.
parse(untrusted, { protoKeys: 'strip' })
```

## Encoded JSON

```ts
import { b64uFromJSON, b64uToJSON, canonicalStringify } from '@sozai/json'

canonicalStringify({ z: 1, a: 2 }) // '{"a":2,"z":1}'
const token = b64uFromJSON({ ID: 'abc', value: 42 })
b64uToJSON<{ ID: string; value: number }>(token) // { ID: 'abc', value: 42 }
```

`canonicalStringify` always returns a string and throws `TypeError` when a value has no
JSON representation. `b64uFromJSON` uses canonical serialisation by default; pass `false`
for plain `JSON.stringify`. Canonical mode rejects `NaN` and `Infinity`, while plain mode
converts them to `null`. Both reject circular references and `BigInt`.
`b64uToJSON` uses strict UTF-8 decoding and the default parsing depth limit of 128.
