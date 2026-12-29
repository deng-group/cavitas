//! Clearance and ownership on a cell's grid, block by block: the compiled form of `cavitas/cavity/engine/fields.py`.
//! Inside a block of radius R an atom can set the clearance only if its surface is at most 2 R farther from the
//! middle than the nearest, and an empty sphere can be the deepest only within the matching bound on its power,
//! so each block meets a short list and no grid point is stored.
use crate::python_cavity::CavityKernels;
use numpy::ndarray::Array3;
use numpy::{IntoPyArray, PyArray3, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;

const BLOCK: usize = 6;
type V3 = [f64; 3];
type Fields<'py> = (Bound<'py, PyArray3<f32>>, Bound<'py, PyArray3<i32>>);

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

struct Scene {
    cell: [V3; 3],
    shape: [usize; 3],
    /// Atoms sorted by radius, so the least square distance is found per radius and only then turned into a clearance.
    atoms: Vec<(V3, f64)>,
    /// Empty spheres: centre, half of (radius squared less centre squared), node.
    spheres: Vec<(V3, f64, i32)>,
    floor: f64,
}

impl Scene {
    fn at(&self, index: V3) -> V3 {
        let f: V3 = std::array::from_fn(|k| index[k] / self.shape[k] as f64);
        std::array::from_fn(|k| f[0] * self.cell[0][k] + f[1] * self.cell[1][k] + f[2] * self.cell[2][k])
    }

    /// Fill the blocks of one slab (`BLOCK` planes along the first axis).
    fn slab(&self, first: usize, height: &mut [f32], owner: &mut [i32]) {
        let [_, ny, nz] = self.shape;
        let planes = height.len() / (ny * nz);
        let mut near: Vec<(V3, f64)> = Vec::new();
        let mut deep: Vec<(V3, f64, i32)> = Vec::new();
        for y0 in (0..ny).step_by(BLOCK) {
            for z0 in (0..nz).step_by(BLOCK) {
                let (y1, z1) = ((y0 + BLOCK).min(ny), (z0 + BLOCK).min(nz));
                let low = [first as f64, y0 as f64, z0 as f64];
                let high = [(first + planes) as f64, y1 as f64, z1 as f64];
                let middle = self.at(std::array::from_fn(|k| 0.5 * (low[k] + high[k])));
                let radius = (0..8)
                    .map(|c| {
                        let corner = self.at(std::array::from_fn(|k| if c >> k & 1 == 0 { low[k] } else { high[k] }));
                        let away = sub(corner, middle);
                        dot(away, away).sqrt()
                    })
                    .fold(0.0, f64::max);
                let mut nearest = f64::INFINITY;
                for &(p, r) in &self.atoms {
                    let away = sub(p, middle);
                    let reach = nearest + r;
                    let square = dot(away, away);
                    if square < reach * reach {
                        nearest = square.sqrt() - r;
                    }
                }
                near.clear();
                for &(p, r) in &self.atoms {
                    let away = sub(p, middle);
                    let reach = nearest + 2.0 * radius + r + 1e-9;
                    if reach > 0.0 && dot(away, away) <= reach * reach {
                        near.push((away, r));
                    }
                }
                deep.clear();
                if nearest + radius >= self.floor {
                    let mut best = (f64::NEG_INFINITY, [0.0; 3]);
                    for &(c, half, _) in &self.spheres {
                        let value = dot(c, middle) + half;
                        if value > best.0 {
                            best = (value, c);
                        }
                    }
                    for &(c, half, node) in &self.spheres {
                        let value = dot(c, middle) + half;
                        let away = sub(c, best.1);
                        if value + radius * dot(away, away).sqrt() + 1e-9 >= best.0 {
                            deep.push((sub(c, best.1), value - best.0, node));
                        }
                    }
                }
                for x in 0..planes {
                    for y in y0..y1 {
                        for z in z0..z1 {
                            let p = sub(self.at([(first + x) as f64 + 0.5, y as f64 + 0.5, z as f64 + 0.5]), middle);
                            let mut clear = f64::INFINITY;
                            let mut k = 0;
                            while k < near.len() {
                                let r = near[k].1;
                                let mut square = f64::INFINITY;
                                while k < near.len() && near[k].1 == r {
                                    let away = sub(near[k].0, p);
                                    square = square.min(dot(away, away));
                                    k += 1;
                                }
                                clear = clear.min(square.sqrt() - r);
                            }
                            let at = (x * ny + y) * nz + z;
                            height[at] = clear as f32;
                            if clear >= self.floor {
                                let mut best = (f64::NEG_INFINITY, -1);
                                for &(c, value, node) in &deep {
                                    let v = dot(c, p) + value;
                                    if v > best.0 {
                                        best = (v, node);
                                    }
                                }
                                owner[at] = best.1;
                            }
                        }
                    }
                }
            }
        }
    }
}

fn points(view: &PyReadonlyArray2<'_, f64>) -> Vec<V3> {
    view.as_array().rows().into_iter().map(|r| [r[0], r[1], r[2]]).collect()
}

#[pymethods]
impl CavityKernels {
    #[allow(clippy::too_many_arguments)]
    fn grid_fields<'py>(
        &self, py: Python<'py>, cell: PyReadonlyArray2<'py, f64>, shape: [usize; 3],
        positions: PyReadonlyArray2<'py, f64>, radii: PyReadonlyArray1<'py, f64>,
        centres: PyReadonlyArray2<'py, f64>, sphere_radii: PyReadonlyArray1<'py, f64>,
        nodes: PyReadonlyArray1<'py, i64>, floor: f64,
    ) -> PyResult<Fields<'py>> {
        if cell.shape() != [3, 3] || positions.shape() != [radii.len(), 3]
            || centres.shape() != [sphere_radii.len(), 3] || nodes.len() != sphere_radii.len() || shape.contains(&0)
        {
            return Err(PyValueError::new_err("cell (3,3), positions (M,3), radii (M,), centres (K,3), sphere radii and nodes (K,)"));
        }
        let mut atoms: Vec<_> = points(&positions).into_iter().zip(radii.as_array().iter().copied()).collect();
        atoms.sort_by(|a, b| a.1.total_cmp(&b.1));
        let spheres = points(&centres).into_iter().zip(sphere_radii.as_array().iter().zip(nodes.as_array().iter()))
            .map(|(c, (&r, &n))| (c, 0.5 * (r * r - dot(c, c)), n as i32)).collect();
        let rows = points(&cell);
        let scene = Scene { cell: [rows[0], rows[1], rows[2]], shape, atoms, spheres, floor };
        let plane = shape[1] * shape[2];
        let mut height = vec![0f32; shape[0] * plane];
        let mut owner = vec![-1i32; shape[0] * plane];
        py.detach(|| self.pool.install(|| {
            height.par_chunks_mut(BLOCK * plane).zip(owner.par_chunks_mut(BLOCK * plane)).enumerate()
                .for_each(|(i, (h, o))| scene.slab(i * BLOCK, h, o));
        }));
        let failed = |e: numpy::ndarray::ShapeError| PyValueError::new_err(e.to_string());
        Ok((Array3::from_shape_vec(shape, height).map_err(failed)?.into_pyarray(py),
            Array3::from_shape_vec(shape, owner).map_err(failed)?.into_pyarray(py)))
    }
}
