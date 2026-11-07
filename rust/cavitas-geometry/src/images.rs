//! The copy of one site nearest another, for pairs given by index: how long a known bond is in a later frame.

use cavitas_core::Cell;

use crate::lattice::{inverse, row_times};
use crate::parallel::map_indices;

/// For each pair `(first[k], second[k])`, the lattice image of `second`'s copy nearest `first`, and the distance.
///
/// The image is found by rounding the fractional separation and then trying every neighbouring image, so a
/// skewed cell cannot hand back a farther copy.
pub fn nearest_images(cartesian: &[f64], cell: &Cell, first: &[u32], second: &[u32]) -> Vec<([i32; 3], f64)> {
    let lattice = cell.lattice;
    let inverse = inverse(&lattice);
    let periodic = cell.periodic;
    let at = |site: u32| -> [f64; 3] { [0, 1, 2].map(|axis| cartesian[3 * site as usize + axis]) };
    map_indices(first.len(), |pair| {
        let (from, to) = (at(first[pair]), at(second[pair]));
        let separation = [0, 1, 2].map(|axis| to[axis] - from[axis]);
        let fractional = row_times(separation, &inverse);
        let rounded = [0, 1, 2].map(|axis| if periodic[axis] { -fractional[axis].round() as i32 } else { 0 });
        let mut best = (rounded, f64::INFINITY);
        let reach = periodic.map(|axis| if axis { 1 } else { 0 });
        for a in -reach[0]..=reach[0] {
            for b in -reach[1]..=reach[1] {
                for c in -reach[2]..=reach[2] {
                    let image = [rounded[0] + a, rounded[1] + b, rounded[2] + c];
                    let shift = row_times(image.map(f64::from), &lattice);
                    let length = (0..3).map(|axis| (separation[axis] + shift[axis]).powi(2)).sum::<f64>().sqrt();
                    if length < best.1 {
                        best = (image, length);
                    }
                }
            }
        }
        best
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pair_across_the_face_is_measured_through_it() {
        let cell = Cell {
            lattice: [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]],
            origin: [0.0; 3],
            periodic: [true; 3],
        };
        let found = nearest_images(&[0.5, 1.0, 1.0, 9.5, 1.0, 1.0], &cell, &[0], &[1]);
        assert_eq!(found[0].0, [-1, 0, 0]);
        assert!((found[0].1 - 1.0).abs() < 1e-12);
    }
}
