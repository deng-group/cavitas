//! Kernel-compatible stream resources, disk cache and layout; independent of any window.
pub mod layout;
pub mod wire;
pub mod stream;
mod stream_pieces;
pub mod disk;
#[cfg(feature = "python")]
pub mod python {
    use pyo3::prelude::*;

    pub fn register(_module: &Bound<'_, PyModule>) -> PyResult<()> {
        Ok(())
    }
}

mod minimum_image;
