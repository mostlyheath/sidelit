//! Tests only: holds the command's output to what COMPATIBILITY.md gives. The page shows each `--json` shape as a
//! real example after `<!-- json: NAME -->`, and each command's exit codes as a table after `<!-- exit: NAME -->`.
//! Shared by the app's tests and the Sidelit host's, through `#[path]`.
#![allow(dead_code)]
use serde_json::Value;
use std::collections::BTreeSet;

pub const PAGE: &str = include_str!("../../COMPATIBILITY.md");

fn after<'a>(marker: &str) -> &'a str {
    let start = PAGE
        .find(marker)
        .unwrap_or_else(|| panic!("COMPATIBILITY.md has no {marker}"));
    &PAGE[start + marker.len()..]
}

/// The JSON example the page gives under `name`. An example may be one value, or several in a row, each in its own
/// fenced block before the next heading or marker.
pub fn json(name: &str) -> Vec<Value> {
    let rest = after(&format!("<!-- json: {name} -->"));
    let end = rest
        .find("<!--")
        .into_iter()
        .chain(rest.find("\n#"))
        .min()
        .unwrap_or(rest.len());
    let mut section = &rest[..end];
    let mut found = vec![];
    while let Some(open) = section.find("```json\n") {
        let body = &section[open + 8..];
        let close = body.find("\n```").expect("an unclosed block");
        found.push(
            serde_json::from_str(&body[..close])
                .unwrap_or_else(|e| panic!("the example for {name} is not JSON: {e}")),
        );
        section = &body[close + 4..];
    }
    assert!(!found.is_empty(), "no JSON example for {name}");
    found
}

/// The exit codes the page's table under `name` lists.
pub fn exit_codes(name: &str) -> BTreeSet<i32> {
    let rest = after(&format!("<!-- exit: {name} -->"));
    let codes: BTreeSet<i32> = rest
        .trim_start()
        .lines()
        .take_while(|line| line.starts_with('|'))
        .filter_map(|line| {
            line.trim_matches('|')
                .split('|')
                .next()?
                .trim()
                .parse()
                .ok()
        })
        .collect();
    assert!(!codes.is_empty(), "no exit codes for {name}");
    codes
}

fn kind(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

/// Where real output differs in shape from the examples: a field one has and the others never do, or a value of
/// another kind. The examples together must hold every field the outputs together hold, and no other.
pub fn differences(examples: &[Value], outputs: &[Value]) -> Vec<String> {
    let mut found = vec![];
    walk(
        "$",
        &examples.iter().collect::<Vec<_>>(),
        &outputs.iter().collect::<Vec<_>>(),
        &mut found,
    );
    found
}

type Map = serde_json::Map<String, Value>;
fn objects<'a>(values: &[&'a Value]) -> Vec<&'a Map> {
    values.iter().filter_map(|v| v.as_object()).collect()
}
fn pick<'a>(maps: &[&'a Map], key: &str) -> Vec<&'a Value> {
    maps.iter().filter_map(|m| m.get(key)).collect()
}
fn items<'a>(values: &[&'a Value]) -> Vec<&'a Value> {
    values
        .iter()
        .filter_map(|v| v.as_array())
        .flatten()
        .collect()
}

fn walk(at: &str, examples: &[&Value], outputs: &[&Value], found: &mut Vec<String>) {
    let kinds = |values: &[&Value]| -> BTreeSet<&'static str> {
        values
            .iter()
            .filter(|v| !v.is_null())
            .map(|v| kind(v))
            .collect()
    };
    let (documented, real) = (kinds(examples), kinds(outputs));
    if !real.is_subset(&documented) {
        found.push(format!(
            "{at}: documented as {documented:?}, output as {real:?}"
        ));
        return;
    }
    if !documented.is_empty() && real.is_empty() && !outputs.is_empty() {
        found.push(format!("{at}: documented as {documented:?}, always null"));
    }
    let (doc_objects, real_objects) = (objects(examples), objects(outputs));
    if !doc_objects.is_empty() && !real_objects.is_empty() {
        let keys = |maps: &[&Map]| -> BTreeSet<String> {
            maps.iter().flat_map(|m| m.keys().cloned()).collect()
        };
        let (doc_keys, real_keys) = (keys(&doc_objects), keys(&real_objects));
        for key in doc_keys.difference(&real_keys) {
            found.push(format!("{at}.{key}: documented, never output"));
        }
        for key in real_keys.difference(&doc_keys) {
            found.push(format!("{at}.{key}: output, not documented"));
        }
        for key in doc_keys.intersection(&real_keys) {
            walk(
                &format!("{at}.{key}"),
                &pick(&doc_objects, key),
                &pick(&real_objects, key),
                found,
            );
        }
    }
    let (doc_items, real_items) = (items(examples), items(outputs));
    if !doc_items.is_empty() && !real_items.is_empty() {
        walk(&format!("{at}[]"), &doc_items, &real_items, found);
    }
}

/// Fails, naming each difference, when the outputs do not have the examples' shape.
pub fn assert_shape(name: &str, outputs: &[Value]) {
    let found = differences(&json(name), outputs);
    assert!(
        found.is_empty(),
        "COMPATIBILITY.md's {name} differs from the output:\n{}\noutput:\n{}",
        found.join("\n"),
        outputs
            .iter()
            .map(|o| serde_json::to_string_pretty(o).unwrap())
            .collect::<Vec<_>>()
            .join("\n")
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_field_added_removed_or_changed_is_a_difference() {
        let example = [json!({"a": 1, "b": [{"c": "x"}], "d": null})];
        assert!(differences(&example, &[json!({"a": 2, "b": [], "d": null})]).is_empty());
        assert!(differences(&example, &[json!({"a": 2, "b": [{"c": "y"}], "d": null})]).is_empty());
        assert_eq!(
            differences(&example, &[json!({"a": 2, "b": [], "d": null, "e": 1})]).len(),
            1
        );
        assert_eq!(
            differences(&example, &[json!({"b": [], "d": null})]).len(),
            1
        );
        assert_eq!(
            differences(&example, &[json!({"a": "2", "b": [], "d": null})]).len(),
            1
        );
        assert_eq!(
            differences(&example, &[json!({"a": 2, "b": [{"c": 1}], "d": null})]).len(),
            1
        );
        // A field documented as null may be a value only where the page shows one.
        assert_eq!(
            differences(&example, &[json!({"a": 2, "b": [], "d": "now"})]).len(),
            1
        );
    }
}
