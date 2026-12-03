# @sozai/codec

## Exports

| Export               | Kind     | Description                                                           |
| -------------------- | -------- | --------------------------------------------------------------------- |
| `toB32`              | function | Encode `Uint8Array` to RFC 4648 Base32 (lowercase, unpadded)          |
| `fromB32`            | function | Decode lowercase, unpadded Base32 to `Uint8Array` (strict by default) |
| `toB64`              | function | Encode `Uint8Array` to standard Base64 (padded)                       |
| `fromB64`            | function | Decode standard Base64 to `Uint8Array`                                |
| `toB64U`             | function | Encode `Uint8Array` to URL-safe Base64 (no padding)                   |
| `fromB64U`           | function | Decode URL-safe Base64 to `Uint8Array`                                |
| `fromUTF`            | function | Encode UTF-8 string to `Uint8Array`                                   |
| `toUTF`              | function | Decode `Uint8Array` to UTF-8 string                                   |
| `b64uFromUTF`        | function | Encode UTF-8 string directly to Base64URL                             |
| `b64uToUTF`          | function | Decode Base64URL directly to UTF-8 string                             |

`canonicalStringify`, `b64uFromJSON` and `b64uToJSON` are provided by `@sozai/json`.
Unsigned varints are provided by `@sozai/bytes`.

## Example

```typescript
import {
  toB32,
  fromB32,
  toB64,
  fromB64,
  toB64U,
  fromB64U,
  fromUTF,
  toUTF,
  b64uFromUTF,
  b64uToUTF,
} from '@sozai/codec'

// --- Base64 round-trips ---
const bytes = new Uint8Array([104, 101, 108, 108, 111]) // "hello"

const base32 = toB32(bytes) // "nbswy3dp" (lowercase, unpadded)
fromB32(base32) // Uint8Array([104, 101, 108, 108, 111])

const std = toB64(bytes) // "aGVsbG8="   (padded)
fromB64(std) // Uint8Array([104, 101, 108, 108, 111])

const url = toB64U(bytes) // "aGVsbG8"    (URL-safe, no padding)
fromB64U(url) // Uint8Array([104, 101, 108, 108, 111])

// --- UTF-8 ↔ bytes ---
const text = 'Hello, world!'
const encoded = fromUTF(text) // Uint8Array
toUTF(encoded) // 'Hello, world!'

b64uFromUTF('Hello!') // 'SGVsbG8h'
b64uToUTF('SGVsbG8h') // 'Hello!'

```

## Example: decode error paths

`fromB32` accepts lowercase, unpadded RFC 4648 input only. Callers wanting case-insensitive input must lowercase it first.
Uppercase, padding, whitespace, invalid characters and impossible lengths throw `Error('Invalid base32 encoding')` in both modes.
Non-zero unused bits throw the same error by default. `{ strict: false }` ignores those bits.
For example, `fromB32('mz', { strict: false })` decodes to the bytes of `f`, whose canonical encoding is `my`.

`fromB64` trims surrounding whitespace before validating (base64 routinely arrives from files or env vars with a
trailing newline), but throws on embedded whitespace or an invalid alphabet/padding. `fromB64U` does **not**
trim -- its input is JWT segments off the wire, where whitespace is always corruption -- but it accepts padded
input for lenient decoding of older tokens. `toUTF` uses a fatal `TextDecoder` and throws a `TypeError` on
invalid UTF-8, so corrupted bytes never silently decode to a plausible string.
`fromUTF` replaces lone surrogates with U+FFFD per the `TextEncoder` contract. A leading BOM (U+FEFF)
round-trips intact through `fromUTF`/`toUTF` -- it is not stripped. `@sozai/json` owns `b64uToJSON` and its nesting limit.
See [the JSON reference](json-encoding.md) for decoding guards.

```typescript
import { fromB64, fromB64U, toUTF } from '@sozai/codec'

fromB64('aGVsbG8=\n') // OK -- trailing newline trimmed before validation
fromB64U('aGVsbG8=') // OK -- fromB64U tolerates padding for older tokens

// Each call below throws independently:
fromB64('aGVs bG8=') // Error('Invalid base64 encoding'): embedded whitespace
fromB64U('aGVsbG8 ') // Error('Invalid base64url encoding'): trailing whitespace
toUTF(new Uint8Array([0xff])) // TypeError: invalid UTF-8
```
