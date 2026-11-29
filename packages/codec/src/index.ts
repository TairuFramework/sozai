/**
 * Sozai codecs.
 *
 * ## Installation
 *
 * ```sh
 * npm install @sozai/codec
 * ```
 *
 * @module codec
 */

import { canonicalize as canonicalizeJSON, parse as parseJSON } from '@sozai/json'

/**
 * Serialize a value to canonical JSON, with deterministic key ordering.
 *
 * Throws a `TypeError` if the value has no JSON representation at all — `undefined`, a
 * function or a symbol. Returning a non-string here would silently encode to `""` downstream
 * in {@link b64uFromJSON}.
 *
 * Also throws (propagated from `@sozai/json`) on values a plain `JSON.stringify` would reject or
 * silently mangle, all as `TypeError`: `'NaN is not allowed'`, `'Infinity is not allowed'`,
 * `'BigInt is not allowed'`, and `'Circular reference detected'`. These are stricter than
 * `JSON.stringify`, which turns `NaN`/`Infinity` into `null` rather than throwing — so
 * `b64uFromJSON({a: NaN})` throws while `b64uFromJSON({a: NaN}, false)` succeeds with
 * `{"a":null}`. The two modes differ on more than key order.
 */
export function canonicalStringify(value: unknown): string {
  const serialized = canonicalizeJSON(value)
  if (serialized === undefined) {
    throw new TypeError('Value has no canonical JSON representation')
  }
  return serialized
}

// Adapted from https://developer.mozilla.org/en-US/docs/Glossary/Base64#the_unicode_problem

/**
 * Convert a base64-encoded string to a Uint8Array using the `atob` fallback decoder.
 *
 * @internal Performs no validation — it decodes whatever `atob` accepts, including malformed
 * shapes (e.g. embedded whitespace) that {@link fromB64} rejects. It exists as the fallback
 * decode path on runtimes without `Uint8Array.fromBase64`, and as a seam for testing that
 * path. Callers should use {@link fromB64} instead.
 */
export function fromB64atob(base64: string): Uint8Array {
  // Index loop, not `Uint8Array.from` with a mapper: Hermes runs the iterator and callback per
  // byte, which made this fallback a visible share of sync CPU on React Native.
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

const B64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}(?:==)?|[A-Za-z0-9+/]{3}=?)?$/
// The final chunk of a base64 string carries spare bits that encode nothing: a 2-character
// chunk holds one byte in its first 8 bits, leaving 4 unused, and a 3-character chunk holds
// two bytes, leaving 2. Decoders ignore those bits, so 16 distinct 2-character chunks and 4
// distinct 3-character chunks decode to the same bytes. The strict patterns pin the unused
// bits to zero by restricting the last character: `[AQgw]` are the alphabet indices whose low
// 4 bits are clear, `[AEIMQUYcgkosw048]` those whose low 2 bits are. Both classes are
// alphanumeric, so the same two serve base64 and base64url.
const B64_STRICT_RE =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw](?:==)?|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=?)?$/

/**
 * Options for the base64, base64url and base32 decoders.
 */
export type DecodeOptions = {
  /**
   * Reject non-zero unused bits in base64, base64url and base32 decoders. Defaults to `true`.
   *
   * Set to `false` to accept lenient decoding, where up to 16 distinct strings
   * decode to the same bytes. Only do so for input whose exact encoding is already immaterial
   * — never where the encoded string itself is treated as an identity.
   */
  strict?: boolean
}

/**
 * Convert a base64-encoded string to a Uint8Array.
 *
 * Surrounding whitespace is tolerated and trimmed before validation — base64 commonly arrives
 * from files, environment variables, and CLI flags with a trailing newline. Embedded
 * whitespace and any character outside the standard alphabet throw
 * `Error('Invalid base64 encoding')`. A whitespace-only string is rejected too: it is distinct
 * from the empty string, which is accepted and decodes to an empty `Uint8Array`. This is the
 * mirror image of {@link fromB64U}, which does not trim.
 *
 * Non-canonical encodings — a final chunk whose unused bits are not zero — throw the same
 * error unless `strict` is disabled. Canonicality is decided from the string before either
 * decoder runs, so the native and `atob` paths accept exactly the same inputs.
 */
export function fromB64(base64: string, options: DecodeOptions = {}): Uint8Array {
  const trimmed = base64.trim()
  const pattern = options.strict === false ? B64_RE : B64_STRICT_RE
  if ((base64.length > 0 && trimmed.length === 0) || !pattern.test(trimmed)) {
    throw new Error('Invalid base64 encoding')
  }
  return typeof Uint8Array.fromBase64 === 'function'
    ? Uint8Array.fromBase64(trimmed, { alphabet: 'base64' })
    : fromB64atob(trimmed)
}

const B64U_RE = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}(?:==)?|[A-Za-z0-9_-]{3}=?)?$/
// Same canonical-tail constraint as B64_STRICT_RE, over the URL-safe alphabet.
const B64U_STRICT_RE =
  /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-][AQgw](?:==)?|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048]=?)?$/

/**
 * Convert a base64url-encoded string to a Uint8Array using the `atob` fallback decoder.
 *
 * @internal Performs no validation — it decodes whatever `atob` accepts once the URL-safe
 * characters have been remapped, including malformed shapes (e.g. embedded whitespace) that
 * {@link fromB64U} rejects. It exists as the fallback decode path on runtimes without
 * `Uint8Array.fromBase64`, and as a seam for testing that path. Callers should use
 * {@link fromB64U} instead.
 */
export function fromB64Uatob(base64url: string): Uint8Array {
  return fromB64atob(base64url.replace(/-/g, '+').replace(/_/g, '/'))
}

/**
 * Convert a base64url-encoded string to a Uint8Array.
 *
 * Accepts padded input (lenient decode) — this is why tokens issued before `toB64U` started
 * emitting unpadded output still verify. Unlike {@link fromB64}, this does *not* trim
 * surrounding whitespace: its input is JWT segments off the wire, where whitespace is always
 * corruption rather than incidental formatting. Any character outside the URL-safe alphabet,
 * embedded or surrounding whitespace, or padding in an invalid position throws
 * `Error('Invalid base64url encoding')`.
 *
 * Non-canonical encodings — a final chunk whose unused bits are not zero — throw the same
 * error unless `strict` is disabled. Canonicality is decided from the string before either
 * decoder runs, so the native and `atob` paths accept exactly the same inputs. Padding is a
 * separate axis and remains accepted either way, so a padded and an unpadded spelling of the
 * same bytes both decode: callers that need one spelling per value must re-encode rather than
 * rely on `strict`.
 */
export function fromB64U(base64url: string, options: DecodeOptions = {}): Uint8Array {
  const pattern = options.strict === false ? B64U_RE : B64U_STRICT_RE
  if (!pattern.test(base64url)) {
    throw new Error('Invalid base64url encoding')
  }
  return typeof Uint8Array.fromBase64 === 'function'
    ? Uint8Array.fromBase64(base64url, { alphabet: 'base64url' })
    : fromB64Uatob(base64url)
}

// Bytes per String.fromCharCode call in the fallback encoder: keeps the argument count well
// under engine limits while avoiding a per-byte array and join.
const ENCODE_CHUNK = 0x1000

/**
 * Convert a Uint8Array to a base64-encoded string.
 */
export function toB64(bytes: Uint8Array): string {
  if (typeof Uint8Array.prototype.toBase64 === 'function') {
    return bytes.toBase64({ alphabet: 'base64' })
  }
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += ENCODE_CHUNK) {
    binary += Reflect.apply(
      String.fromCharCode,
      null,
      bytes.subarray(offset, offset + ENCODE_CHUNK),
    )
  }
  return btoa(binary)
}

/**
 * Convert a Uint8Array to an unpadded base64url-encoded string.
 *
 * Output carries no `=` padding, as required by RFC 7515 (JWS) and RFC 4648 §5. Note that
 * `toB64` (standard base64) *is* padded, per RFC 4648 §4.
 */
export function toB64U(bytes: Uint8Array): string {
  if (typeof Uint8Array.prototype.toBase64 === 'function') {
    return bytes.toBase64({ alphabet: 'base64url', omitPadding: true })
  }
  return toB64(bytes)
    .replace(/=+$/, '')
    .replace(/[+/]/g, (m) => (m === '+' ? '-' : '_'))
}

const B32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/**
 * Convert a Uint8Array to a lowercase, unpadded base32-encoded string (RFC 4648 §6).
 *
 * Output uses the alphabet `abcdefghijklmnopqrstuvwxyz234567` and carries no `=` padding.
 */
export function toB32(bytes: Uint8Array): string {
  let buffer = 0
  let bits = 0
  let encoded = ''
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      encoded += B32_ALPHABET[(buffer >>> bits) & 31]
    }
    buffer &= (1 << bits) - 1
  }
  if (bits > 0) {
    encoded += B32_ALPHABET[buffer << (5 - bits)]
  }
  return encoded
}

/**
 * Convert a lowercase, unpadded base32-encoded string (RFC 4648 §6) to a Uint8Array.
 *
 * Uppercase, padding, whitespace and characters outside `abcdefghijklmnopqrstuvwxyz234567`
 * throw `Error('Invalid base32 encoding')`. Input is not trimmed.
 * Callers wanting case-insensitive input must lowercase it first.
 *
 * Impossible unpadded lengths throw the same error in both modes.
 * Non-zero unused bits throw unless `strict` is disabled. Empty input decodes to empty bytes.
 */
export function fromB32(base32: string, options: DecodeOptions = {}): Uint8Array {
  const remainder = base32.length % 8
  if (remainder === 1 || remainder === 3 || remainder === 6) {
    throw new Error('Invalid base32 encoding')
  }
  const bytes = new Uint8Array(Math.floor((base32.length * 5) / 8))
  let buffer = 0
  let bits = 0
  let offset = 0
  for (const character of base32) {
    const value = B32_ALPHABET.indexOf(character)
    if (value === -1) {
      throw new Error('Invalid base32 encoding')
    }
    buffer = (buffer << 5) | value
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes[offset++] = buffer >>> bits
      buffer &= (1 << bits) - 1
    }
  }
  if (options.strict !== false && buffer !== 0) {
    throw new Error('Invalid base32 encoding')
  }
  return bytes
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/**
 * Convert a UTF string to a Uint8Array.
 *
 * Lone surrogates (unpaired UTF-16 code units) are replaced with U+FFFD, per the WHATWG
 * `TextEncoder` contract — `TextEncoder` has no `fatal` option, and this cannot be overridden.
 * Consequently two distinct input strings can encode to identical bytes (e.g. `'\uD800'` and
 * `'�'` both produce `[239, 191, 189]`), which the fatal {@link toUTF} decoder cannot
 * detect on the way back — unlike `toUTF`, this direction is not strict.
 */
export function fromUTF(value: string): Uint8Array {
  return encoder.encode(value)
}

/**
 * Convert a Uint8Array to a UTF string.
 *
 * Throws a `TypeError` if the bytes are not valid UTF-8. Decoding is deliberately strict:
 * this codec sits under signature verification, where silently substituting U+FFFD would let
 * corrupted bytes decode to a plausible string.
 *
 * A leading BOM (U+FEFF) is preserved rather than stripped, so `toUTF(fromUTF(x)) === x` holds
 * even when `x` starts with one. Consequently {@link b64uToJSON} on a payload whose decoded
 * bytes begin with the UTF-8 BOM (`EF BB BF`) will have that BOM reach `JSON.parse`, which
 * rejects it and throws a `SyntaxError` — this codec does not strip it on the caller's behalf.
 */
export function toUTF(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

/**
 * Convert a UTF string to a base64url-encoded string.
 */
export function b64uFromUTF(value: string): string {
  return toB64U(fromUTF(value))
}

/**
 * Convert a JSON object to a base64url-encoded string.
 *
 * @param canonicalize - When `true` (the default), serializes via {@link canonicalStringify}
 * (RFC 8785 deterministic key ordering), which also throws on `NaN`, `Infinity`, circular
 * references, and `BigInt` values. When `false`, serializes via plain `JSON.stringify`, which
 * instead silently converts `NaN`/`Infinity` to `null` and throws only on circular references
 * or `BigInt`. The two modes can therefore diverge on more than key order — for example,
 * `b64uFromJSON({a: NaN})` throws while `b64uFromJSON({a: NaN}, false)` succeeds and encodes
 * `{"a":null}`.
 */
export function b64uFromJSON(value: Record<string, unknown>, canonicalize = true): string {
  return b64uFromUTF(canonicalize ? canonicalStringify(value) : JSON.stringify(value))
}

/**
 * Convert a base64url-encoded string to a UTF string.
 */
export function b64uToUTF(base64url: string): string {
  return toUTF(fromB64U(base64url))
}

/**
 * Convert a base64url-encoded string to a JSON object.
 *
 * Parsing is depth-limited (128 levels) via `@sozai/json`, checked before `JSON.parse` runs.
 */
export function b64uToJSON<T = Record<string, unknown>>(base64url: string): T {
  return parseJSON<T>(b64uToUTF(base64url))
}

/**
 * Encode a non-negative safe integer as an unsigned LEB128 varint (multiformats `unsigned-varint`).
 *
 * Throws a `RangeError` for negative, fractional or unsafe integers.
 */
export function encodeVarint(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Invalid varint value: ${value}`)
  }
  const out: Array<number> = []
  let rest = value
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80)
    rest = Math.floor(rest / 0x80)
  }
  out.push(rest)
  return Uint8Array.from(out)
}

/** Decoded varint value and the number of bytes it occupied. */
export type DecodedVarint = { value: number; length: number }

/**
 * Decode an unsigned LEB128 varint starting at `offset`.
 *
 * Non-minimal encodings (e.g. `[0x81, 0x00]` for 1) decode; callers needing a canonical form
 * re-encode and compare. Truncated input or a value beyond the safe integer range throws a
 * `RangeError`.
 */
export function decodeVarint(bytes: Uint8Array, offset = 0): DecodedVarint {
  let value = 0
  let multiplier = 1
  for (let index = offset; index < bytes.length; index++) {
    const byte = bytes[index] as number
    value += (byte & 0x7f) * multiplier
    if (!Number.isSafeInteger(value)) {
      throw new RangeError('Varint exceeds safe integer range')
    }
    if ((byte & 0x80) === 0) {
      return { value, length: index - offset + 1 }
    }
    multiplier *= 0x80
  }
  throw new RangeError('Truncated varint')
}
