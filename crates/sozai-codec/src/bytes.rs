//! Byte helpers matching `@sozai/bytes`.

/// Compare byte slices for equality.
pub fn equal_bytes(a: &[u8], b: &[u8]) -> bool {
    a == b
}

/// Concatenate byte slices into an owned copy.
pub fn concat_bytes(parts: &[&[u8]]) -> Vec<u8> {
    parts.concat()
}

/// Best-effort constant-time equality for equal-length slices.
///
/// Length mismatches return immediately. Compiler optimisations may affect timing.
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comparisons_match() {
        for compare in [equal_bytes, constant_time_eq] {
            assert!(compare(&[1, 2, 3], &[1, 2, 3]));
            for index in 0..3 {
                let mut other = [1, 2, 3];
                other[index] = 0;
                assert!(!compare(&[1, 2, 3], &other));
            }
            assert!(!compare(&[1], &[1, 0]));
            assert!(!compare(&[1], &[]));
            assert!(!compare(&[], &[1]));
            assert!(compare(&[], &[]));
        }
    }

    #[test]
    fn concat_zero_parts() {
        assert_eq!(concat_bytes(&[]), Vec::<u8>::new());
    }

    #[test]
    fn concat_one_part_copies() {
        let part = [1, 2];
        let mut result = concat_bytes(&[&part]);
        assert_eq!(result, part);
        assert_ne!(result.as_ptr(), part.as_ptr());
        result[0] = 9;
        assert_eq!(part[0], 1);
    }

    #[test]
    fn concat_slices_and_empty_parts_do_not_alias() {
        let mut first = [9, 1, 2, 9];
        let mut second = [3, 4];
        let result = concat_bytes(&[&first[1..3], &[], &second]);
        assert_eq!(result, [1, 2, 3, 4]);
        assert_ne!(result.as_ptr(), first[1..3].as_ptr());
        assert_ne!(result.as_ptr(), second.as_ptr());
        first[1] = 8;
        second[0] = 8;
        assert_eq!(result, [1, 2, 3, 4]);
        assert_eq!(first[1], 8);
        assert_eq!(second[0], 8);
    }
}
