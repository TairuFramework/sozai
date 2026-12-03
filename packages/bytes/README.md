# @sozai/bytes

Binary byte-array helpers with no runtime dependencies.

## Installation

```sh
pnpm add @sozai/bytes
```

## Usage

```ts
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

encodeVarint(300) // Uint8Array([0xac, 0x02])
decodeVarint(new Uint8Array([0xac, 0x02])) // { value: 300, length: 2 }
```

`concatBytes` always allocates a fresh array, including for zero or one part.
Both equality helpers return `false` for different lengths. `constantTimeEqual` compares
secrets or MACs without exiting on the first differing byte -- best effort only;
JavaScript engines give no timing guarantee.

Varints use unsigned LEB128. `encodeVarint` accepts non-negative safe integers only.
`decodeVarint` returns `DecodedVarint` (`{ value: number; length: number }`) and accepts
an optional starting offset. Non-minimal encodings decode; truncated input and values
outside the safe integer range throw `RangeError`.
