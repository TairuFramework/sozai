#![forbid(unsafe_code)]

pub mod base32;
pub mod base64;
pub mod base64url;
pub mod bytes;
pub mod canonical;
pub mod hlc;
pub mod json;
pub mod patch;
pub mod varint;

mod base64_core;

/// Rust byte ordering differs from JavaScript UTF-16 ordering above U+FFFF.
pub fn compare_utf16(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}
