//! The bounded thread pool one cavity map owns; its kernels are in `python_cavity_fields.rs`.

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

#[pyclass]
pub(crate) struct CavityKernels {
    pub(crate) pool: rayon::ThreadPool,
}

#[pymethods]
impl CavityKernels {
    #[new]
    fn new(workers: usize) -> PyResult<Self> {
        if workers == 0 {
            return Err(PyValueError::new_err("workers must be positive"));
        }
        let pool = rayon::ThreadPoolBuilder::new().num_threads(workers).thread_name(|i| format!("cavity-{i}"))
            .build().map_err(|e| PyValueError::new_err(e.to_string()))?;
        Ok(Self { pool })
    }
}

pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_class::<CavityKernels>()
}
