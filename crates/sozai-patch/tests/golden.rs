use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};
use sozai_patch as patch;

const PATCH: &str = include_str!("../../../packages/patch/test/golden/patch.json");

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

#[test]
fn golden_patch() {
    check(PATCH, 64, |case| {
        let input = input_value(case);
        let document = &input["document"];

        let strict = input["strict"].as_bool().unwrap_or(true);
        let operations = input["patches"]
            .as_array()
            .ok_or("patches is not an array")?
            .iter()
            .map(patch::Operation::from_value)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("operation: {e}"))?;
        let outcome = match patch::apply_with(document, &operations, strict) {
            Ok(result) => json!({ "document": result }),

            Err(error) if error.kind == patch::PatchErrorCode::InvalidTarget => {
                json!({ "error": "TypeError", "document": document })
            }
            Err(error) => {
                json!({ "error": "PatchError", "code": error.code(), "document": document })
            }
        };
        same(&outcome, &case.expected, "apply")
    });
}
