//! Fractional coordinates computed with the arithmetic of pymatgen-core's `neighbors.pyx`
//! (MIT, Copyright (c) 2011-2012 MIT & The Regents of the University of California, through Lawrence Berkeley
//! National Laboratory; revision v2026.8.13). Every sum is taken in the order that file takes it, so a site's
//! wrapped position, and therefore every distance read off it, is the one `Structure.get_neighbor_list` reads.

pub type Matrix = [[f64; 3]; 3];

/// The 3x3 inverse by cofactor expansion, term for term as `matrix_inv` in `neighbors.pyx`.
pub fn inverse(m: &Matrix) -> Matrix {
    let [[m00, m01, m02], [m10, m11, m12], [m20, m21, m22]] = *m;
    let inv_det = 1.0 / (m00 * (m11 * m22 - m12 * m21) + m01 * (m12 * m20 - m10 * m22) + m02 * (m10 * m21 - m11 * m20));
    [
        [
            (m11 * m22 - m12 * m21) * inv_det,
            (m02 * m21 - m01 * m22) * inv_det,
            (m01 * m12 - m02 * m11) * inv_det,
        ],
        [
            (m12 * m20 - m10 * m22) * inv_det,
            (m00 * m22 - m02 * m20) * inv_det,
            (m02 * m10 - m00 * m12) * inv_det,
        ],
        [
            (m10 * m21 - m11 * m20) * inv_det,
            (m01 * m20 - m00 * m21) * inv_det,
            (m00 * m11 - m01 * m10) * inv_det,
        ],
    ]
}

/// `row @ m` for one row, as `matmul` in `neighbors.pyx` sums it.
pub fn row_times(row: [f64; 3], m: &Matrix) -> [f64; 3] {
    let [a, b, c] = row;
    [
        a * m[0][0] + b * m[1][0] + c * m[2][0],
        a * m[0][1] + b * m[1][1] + c * m[2][1],
        a * m[0][2] + b * m[1][2] + c * m[2][2],
    ]
}

/// The lattice point `image` plus a position inside the cell, summed as the image loop in `neighbors.pyx`.
pub fn translated(image: [i32; 3], lattice: &Matrix, in_cell: [f64; 3]) -> [f64; 3] {
    let [i, j, k] = image.map(f64::from);
    let along = |d: usize| i * lattice[0][d] + j * lattice[1][d] + k * lattice[2][d] + in_cell[d];
    [along(0), along(1), along(2)]
}

/// Squared length of `point - centre`, summed as the distance loop in `neighbors.pyx`.
pub fn squared_distance(point: [f64; 3], centre: [f64; 3]) -> f64 {
    let d0 = point[0] - centre[0];
    let d1 = point[1] - centre[1];
    let d2 = point[2] - centre[2];
    d0 * d0 + d1 * d1 + d2 * d2
}

/// A site's fractional coordinates folded into the cell along periodic axes, and the whole cells removed.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Folded {
    pub wrapped: [f64; 3],
    pub cells: [i32; 3],
}

pub fn fold(fractional: [f64; 3], periodic: [bool; 3]) -> Folded {
    let mut wrapped = fractional;
    let mut cells = [0; 3];
    for axis in 0..3 {
        if periodic[axis] {
            let inside = fractional[axis] - fractional[axis].floor();
            wrapped[axis] = inside;
            cells[axis] = (fractional[axis] - inside).round_ties_even() as i32;
        }
    }
    Folded { wrapped, cells }
}

/// How far, in fractional units along each axis, a sphere of `radius` reaches: `radius * |column of the inverse|`.
pub fn fractional_reach(inverse: &Matrix, radius: f64) -> [f64; 3] {
    let column = |axis: usize| (0..3).map(|row| inverse[row][axis] * inverse[row][axis]).sum::<f64>().sqrt();
    [column(0) * radius, column(1) * radius, column(2) * radius]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inverse_undoes_the_lattice() {
        let lattice = [[10.0, 0.0, 0.0], [3.0, 9.0, 0.0], [1.0, 2.0, 8.0]];
        let back = row_times(row_times([1.0, 2.0, 3.0], &inverse(&lattice)), &lattice);
        for (value, expected) in back.iter().zip([1.0, 2.0, 3.0]) {
            assert!((value - expected).abs() < 1e-12);
        }
    }

    #[test]
    fn fold_keeps_non_periodic_axes() {
        let folded = fold([-0.25, 1.5, 2.25], [true, true, false]);
        assert_eq!(folded.wrapped, [0.75, 0.5, 2.25]);
        assert_eq!(folded.cells, [-1, 1, 0]);
    }
}
