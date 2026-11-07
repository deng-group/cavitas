//! Bounded, per-map native geometry pool; NumPy buffers are borrowed while the GIL is released.

use numpy::ndarray::{Array2, ArrayView2};
use numpy::{IntoPyArray, PyArray2, PyReadonlyArray2, PyReadonlyArray3, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;
use std::sync::{Arc, Mutex};

fn rows3(view: ArrayView2<'_, f64>) -> Vec<[f64; 3]> {
    view.rows().into_iter().map(|r| [r[0], r[1], r[2]]).collect()
}

#[pyclass]
pub(crate) struct CavityKernels {
    pub(crate) pool: Arc<rayon::ThreadPool>,
    triangle_backend: Mutex<String>,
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
        Ok(Self { pool: Arc::new(pool), triangle_backend: Mutex::new("cpu".into()) })
    }

    #[getter]
    fn triangle_backend(&self) -> PyResult<String> {
        self.triangle_backend.lock().map(|s| s.clone()).map_err(|e| PyValueError::new_err(e.to_string()))
    }

    fn shortest_in_hull<'py>(&self, py: Python<'py>, vectors: PyReadonlyArray3<'py, f64>,
                             member: PyReadonlyArray2<'py, bool>) -> PyResult<Bound<'py, PyArray2<f64>>> {
        let shape = vectors.shape();
        if shape[2] != 3 || shape[1] != 6 || member.shape() != &shape[..2] {
            return Err(PyValueError::new_err("vectors must be (N, 6, 3), member (N, 6)"));
        }
        let count = shape[0];
        let vectors = vectors.as_slice().map_err(|_| PyValueError::new_err("vectors must be C-contiguous"))?;
        let member = member.as_slice().map_err(|_| PyValueError::new_err("member must be C-contiguous"))?;
        let result: Vec<[f64; 3]> = py.detach(|| self.pool.install(|| {
            (0..count).into_par_iter().with_min_len(256).map(|i| {
                let row: [[f64; 3]; 6] = std::array::from_fn(|j| std::array::from_fn(|k| vectors[18*i + 3*j + k]));
                crate::cavity::shortest(&row, &member[6*i..6*i + 6])
            }).collect()
        }));
        let flat = result.into_iter().flatten().collect();
        let out = Array2::from_shape_vec((count, 3), flat).map_err(|e| PyValueError::new_err(e.to_string()))?;
        Ok(out.into_pyarray(py))
    }

    fn neighbour_triangles<'py>(&self, py: Python<'py>, simplices: PyReadonlyArray2<'py, i64>,
                               positions: PyReadonlyArray2<'py, f64>) -> PyResult<Bound<'py, PyArray2<i64>>> {
        if simplices.shape()[1] != 4 || positions.shape()[1] != 3 {
            return Err(PyValueError::new_err("simplices must be (N, 4), positions (M, 3)"));
        }
        let count = positions.shape()[0];
        let mut tets = Vec::with_capacity(simplices.shape()[0]);
        for row in simplices.as_array().rows() {
            if row.iter().any(|&v| v < 0 || v as usize >= count) {
                return Err(PyValueError::new_err("simplex vertex out of range"));
            }
            tets.push([row[0] as usize, row[1] as usize, row[2] as usize, row[3] as usize]);
        }
        let positions = rows3(positions.as_array());
        let result: Vec<[i64; 3]> = py.detach(|| self.pool.install(|| {
            let neighbours = crate::cavity::neighbours(&tets, count);
            let mode = std::env::var("CAVITAS_CAVITY_BACKEND").unwrap_or_default();
            let mut backend = "cpu".to_string();
            #[cfg(feature = "cavity-gpu")]
            if mode == "gpu" || (mode != "cpu" && count >= 16_384) {
                match crate::cavity_gpu::triangles(&neighbours, mode == "gpu") {
                    Ok((triangles, adapter)) => {
                        if let Ok(mut status) = self.triangle_backend.lock() { *status = format!("gpu: {adapter}"); }
                        return triangles.into_par_iter().filter(|&t| crate::cavity::nonflat(t, &positions)).collect();
                    }
                    Err(reason) => backend = format!("cpu: GPU unavailable ({reason})"),
                }
            }
            #[cfg(not(feature = "cavity-gpu"))]
            if mode == "gpu" { backend = "cpu: extension built without cavity-gpu".into(); }
            if let Ok(mut status) = self.triangle_backend.lock() { *status = backend; }
            let rows: Vec<Vec<[i64; 3]>> = (0..count).into_par_iter().with_min_len(256)
                .map(|a| crate::cavity::triangles(a, &neighbours, &positions)).collect();
            rows.into_iter().flatten().collect()
        }));
        let count = result.len();
        let flat = result.into_iter().flatten().collect();
        let out = Array2::from_shape_vec((count, 3), flat).map_err(|e| PyValueError::new_err(e.to_string()))?;
        Ok(out.into_pyarray(py))
    }
}

pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_class::<CavityKernels>()?;
    crate::python_cavity_frames::register(module)
}
