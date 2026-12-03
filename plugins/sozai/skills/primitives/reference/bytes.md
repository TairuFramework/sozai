# @sozai/bytes

Byte-array helpers and unsigned LEB128 varints. This package has no dependencies.

## Exports

| Export | Kind | Description |
| ------ | ---- | ----------- |
| `equalBytes` | function | Compare byte arrays by length and content |
| `concatBytes` | function | Concatenate an array of byte arrays into a fresh array |
| `constantTimeEqual` | function | Compare equal-length arrays without exiting on the first differing byte |
| `encodeVarint` | function | Encode a non-negative safe integer as an unsigned varint |
| `decodeVarint` | function | Decode an unsigned varint at an optional offset |
| `DecodedVarint` | type | Decoded `{ value: number; length: number }` |

## Example

```typescript
import {
  concatBytes,
  constantTimeEqual,
  decodeVarint,
  encodeVarint,
  equalBytes,
} from '@sozai/bytes'

const bytes = concatBytes([new Uint8Array([1]), new Uint8Array([2, 3])])
equalBytes(bytes, new Uint8Array([1, 2, 3])) // true
constantTimeEqual(bytes, new Uint8Array([1, 2, 3])) // true

const encoded = encodeVarint(300) // Uint8Array([172, 2])
decodeVarint(encoded) // { value: 300, length: 2 }
decodeVarint(concatBytes([new Uint8Array([0]), encoded]), 1)
// { value: 300, length: 2 }
```

## Comparison and decoding limits

`equalBytes` exits on the first difference. `constantTimeEqual` checks every byte when lengths match.
Both return `false` immediately when lengths differ. JavaScript engines provide no timing guarantee for `constantTimeEqual`.

`encodeVarint` throws `RangeError` for negative, fractional or unsafe integers.
`decodeVarint` throws `RangeError` for truncated input or values beyond the safe integer range.
It accepts non-minimal encodings. Re-encode and compare bytes when canonical encoding is required.

Text encodings belong to `@sozai/codec`. Canonical JSON and Base64URL JSON helpers belong to `@sozai/json`.
