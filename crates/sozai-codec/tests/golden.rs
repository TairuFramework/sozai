use std::collections::{HashMap, HashSet};

use serde_json::Value;
use sozai_codec::{base32, base64, base64url};

const CODECS: &str = include_str!("../../../packages/codec/test/golden/codecs.json");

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
fn golden_codecs() {
    check(CODECS, 5, |case| {
        let input = input_value(case);
        if let Some(hex) = input["hex"].as_str() {
            let bytes = hex::decode(hex).map_err(|e| e.to_string())?;
            let b64 = expected_str(case, "b64")?;
            let b64u = expected_str(case, "b64u")?;
            let b32 = expected_str(case, "b32")?;
            same(base64::encode(&bytes).as_str(), b64, "base64::encode")?;
            same(
                base64url::encode(&bytes).as_str(),
                b64u,
                "base64url::encode",
            )?;
            same(base32::encode(&bytes).as_str(), b32, "base32::encode")?;
            let decoded = |result: Result<Vec<u8>, _>| result.map(hex::encode);
            same(
                decoded(base64::decode(b64)),
                Ok(expected_str(case, "fromB64")?.to_owned()),
                "base64::decode",
            )?;
            same(
                decoded(base64url::decode(b64u)),
                Ok(expected_str(case, "fromB64U")?.to_owned()),
                "base64url::decode",
            )?;
            same(
                decoded(base32::decode(b32)),
                Ok(expected_str(case, "fromB32")?.to_owned()),
                "base32::decode",
            )?;
            return Ok(());
        }
        Err("input.hex is not a string".into())
    });
}
