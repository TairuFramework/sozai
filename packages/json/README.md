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

## Reading data from outside

```ts
import { checkInput, readJSON } from '@sozai/json'
import { createValidator } from '@sozai/schema'

const validatePerson = createValidator({
  type: 'object',
  properties: { age: { type: 'number' } },
  required: ['age'],
} as const)

// Parses the text and checks the value: returns a Result from @sozai/result.
const person = readJSON({ text, check: validatePerson }).orThrow()

// Checks a value that is already parsed. A type guard works as a check too.
const body = checkInput(await response.json(), validatePerson).orThrow()
```

The value is returned as it is, never copied or changed. A failure is an `InvalidInputError`
with the message `Invalid input` and `data.problem` set to `'syntax'` or `'shape'`. A schema
validator from `@sozai/schema` also gives `data.schemaPath`: the path of Ajv's first diagnostic,
which may not resolve through references. The error holds nothing from the input and has no
`cause`. An error thrown by the check itself is not caught.

The types of this package need the ES2022 library and the `AbortSignal` types, from `DOM` or
from the Node types.

A check must not convert the value: a validator that returns another value throws a `TypeError`.
A check that calls itself for nested data can overflow the stack on hostile text, so pass
`maxDepth` with such a check.

`readJSON` also takes a `reviver`, and `protoKeys` and `maxDepth` as `parse` does, except that
there is no depth limit unless `maxDepth` is given.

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
