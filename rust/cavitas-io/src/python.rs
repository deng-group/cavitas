//! `cavitas_native.io`: structures and frames out as numpy arrays, filled in bulk with the GIL
//! released, and a run's identity from its files or arrays.

use std::path::PathBuf;

use numpy::{PyArray1, PyArrayMethods, PyReadonlyArray1, PyUntypedArrayMethods};
use pyo3::exceptions::{PyFileNotFoundError, PyOSError, PyValueError};
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyTuple};
use sha2::{Digest, Sha256};

use crate::identity;
use crate::python_frames::{open_frames, NativeFrames};
use crate::Structure;

pub fn error(failure: cavitas_core::Error) -> PyErr {
    match failure {
        cavitas_core::Error::Refused(reason) => PyValueError::new_err(reason),
        cavitas_core::Error::Io(io) if io.kind() == std::io::ErrorKind::NotFound => PyFileNotFoundError::new_err(io.to_string()),
        cavitas_core::Error::Io(io) => PyOSError::new_err(io.to_string()),
    }
}

/// `(rows, 3)` from a flat vector, moved into numpy without a copy.
pub fn rows<'py, T: numpy::Element>(py: Python<'py>, values: Vec<T>) -> PyResult<Bound<'py, PyAny>> {
    let count = values.len() / 3;
    Ok(PyArray1::from_vec(py, values).reshape([count, 3])?.into_any())
}

pub fn cell_dict<'py>(py: Python<'py>, cell: &cavitas_core::Cell) -> PyResult<Bound<'py, PyDict>> {
    let found = PyDict::new(py);
    found.set_item("lattice", rows(py, cell.lattice.concat())?)?;
    found.set_item("origin", PyArray1::from_slice(py, &cell.origin))?;
    found.set_item("periodic", PyTuple::new(py, cell.periodic)?)?;
    Ok(found)
}

fn structure_dict(py: Python<'_>, structure: Structure) -> PyResult<Bound<'_, PyDict>> {
    let Structure { sites, cell, bonds } = structure;
    let found = cell_dict(py, &cell)?;
    found.set_item("symbols", sites.symbols)?;
    found.set_item("species", PyArray1::from_vec(py, sites.species))?;
    found.set_item("cartesian", rows(py, sites.cartesian)?)?;
    let bonds = match bonds {
        Some(bonds) => {
            let table = PyDict::new(py);
            table.set_item("first", PyArray1::from_vec(py, bonds.first))?;
            table.set_item("second", PyArray1::from_vec(py, bonds.second))?;
            table.set_item("image", rows(py, bonds.image)?)?;
            table.set_item("order", PyArray1::from_vec(py, bonds.order))?;
            Some(table)
        }
        None => None,
    };
    found.set_item("bonds", bonds)?;
    Ok(found)
}

/// The structure in a file: `symbols` (each element once), `species` indexing them, `cartesian`
/// `(sites, 3)` in the file's own site order (a LAMMPS file's by atom id), the cell's `lattice`,
/// `origin` and `periodic`, and the `bonds` the file lists, or `None`.
#[pyfunction]
fn read_structure(py: Python<'_>, path: PathBuf) -> PyResult<Bound<'_, PyDict>> {
    let structure = py.detach(|| crate::read_structure_path(&path)).map_err(error)?;
    structure_dict(py, structure)
}

/// One input's SHA-256 and length: a file's bytes, or an array's `"<dtype> <shape>\n"` header and
/// its C-contiguous little-endian bytes.
fn digest_of(py: Python<'_>, item: &Bound<'_, PyAny>) -> PyResult<(String, u64)> {
    if let Ok(path) = item.extract::<PathBuf>() {
        return py.detach(|| identity::stream_digest(&path)).map_err(error);
    }
    let numpy = py.import("numpy")?;
    let dtype = item.getattr("dtype")?.call_method1("newbyteorder", ("<",))?;
    let data = numpy.call_method1("ascontiguousarray", (item, dtype))?;
    let shape: Vec<usize> = data.getattr("shape")?.extract()?;
    let header = format!(
        "{} {}\n",
        data.getattr("dtype")?.getattr("str")?.extract::<String>()?,
        shape.iter().map(usize::to_string).collect::<Vec<_>>().join(",")
    );
    let bytes = data.call_method1("reshape", (-1,))?.call_method1("view", (numpy.getattr("uint8")?,))?;
    let bytes: PyReadonlyArray1<u8> = bytes.extract()?;
    let length = (header.len() + bytes.len()) as u64;
    let slice = bytes.as_slice()?;
    let digest = py.detach(|| {
        let mut hasher = Sha256::new();
        hasher.update(header.as_bytes());
        hasher.update(slice);
        identity::hex(hasher.finalize())
    });
    Ok((digest, length))
}

/// A run's identity (`spec/rust/columns.md`) from its inputs in order: paths, or numpy arrays.
#[pyfunction]
fn run_id(py: Python<'_>, inputs: Vec<Bound<'_, PyAny>>) -> PyResult<String> {
    let files = inputs.iter().map(|item| digest_of(py, item)).collect::<PyResult<Vec<_>>>()?;
    Ok(identity::run_id(&files).0)
}

pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(read_structure, module)?)?;
    module.add_function(wrap_pyfunction!(open_frames, module)?)?;
    module.add_function(wrap_pyfunction!(run_id, module)?)?;
    module.add_class::<NativeFrames>()?;
    Ok(())
}
