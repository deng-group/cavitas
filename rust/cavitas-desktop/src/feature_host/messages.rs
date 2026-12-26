//! The protocol's messages, one a line (`spec/engine/workers.md`).
use serde_json::{json, Value};

pub const PROTOCOL: u32 = 1;
/// What a request's error says of a function that failed, whose sentence is its own.
pub const CANCELLED: i64 = -32800;

/// One line a worker wrote.
#[derive(Debug, PartialEq)]
pub enum Heard {
    Answer { id: u64, outcome: Result<Value, Refusal> },
    Progress { id: u64, done: f64, total: f64 },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Refusal {
    pub code: i64,
    pub message: String,
}

pub fn request(id: u64, method: &str, params: &Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string()
}

pub fn cancel(id: u64) -> String {
    json!({"jsonrpc": "2.0", "method": "cancel", "params": {"id": id}}).to_string()
}

/// `line` as a message, or None for anything a worker has no business writing there.
pub fn heard(line: &str) -> Option<Heard> {
    let message: Value = serde_json::from_str(line).ok()?;
    if message["jsonrpc"] != "2.0" {
        return None;
    }
    if message["method"] == "progress" {
        let params = &message["params"];
        return Some(Heard::Progress { id: params["id"].as_u64()?, done: params["done"].as_f64()?, total: params["total"].as_f64()? });
    }
    let id = message["id"].as_u64()?;
    let outcome = match (message.get("result"), message.get("error")) {
        (Some(result), None) => Ok(result.clone()),
        (None, Some(error)) => Err(Refusal { code: error["code"].as_i64()?, message: error["message"].as_str()?.to_owned() }),
        _ => return None,
    };
    Some(Heard::Answer { id, outcome })
}
