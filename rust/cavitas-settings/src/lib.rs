//! The cavitas settings component, read from Rust (`spec/settings/component.md`).
//!
//! Every setting is declared once, in `web/src/settings/`. The `web/` build writes the declaration out as
//! `cavitas/studio/assets/settings.schema.json`: each key's type, default, scope (`figure`, `opening`, `live`),
//! place (`scene`, `workspace`, `machine`) and Python keyword. This crate reads that file, compiled in, so Rust
//! keeps no list of its own. It answers which keys exist and which travel across the link, checks a partial record
//! from any door (all of it or none, each bad key named), and orders stamped records newest first with the same
//! hybrid logical clock as `web/src/settings/clock.ts`.
//!
//! Keys come back sorted by name, not in declaration order.

use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::fmt;
use std::sync::OnceLock;

use regex::Regex;
use serde_json::{Map, Value};

/// The built declaration, as the `web/` build wrote it.
pub const BUILT_SCHEMA: &str = include_str!("../../../cavitas/studio/assets/settings.schema.json");

/// What a device remembers of a setting, and whether it reaches the device's other open viewers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Figure,
    Opening,
    Live,
}

/// Where a setting lives once machines are linked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// Synced with the pane it draws.
    Scene,
    /// Synced with the Workspace.
    Workspace,
    /// Kept by the machine it is on; never sent.
    Machine,
}

impl Place {
    /// Whether a setting in this place crosses the link.
    pub fn travels(self) -> bool {
        matches!(self, Place::Scene | Place::Workspace)
    }
}

/// Where a partial record came from. The link and a remembered record carry what another build wrote, so a key
/// unknown here is kept apart from them; from the others it is refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Door {
    Panel,
    Python,
    Agent,
    Remembered,
    Link,
}

impl Door {
    fn keeps_unknown(self) -> bool {
        matches!(self, Door::Link | Door::Remembered)
    }
}

/// One key refused, and why.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub key: String,
    pub reason: String,
}

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.key.is_empty() {
            f.write_str(&self.reason)
        } else {
            write!(f, "{}: {}", self.key, self.reason)
        }
    }
}

/// A record every value of which fits: the known values as given, and the unknown keys kept apart.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Checked {
    pub values: Map<String, Value>,
    pub unknown: Map<String, Value>,
}

struct Setting {
    rule: Value,
    scope: Scope,
    place: Place,
    python: String,
}

/// Every setting the build declared.
pub struct Declaration {
    settings: BTreeMap<String, Setting>,
    patterns: BTreeMap<String, Regex>,
}

impl Declaration {
    /// The declaration compiled into this crate.
    pub fn builtin() -> &'static Declaration {
        static BUILT: OnceLock<Declaration> = OnceLock::new();
        BUILT.get_or_init(|| Declaration::from_json(BUILT_SCHEMA).expect("the built settings.schema.json reads"))
    }

    /// A declaration from the text of a `settings.schema.json`. Refused when a key lacks its scope, place or Python
    /// keyword, or a pattern does not compile.
    pub fn from_json(text: &str) -> Result<Declaration, String> {
        let root: Value = serde_json::from_str(text).map_err(|error| format!("settings schema: {error}"))?;
        let properties = root
            .get("properties")
            .and_then(Value::as_object)
            .ok_or("settings schema: no properties")?;
        let mut settings = BTreeMap::new();
        let mut patterns = BTreeMap::new();
        for (key, rule) in properties {
            let scope = match rule.get("scope").and_then(Value::as_str) {
                Some("figure") => Scope::Figure,
                Some("opening") => Scope::Opening,
                Some("live") => Scope::Live,
                other => return Err(format!("{key} declares no scope (found {other:?})")),
            };
            let place = match rule.get("place").and_then(Value::as_str) {
                Some("scene") => Place::Scene,
                Some("workspace") => Place::Workspace,
                Some("machine") => Place::Machine,
                other => return Err(format!("{key} declares no place (found {other:?})")),
            };
            let python = rule
                .get("python")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("{key} has no Python keyword"))?
                .to_owned();
            collect_patterns(rule, &mut patterns)?;
            settings.insert(key.clone(), Setting { rule: rule.clone(), scope, place, python });
        }
        Ok(Declaration { settings, patterns })
    }

    /// Every setting, sorted by name.
    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.settings.keys().map(String::as_str)
    }

    pub fn is_setting(&self, key: &str) -> bool {
        self.settings.contains_key(key)
    }

    pub fn scope(&self, key: &str) -> Option<Scope> {
        self.settings.get(key).map(|setting| setting.scope)
    }

    pub fn place(&self, key: &str) -> Option<Place> {
        self.settings.get(key).map(|setting| setting.place)
    }

    /// Whether a change to this key crosses the link. A key this build does not know is not answered here: false.
    pub fn travels(&self, key: &str) -> bool {
        self.place(key).is_some_and(Place::travels)
    }

    /// Every key that crosses the link, sorted by name.
    pub fn travelling_keys(&self) -> Vec<&str> {
        self.keys().filter(|key| self.travels(key)).collect()
    }

    pub fn python_name(&self, key: &str) -> Option<&str> {
        self.settings.get(key).map(|setting| setting.python.as_str())
    }

    /// The value the setting opens on.
    pub fn default_value(&self, key: &str) -> Option<&Value> {
        self.settings.get(key).and_then(|setting| setting.rule.get("default"))
    }

    /// One value against its key's declaration.
    pub fn check_value(&self, key: &str, value: &Value) -> Result<(), Refusal> {
        let refuse = |reason: String| Refusal { key: key.to_owned(), reason };
        let setting = self.settings.get(key).ok_or_else(|| refuse("not a setting".into()))?;
        match self.why_not(value, &setting.rule, "") {
            None => Ok(()),
            Some(reason) => Err(refuse(reason)),
        }
    }

    /// A partial record from any door: all of it, or none of it with every bad key named.
    pub fn check(&self, record: &Value, door: Door) -> Result<Checked, Vec<Refusal>> {
        let Some(record) = record.as_object() else {
            return Err(vec![Refusal { key: String::new(), reason: "settings must be given as an object of key and value".into() }]);
        };
        let mut checked = Checked::default();
        let mut refused = Vec::new();
        for (key, value) in record {
            if !self.is_setting(key) {
                if door.keeps_unknown() {
                    checked.unknown.insert(key.clone(), value.clone());
                } else {
                    refused.push(Refusal { key: key.clone(), reason: "not a setting".into() });
                }
                continue;
            }
            match self.check_value(key, value) {
                Ok(()) => {
                    checked.values.insert(key.clone(), value.clone());
                }
                Err(refusal) => refused.push(refusal),
            }
        }
        if refused.is_empty() {
            Ok(checked)
        } else {
            Err(refused)
        }
    }

    /// Why `value` does not fit one rule (the subset of JSON Schema the declaration writes), or `None`.
    fn why_not(&self, value: &Value, rule: &Value, at: &str) -> Option<String> {
        let place = |text: String| if at.is_empty() { text } else { format!("{at}: {text}") };
        if let Some(options) = rule.get("anyOf").and_then(Value::as_array) {
            let mut reasons = Vec::new();
            for option in options {
                match self.why_not(value, option, at) {
                    None => return None,
                    Some(reason) if !reasons.contains(&reason) => reasons.push(reason),
                    Some(_) => {}
                }
            }
            return Some(reasons.join(" or "));
        }
        // `type` is one name, or a list of them for a nullable scalar (`["boolean", "null"]`).
        let kinds: Vec<&str> = match rule.get("type") {
            Some(Value::String(kind)) => vec![kind.as_str()],
            Some(Value::Array(kinds)) => kinds.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        };
        if !kinds.is_empty() && !kinds.iter().any(|kind| fits(kind, value)) {
            return Some(place(format!("expected {}, not {value}", kinds.join(" or "))));
        }
        if let Some(choices) = rule.get("enum").and_then(Value::as_array) {
            if !choices.contains(value) {
                let named: Vec<String> = choices.iter().map(Value::to_string).collect();
                return Some(place(format!("expected one of {}, not {value}", named.join(", "))));
            }
        }
        if let Some(number) = value.as_f64() {
            if let Some(low) = rule.get("minimum").and_then(Value::as_f64) {
                if number < low {
                    return Some(place(format!("must be at least {low}, not {value}")));
                }
            }
            if let Some(high) = rule.get("maximum").and_then(Value::as_f64) {
                if number > high {
                    return Some(place(format!("must be at most {high}, not {value}")));
                }
            }
            if let Some(low) = rule.get("exclusiveMinimum").and_then(Value::as_f64) {
                if number <= low {
                    return Some(place(format!("must be more than {low}, not {value}")));
                }
            }
        }
        if let (Some(text), Some(pattern)) = (value.as_str(), rule.get("pattern").and_then(Value::as_str)) {
            if !self.patterns.get(pattern).is_some_and(|compiled| compiled.is_match(text)) {
                return Some(place(format!("must match {pattern}, not {value}")));
            }
        }
        if let Some(items) = value.as_array() {
            if let Some(least) = rule.get("minItems").and_then(Value::as_u64) {
                if (items.len() as u64) < least {
                    return Some(place(format!("needs at least {least} items, not {}", items.len())));
                }
            }
            if let Some(most) = rule.get("maxItems").and_then(Value::as_u64) {
                if items.len() as u64 > most {
                    return Some(place(format!("takes at most {most} items, not {}", items.len())));
                }
            }
            let prefix = rule.get("prefixItems").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
            for (index, entry) in items.iter().enumerate() {
                let item = prefix.get(index).or_else(|| rule.get("items"));
                match item {
                    Some(Value::Bool(false)) => return Some(place(format!("takes {} items, not {}", prefix.len(), items.len()))),
                    Some(item @ Value::Object(_)) => {
                        let inner = if at.is_empty() { index.to_string() } else { format!("{at}.{index}") };
                        if let Some(reason) = self.why_not(entry, item, &inner) {
                            return Some(reason);
                        }
                    }
                    _ => {}
                }
            }
        }
        if let Some(object) = value.as_object() {
            let empty = Map::new();
            let properties = rule.get("properties").and_then(Value::as_object).unwrap_or(&empty);
            for name in rule.get("required").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
                if !object.contains_key(name) {
                    return Some(place(format!("{name} is required")));
                }
            }
            let closed = rule.get("additionalProperties") == Some(&Value::Bool(false));
            for (name, entry) in object {
                match properties.get(name) {
                    Some(field) => {
                        let inner = if at.is_empty() { name.clone() } else { format!("{at}.{name}") };
                        if let Some(reason) = self.why_not(entry, field, &inner) {
                            return Some(reason);
                        }
                    }
                    None if closed => return Some(place(format!("{name} is not a field here"))),
                    None => {}
                }
            }
        }
        None
    }
}

fn fits(kind: &str, value: &Value) -> bool {
    match kind {
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "null" => value.is_null(),
        "number" => value.as_f64().is_some_and(f64::is_finite),
        "integer" => value.is_i64() || value.is_u64() || value.as_f64().is_some_and(|n| n.is_finite() && n.fract() == 0.0),
        "object" => value.is_object(),
        "array" => value.is_array(),
        _ => true,
    }
}

fn collect_patterns(rule: &Value, into: &mut BTreeMap<String, Regex>) -> Result<(), String> {
    match rule {
        Value::Object(map) => {
            for (name, entry) in map {
                if name == "default" {
                    continue;
                }
                if name == "pattern" {
                    if let Some(pattern) = entry.as_str() {
                        if !into.contains_key(pattern) {
                            let compiled = Regex::new(pattern).map_err(|error| format!("pattern {pattern}: {error}"))?;
                            into.insert(pattern.to_owned(), compiled);
                        }
                    }
                    continue;
                }
                collect_patterns(entry, into)?;
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_patterns(item, into)?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// When a change was made, and by which peer: `clock.ts`'s `Stamp`, ordered the same way.
#[derive(Clone, Debug, PartialEq)]
pub struct Stamp {
    pub t: f64,
    pub c: u64,
    pub peer: String,
}

impl Stamp {
    /// A stamp read off its JSON `{t, c, peer}`.
    pub fn from_json(value: &Value) -> Option<Stamp> {
        Some(Stamp {
            t: value.get("t")?.as_f64().filter(|t| t.is_finite())?,
            c: value.get("c")?.as_u64()?,
            peer: value.get("peer")?.as_str()?.to_owned(),
        })
    }

    pub fn to_json(&self) -> Value {
        serde_json::json!({ "t": self.t, "c": self.c, "peer": self.peer })
    }

    /// Older first: the time, then the counter, then the peer.
    pub fn compare(&self, other: &Stamp) -> Ordering {
        self.t
            .total_cmp(&other.t)
            .then(self.c.cmp(&other.c))
            .then_with(|| self.peer.cmp(&other.peer))
    }
}

/// Of two stamped records `{value, at, by, side, who}` for one setting, the one to keep: the newer, or `mine` when
/// `theirs` carries no readable stamp.
pub fn newest<'a>(mine: Option<&'a Value>, theirs: &'a Value) -> &'a Value {
    let Some(theirs_at) = theirs.get("at").and_then(Stamp::from_json) else {
        return mine.unwrap_or(theirs);
    };
    match mine.and_then(|record| record.get("at")).and_then(Stamp::from_json) {
        Some(mine_at) if theirs_at.compare(&mine_at) != Ordering::Greater => mine.unwrap(),
        _ => theirs,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn declaration() -> &'static Declaration {
        Declaration::builtin()
    }

    #[test]
    fn every_key_answers_scope_place_and_python_name() {
        let declaration = declaration();
        assert!(declaration.keys().count() > 40);
        for key in declaration.keys() {
            assert!(declaration.scope(key).is_some() && declaration.place(key).is_some(), "{key}");
            assert!(!declaration.python_name(key).unwrap().is_empty(), "{key}");
        }
        assert_eq!(declaration.python_name("imageMargin"), Some("margin"));
        assert_eq!(declaration.default_value("atomScale"), Some(&json!(0.5)));
    }

    #[test]
    fn which_keys_travel() {
        let declaration = declaration();
        assert!(declaration.travels("atomScale") && declaration.travels("repeat") && declaration.travels("syncSettings"));
        assert!(!declaration.travels("panelWidth") && !declaration.travels("ctrlScroll") && !declaration.travels("showCrossBonds"));
        assert!(declaration.travelling_keys().iter().all(|key| declaration.place(key) != Some(Place::Machine)));
    }

    #[test]
    fn a_record_is_applied_whole_or_refused_whole() {
        let declaration = declaration();
        let good = declaration.check(&json!({ "atomScale": 0.7, "light": [24, 30], "polyhedraColor": null }), Door::Python).unwrap();
        assert_eq!(good.values.len(), 3);
        let bad = declaration
            .check(&json!({ "atomScale": 0.7, "rendering": "glossy", "cavityTopk": 3 }), Door::Agent)
            .unwrap_err();
        let keys: Vec<&str> = bad.iter().map(|refusal| refusal.key.as_str()).collect();
        assert_eq!(keys, ["cavityTopk", "rendering"]);
        assert!(bad.iter().all(|refusal| !refusal.reason.is_empty()));
        assert!(declaration.check(&json!([1]), Door::Panel).is_err());
    }

    #[test]
    fn a_bad_value_is_refused_by_name() {
        let declaration = declaration();
        for (key, value) in [
            ("atomScale", json!(true)),
            ("cavityColorRange", json!([0.1, 2])),
            ("cavityColorRange", json!([0.1])),
            ("polyhedraColor", json!("blue")),
            ("repeat", json!({ "a": { "count": 0 } })),
            ("repeat", json!({ "a": { "count": 1.5, "mode": "both" }, "b": {}, "c": {} })),
            ("cut", json!({ "distance": 1 })),
            ("axes", json!({ "colour": "red" })),
            ("showOutline", json!(1)),
            ("cavityHidesBehind", json!("yes")),
            ("periodicCavityOpacity", json!("half")),
        ] {
            let refusal = declaration.check_value(key, &value).unwrap_err();
            assert_eq!(refusal.key, key);
            assert!(!refusal.reason.is_empty(), "{key} {value}");
        }
        for (key, value) in [
            ("polyhedraColor", json!("#4f9dde")),
            ("cut", json!({ "hkl": [1, 1, 0] })),
            ("repeat", json!({ "a": { "count": 3, "mode": "positive" }, "b": {}, "c": {} })),
            ("axes", json!({ "labels": "xyz" })),
            ("cavityTopK", json!(3.0)),
            ("cavityHidesBehind", json!(null)),
            ("cavityHidesBehind", json!(true)),
            ("periodicCavityOpacity", json!(0.4)),
        ] {
            assert_eq!(declaration.check_value(key, &value), Ok(()), "{key} {value}");
        }
    }

    #[test]
    fn an_unknown_key_is_kept_from_the_link_and_refused_from_a_hand() {
        let declaration = declaration();
        let kept = declaration.check(&json!({ "showCrossBonds": true, "fog": 2 }), Door::Link).unwrap();
        assert_eq!(kept.unknown.get("showCrossBonds"), Some(&json!(true)));
        assert!(declaration.check(&json!({ "showCrossBonds": true }), Door::Panel).is_err());
    }

    #[test]
    fn a_declaration_without_a_place_is_refused() {
        let error = Declaration::from_json(r#"{"properties": {"fog": {"scope": "live", "python": "fog", "type": "number"}}}"#)
            .err()
            .unwrap();
        assert!(error.contains("place"), "{error}");
    }

    #[test]
    fn the_newest_record_wins_by_time_counter_then_peer() {
        let older = json!({ "value": 1, "at": { "t": 1000, "c": 0, "peer": "mac" }, "side": "mac", "who": "Jason" });
        let newer = json!({ "value": 2, "at": { "t": 1000, "c": 1, "peer": "cluster" }, "side": "cluster", "who": "agent" });
        assert_eq!(newest(Some(&older), &newer)["value"], 2);
        assert_eq!(newest(Some(&newer), &older)["value"], 2);
        assert_eq!(newest(Some(&newer), &newer)["value"], 2);
        let tie = json!({ "value": 3, "at": { "t": 1000, "c": 1, "peer": "mac" }, "side": "mac", "who": "Jason" });
        assert_eq!(newest(Some(&newer), &tie)["value"], 3);
        assert_eq!(newest(None, &older)["value"], 1);
        assert_eq!(newest(Some(&older), &json!({ "value": 9 }))["value"], 1);
    }
}
