//! A file's bytes, read in place: memory-mapped on a native build, handed over whole on `wasm32`.

use std::sync::Arc;

/// Bytes shared by a reader and every frame it parses.
pub type Bytes = Arc<dyn AsRef<[u8]> + Send + Sync>;

/// Bytes already in memory, as a browser hands a file over.
pub fn owned(bytes: Vec<u8>) -> Bytes {
    Arc::new(bytes)
}

/// The file at `path`, memory-mapped.
#[cfg(not(target_arch = "wasm32"))]
pub fn mapped(path: &std::path::Path) -> cavitas_core::Result<Bytes> {
    let file = std::fs::File::open(path)?;
    if file.metadata()?.len() == 0 {
        return Ok(owned(Vec::new()));
    }
    // SAFETY: the map is read-only. A file truncated by another process while mapped faults on
    // access, which is the same contract every memory-mapped reader of a trajectory accepts.
    let map = unsafe { memmap2::Mmap::map(&file)? };
    Ok(Arc::new(map))
}

/// The last component of a path, which decides how a file is read.
pub fn file_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}
