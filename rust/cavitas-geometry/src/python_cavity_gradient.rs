//! Fused preparation and projection of clearance gradients, after scipy selects the same six neighbours.

use numpy::ndarray::{Array1, Array2};
use numpy::{IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;

use crate::python_cavity::CavityKernels;

type Gradient<'py> = (Bound<'py, PyArray1<f64>>, Bound<'py, PyArray2<f64>>);

#[pymethods]
impl CavityKernels {
    fn highest_spheres<'py>(&self, py: Python<'py>, points: PyReadonlyArray2<'py,f64>,
        centres: PyReadonlyArray2<'py,f64>, heights: PyReadonlyArray1<'py,f64>, radius: f64)
        -> PyResult<Bound<'py, PyArray1<i64>>> {
        if points.shape()[1] != 3 || centres.shape() != [heights.len(),3] || !radius.is_finite() || radius < 0.0 {
            return Err(PyValueError::new_err("expected points/centres (N,3), one height per centre and nonnegative finite radius"));
        }
        let points = points.as_array();
        let centres = centres.as_slice().map_err(|_| PyValueError::new_err("centres must be contiguous"))?;
        let heights = heights.as_slice().map_err(|_| PyValueError::new_err("heights must be contiguous"))?;
        let found: Vec<i64> = py.detach(|| self.pool.install(|| {
            let tree = crate::cavity_snap::SphereIndex::new(centres,heights);
            (0..points.shape()[0]).into_par_iter().with_min_len(256)
                .map(|i| tree.highest([points[[i,0]],points[[i,1]],points[[i,2]]],radius)).collect()
        }));
        Ok(Array1::from_vec(found).into_pyarray(py))
    }

    fn uphill<'py>(&self, py: Python<'py>, points: PyReadonlyArray2<'py,f64>, positions: PyReadonlyArray2<'py,f64>,
        surface: PyReadonlyArray2<'py,f64>, indices: PyReadonlyArray2<'py,i64>, tie: PyReadonlyArray1<'py,f64>) -> PyResult<Gradient<'py>> {
        let n = points.shape()[0];
        if points.shape() != [n,3] || positions.shape()[1] != 3 || surface.shape() != [n,6] || indices.shape() != [n,6] || tie.shape() != [n] {
            return Err(PyValueError::new_err("uphill expects points (N,3), positions (M,3), surface/indices (N,6), tie (N,)"));
        }
        if indices.as_array().iter().any(|&i| i < 0 || i as usize >= positions.shape()[0]) {
            return Err(PyValueError::new_err("atom index out of range"));
        }
        let points = points.as_array(); let positions = positions.as_array();
        let surface = surface.as_array(); let indices = indices.as_array(); let tie = tie.as_array();
        let results: Vec<_> = py.detach(|| self.pool.install(|| (0..n).into_par_iter().with_min_len(256).map(|i| {
            let height = (0..6).map(|j| surface[[i,j]]).fold(f64::INFINITY, f64::min);
            let vectors: [[f64;3];6] = std::array::from_fn(|j| {
                let away: [f64;3] = std::array::from_fn(|k| points[[i,k]] - positions[[indices[[i,j]] as usize,k]]);
                let size = (away[0]*away[0] + away[1]*away[1] + away[2]*away[2]).sqrt().max(1e-12);
                away.map(|v| v/size)
            });
            let member: [bool;6] = std::array::from_fn(|j| surface[[i,j]] <= height + tie[i]);
            (height, crate::cavity::shortest(&vectors, &member))
        }).collect()));
        let heights = Array1::from_vec(results.iter().map(|r| r.0).collect());
        let gradients = Array2::from_shape_vec((n,3), results.iter().flat_map(|r| r.1).collect())
            .map_err(|e| PyValueError::new_err(e.to_string()))?;
        Ok((heights.into_pyarray(py), gradients.into_pyarray(py)))
    }
}
