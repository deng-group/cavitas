#![cfg_attr(all(feature = "window", target_os = "windows", not(debug_assertions)), windows_subsystem = "windows")]
#[cfg(feature = "window")]
fn main() {
    cavitas_desktop::window::run();
}
#[cfg(not(feature = "window"))]
fn main() {
    use base64::Engine;
    use serde_json::{json, Value};
    use std::{
        io::{self, BufRead, Write},
        path::PathBuf,
        sync::Arc,
    };
    let sessions = cavitas_desktop::protocol::Sessions::default();
    let features = cavitas_desktop::compute::hosts(&std::env::temp_dir()).expect("a temporary folder that can be written to");
    let mut recent_path = None;
    for line in io::stdin().lock().lines() {
        let result = (|| -> Result<Value, String> {
            let request: Value = serde_json::from_str(&line.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            match request["command"].as_str().unwrap_or("") {
                "open" => {
                    let path = PathBuf::from(request["path"].as_str().ok_or("missing path")?);
                    let cache = PathBuf::from(request["cache"].as_str().ok_or("missing cache")?);
                    let session = cavitas_desktop::session::Session::with_topology(
                        &path,
                        request["topology"].as_str().map(std::path::Path::new),
                        &cache,
                    )
                    .map_err(|e| e.to_string())?;
                    let recent = cache.join("recent-files.json");
                    let recents = cavitas_desktop::files::remember(&path, &recent).map_err(|e| e.to_string())?;
                    recent_path = Some(recent);
                    let result = json!({"id":session.id,"scene":session.document,"path":session.path.to_string_lossy(),"recents":recents,"variableCell":session.variable_cell,"frameCount":cavitas_core::FrameSource::frames(session.input.as_ref())});
                    sessions.opened.lock().unwrap().insert(session.id.clone(), Arc::new(session));
                    Ok(result)
                }
                "recents" => {
                    Ok(json!(recent_path.as_ref().map(|p| cavitas_desktop::files::recent(p)).unwrap_or_default()))
                }
                "image" => {
                    cavitas_desktop::files::image(
                        &PathBuf::from(request["path"].as_str().ok_or("missing path")?),
                        request["png"].as_str().ok_or("missing PNG")?,
                    )
                    .map_err(|e| e.to_string())?;
                    Ok(json!(true))
                }
                "seek" => {
                    let session = sessions
                        .opened
                        .lock()
                        .unwrap()
                        .get(request["id"].as_str().ok_or("missing id")?)
                        .cloned()
                        .ok_or("session closed")?;
                    session
                        .frame_document(
                            request["frame"].as_u64().ok_or("missing frame")? as usize,
                            request["damping"].as_u64().unwrap_or(1) as usize,
                        )
                        .map_err(|e| e.to_string())
                }
                "read" => {
                    let r = sessions.handle(request["uri"].as_str().ok_or("missing uri")?);
                    Ok(
                        json!({"status":r.status,"contentType":r.content_type,"bytes":base64::engine::general_purpose::STANDARD.encode(r.bytes)}),
                    )
                }
                "compute" => {
                    let session = sessions
                        .opened
                        .lock()
                        .unwrap()
                        .get(request["id"].as_str().ok_or("missing id")?)
                        .cloned()
                        .ok_or("session closed")?;
                    let asked = serde_json::from_value(request["request"].clone()).map_err(|e| e.to_string())?;
                    let block = cavitas_desktop::compute::compute(&features, &session, asked, |_, _| {})?;
                    Ok(json!({"bytes":base64::engine::general_purpose::STANDARD.encode(block)}))
                }
                "feature" => {
                    let ask = serde_json::from_value(request["ask"].clone()).map_err(|e| e.to_string())?;
                    cavitas_desktop::features::answer(&sessions.features, Some(&features), ask)
                }
                "close" => {
                    let id = request["id"].as_str().unwrap_or("");
                    sessions.opened.lock().unwrap().remove(id);
                    cavitas_desktop::compute::closed(&features, id);
                    Ok(json!(null))
                }
                "export" => {
                    let session = sessions
                        .opened
                        .lock()
                        .unwrap()
                        .get(request["id"].as_str().ok_or("missing id")?)
                        .cloned()
                        .ok_or("session closed")?;
                    cavitas_desktop::export::folder(
                        &session,
                        &PathBuf::from(request["path"].as_str().ok_or("missing path")?),
                        include_bytes!("../../../cavitas/studio/assets/cavitas-static.html"),
                    )
                    .map_err(|e| e.to_string())?;
                    Ok(json!(true))
                }
                _ => Err("unknown command; use open, read, compute, feature, close or export".into()),
            }
        })();
        let response = match result {
            Ok(value) => json!({"ok":value}),
            Err(e) => json!({"error":e}),
        };
        println!("{response}");
        let _ = io::stdout().flush();
    }
}
