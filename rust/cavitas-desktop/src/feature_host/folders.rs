//! The folders the arrays of a request pass through: one a request, inside one this process holds a lock on.
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

const PREFIX: &str = "cavitas-features-";
const LOCK: &str = "in-use";

pub struct Folders {
    root: PathBuf,
    next: AtomicU64,
    _lock: File,
}

/// A folder that is gone with its last use.
pub struct Folder {
    pub path: PathBuf,
    _within: Arc<Folders>,
}

impl Folders {
    /// This process's own folder in `temporary`; those of processes that ended without removing theirs are removed first.
    pub fn new(temporary: &Path) -> io::Result<Arc<Folders>> {
        static MADE: AtomicU64 = AtomicU64::new(0);
        sweep(temporary);
        let root = temporary.join(format!("{PREFIX}{}-{}", std::process::id(), MADE.fetch_add(1, Ordering::Relaxed)));
        let _ = fs::remove_dir_all(&root);
        create_private(&root)?;
        let mut lock = File::create(root.join(LOCK))?;
        lock.lock()?;
        // A sweep leaves a folder alone until this is written, so it never takes one whose lock is about to be held.
        lock.write_all(b"1")?;
        Ok(Arc::new(Folders { root, next: AtomicU64::new(0), _lock: lock }))
    }

    pub fn remove(&self) {
        let _ = fs::remove_dir_all(&self.root);
    }

    pub fn folder(self: &Arc<Folders>) -> io::Result<Folder> {
        let path = self.root.join(self.next.fetch_add(1, Ordering::Relaxed).to_string());
        fs::create_dir(&path)?;
        Ok(Folder { path, _within: self.clone() })
    }
}

impl Folder {
    /// Give `other` this folder's files without writing them again.
    pub fn share(&self, other: &Folder) -> io::Result<()> {
        for file in fs::read_dir(&self.path)? {
            let file = file?;
            let there = other.path.join(file.file_name());
            if fs::hard_link(file.path(), &there).is_err() {
                fs::copy(file.path(), &there)?;
            }
        }
        Ok(())
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

impl Drop for Folders {
    fn drop(&mut self) {
        self.remove();
    }
}

fn create_private(path: &Path) -> io::Result<()> {
    let mut making = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut making, 0o700);
    making.create(path)
}

fn sweep(temporary: &Path) {
    let Ok(entries) = fs::read_dir(temporary) else { return };
    for entry in entries.flatten() {
        if !entry.file_name().to_string_lossy().starts_with(PREFIX) {
            continue;
        }
        let Ok(lock) = File::open(entry.path().join(LOCK)) else { continue };
        if lock.metadata().is_ok_and(|held| held.len() > 0) && lock.try_lock().is_ok() {
            drop(lock);
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}
