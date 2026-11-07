//! Actual custom-protocol handler shared by the Tauri callback and headless checks.
use crate::session::Session;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
pub struct Sessions {
    pub opened: Mutex<HashMap<String, Arc<Session>>>,
}
impl Default for Sessions {
    fn default() -> Self {
        Self { opened: Mutex::new(HashMap::new()) }
    }
}
pub struct Response {
    pub status: u16,
    pub content_type: &'static str,
    pub bytes: Vec<u8>,
}
impl Sessions {
    pub fn handle(&self, uri: &str) -> Response {
        let result = (|| {
            let path = if let Some(rest) = uri.strip_prefix("cavitas://localhost/") {
                rest
            } else if let Some(rest) = uri.strip_prefix("http://cavitas.localhost/") {
                rest
            } else if let Some(rest) = uri.strip_prefix("https://cavitas.localhost/") {
                rest
            } else {
                return Err("invalid custom-protocol origin; use the local cavitas resource scheme".to_owned());
            };
            if path.contains(['%', '?', '#', '\\']) {
                return Err(
                    "encoded or decorated resource paths are refused; use the document's literal resource URL".into()
                );
            }
            let (id, resource) = path.split_once('/').ok_or("missing session/resource; reopen the file")?;
            if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err("invalid session ID; reopen the file".into());
            }
            let session = self
                .opened
                .lock()
                .map_err(|_| "session lock failed; reopen the app")?
                .get(id)
                .cloned()
                .ok_or("session closed or unknown; reopen the file")?;
            let bytes = session.resource(resource).map_err(|e| e.to_string())?;
            Ok(Response {
                status: 200,
                content_type: if resource.ends_with(".json") { "application/json" } else { "application/octet-stream" },
                bytes,
            })
        })();
        result.unwrap_or_else(|message: String| Response {
            status: 404,
            content_type: "text/plain; charset=utf-8",
            bytes: message.into_bytes(),
        })
    }
}
