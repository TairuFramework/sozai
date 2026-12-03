//! Bounded parsing and canonical JSON from `@sozai/json`.

#![forbid(unsafe_code)]

pub mod canonical;
pub mod json;

/// Rust byte ordering differs from JavaScript UTF-16 ordering above U+FFFF.
pub fn compare_utf16(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}
