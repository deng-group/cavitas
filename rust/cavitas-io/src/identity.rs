//! A run's identity from its input files' bytes (`spec/rust/columns.md`): the SHA-256 of
//! `"cavitas-run/1\n"` and one `"<file sha256> <byte length>\n"` line per file, in order.

use cavitas_core::RunId;
use sha2::{Digest, Sha256};

pub const HEADER: &str = "cavitas-run/1\n";

pub fn hex(digest: impl AsRef<[u8]>) -> String {
    digest.as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}

/// One input file's SHA-256, in lowercase hex. It is read in blocks because a browser compiles a function well only
/// between its calls: a file hashed in one call is hashed several times slower there.
pub fn file_digest(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    for block in bytes.chunks(1 << 16) {
        hasher.update(block);
    }
    hex(hasher.finalize())
}

/// The run made of files with these digests and lengths, in order.
pub fn run_id(files: &[(String, u64)]) -> RunId {
    let mut hasher = Sha256::new();
    hasher.update(HEADER.as_bytes());
    for (digest, length) in files {
        hasher.update(format!("{digest} {length}\n").as_bytes());
    }
    RunId(hex(hasher.finalize()))
}

/// A file's SHA-256 and length, read through once in blocks.
#[cfg(not(target_arch = "wasm32"))]
pub fn stream_digest(path: &std::path::Path) -> cavitas_core::Result<(String, u64)> {
    use std::io::Read;

    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut block = vec![0u8; 1 << 22];
    let mut length = 0u64;
    loop {
        let read = file.read(&mut block)?;
        if read == 0 {
            break;
        }
        hasher.update(&block[..read]);
        length += read as u64;
    }
    Ok((hex(hasher.finalize()), length))
}

/// The run made of the files at `paths`, in order, each digested on its own thread.
#[cfg(not(target_arch = "wasm32"))]
pub fn run_id_of_paths(paths: &[std::path::PathBuf]) -> cavitas_core::Result<RunId> {
    let files: Vec<(String, u64)> = crate::parallel::map(paths.len(), |at| stream_digest(&paths[at])).into_iter().collect::<cavitas_core::Result<_>>()?;
    Ok(run_id(&files))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_is_the_bytes_not_the_name() {
        let one = run_id(&[(file_digest(b"abc"), 3)]);
        assert_eq!(one, run_id(&[(file_digest(b"abc"), 3)]));
        assert_ne!(one, run_id(&[(file_digest(b"abd"), 3)]));
        assert_eq!(file_digest(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
