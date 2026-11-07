//! File-facing IPC operations shared by the platform shell and headless checks.
use base64::Engine;
use cavitas_core::{Error, Result};
use std::path::Path;
pub fn recent(path: &Path) -> Vec<String> {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
/// One writer at a time for the recent list, so a remember and a forget never lose each other's change.
static WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn rewrite(file: &Path, change: impl FnOnce(&mut Vec<String>)) -> Result<Vec<String>> {
    let _guard = WRITER.lock().map_err(|_| Error::Refused("recent-files writer interrupted; reopen the app".into()))?;
    let mut paths = recent(file);
    change(&mut paths);
    cavitas_store::disk::atomic(file, &serde_json::to_vec(&paths).unwrap())?;
    Ok(paths)
}
pub fn remember(path: &Path, file: &Path) -> Result<Vec<String>> {
    let path = path.to_string_lossy().to_string();
    rewrite(file, |paths| {
        paths.retain(|p| p != &path);
        paths.insert(0, path);
        paths.truncate(12);
    })
}
/// Takes a path off the recent list (the start page's bin); the file itself is untouched.
pub fn forget(path: &str, file: &Path) -> Result<Vec<String>> {
    rewrite(file, |paths| paths.retain(|p| p != path))
}
pub fn image(path: &Path, png: &str) -> Result<()> {
    let body = png
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| Error::Refused("image is not PNG; capture the viewer again".into()))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(body)
        .map_err(|_| Error::Refused("PNG data is invalid; capture the viewer again".into()))?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err(Error::Refused("image bytes are not PNG; capture the viewer again".into()));
    }
    cavitas_store::disk::atomic(path, &bytes)
}
