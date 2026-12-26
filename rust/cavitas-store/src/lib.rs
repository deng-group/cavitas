//! Kernel-compatible stream resources, disk cache and layout; independent of any window.
pub mod layout;
pub mod wire;
pub mod stream;
mod stream_pieces;
pub mod disk;
#[cfg(not(target_arch = "wasm32"))]
mod gzip;
#[cfg(feature = "python")]
pub mod python {
    use pyo3::prelude::*;

    pub fn register(_module: &Bound<'_, PyModule>) -> PyResult<()> {
        Ok(())
    }
}

mod minimum_image;
