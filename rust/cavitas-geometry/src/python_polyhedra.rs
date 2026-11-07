//! `cavitas_native.geometry.polyhedron_corners` and `polyhedra`: whole arrays in, columns out.

use numpy::ndarray::{Array1, Array2};
use numpy::{IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use crate::polyhedra::{corners, solids, Corners, Pair};
use crate::python::matrix;

fn rows<'a, const WIDTH: usize>(array: &'a PyReadonlyArray2<'_, i32>, name: &str) -> PyResult<&'a [i32]> {
    if array.shape()[1] != WIDTH {
        return Err(PyValueError::new_err(format!("{name} must be an (n, {WIDTH}) int32 array")));
    }
    array.as_slice().map_err(|_| PyValueError::new_err(format!("{name} must be C-contiguous int32")))
}

fn pairs<const WIDTH: usize>(flat: &[i32], sites: usize) -> PyResult<impl Iterator<Item = Pair> + '_> {
    if flat.chunks_exact(WIDTH).any(|row| row[0] < 0 || row[1] < 0 || row[0] as usize >= sites || row[1] as usize >= sites) {
        return Err(PyValueError::new_err("a pair names a site outside the structure"));
    }
    Ok(flat.chunks_exact(WIDTH).map(|row| {
        let hop = if WIDTH == 5 { [row[2], row[3], row[4]] } else { [0; 3] };
        (row[0] as u32, row[1] as u32, hop)
    }))
}

type CornerColumns<'py> =
    (Bound<'py, PyArray1<i64>>, Bound<'py, PyArray1<i64>>, Bound<'py, PyArray2<i64>>, Bound<'py, PyArray1<i64>>, Bound<'py, PyArray1<i64>>);

/// Each centre's corners as `coordination_polyhedra` lists them: every bond read from both ends (`bonds`, then
/// `cross`), then every declined contact read from both ends. Returns `starts` (a centre each and one past the last),
/// the corner sites, their hops (n, 3), and per centre how many came from bonds and from declined contacts.
///
/// `centres` are site indices in the order the solids are wanted; `bonds` is (B, 2), `cross` and `declined` are
/// (C, 5) rows of first, second and the hop.
#[pyfunction]
fn polyhedron_corners<'py>(
    py: Python<'py>,
    sites: usize,
    centres: PyReadonlyArray1<'py, i64>,
    bonds: PyReadonlyArray2<'py, i32>,
    cross: PyReadonlyArray2<'py, i32>,
    declined: PyReadonlyArray2<'py, i32>,
) -> PyResult<CornerColumns<'py>> {
    let centres = centres.as_slice().map_err(|_| PyValueError::new_err("centres must be contiguous int64"))?;
    let mut centre_of = vec![u32::MAX; sites];
    for (at, &site) in centres.iter().enumerate() {
        if site < 0 || site as usize >= sites || centre_of[site as usize] != u32::MAX {
            return Err(PyValueError::new_err("centres must be distinct sites of the structure"));
        }
        centre_of[site as usize] = at as u32;
    }
    let (bonds, cross, declined) = (rows::<2>(&bonds, "bonds")?, rows::<5>(&cross, "cross")?, rows::<5>(&declined, "declined")?);
    let (bonds, cross, declined) = (pairs::<2>(bonds, sites)?, pairs::<5>(cross, sites)?, pairs::<5>(declined, sites)?);
    let found = py.detach(|| corners(&centre_of, centres.len(), bonds.chain(cross), declined));
    let hops: Vec<i64> = found.hop.iter().flatten().map(|&value| value as i64).collect();
    let count = found.site.len();
    Ok((
        found.starts.iter().map(|&at| at as i64).collect::<Vec<_>>().into_pyarray(py),
        found.site.iter().map(|&at| at as i64).collect::<Vec<_>>().into_pyarray(py),
        Array2::from_shape_vec((count, 3), hops).expect("three components a hop").into_pyarray(py),
        found.bonded.iter().map(|&at| at as i64).collect::<Vec<_>>().into_pyarray(py),
        found.declined.iter().map(|&at| at as i64).collect::<Vec<_>>().into_pyarray(py),
    ))
}

type SolidColumns<'py> = (
    Bound<'py, PyArray1<i64>>,
    Bound<'py, PyArray1<i64>>,
    Bound<'py, PyArray2<f64>>,
    Bound<'py, PyArray2<i32>>,
    Bound<'py, PyArray1<i64>>,
    Bound<'py, PyArray2<u32>>,
);

/// The solid of every centre with at least `min_vertices` corners that enclose a volume, from the corners
/// `polyhedron_corners` lists: which centre each stands on (its position in `starts`), `vertex_start`, the
/// vertices (n, 3), the corners as site and hop (n, 4, int32), `face_start`, and the faces (m, 3, uint32), each indexing its own
/// solid's vertices and wound outwards. The hull is scipy's `ConvexHull`: the same Qhull, read the same way.
#[pyfunction]
#[pyo3(signature = (coordinates, lattice, starts, site, hop, min_vertices))]
fn polyhedra<'py>(
    py: Python<'py>,
    coordinates: PyReadonlyArray2<'py, f64>,
    lattice: PyReadonlyArray2<'py, f64>,
    starts: PyReadonlyArray1<'py, i64>,
    site: PyReadonlyArray1<'py, i64>,
    hop: PyReadonlyArray2<'py, i64>,
    min_vertices: usize,
) -> PyResult<SolidColumns<'py>> {
    let lattice = matrix(lattice)?;
    let sites = coordinates.shape()[0];
    let coordinates = coordinates
        .as_slice()
        .map_err(|_| PyValueError::new_err("coordinates must be a C-contiguous (N, 3) float64 array"))?;
    let refused = || PyValueError::new_err("starts, site and hop must be contiguous int64 corners as polyhedron_corners gives");
    let (starts, site, hop) = (
        starts.as_slice().map_err(|_| refused())?,
        site.as_slice().map_err(|_| refused())?,
        hop.as_slice().map_err(|_| refused())?,
    );
    if starts.first() != Some(&0)
        || starts.windows(2).any(|pair| pair[1] < pair[0])
        || *starts.last().unwrap() as usize != site.len()
        || hop.len() != 3 * site.len()
        || site.iter().any(|&at| at < 0 || at as usize >= sites)
    {
        return Err(refused());
    }
    let corners = Corners {
        starts: starts.iter().map(|&at| at as usize).collect(),
        site: site.iter().map(|&at| at as u32).collect(),
        hop: hop.chunks_exact(3).map(|row| [row[0] as i32, row[1] as i32, row[2] as i32]).collect(),
        ..Corners::default()
    };
    let found = py.detach(|| solids(coordinates, &lattice, &corners, min_vertices));
    drop(corners);
    let (vertices, faces) = (found.vertices.len() / 3, found.faces.len() / 3);
    Ok((
        found.centre.iter().map(|&at| at as i64).collect::<Vec<_>>().into_pyarray(py),
        Array1::from(found.vertex_start).into_pyarray(py),
        Array2::from_shape_vec((vertices, 3), found.vertices).expect("xyz").into_pyarray(py),
        Array2::from_shape_vec((vertices, 4), found.corners).expect("site and hop").into_pyarray(py),
        Array1::from(found.face_start).into_pyarray(py),
        Array2::from_shape_vec((faces, 3), found.faces).expect("three corners a face").into_pyarray(py),
    ))
}

pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(polyhedron_corners, module)?)?;
    module.add_function(wrap_pyfunction!(polyhedra, module)?)?;
    Ok(())
}
