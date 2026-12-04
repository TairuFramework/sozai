
#![forbid(unsafe_code)]

pub mod canonical;
pub mod json;

pub fn compare_utf16(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}
