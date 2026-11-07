//! `cavitas_native.geometry.drawn_rows`, `bond_lengths` and `bond_strains`: a scene's bonds as columns.

use numpy::ndarray::Array1;
use numpy::{IntoPyArray, PyArray1, PyArray2, PyArrayMethods, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use crate::python_topology::sites_table;
use crate::scene::{drawn, lengths, strains, Drawn};

type DrawnRows<'py> = (Bound<'py, PyArray2<i32>>, Bound<'py, PyArray2<i32>>);

/// The bonds of `rows` (B, 5) whose ends `shifts` (N, 3) draws side by side, as (first, second), and those still
/// hopping a cell, as (first, second, hop on the drawn images): `molecule_geometry`'s `bond_rows` and `cross_rows`.
#[pyfunction]
fn drawn_rows<'py>(py: Python<'py>, rows: PyReadonlyArray2<'py, i32>, shifts: PyReadonlyArray2<'py, i32>) -> PyResult<DrawnRows<'py>> {
    let count = shifts.shape()[0];
    let flat = sites_table(&rows, count)?;
    let shifts = shifts.as_slice().map_err(|_| PyValueError::new_err("shifts must be a C-contiguous (N, 3) int32 array"))?;
    if shifts.len() != 3 * count {
        return Err(PyValueError::new_err("shifts must be (N, 3)"));
    }
    let read = |row: &[i32]| (row[0] as u32, row[1] as u32, [row[2], row[3], row[4]]);
    let (sides, hops) = py.detach(|| {
        flat.chunks_exact(5).fold((0, 0), |(sides, hops), row| match drawn(read(row), shifts) {
            Drawn::SideBySide => (sides + 1, hops),
            Drawn::Hopping(_) => (sides, hops + 1),
            Drawn::Neither => (sides, hops),
        })
    });
    let side = PyArray2::<i32>::zeros(py, [sides, 2], false);
    let hop = PyArray2::<i32>::zeros(py, [hops, 5], false);
    {
        let (mut side_slots, mut hop_slots) = unsafe {
            (side.as_slice_mut().expect("new").chunks_exact_mut(2), hop.as_slice_mut().expect("new").chunks_exact_mut(5))
        };
        for row in flat.chunks_exact(5) {
            match drawn(read(row), shifts) {
                Drawn::SideBySide => side_slots.next().expect("counted").copy_from_slice(&row[..2]),
                Drawn::Hopping(image) => {
                    hop_slots.next().expect("counted").copy_from_slice(&[row[0], row[1], image[0], image[1], image[2]])
                }
                Drawn::Neither => {}
            }
        }
    }
    Ok((side, hop))
}

/// The length of each bond `ends` (B, 2) names between the drawn `coordinates` (N, 3), as `numpy.linalg.norm` of
/// the difference gives it.
#[pyfunction]
fn bond_lengths<'py>(
    py: Python<'py>,
    coordinates: PyReadonlyArray2<'py, f64>,
    ends: PyReadonlyArray2<'py, i32>,
) -> PyResult<Bound<'py, PyArray1<f64>>> {
    let count = coordinates.shape()[0];
    let coordinates = coordinates
        .as_slice()
        .map_err(|_| PyValueError::new_err("coordinates must be a C-contiguous (N, 3) float64 array"))?;
    let refused = || PyValueError::new_err("ends must be a C-contiguous (B, 2) int32 array of sites");
    if ends.shape()[1] != 2 {
        return Err(refused());
    }
    let flat = ends.as_slice().map_err(|_| refused())?;
    if flat.iter().any(|&site| site < 0 || site as usize >= count) {
        return Err(refused());
    }
    let pairs: Vec<[u32; 2]> = flat.chunks_exact(2).map(|pair| [pair[0] as u32, pair[1] as u32]).collect();
    let found = py.detach(|| lengths(coordinates, &pairs));
    Ok(Array1::from(found).into_pyarray(py))
}

/// Each bond's strain against the median length of the bonds of its own element pair: `length / median - 1`, zero
/// where the median is zero, the median as `numpy.median` takes it. The bonds are `plain` (B, 2) then `cross`
/// (C, 5), their `lengths` given in that order; a bond's pair is read off the element codes of its ends (`codes`,
/// one a site, each below `kinds`) as `min * kinds + max`.
#[pyfunction]
fn bond_strains<'py>(
    py: Python<'py>,
    lengths: PyReadonlyArray1<'py, f64>,
    plain: PyReadonlyArray2<'py, i32>,
    cross: PyReadonlyArray2<'py, i32>,
    codes: PyReadonlyArray1<'py, u16>,
    kinds: u32,
) -> PyResult<Bound<'py, PyArray1<f64>>> {
    let refused = || PyValueError::new_err("bond_strains takes float64 lengths, (B, 2) and (C, 5) int32 bonds, and uint16 codes below kinds");
    let codes = codes.as_slice().map_err(|_| refused())?;
    let values = lengths.as_slice().map_err(|_| refused())?;
    let (plain, cross) = (plain.as_slice().map_err(|_| refused())?, cross.as_slice().map_err(|_| refused())?);
    let ends = plain.chunks_exact(2).map(|row| (row[0], row[1])).chain(cross.chunks_exact(5).map(|row| (row[0], row[1])));
    if values.len() != plain.len() / 2 + cross.len() / 5 || codes.iter().any(|&code| code as u32 >= kinds) {
        return Err(refused());
    }
    let mut pairs = Vec::with_capacity(values.len());
    for (first, second) in ends {
        let (Some(&a), Some(&b)) = (codes.get(first as usize), codes.get(second as usize)) else { return Err(refused()) };
        pairs.push(a.min(b) as u32 * kinds + a.max(b) as u32);
    }
    let found = py.detach(|| strains(values, &pairs));
    Ok(Array1::from(found).into_pyarray(py))
}

pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(drawn_rows, module)?)?;
    module.add_function(wrap_pyfunction!(bond_lengths, module)?)?;
    module.add_function(wrap_pyfunction!(bond_strains, module)?)?;
    Ok(())
}
