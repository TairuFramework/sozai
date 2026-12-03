use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};
use sozai_bytes::{bytes, varint};

const VARINTS: &str = include_str!("../../../packages/bytes/test/golden/varints.json");
const BYTES: &str = include_str!("../../../packages/bytes/test/golden/bytes.json");

struct Case {
    name: String,
    input: Value,
    expected: Value,
}

type Fields = HashMap<String, Value>;

fn load(text: &str) -> Vec<Case> {
    let mut file: Fields = serde_json::from_str(text).expect("golden file is JSON");
    assert_eq!(file["version"], 1, "golden format version");
    let cases = file.remove("cases").expect("cases");
    let loaded: Vec<Case> = cases
        .as_array()
        .expect("cases array")
        .iter()
        .map(|fields| Case {
            name: fields["name"].as_str().expect("name").to_owned(),
            expected: fields["expected"].clone(),
            input: fields["input"].clone(),
        })
        .collect();
    let names: HashSet<&str> = loaded.iter().map(|case| case.name.as_str()).collect();
    assert_eq!(names.len(), loaded.len(), "duplicate case names");
    loaded
}

fn input_value(case: &Case) -> Value {
    case.input.clone()
}

fn check(text: &str, count: usize, run: impl Fn(&Case) -> Result<(), String>) {
    let cases = load(text);
    assert_eq!(cases.len(), count, "case count");
    let failures: Vec<String> = cases
        .iter()
        .filter_map(|case| run(case).err().map(|why| format!("{}: {why}", case.name)))
        .collect();
    assert!(
        failures.is_empty(),
        "failing cases:\n{}",
        failures.join("\n")
    );
}

fn same<T: PartialEq + std::fmt::Debug>(actual: T, expected: T, what: &str) -> Result<(), String> {
    if actual == expected {
        Ok(())
    } else {
        Err(format!("{what}: got {actual:?}, expected {expected:?}"))
    }
}

fn expected_str<'a>(case: &'a Case, key: &str) -> Result<&'a str, String> {
    case.expected[key]
        .as_str()
        .ok_or_else(|| format!("expected.{key} is not a string"))
}

#[test]
fn golden_varints() {
    check(VARINTS, 6, |case| {
        let input = input_value(case);
        let value = input["value"]
            .as_u64()
            .ok_or("input.value is not an integer")?;
        let encoded = varint::encode(value).map_err(|e| format!("encode: {e:?}"))?;
        same(
            hex::encode(&encoded).as_str(),
            expected_str(case, "hex")?,
            "varint::encode",
        )?;
        let decoded = varint::decode(&encoded, 0).map_err(|e| format!("decode: {e:?}"))?;
        let decoded = json!({ "value": decoded.value, "length": decoded.length });
        same(&decoded, &case.expected["decoded"], "varint::decode")
    });
}

#[test]
fn golden_bytes() {
    check(BYTES, 15, |case| {
        let input = input_value(case);
        if case.name.starts_with("compare-") {
            let a =
                hex::decode(input["a"].as_str().ok_or("input.a")?).map_err(|e| e.to_string())?;
            let b =
                hex::decode(input["b"].as_str().ok_or("input.b")?).map_err(|e| e.to_string())?;
            let actual = json!({
                "equalBytes": bytes::equal_bytes(&a, &b),
                "constantTimeEqual": bytes::constant_time_eq(&a, &b),
            });
            same(&actual, &case.expected, "compare")
        } else if case.name.starts_with("concat-") {
            let parts = input["parts"]
                .as_array()
                .ok_or("input.parts")?
                .iter()
                .map(|part| {
                    hex::decode(part.as_str().ok_or("part is not a string")?)
                        .map_err(|e| e.to_string())
                })
                .collect::<Result<Vec<_>, String>>()?;
            let slices: Vec<&[u8]> = parts.iter().map(Vec::as_slice).collect();
            let actual = json!({ "hex": hex::encode(bytes::concat_bytes(&slices)) });
            same(&actual, &case.expected, "concat")
        } else {
            Err("unknown case kind".into())
        }
    });
}
