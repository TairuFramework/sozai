/** Unvalidated fallback; callers must use the public decoder. */
function fromB64atob(base64: string): Uint8Array {
  // Iterator callbacks make this fallback slow on Hermes.
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

const B64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}(?:==)?|[A-Za-z0-9+/]{3}=?)?$/
// Non-zero unused bits permit multiple spellings of the same bytes.
const B64_STRICT_RE =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw](?:==)?|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=?)?$/

export type DecodeOptions = {
  /** Disabling strictness permits aliases; never use lenient strings as identities. */
  strict?: boolean
}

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

const B64U_STRICT_RE =
  /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-][AQgw](?:==)?|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048]=?)?$/

/** Unvalidated fallback; callers must use the public decoder. */
function fromB64Uatob(base64url: string): Uint8Array {
  return fromB64atob(base64url.replace(/-/g, '+').replace(/_/g, '/'))
}

/** Strict decoding still accepts padding; re-encode when one spelling per value matters. */
export function fromB64U(base64url: string, options: DecodeOptions = {}): Uint8Array {
  const pattern = options.strict === false ? B64U_RE : B64U_STRICT_RE
  if (!pattern.test(base64url)) {
    throw new Error('Invalid base64url encoding')
  }
  return typeof Uint8Array.fromBase64 === 'function'
    ? Uint8Array.fromBase64(base64url, { alphabet: 'base64url' })
    : fromB64Uatob(base64url)
}

// Bound argument count to avoid engine limits.
const ENCODE_CHUNK = 0x1000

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

export function toB64U(bytes: Uint8Array): string {
  if (typeof Uint8Array.prototype.toBase64 === 'function') {
    return bytes.toBase64({ alphabet: 'base64url', omitPadding: true })
  }
  return toB64(bytes)
    .replace(/=+$/, '')
    .replace(/[+/]/g, (m) => (m === '+' ? '-' : '_'))
}

const B32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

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

/** Lone surrogates become U+FFFD, so distinct strings can encode to identical bytes. */
export function fromUTF(value: string): Uint8Array {
  return encoder.encode(value)
}

/** Reject invalid UTF-8 to prevent silent substitution under signature verification. */
export function toUTF(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

export function b64uFromUTF(value: string): string {
  return toB64U(fromUTF(value))
}

export function b64uToUTF(base64url: string): string {
  return toUTF(fromB64U(base64url))
}
