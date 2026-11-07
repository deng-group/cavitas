//! `cavitas_native.geometry`: whole arrays in, whole arrays out.

use cavitas_core::Cell;
use numpy::ndarray::Array2;
use numpy::{IntoPyArray, PyArray2, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use crate::bonds::{bond_rows, CutoffTable};
use crate::lattice::Matrix;

/// A 3x3 array of rows a, b, c, read as a matrix.
pub(crate) fn matrix(lattice: PyReadonlyArray2<'_, f64>) -> PyResult<Matrix> {
    let view = lattice.as_array();
    if view.shape() != [3, 3] {
        return Err(PyValueError::new_err("lattice must be a 3x3 array of rows a, b, c in angstroms"));
    }
    let mut rows = [[0.0; 3]; 3];
    for (row, values) in rows.iter_mut().zip(view.rows()) {
        for (slot, value) in row.iter_mut().zip(values) {
            *slot = *value;
        }
    }
    Ok(rows)
}

pub(crate) fn cell(lattice: PyReadonlyArray2<'_, f64>, periodic: [bool; 3]) -> PyResult<Cell> {
    Ok(Cell { lattice: matrix(lattice)?, origin: [0.0; 3], periodic })
}

/// Every bond once as rows of first, second and the image's three components, ordered as
/// `cavitas.topology.periodic_topology` orders its table.
///
/// `species[i]` indexes the rows and columns of `cutoffs`, a square table of pair cutoffs in angstroms in
/// which zero means never bonded.
#[pyfunction]
#[pyo3(signature = (cartesian, lattice, periodic, species, cutoffs))]
fn bonds<'py>(
    py: Python<'py>,
    cartesian: PyReadonlyArray2<'py, f64>,
    lattice: PyReadonlyArray2<'py, f64>,
    periodic: [bool; 3],
    species: PyReadonlyArray1<'py, u16>,
    cutoffs: PyReadonlyArray2<'py, f64>,
) -> PyResult<Bound<'py, PyArray2<i64>>> {
    let cell = cell(lattice, periodic)?;
    let coordinates = cartesian.as_slice().map_err(|_| {
        PyValueError::new_err("cartesian must be a C-contiguous (N, 3) float64 array: np.ascontiguousarray(x, float)")
    })?;
    let kinds = species.as_slice().map_err(|_| PyValueError::new_err("species must be a contiguous uint16 array"))?;
    let shape = cutoffs.shape();
    if cartesian.shape()[1] != 3 || cartesian.shape()[0] != kinds.len() {
        return Err(PyValueError::new_err("cartesian must be (N, 3) with one species per row"));
    }
    if shape[0] != shape[1] || kinds.iter().any(|&kind| kind as usize >= shape[0]) {
        return Err(PyValueError::new_err("cutoffs must be a square table with a row for every species code"));
    }
    let table = CutoffTable { kinds: shape[0], values: cutoffs.as_array().iter().copied().collect() };
    let rows = py.detach(|| bond_rows(coordinates, &cell, kinds, &table));
    let mut flat = Vec::with_capacity(5 * rows.len());
    for (first, second, image) in &rows {
        flat.extend([*first as i64, *second as i64, image[0] as i64, image[1] as i64, image[2] as i64]);
    }
    let count = rows.len();
    drop(rows);
    let table = Array2::from_shape_vec((count, 5), flat).expect("five columns per row");
    Ok(table.into_pyarray(py))
}

/// For each pair `(first[k], second[k])`, the image of `second`'s copy nearest `first` (int64, pairs x 3) and the
/// distance to it in angstroms.
#[pyfunction]
#[pyo3(signature = (cartesian, lattice, periodic, first, second))]
fn nearest_images<'py>(
    py: Python<'py>,
    cartesian: PyReadonlyArray2<'py, f64>,
    lattice: PyReadonlyArray2<'py, f64>,
    periodic: [bool; 3],
    first: PyReadonlyArray1<'py, u32>,
    second: PyReadonlyArray1<'py, u32>,
) -> PyResult<(Bound<'py, PyArray2<i64>>, Bound<'py, numpy::PyArray1<f64>>)> {
    let cell = cell(lattice, periodic)?;
    let sites = cartesian.shape()[0];
    let coordinates = cartesian
        .as_slice()
        .map_err(|_| PyValueError::new_err("cartesian must be a C-contiguous (N, 3) float64 array"))?;
    let refused = || PyValueError::new_err("first and second must be contiguous uint32 site indices of equal length");
    let (first, second) = (first.as_slice().map_err(|_| refused())?, second.as_slice().map_err(|_| refused())?);
    if first.len() != second.len() || first.iter().chain(second).any(|&site| site as usize >= sites) {
        return Err(refused());
    }
    let found = py.detach(|| crate::images::nearest_images(coordinates, &cell, first, second));
    let images: Vec<i64> = found.iter().flat_map(|(image, _)| image.map(i64::from)).collect();
    let lengths: Vec<f64> = found.iter().map(|(_, length)| *length).collect();
    let images = Array2::from_shape_vec((found.len(), 3), images).expect("three components per image");
    Ok((images.into_pyarray(py), lengths.into_pyarray(py)))
}

pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    crate::python_cavity::register(module)?;
    module.add_function(wrap_pyfunction!(bonds, module)?)?;
    module.add_function(wrap_pyfunction!(nearest_images, module)?)?;
    crate::python_polyhedra::register(module)?;
    crate::python_topology::register(module)?;
    crate::python_scene::register(module)
}
