use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};
use sozai_hlc::{self as hlc, HLC, Timestamp};
use std::cmp::Ordering;

const HLC: &str = include_str!("../../../packages/hlc/test/golden/hlc.json");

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

fn timestamp(value: &Value) -> Result<Timestamp, String> {
    Ok(Timestamp {
        wall_time: value["wallTime"].as_i64().ok_or("wallTime")?,
        counter: value["counter"]
            .as_u64()
            .and_then(|c| u32::try_from(c).ok())
            .ok_or("counter")?,
        node_id: value["nodeID"].as_str().ok_or("nodeID")?.to_owned(),
    })
}

fn timestamp_json(ts: &Timestamp) -> Value {
    json!({ "wallTime": ts.wall_time, "counter": ts.counter, "nodeID": ts.node_id })
}

fn sign(ordering: Ordering) -> i64 {
    match ordering {
        Ordering::Less => -1,
        Ordering::Equal => 0,
        Ordering::Greater => 1,
    }
}

fn format_and_parse(ts: &Timestamp, expected: &Value) -> Result<String, String> {
    let encoded = hlc::format(ts).map_err(|e| format!("format: {e:?}"))?;
    same(
        Some(encoded.as_str()),
        expected["encoded"].as_str(),
        "format",
    )?;
    if !expected["parsed"].is_null() {
        let parsed = hlc::parse(&encoded).map_err(|e| format!("parse: {e:?}"))?;
        same(&timestamp_json(&parsed), &expected["parsed"], "parse")?;
    }
    Ok(encoded)
}

#[test]
fn golden_hlc() {
    check(HLC, 40, |case| {
        let input = input_value(case);
        let expected = &case.expected;
        if case.name.starts_with("timestamp-") {
            format_and_parse(&timestamp(&input)?, expected)?;
        } else if case.name.starts_with("compare-") {
            let a = timestamp(&input["a"])?;
            let b = timestamp(&input["b"])?;
            let numeric = sign(hlc::compare(&a, &b));
            same(Some(numeric), expected["numeric"].as_i64(), "compare")?;
            let encoded_a = hlc::format(&a).map_err(|e| format!("{e:?}"))?;
            let encoded_b = hlc::format(&b).map_err(|e| format!("{e:?}"))?;
            let lexical = sign(encoded_a.encode_utf16().cmp(encoded_b.encode_utf16()));
            same(Some(lexical), expected["lexical"].as_i64(), "lexical")?;
        } else if case.name.starts_with("parse-") {
            let encoded = input["encoded"].as_str().ok_or("encoded")?;
            let parsed = hlc::parse(encoded)
                .map(|ts| timestamp_json(&ts))
                .unwrap_or(Value::Null);
            same(&parsed, &expected["parsed"], "parse")?;
        } else if case.name == "counter-ceiling" {
            let physical = input["physicalTime"].as_i64().ok_or("physicalTime")?;
            let node_id = input["nodeID"].as_str().ok_or("nodeID")?;
            let mut clock = HLC::new(node_id);
            let result = clock.receive(&timestamp(&input["remote"])?, physical);
            same(&timestamp_json(&result), &expected["timestamp"], "receive")?;
            format_and_parse(&result, expected)?;
        } else if case.name == "after-ceiling" {
            let physical = input["physicalTime"].as_i64().ok_or("physicalTime")?;
            let mut clock = HLC::resume(timestamp(&input["previous"])?);
            let next = clock.now(physical);
            same(&timestamp_json(&next), &expected["timestamp"], "now")?;
            format_and_parse(&next, expected)?;
        } else {
            return Err("unknown case kind".into());
        }
        Ok(())
    });
}
