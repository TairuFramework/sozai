//! Unsigned LEB128 varints (multiformats `unsigned-varint`), as `encodeVarint` and
//! `decodeVarint` in `@sozai/bytes`, limited to JavaScript safe integers.

use std::fmt;

pub const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VarintError {
    InvalidValue(u64),
    Overflow,
    Truncated,
}

impl fmt::Display for VarintError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidValue(value) => write!(f, "Invalid varint value: {value}"),
            Self::Overflow => f.write_str("Varint exceeds safe integer range"),
            Self::Truncated => f.write_str("Truncated varint"),
        }
    }
}

impl std::error::Error for VarintError {}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DecodedVarint {
    pub value: u64,
    pub length: usize,
}

pub fn encode(value: u64) -> Result<Vec<u8>, VarintError> {
    if value > MAX_SAFE_INTEGER {
        return Err(VarintError::InvalidValue(value));
    }
    let mut out = Vec::with_capacity(8);
    let mut rest = value;
    while rest >= 0x80 {
        out.push((rest & 0x7f) as u8 | 0x80);
        rest >>= 7;
    }
    out.push(rest as u8);
    Ok(out)
}

/// Non-minimal encodings decode; re-encode and compare when canonical input is required.
pub fn decode(bytes: &[u8], offset: usize) -> Result<DecodedVarint, VarintError> {
    let mut value: u64 = 0;
    for (shift_index, index) in (offset..bytes.len()).enumerate() {
        let byte = bytes[index];
        // TS doubles overflow at 128^147, including zero-payload continuations.
        if shift_index >= 147 {
            return Err(VarintError::Overflow);
        }
        let payload = u64::from(byte & 0x7f);
        if payload != 0 {
            let shift = 7 * shift_index as u32;
            if shift >= 53 {
                return Err(VarintError::Overflow);
            }
            value = value
                .checked_add(payload << shift)
                .filter(|&sum| sum <= MAX_SAFE_INTEGER)
                .ok_or(VarintError::Overflow)?;
        }
        if byte & 0x80 == 0 {
            return Ok(DecodedVarint {
                value,
                length: shift_index + 1,
            });
        }
    }
    Err(VarintError::Truncated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edges() {
        assert_eq!(
            encode(MAX_SAFE_INTEGER + 1),
            Err(VarintError::InvalidValue(1 << 53))
        );
        assert_eq!(
            decode(&[0x81, 0x00], 0),
            Ok(DecodedVarint {
                value: 1,
                length: 2
            })
        );
        assert_eq!(decode(&[0x80], 0), Err(VarintError::Truncated));
        assert_eq!(decode(&[0x01], 1), Err(VarintError::Truncated));
        assert_eq!(
            decode(&[0xff, 0x01], 1),
            Ok(DecodedVarint {
                value: 1,
                length: 1
            })
        );
        let over = [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x10];
        assert_eq!(decode(&over, 0), Err(VarintError::Overflow));
        let mut padded = vec![0x80; 146];
        padded.push(0x00);
        assert_eq!(
            decode(&padded, 0),
            Ok(DecodedVarint {
                value: 0,
                length: 147
            })
        );
        let mut too_long = vec![0x80; 147];
        too_long.push(0x00);
        assert_eq!(decode(&too_long, 0), Err(VarintError::Overflow));
    }
}
