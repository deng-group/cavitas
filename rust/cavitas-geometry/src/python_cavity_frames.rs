//! A collection of immutable frames sharing one bounded Rayon pool, usable concurrently from Python threads.
use crate::cavity_clearance::{Frame, WalkerQuery};
use crate::python_cavity::CavityKernels;
use numpy::ndarray::{Array1, Array2};
use numpy::{
    IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods,
};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;
use std::sync::{Arc, RwLock};

#[pyclass]
pub(crate) struct CavityFrames {
    pool: Arc<rayon::ThreadPool>,
    frames: RwLock<Vec<Option<Arc<Frame>>>>,
}
#[pymethods]
impl CavityKernels {
    fn frames(&self) -> CavityFrames {
        CavityFrames {
            pool: self.pool.clone(),
            frames: RwLock::new(Vec::new()),
        }
    }
}
fn error(message: &str) -> PyErr {
    PyValueError::new_err(message.to_owned())
}
type Values<'py> = (Bound<'py, PyArray1<f64>>, Bound<'py, PyArray1<bool>>);
type Points<'py> = (Bound<'py, PyArray2<f64>>, Bound<'py, PyArray1<bool>>);
type Neighbours<'py> = (
    Bound<'py, PyArray2<f64>>,
    Bound<'py, PyArray2<i64>>,
    Bound<'py, PyArray1<bool>>,
);
impl CavityFrames {
    fn inputs(
        &self,
        ids: PyReadonlyArray1<'_, i64>,
        points: PyReadonlyArray2<'_, f64>,
    ) -> PyResult<(Vec<Option<Arc<Frame>>>, Vec<(usize, [f64; 3])>)> {
        let frames = self
            .frames
            .read()
            .map_err(|_| error("frame collection poisoned"))?
            .clone();
        if points.shape() != [ids.len(), 3] {
            return Err(error("expected points (N,3) and frame ids (N,)"));
        }
        let jobs = ids
            .as_array()
            .iter()
            .zip(points.as_array().rows())
            .map(|(&id, p)| {
                if id < 0
                    || id as usize >= frames.len()
                    || frames[id as usize].is_none()
                    || p.iter().any(|x| !x.is_finite())
                {
                    return Err(error("invalid frame id or nonfinite query point"));
                }
                Ok((id as usize, [p[0], p[1], p[2]]))
            })
            .collect::<PyResult<Vec<_>>>()?;
        Ok((frames, jobs))
    }
}
#[pymethods]
impl CavityFrames {
    #[getter]
    fn threads(&self) -> usize {
        self.pool.current_num_threads()
    }

    #[getter]
    fn frame_count(&self) -> PyResult<usize> {
        Ok(self
            .frames
            .read()
            .map_err(|_| error("frame collection poisoned"))?
            .iter()
            .filter(|f| f.is_some())
            .count())
    }

    fn add(
        &self,
        py: Python<'_>,
        positions: PyReadonlyArray2<'_, f64>,
        radii: PyReadonlyArray1<'_, f64>,
    ) -> PyResult<usize> {
        if positions.shape() != [radii.len(), 3] || radii.len() < 25 {
            return Err(error(
                "expected at least 25 atoms, positions (M,3), radii (M,)",
            ));
        }
        if positions
            .as_array()
            .iter()
            .chain(radii.as_array().iter())
            .any(|x| !x.is_finite())
        {
            return Err(error("atoms and radii must be finite"));
        }
        let positions = positions
            .as_array()
            .rows()
            .into_iter()
            .map(|p| [p[0], p[1], p[2]])
            .collect();
        let radii = radii.as_array().to_vec();
        let frame = py.detach(|| Arc::new(Frame::new(positions, radii)));
        let mut frames = self
            .frames
            .write()
            .map_err(|_| error("frame collection poisoned"))?;
        if let Some(id) = frames.iter().position(Option::is_none) {
            frames[id] = Some(frame);
            Ok(id)
        } else {
            let id = frames.len();
            frames.push(Some(frame));
            Ok(id)
        }
    }
    fn indexed(&self, id: usize) -> PyResult<bool> {
        let frames = self
            .frames
            .read()
            .map_err(|_| error("frame collection poisoned"))?;
        let frame = frames
            .get(id)
            .and_then(Option::as_ref)
            .ok_or_else(|| error("invalid frame id"))?;
        Ok(frame.indexed())
    }

    fn remove(&self, id: usize) -> PyResult<()> {
        let mut frames = self
            .frames
            .write()
            .map_err(|_| error("frame collection poisoned"))?;
        if id >= frames.len() {
            return Err(error("invalid frame id"));
        }
        frames[id] = None;
        Ok(())
    }
    fn clearance<'py>(
        &self,
        py: Python<'py>,
        ids: PyReadonlyArray1<'py, i64>,
        points: PyReadonlyArray2<'py, f64>,
    ) -> PyResult<Values<'py>> {
        let (frames, jobs) = self.inputs(ids, points)?;
        let result: Vec<_> = py.detach(|| {
            self.pool.install(|| {
                jobs.par_iter()
                    .with_min_len(256)
                    .map_init(
                        || Vec::with_capacity(512),
                        |scratch, &(id, p)| frames[id].as_ref().unwrap().clearance(p, scratch),
                    )
                    .collect()
            })
        });
        Ok((
            Array1::from_iter(result.iter().map(|r| r.0)).into_pyarray(py),
            Array1::from_iter(result.iter().map(|r| r.1)).into_pyarray(py),
        ))
    }
    /// Independent contiguous runs of nearby queries; candidate caching never moves a sample.
    fn clearance_runs<'py>(
        &self,
        py: Python<'py>,
        ids: PyReadonlyArray1<'py, i64>,
        points: PyReadonlyArray2<'py, f64>,
        counts: PyReadonlyArray1<'py, i64>,
    ) -> PyResult<Values<'py>> {
        let (frames, jobs) = self.inputs(ids, points)?;
        let mut ranges = Vec::new();
        let mut start = 0usize;
        for &count in counts.as_array().iter() {
            if count <= 0 {
                return Err(error("run counts must be positive"));
            }
            let end = start
                .checked_add(count as usize)
                .ok_or_else(|| error("run count overflow"))?;
            if end > jobs.len() || jobs[start..end].iter().any(|j| j.0 != jobs[start].0) {
                return Err(error(
                    "each run must fit the query buffer and belong to one frame",
                ));
            }
            ranges.push(start..end);
            start = end;
        }
        if start != jobs.len() {
            return Err(error("run counts must sum to the number of points"));
        }
        let result: Vec<Vec<_>> = py.detach(|| {
            self.pool.install(|| {
                ranges
                    .par_iter()
                    .map(|range| {
                        let mut query = WalkerQuery::new();
                        jobs[range.clone()]
                            .iter()
                            .map(|&(id, p)| query.clearance(frames[id].as_ref().unwrap(), p))
                            .collect()
                    })
                    .collect()
            })
        });
        Ok((
            Array1::from_iter(result.iter().flatten().map(|r| r.0)).into_pyarray(py),
            Array1::from_iter(result.iter().flatten().map(|r| r.1)).into_pyarray(py),
        ))
    }
    fn query<'py>(
        &self,
        py: Python<'py>,
        ids: PyReadonlyArray1<'py, i64>,
        points: PyReadonlyArray2<'py, f64>,
        k: usize,
    ) -> PyResult<Neighbours<'py>> {
        if k != 6 && k != 24 {
            return Err(error("k must be 6 or 24"));
        }
        let (frames, jobs) = self.inputs(ids, points)?;
        let result: Vec<_> = py.detach(|| {
            self.pool.install(|| {
                jobs.par_iter()
                    .with_min_len(256)
                    .map_init(
                        || Vec::with_capacity(512),
                        |scratch, &(id, p)| {
                            let tied = frames[id].as_ref().unwrap().nearest(p, k, scratch);
                            (scratch.clone(), tied)
                        },
                    )
                    .collect()
            })
        });
        Ok((
            Array2::from_shape_vec(
                (jobs.len(), k),
                result
                    .iter()
                    .flat_map(|r| r.0.iter().map(|h| h.distance))
                    .collect(),
            )
            .unwrap()
            .into_pyarray(py),
            Array2::from_shape_vec(
                (jobs.len(), k),
                result
                    .iter()
                    .flat_map(|r| r.0.iter().map(|h| h.index as i64))
                    .collect(),
            )
            .unwrap()
            .into_pyarray(py),
            Array1::from_iter(result.iter().map(|r| r.1)).into_pyarray(py),
        ))
    }
    fn ascend<'py>(
        &self,
        py: Python<'py>,
        ids: PyReadonlyArray1<'py, i64>,
        points: PyReadonlyArray2<'py, f64>,
        step: f64,
        smallest: f64,
        flat: f64,
        rounds: usize,
    ) -> PyResult<Points<'py>> {
        if !step.is_finite()
            || step <= 0.
            || !smallest.is_finite()
            || smallest <= 0.
            || !flat.is_finite()
            || flat < 0.
        {
            return Err(error("invalid ascent parameters"));
        }
        let (frames, jobs) = self.inputs(ids, points)?;
        let result: Vec<_> = py.detach(|| {
            self.pool.install(|| {
                jobs.par_iter()
                    .with_min_len(16)
                    .map(|&(id, p)| {
                        frames[id]
                            .as_ref()
                            .unwrap()
                            .ascend(p, step, smallest, flat, rounds)
                    })
                    .collect()
            })
        });
        Ok((
            Array2::from_shape_vec((jobs.len(), 3), result.iter().flat_map(|r| r.0).collect())
                .unwrap()
                .into_pyarray(py),
            Array1::from_iter(result.iter().map(|r| r.1)).into_pyarray(py),
        ))
    }
    /// Cache the initial scipy/NumPy-selected surfaces, without changing any starting point.
    fn ascend_seeded<'py>(
        &self,
        py: Python<'py>,
        ids: PyReadonlyArray1<'py, i64>,
        points: PyReadonlyArray2<'py, f64>,
        surface: PyReadonlyArray2<'py, f64>,
        indices: PyReadonlyArray2<'py, i64>,
        step: f64,
        smallest: f64,
        flat: f64,
        rounds: usize,
    ) -> PyResult<Points<'py>> {
        if !step.is_finite()
            || step <= 0.
            || !smallest.is_finite()
            || smallest <= 0.
            || !flat.is_finite()
            || flat < 0.
        {
            return Err(error("invalid ascent parameters"));
        }
        let (frames, jobs) = self.inputs(ids, points)?;
        if surface.shape() != [jobs.len(), 6] || indices.shape() != [jobs.len(), 6] {
            return Err(error("seed surfaces and indices must be (N,6)"));
        }
        let surface = surface.as_array();
        let indices = indices.as_array();
        let mut seeds = Vec::with_capacity(jobs.len());
        for (i, &(id, _)) in jobs.iter().enumerate() {
            let count = frames[id].as_ref().unwrap().positions.len();
            if indices.row(i).iter().any(|&j| j < 0 || j as usize >= count)
                || surface.row(i).iter().any(|x| !x.is_finite())
            {
                return Err(error("invalid seed surface or atom index"));
            }
            seeds.push((
                std::array::from_fn(|j| surface[[i, j]]),
                std::array::from_fn(|j| indices[[i, j]] as usize),
            ));
        }
        let result: Vec<_> = py.detach(|| {
            self.pool.install(|| {
                jobs.par_iter()
                    .zip(&seeds)
                    .with_min_len(16)
                    .map(|(&(id, p), &seed)| {
                        frames[id].as_ref().unwrap().ascend_seeded(
                            p,
                            step,
                            smallest,
                            flat,
                            rounds,
                            Some(seed),
                        )
                    })
                    .collect()
            })
        });
        Ok((
            Array2::from_shape_vec((jobs.len(), 3), result.iter().flat_map(|r| r.0).collect())
                .unwrap()
                .into_pyarray(py),
            Array1::from_iter(result.iter().map(|r| r.1)).into_pyarray(py),
        ))
    }
    fn partition6<'py>(
        &self,
        py: Python<'py>,
        values: PyReadonlyArray2<'py, f64>,
    ) -> PyResult<Bound<'py, PyArray2<i64>>> {
        if values.shape()[1] != 24 {
            return Err(error("expected (N,24) values"));
        }
        let rows: Vec<i64> = values
            .as_array()
            .rows()
            .into_iter()
            .flat_map(|row| {
                let values = std::array::from_fn(|j| row[j]);
                let (ix, ok) = crate::cavity_clearance::partition6(&values);
                ix[..6]
                    .iter()
                    .map(|&i| if ok { i as i64 } else { -1 })
                    .collect::<Vec<_>>()
            })
            .collect();
        Ok(Array2::from_shape_vec((values.shape()[0], 6), rows)
            .unwrap()
            .into_pyarray(py))
    }
}
pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_class::<CavityFrames>()
}
