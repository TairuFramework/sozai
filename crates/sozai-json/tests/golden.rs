use std::collections::{HashMap, HashSet};

use serde_json::value::RawValue;
use serde_json::{Number, Value, json};
use sozai_json::canonical;

const CANONICAL_JSON: &str = include_str!("../../../packages/json/test/golden/canonical-json.json");

/// Keep input as raw JSON: lone surrogate escapes cannot inhabit Rust strings.
struct Case {
    name: String,
    input: Box<RawValue>,
    expected: Value,
}

type Fields = HashMap<String, Box<RawValue>>;

fn load(text: &str) -> Vec<Case> {
    let file: Fields = serde_json::from_str(text).expect("golden file is JSON");
    let version: u64 = serde_json::from_str(file["version"].get()).expect("version");
    assert_eq!(version, 1, "golden format version");
    let cases: Vec<Fields> = serde_json::from_str(file["cases"].get()).expect("cases");
    let loaded: Vec<Case> = cases
        .into_iter()
        .map(|mut fields| Case {
            name: serde_json::from_str(fields["name"].get()).expect("name"),
            expected: serde_json::from_str(fields["expected"].get()).expect("expected"),
            input: fields.remove("input").expect("input"),
        })
        .collect();
    let names: HashSet<&str> = loaded.iter().map(|case| case.name.as_str()).collect();
    assert_eq!(names.len(), loaded.len(), "duplicate case names");
    loaded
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

fn canonical_outcome(result: Result<String, canonical::CanonicalError>) -> Value {
    match result {
        Ok(text) => Value::String(text),
        Err(canonical::CanonicalError::InvalidJSON(message)) => json!({ "parse": message }),
        Err(_) => json!({ "error": "TypeError" }),
    }
}

#[test]
fn golden_canonical_json() {
    check(CANONICAL_JSON, 40, |case| {
        let input: Fields = serde_json::from_str(case.input.get()).map_err(|e| e.to_string())?;
        if let Some(hex) = input.get("float64") {
            let hex: String = serde_json::from_str(hex.get()).map_err(|e| e.to_string())?;
            let bits = u64::from_str_radix(&hex, 16).map_err(|e| e.to_string())?;
            let number = f64::from_bits(bits);
            let formatted = canonical_outcome(canonical::format_number(number));
            same(&formatted, &case.expected, "format_number")?;
            if let Some(finite) = Number::from_f64(number) {
                let stringified = canonical_outcome(canonical::stringify(&Value::Number(finite)));
                same(&stringified, &case.expected, "stringify")?;
            }
            return Ok(());
        }
        let raw = input.get("value").ok_or("input has no value")?.get();
        let from_text = canonical_outcome(canonical::stringify_text(raw));
        same(&from_text, &case.expected, "stringify_text")?;
        if case.expected.is_string() {
            let value: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
            same(
                &canonical_outcome(canonical::stringify(&value)),
                &case.expected,
                "stringify",
            )?;
        }
        Ok(())
    });
}
