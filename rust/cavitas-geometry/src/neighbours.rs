//! A periodic cell list over a triclinic cell, reaching any number of images.
//!
//! Sites are binned by their wrapped fractional coordinates, so a bin is a parallelepiped of the cell and the
//! bins a sphere can touch are found per axis from its fractional reach. The binning only chooses candidates:
//! every distance is computed with pymatgen's own arithmetic (`lattice.rs`), so the pairs found within a radius
//! are the pairs `Structure.get_neighbor_list` finds.

use cavitas_core::Cell;
use crate::parallel::map_indices;
use crate::lattice::{fold, fractional_reach, inverse, row_times, squared_distance, translated, Folded, Matrix};

/// Bins beyond this many per site cost memory and find nothing more.
const BINS_PER_SITE: usize = 2;

/// Room left in a bin's width and a sphere's reach for rounding in the fractional coordinates.
const SLACK: f64 = 1e-6;

#[derive(Clone, Copy, Debug)]
struct Axis {
    periodic: bool,
    low: f64,
    width: f64,
    bins: i64,
    reach: f64,
}

impl Axis {
    fn bin(&self, coordinate: f64) -> i64 {
        (((coordinate - self.low) / self.width).floor() as i64).clamp(0, self.bins - 1)
    }

    /// The unwrapped bins a centre at `coordinate` reaches; along a periodic axis bin `u` is bin `u mod bins`
    /// of the cell `u div bins` cells away.
    fn reached(&self, coordinate: f64) -> (i64, i64) {
        let reach = self.reach * (1.0 + SLACK) + 1e-12;
        let low = ((coordinate - reach - self.low) / self.width).floor() as i64;
        let high = ((coordinate + reach - self.low) / self.width).floor() as i64;
        if self.periodic {
            (low, high)
        } else {
            (low.max(0), high.min(self.bins - 1))
        }
    }
}

/// One neighbour of a centre: the other site, the lattice image of its copy, and the distance to that copy.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Neighbour {
    pub site: u32,
    pub image: [i32; 3],
    pub distance: f64,
}

/// Every site binned once, ready to answer neighbour queries out to `reach` from any of them.
pub struct PeriodicGrid<'a> {
    cartesian: &'a [f64],
    lattice: Matrix,
    inverse: Matrix,
    origin: [f64; 3],
    periodic: [bool; 3],
    axes: [Axis; 3],
    /// Per bin, where its slots start; slots are sites in bin order.
    starts: Vec<usize>,
    slot_site: Vec<u32>,
    slot_in_cell: Vec<[f64; 3]>,
    site_cells: Vec<[i32; 3]>,
}

impl<'a> PeriodicGrid<'a> {
    pub fn new(cartesian: &'a [f64], cell: &Cell, reach: f64) -> Self {
        let count = cartesian.len() / 3;
        let lattice = cell.lattice;
        let inverse = inverse(&lattice);
        let periodic = cell.periodic;
        let origin = cell.origin;
        let folded = |site: usize| fold(row_times(position(cartesian, site, origin), &inverse), periodic);
        let axes = axes(count, &folded, periodic, fractional_reach(&inverse, reach));
        let bin_of = |wrapped: [f64; 3]| {
            let [a, b, c] = [0, 1, 2].map(|axis| axes[axis].bin(wrapped[axis]));
            ((a * axes[1].bins + b) * axes[2].bins + c) as u32
        };
        let site_cells = map_indices(count, |site| folded(site).cells);
        let bins = map_indices(count, |site| bin_of(folded(site).wrapped));
        let total = (axes[0].bins * axes[1].bins * axes[2].bins) as usize;
        let mut starts = vec![0usize; total + 1];
        for &bin in &bins {
            starts[bin as usize + 1] += 1;
        }
        for bin in 0..total {
            starts[bin + 1] += starts[bin];
        }
        let mut next = starts.clone();
        let mut slot_site = vec![0u32; count];
        for (site, &bin) in bins.iter().enumerate() {
            slot_site[next[bin as usize]] = site as u32;
            next[bin as usize] += 1;
        }
        drop((bins, next));
        let slot_in_cell = map_indices(count, |slot| row_times(folded(slot_site[slot] as usize).wrapped, &lattice));
        PeriodicGrid { cartesian, lattice, inverse, origin, periodic, axes, starts, slot_site, slot_in_cell, site_cells }
    }

    pub fn len(&self) -> usize {
        self.site_cells.len()
    }

    pub fn is_empty(&self) -> bool {
        self.site_cells.is_empty()
    }

    /// Calls `visit` for every copy of every site within the grid's reach of `centre`, itself excepted, with
    /// the distance as pymatgen computes it. Copies at exactly the reach or beyond may or may not be visited;
    /// the caller tests the distance it needs.
    pub fn for_each_neighbour(&self, centre: usize, mut visit: impl FnMut(Neighbour)) {
        let at = position(self.cartesian, centre, self.origin);
        let folded = fold(row_times(at, &self.inverse), self.periodic);
        let ranges = [0, 1, 2].map(|axis| self.axes[axis].reached(folded.wrapped[axis]));
        for u0 in ranges[0].0..=ranges[0].1 {
            for u1 in ranges[1].0..=ranges[1].1 {
                for u2 in ranges[2].0..=ranges[2].1 {
                    let unwrapped = [u0, u1, u2];
                    let mut bin = 0usize;
                    let mut cells = folded.cells;
                    for axis in 0..3 {
                        let bins = self.axes[axis].bins;
                        bin = bin * bins as usize + unwrapped[axis].rem_euclid(bins) as usize;
                        cells[axis] += unwrapped[axis].div_euclid(bins) as i32;
                    }
                    for slot in self.starts[bin]..self.starts[bin + 1] {
                        let site = self.slot_site[slot];
                        let other_cells = self.site_cells[site as usize];
                        let image = [0, 1, 2].map(|axis| cells[axis] - other_cells[axis]);
                        if site as usize == centre && image == [0, 0, 0] {
                            continue;
                        }
                        let point = translated(cells, &self.lattice, self.slot_in_cell[slot]);
                        let distance = squared_distance(point, at).sqrt();
                        visit(Neighbour { site, image, distance });
                    }
                }
            }
        }
    }
}

/// A site's stored cartesian, less the cell's origin. With the origin at zero it is the stored value exactly.
fn position(cartesian: &[f64], site: usize, origin: [f64; 3]) -> [f64; 3] {
    [0, 1, 2].map(|axis| cartesian[3 * site + axis] - origin[axis])
}

fn axes(count: usize, folded: &(impl Fn(usize) -> Folded + Sync), periodic: [bool; 3], reach: [f64; 3]) -> [Axis; 3] {
    let mut axes = [0, 1, 2].map(|axis| {
        let (low, span) = if periodic[axis] {
            (0.0, 1.0)
        } else {
            let values = (0..count).map(|site| folded(site).wrapped[axis]);
            let low = values.clone().fold(f64::INFINITY, f64::min);
            let high = values.fold(f64::NEG_INFINITY, f64::max);
            if low.is_finite() { (low, (high - low).max(f64::MIN_POSITIVE)) } else { (0.0, 1.0) }
        };
        let bins = ((span / (reach[axis] * (1.0 + SLACK))).floor() as i64).max(1);
        Axis { periodic: periodic[axis], low, width: span / bins as f64, bins, reach: reach[axis] }
    });
    let budget = (BINS_PER_SITE * count.max(1)) as f64;
    let total = axes.iter().map(|axis| axis.bins as f64).product::<f64>();
    if total > budget {
        let factor = (total / budget).cbrt();
        for axis in &mut axes {
            let span = axis.width * axis.bins as f64;
            axis.bins = ((axis.bins as f64 / factor).floor() as i64).max(1);
            axis.width = span / axis.bins as f64;
        }
    }
    axes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cubic(edge: f64) -> Cell {
        Cell { lattice: [[edge, 0.0, 0.0], [0.0, edge, 0.0], [0.0, 0.0, edge]], origin: [0.0; 3], periodic: [true; 3] }
    }

    fn within(grid: &PeriodicGrid, centre: usize, radius: f64) -> Vec<(u32, [i32; 3])> {
        let mut found = Vec::new();
        grid.for_each_neighbour(centre, |neighbour| {
            if neighbour.distance < radius {
                found.push((neighbour.site, neighbour.image));
            }
        });
        found.sort();
        found
    }

    #[test]
    fn a_lone_site_in_a_small_cell_sees_its_own_images() {
        let cartesian = [0.5, 0.5, 0.5];
        let grid = PeriodicGrid::new(&cartesian, &cubic(2.0), 2.1);
        let images = within(&grid, 0, 2.1);
        assert_eq!(images.len(), 6);
        assert!(images.contains(&(0, [0, 0, 1])) && images.contains(&(0, [-1, 0, 0])));
    }

    #[test]
    fn a_reach_of_many_cells_finds_every_image() {
        let cartesian = [0.0, 0.0, 0.0];
        let grid = PeriodicGrid::new(&cartesian, &cubic(1.0), 2.5);
        let expected = (-2i32..=2)
            .flat_map(|a| (-2i32..=2).flat_map(move |b| (-2i32..=2).map(move |c| [a, b, c])))
            .filter(|image| *image != [0, 0, 0] && image.iter().map(|v| v * v).sum::<i32>() < 7)
            .count();
        assert_eq!(within(&grid, 0, 2.5).len(), expected);
    }

    #[test]
    fn a_pair_across_the_face_is_found_once_with_its_image() {
        let cartesian = [0.1, 5.0, 5.0, 9.9, 5.0, 5.0];
        let grid = PeriodicGrid::new(&cartesian, &cubic(10.0), 1.0);
        assert_eq!(within(&grid, 0, 1.0), vec![(1, [-1, 0, 0])]);
    }

    #[test]
    fn a_site_stored_outside_the_cell_keeps_its_own_image() {
        let cartesian = [10.1, 5.0, 5.0, 9.9, 5.0, 5.0];
        let grid = PeriodicGrid::new(&cartesian, &cubic(10.0), 1.0);
        assert_eq!(within(&grid, 0, 1.0), vec![(1, [0, 0, 0])]);
    }
}
