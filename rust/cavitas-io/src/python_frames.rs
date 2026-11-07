//! `cavitas_native.io.open_frames`: a trajectory read in place, with the shape and indexing of a
//! `(frames, sites, 3)` array of cartesian angstroms. A file already opened in this process, with
//! the same length and modification time, shares its index rather than being scanned again.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak};

use numpy::{PyArray1, PyArray2, PyArray3, PyArrayMethods};
use pyo3::exceptions::{PyIndexError, PyValueError};
use pyo3::prelude::*;
use pyo3::types::{PyDict, PySlice, PySliceMethods};

use crate::extxyz_comment::Tensor;
use crate::python::{cell_dict, error, rows};
use crate::{parallel, Frames};

type OpenedKey = (PathBuf, u64, Option<std::time::SystemTime>);

static OPENED: Mutex<Option<HashMap<OpenedKey, Weak<Frames>>>> = Mutex::new(None);

fn opened(path: &Path) -> cavitas_core::Result<Arc<Frames>> {
    let status = std::fs::metadata(path)?;
    let key = (std::fs::canonicalize(path)?, status.len(), status.modified().ok());
    let mut known = OPENED.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let table = known.get_or_insert_with(HashMap::new);
    if let Some(frames) = table.get(&key).and_then(Weak::upgrade) {
        return Ok(frames);
    }
    let frames = Arc::new(crate::open_path(path)?);
    table.retain(|_, held| held.strong_count() > 0);
    table.insert(key, Arc::downgrade(&frames));
    Ok(frames)
}

/// A trajectory file's frames: `shape`, `frame(i)`, `sites(i, indices)`, `properties(i)`.
#[pyclass(frozen, module = "cavitas_native.io")]
pub struct NativeFrames {
    frames: Arc<Frames>,
    #[pyo3(get)]
    path: PathBuf,
    #[pyo3(get)]
    paths: Vec<PathBuf>,
}

impl NativeFrames {
    fn index(&self, frame: isize) -> PyResult<usize> {
        let count = self.frames.source().frames() as isize;
        let at = if frame < 0 { frame + count } else { frame };
        if (0..count).contains(&at) {
            Ok(at as usize)
        } else {
            Err(PyIndexError::new_err(format!("frame {frame} of a trajectory of {count} frames")))
        }
    }

    fn sites_count(&self) -> usize {
        self.frames.source().sites()
    }

    fn stacked<'py>(&self, py: Python<'py>, chosen: Vec<usize>) -> PyResult<Bound<'py, PyArray3<f64>>> {
        let sites = self.sites_count();
        let stack = PyArray3::<f64>::zeros(py, [chosen.len(), sites, 3], false);
        let slice = unsafe { stack.as_slice_mut()? };
        let source = self.frames.source();
        let work: Vec<(usize, &mut [f64])> = chosen.into_iter().zip(slice.chunks_mut((3 * sites).max(1))).collect();
        py.detach(|| parallel::each_slot(work, |frame, slot| source.read(frame, slot)).into_iter().collect::<cavitas_core::Result<()>>())
            .map_err(error)?;
        Ok(stack)
    }
}

#[pymethods]
impl NativeFrames {
    #[getter]
    fn shape(&self) -> (usize, usize, usize) {
        (self.frames.source().frames(), self.sites_count(), 3)
    }

    fn __len__(&self) -> usize {
        self.frames.source().frames()
    }

    /// Where each frame starts in the file, in bytes.
    #[getter]
    fn starts<'py>(&self, py: Python<'py>) -> Bound<'py, PyArray1<i64>> {
        PyArray1::from_iter(py, self.frames.starts().iter().map(|&start| start as i64))
    }

    #[getter]
    fn cell<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyDict>> {
        cell_dict(py, self.frames.source().cell())
    }

    /// Frame `index`'s `(sites, 3)` cartesian angstroms.
    fn frame<'py>(&self, py: Python<'py>, index: isize) -> PyResult<Bound<'py, PyArray2<f64>>> {
        let frame = self.index(index)?;
        let out = PyArray2::<f64>::zeros(py, [self.sites_count(), 3], false);
        let slice = unsafe { out.as_slice_mut()? };
        let source = self.frames.source();
        py.detach(|| source.read(frame, slice)).map_err(error)?;
        Ok(out)
    }

    fn __getitem__<'py>(&self, py: Python<'py>, key: &Bound<'py, PyAny>) -> PyResult<Bound<'py, PyAny>> {
        if let Ok(slice) = key.cast::<PySlice>() {
            let range = slice.indices(self.__len__() as isize)?;
            let chosen = (0..range.slicelength).map(|step| (range.start + step as isize * range.step) as usize).collect();
            return Ok(self.stacked(py, chosen)?.into_any());
        }
        Ok(self.frame(py, key.extract()?)?.into_any())
    }

    /// The `(len(indices), 3)` cartesian angstroms of the given sites of frame `index`, in that order.
    fn sites<'py>(&self, py: Python<'py>, index: isize, indices: &Bound<'py, PyAny>) -> PyResult<Bound<'py, PyAny>> {
        let frame = self.index(index)?;
        let numpy = py.import("numpy")?;
        let wanted: Vec<i64> = numpy.call_method1("asarray", (indices, "int64"))?.call_method1("reshape", (-1,))?.extract()?;
        let count = self.sites_count() as i64;
        let sites: Vec<u32> = wanted
            .iter()
            .map(|&site| u32::try_from(site).ok().filter(|_| site < count))
            .collect::<Option<_>>()
            .ok_or_else(|| PyIndexError::new_err(format!("a site index outside 0..{count}")))?;
        let mut out = vec![0.0; 3 * sites.len()];
        let source = self.frames.source();
        py.detach(|| source.read_sites(frame, &sites, &mut out)).map_err(error)?;
        rows(py, out)
    }

    /// What frame `index` says it computed, as written: `energy`, `forces` `(sites, 3)` eV/A, and a
    /// `stress` (eV/A^3) or `virial` (eV) as the 6 or 9 numbers the comment line gives.
    fn properties<'py>(&self, py: Python<'py>, index: isize) -> PyResult<Bound<'py, PyDict>> {
        let frame = self.index(index)?;
        let found = PyDict::new(py);
        let Frames::Extxyz(file) = &*self.frames else {
            for name in ["energy", "forces", "stress", "virial"] {
                found.set_item(name, py.None())?;
            }
            return Ok(found);
        };
        let computed = py.detach(|| file.computed(frame)).map_err(error)?;
        found.set_item("energy", computed.energy)?;
        found.set_item("forces", computed.forces.map(|forces| rows(py, forces)).transpose()?)?;
        let (stress, virial) = match computed.tensor {
            Some(Tensor::Stress(values)) => (Some(values), None),
            Some(Tensor::Virial(values)) => (None, Some(values)),
            None => (None, None),
        };
        found.set_item("stress", stress.map(|values| PyArray1::from_vec(py, values)))?;
        found.set_item("virial", virial.map(|values| PyArray1::from_vec(py, values)))?;
        Ok(found)
    }

    /// Every frame's comment-line values at once, or `None` for a format without them: `energy`
    /// (NaN where absent) with `has_energy`, `tensor_kind` (0 none, 1 stress, 2 virial), the first
    /// nine `tensor` numbers with `tensor_count`, and `has_forces`.
    fn summary<'py>(&self, py: Python<'py>) -> PyResult<Option<Bound<'py, PyDict>>> {
        let Frames::Extxyz(file) = &*self.frames else { return Ok(None) };
        let summaries = py.detach(|| file.summaries()).map_err(error)?;
        let found = PyDict::new(py);
        let energy = summaries.iter().map(|(computed, _)| computed.energy.unwrap_or(f64::NAN));
        found.set_item("energy", PyArray1::from_iter(py, energy))?;
        found.set_item("has_energy", PyArray1::from_iter(py, summaries.iter().map(|(computed, _)| computed.energy.is_some())))?;
        let kinds = summaries.iter().map(|(computed, _)| match computed.tensor {
            None => 0u8,
            Some(Tensor::Stress(_)) => 1,
            Some(Tensor::Virial(_)) => 2,
        });
        found.set_item("tensor_kind", PyArray1::from_iter(py, kinds))?;
        let values = |computed: &crate::extxyz::Computed| match &computed.tensor {
            Some(Tensor::Stress(values) | Tensor::Virial(values)) => values.clone(),
            None => Vec::new(),
        };
        let mut tensor = vec![0.0; 9 * summaries.len()];
        for ((computed, _), slot) in summaries.iter().zip(tensor.chunks_mut(9)) {
            let given = values(computed);
            slot[..given.len().min(9)].copy_from_slice(&given[..given.len().min(9)]);
        }
        found.set_item("tensor", PyArray1::from_vec(py, tensor).reshape([summaries.len(), 9])?)?;
        found.set_item("tensor_count", PyArray1::from_iter(py, summaries.iter().map(|(computed, _)| values(computed).len() as i64)))?;
        found.set_item("has_forces", PyArray1::from_iter(py, summaries.iter().map(|&(_, forces)| forces)))?;
        Ok(Some(found))
    }
}

/// The frames of the trajectory at `path`, read in place. `topology`, the file the trajectory is
/// read with, joins `paths`, the run's inputs; when it is a format read here, its site count must
/// match.
#[pyfunction]
#[pyo3(signature = (path, topology = None))]
pub fn open_frames(py: Python<'_>, path: PathBuf, topology: Option<PathBuf>) -> PyResult<NativeFrames> {
    let frames = py.detach(|| opened(&path)).map_err(error)?;
    let mut paths = vec![path.clone()];
    if let Some(topology) = topology {
        if crate::Format::of(&topology.to_string_lossy()).is_none() {
            paths.push(topology);
            return Ok(NativeFrames { frames, path, paths });
        }
        let structure = py.detach(|| crate::read_structure_path(&topology)).map_err(error)?;
        if structure.sites.len() != frames.source().sites() {
            return Err(PyValueError::new_err(format!(
                "{} holds {} sites and {} holds {}; a topology names the trajectory's own sites",
                topology.display(),
                structure.sites.len(),
                path.display(),
                frames.source().sites()
            )));
        }
        paths.push(topology);
    }
    Ok(NativeFrames { frames, path, paths })
}
