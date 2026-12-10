//! Whole-or-absent disk pieces. Cache disagreements refuse reuse; no automatic deletion.
use cavitas_core::{Error, Result};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
pub struct Disk {
    root: PathBuf,
}
impl Disk {
    pub fn open(root: &Path, run: &str, record: &Value) -> Result<Self> {
        if run.len() != 64 || !run.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Error::Refused("invalid RunId; derive identity from input bytes".into()));
        }
        let root = root.join(run);
        fs::create_dir_all(&root)?;
        let path = root.join("run.json");
        if path.exists() {
            let old: Value = serde_json::from_slice(&fs::read(&path)?)
                .map_err(|e| Error::Refused(format!("{} is invalid ({e}); choose a fresh cache", path.display())))?;
            for key in ["schema", "run", "frames", "sites", "layout"] {
                if old[key] != record[key] {
                    return Err(Error::Refused(format!(
                        "{} disagrees on {key}; use a matching input or a fresh cache",
                        path.display()
                    )));
                }
            }
            let identity = |r: &Value| {
                r["sources"]
                    .as_array()
                    .map(|sources| sources.iter().map(|s| json!([s["bytes"], s["sha256"]])).collect::<Vec<_>>())
            };
            if identity(&old) != identity(record) {
                return Err(Error::Refused(format!(
                    "{} disagrees on sources; use the matching trajectory/topology or a fresh cache",
                    path.display()
                )));
            }
        } else {
            atomic(&path, &serde_json::to_vec(record).unwrap())?;
        }
        Ok(Self { root })
    }
    pub fn read(&self, path: &str) -> Result<Option<Vec<u8>>> {
        let p = self.path(path)?;
        match fs::read(p) {
            Ok(b) => Ok(Some(b)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }
    pub fn put(&self, path: &str, bytes: &[u8]) -> Result<()> {
        atomic(&self.path(path)?, bytes)
    }
    fn path(&self, path: &str) -> Result<PathBuf> {
        let parts: Vec<_> = path.split('/').collect();
        if parts.len() != 3
            || !["chunk", "frame", "shifts", "gaps", "whole-cvw2", "boxes-cvb1"].contains(&parts[0])
            || !parts[1..].iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        {
            return Err(Error::Refused(format!("invalid resource path {path}; request kind/index/group")));
        }
        Ok(self.root.join(path))
    }
}
pub fn atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let temp = path.with_extension(format!("tmp-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let result = (|| {
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        replace(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result.map_err(Into::into)
}

#[cfg(not(windows))]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::rename(from, to)
}
#[cfg(windows)]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH};
    let from: Vec<_> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let to: Vec<_> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    // Windows refuses a replace while another replace of the same file is in flight (access denied, sharing violation); those clear within milliseconds, so the move is tried again for up to about a second.
    for attempt in 0..100u32 {
        // SAFETY: both buffers are NUL-terminated and live through the synchronous call.
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) } != 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        let busy = matches!(error.raw_os_error(), Some(5) | Some(32));
        if !busy || attempt == 99 {
            return Err(error);
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    unreachable!()
}
