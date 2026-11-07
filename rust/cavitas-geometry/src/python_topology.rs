//! `cavitas_native.geometry.contacts` and `components`: the bonds and near misses from one search, and the bonded
//! components with the shifts that assemble them.

use numpy::ndarray::{Array1, Array2};
use numpy::{IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use crate::bonds::{BondRow, CutoffTable};
use crate::contacts::contact_columns;
use crate::components::{components as walked, Rows};
use crate::python::cell;

type Contacts<'py> = (Bound<'py, PyArray2<i32>>, Bound<'py, PyArray2<i32>>, Bound<'py, PyArray1<f64>>);

/// The bonds as `bonds` gives them, and from the same search every pair past its own cutoff but inside `envelope`
/// times it, in the order `bonds` gives under the table times `envelope`, with the distance pymatgen's
/// `get_neighbor_list` reports for it: bond rows, near rows (both first, second and the image's three components)
/// and the near distances.
#[pyfunction]
#[pyo3(signature = (cartesian, lattice, periodic, species, cutoffs, envelope))]
fn contacts<'py>(
    py: Python<'py>,
    cartesian: PyReadonlyArray2<'py, f64>,
    lattice: PyReadonlyArray2<'py, f64>,
    periodic: [bool; 3],
    species: PyReadonlyArray1<'py, u16>,
    cutoffs: PyReadonlyArray2<'py, f64>,
    envelope: f64,
) -> PyResult<Contacts<'py>> {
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
    if !(envelope > 1.0) {
        return Err(PyValueError::new_err("envelope must reach past the cutoff: a factor above 1"));
    }
    let table_values = CutoffTable { kinds: shape[0], values: cutoffs.as_array().iter().copied().collect() };
    let found = py.detach(|| contact_columns(coordinates, &cell, kinds, &table_values, envelope));
    let (bonds, near) = (found.bonds.len() / 5, found.near.len() / 5);
    let bonds = Array2::from_shape_vec((bonds, 5), found.bonds).expect("five a row").into_pyarray(py);
    let near_rows = Array2::from_shape_vec((near, 5), found.near).expect("five a row").into_pyarray(py);
    let distances = found.distances;
    Ok((bonds, near_rows, Array1::from(distances).into_pyarray(py)))
}

/// A (B, 5) table of first, second and image, every site inside a structure of `count`.
pub(crate) fn sites_table<'a>(rows: &'a PyReadonlyArray2<'_, i32>, count: usize) -> PyResult<&'a [i32]> {
    let refused = || PyValueError::new_err("rows must be a C-contiguous (B, 5) int32 table of sites inside the structure");
    if rows.shape()[1] != 5 {
        return Err(refused());
    }
    let flat = rows.as_slice().map_err(|_| refused())?;
    if flat.chunks_exact(5).any(|row| row[0] < 0 || row[1] < 0 || row[0] as usize >= count || row[1] as usize >= count) {
        return Err(refused());
    }
    Ok(flat)
}

struct Table<'a>(&'a [i32]);

impl Rows for Table<'_> {
    fn count(&self) -> usize {
        self.0.len() / 5
    }
    fn row(&self, at: usize) -> BondRow {
        let row = &self.0[5 * at..5 * at + 5];
        (row[0] as u32, row[1] as u32, [row[2] as i32, row[3] as i32, row[4] as i32])
    }
}

type Walked<'py> = (Bound<'py, PyArray1<i32>>, Bound<'py, PyArray2<i32>>, Bound<'py, PyArray1<bool>>);

/// Each site's bonded component (numbered by lowest site), the lattice shift that assembles it as a breadth-first
/// walk from that site finds it, and whether each component bonds onto its own periodic image: as
/// `cavitas.topology._walked` and `periodic_topology` find them. `rows` is (B, 5): first, second and the image.
#[pyfunction]
fn components<'py>(py: Python<'py>, count: usize, rows: PyReadonlyArray2<'py, i32>) -> PyResult<Walked<'py>> {
    let flat = sites_table(&rows, count)?;
    let found = py.detach(|| walked(count, &Table(flat)));
    let owner: Vec<i32> = found.owner.iter().map(|&at| at as i32).collect();
    let shifts = Array2::from_shape_vec((count, 3), found.shifts).expect("three a site");
    Ok((Array1::from(owner).into_pyarray(py), shifts.into_pyarray(py), Array1::from(found.extended).into_pyarray(py)))
}

/// Whether each pair `(firsts[k], seconds[k])` is joined by one bond of `rows` or by two through a shared neighbour,
/// images aside: `cavitas.studio.declined._explained`.
#[pyfunction]
fn joined<'py>(
    py: Python<'py>,
    count: usize,
    rows: PyReadonlyArray2<'py, i32>,
    firsts: PyReadonlyArray1<'py, i64>,
    seconds: PyReadonlyArray1<'py, i64>,
) -> PyResult<Bound<'py, PyArray1<bool>>> {
    let flat = sites_table(&rows, count)?;
    let refused = || PyValueError::new_err("firsts and seconds must be contiguous int64 sites of equal length");
    let (firsts, seconds) = (firsts.as_slice().map_err(|_| refused())?, seconds.as_slice().map_err(|_| refused())?);
    if firsts.len() != seconds.len() || firsts.iter().chain(seconds).any(|&site| site < 0 || site as usize >= count) {
        return Err(refused());
    }
    let (firsts, seconds): (Vec<u32>, Vec<u32>) = (firsts.iter().map(|&at| at as u32).collect(), seconds.iter().map(|&at| at as u32).collect());
    let found = py.detach(|| crate::components::joined(count, &Table(flat), &firsts, &seconds));
    Ok(Array1::from(found).into_pyarray(py))
}

pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(contacts, module)?)?;
    module.add_function(wrap_pyfunction!(components, module)?)?;
    module.add_function(wrap_pyfunction!(joined, module)?)?;
    Ok(())
}
