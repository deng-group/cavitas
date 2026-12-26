//! The convex hull of a handful of points, as `scipy.spatial.ConvexHull` gives it: the same Qhull, the same
//! options, the facets read in the same order (`csrc/hull.c`).

#[cfg(not(target_arch = "wasm32"))]
use std::os::raw::{c_double, c_int};

#[cfg(not(target_arch = "wasm32"))]
extern "C" {
    fn cavitas_hull(points: *mut c_double, count: c_int, faces: *mut c_int, normals: *mut c_double, capacity: c_int) -> c_int;
}

/// A hull's triangles, as indices into the points it was given, and each triangle's outward unit normal as Qhull
/// reports it.
#[derive(Clone, Debug, PartialEq)]
pub struct Hull {
    pub simplices: Vec<[u32; 3]>,
    pub normals: Vec<[f64; 3]>,
}

/// The hull of `points`, or `None` where scipy's `ConvexHull` raises: points that enclose no volume, fewer than four,
/// or a coordinate that is not a number.
#[cfg(not(target_arch = "wasm32"))]
pub fn convex_hull(points: &[[f64; 3]]) -> Option<Hull> {
    if points.is_empty() || points.iter().flatten().any(|value| value.is_nan()) {
        return None;
    }
    let mut flat: Vec<f64> = points.iter().flatten().copied().collect();
    let capacity = 2 * points.len() + 8;
    let mut faces = vec![0 as c_int; 3 * capacity];
    let mut normals = vec![0.0; 3 * capacity];
    let found = unsafe {
        cavitas_hull(flat.as_mut_ptr(), points.len() as c_int, faces.as_mut_ptr(), normals.as_mut_ptr(), capacity as c_int)
    };
    if found < 0 {
        return None;
    }
    let found = found as usize;
    Some(Hull {
        simplices: (0..found).map(|at| [0, 1, 2].map(|i| faces[3 * at + i] as u32)).collect(),
        normals: (0..found).map(|at| [0, 1, 2].map(|i| normals[3 * at + i])).collect(),
    })
}

#[cfg(target_arch = "wasm32")]
pub fn convex_hull(_: &[[f64; 3]]) -> Option<Hull> {
    unreachable!("a browser build has no Qhull; its scenes leave their polyhedra unbuilt")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_octahedron_has_eight_faces_pointing_out() {
        let points = [[1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0]];
        let hull = convex_hull(&points).expect("an octahedron encloses a volume");
        assert_eq!(hull.simplices.len(), 8);
        for (face, normal) in hull.simplices.iter().zip(&hull.normals) {
            let centre: f64 = (0..3).map(|axis| face.iter().map(|&at| points[at as usize][axis]).sum::<f64>() * normal[axis]).sum();
            assert!(centre > 0.0);
        }
    }

    #[test]
    fn flat_points_have_no_hull() {
        let square = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [1.0, 1.0, 0.0], [0.5, 0.5, 0.0]];
        assert_eq!(convex_hull(&square), None);
        assert_eq!(convex_hull(&square[..3]), None);
    }

    #[test]
    fn hulls_on_many_threads_do_not_interfere() {
        use rayon::prelude::*;
        let points = [[1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0]];
        let first = convex_hull(&points);
        assert!((0..2000).into_par_iter().all(|_| convex_hull(&points) == first));
    }
}
