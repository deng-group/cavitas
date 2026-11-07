//! The bonds and the near misses of one search, written as columns.
//!
//! The search runs twice over the same cell list: once to count each run of centres' rows, once to write them into
//! columns allocated once at their full size. Growing a list a thread left the memory in that thread's arena once the
//! lists were joined: a quarter of a gigabyte kept at three million sites.

use rayon::prelude::*;

use cavitas_core::Cell;

use crate::bonds::{named_once, BondRow, CutoffTable};
use crate::neighbours::PeriodicGrid;

/// Centres handed to one parallel task.
const CHUNK: usize = 4096;

/// Bond rows and near-miss rows, five int32 values a row (first, second and the image's three components), and the
/// distance of each near miss.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ContactColumns {
    pub bonds: Vec<i32>,
    pub near: Vec<i32>,
    pub distances: Vec<f64>,
}

struct Search<'a> {
    grid: PeriodicGrid<'a>,
    species: &'a [u16],
    cutoffs: &'a CutoffTable,
    widened: CutoffTable,
}

impl Search<'_> {
    /// Calls `bond` or `near` for each pair of `centre`, as `contact_rows` takes them.
    fn visit(&self, centre: usize, mut bond: impl FnMut(BondRow), mut near: impl FnMut(BondRow, f64)) {
        let kind = self.species[centre];
        self.grid.for_each_neighbour(centre, |neighbour| {
            let other = self.species[neighbour.site as usize];
            let cutoff = self.cutoffs.cutoff(kind, other);
            if cutoff > 0.0 && named_once(centre as u32, &neighbour) {
                let row = (centre as u32, neighbour.site, neighbour.image);
                if neighbour.distance < cutoff {
                    bond(row);
                } else if neighbour.distance < self.widened.cutoff(kind, other) {
                    near(row, neighbour.distance);
                }
            }
        });
    }
}

fn write(slot: &mut [i32], (first, second, image): BondRow) {
    slot.copy_from_slice(&[first as i32, second as i32, image[0], image[1], image[2]]);
}

/// The bonds and the near misses, each once, each in the order `bond_rows` gives.
pub fn contact_columns(cartesian: &[f64], cell: &Cell, species: &[u16], cutoffs: &CutoffTable, envelope: f64) -> ContactColumns {
    let widened = CutoffTable { kinds: cutoffs.kinds, values: cutoffs.values.iter().map(|value| value * envelope).collect() };
    let reach = widened.reach(species).max(cutoffs.reach(species));
    if reach <= 0.0 || species.is_empty() {
        return ContactColumns::default();
    }
    let search = Search { grid: PeriodicGrid::new(cartesian, cell, reach), species, cutoffs, widened };
    let runs: Vec<(usize, usize)> = (0..species.len().div_ceil(CHUNK)).map(|run| (run * CHUNK, ((run + 1) * CHUNK).min(species.len()))).collect();
    let counts: Vec<(usize, usize)> = runs
        .par_iter()
        .map(|&(low, high)| {
            let (mut bonds, mut near) = (0, 0);
            for centre in low..high {
                search.visit(centre, |_| bonds += 1, |_, _| near += 1);
            }
            (bonds, near)
        })
        .collect();
    let (bond_total, near_total) = counts.iter().fold((0, 0), |sum, count| (sum.0 + count.0, sum.1 + count.1));
    let mut columns = ContactColumns { bonds: vec![0; 5 * bond_total], near: vec![0; 5 * near_total], distances: vec![0.0; near_total] };
    let mut tasks = Vec::with_capacity(runs.len());
    let (mut bonds, mut near, mut distances) = (&mut columns.bonds[..], &mut columns.near[..], &mut columns.distances[..]);
    for (&run, &(bond_count, near_count)) in runs.iter().zip(&counts) {
        let (bond_slice, bond_rest) = bonds.split_at_mut(5 * bond_count);
        let (near_slice, near_rest) = near.split_at_mut(5 * near_count);
        let (distance_slice, distance_rest) = distances.split_at_mut(near_count);
        tasks.push((run, bond_slice, near_slice, distance_slice));
        (bonds, near, distances) = (bond_rest, near_rest, distance_rest);
    }
    tasks.into_par_iter().for_each(|((low, high), bond_slots, near_slots, distance_slots)| {
        let (mut found_bonds, mut found_near) = (Vec::<BondRow>::new(), Vec::<(BondRow, f64)>::new());
        let (mut bond_at, mut near_at) = (0, 0);
        for centre in low..high {
            found_bonds.clear();
            found_near.clear();
            search.visit(centre, |row| found_bonds.push(row), |row, distance| found_near.push((row, distance)));
            found_bonds.sort_unstable();
            found_near.sort_unstable_by(|a, b| a.0.cmp(&b.0));
            for &row in &found_bonds {
                write(&mut bond_slots[5 * bond_at..5 * bond_at + 5], row);
                bond_at += 1;
            }
            for &(row, distance) in &found_near {
                write(&mut near_slots[5 * near_at..5 * near_at + 5], row);
                distance_slots[near_at] = distance;
                near_at += 1;
            }
        }
    });
    columns
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bonds::bond_rows;

    #[test]
    fn one_search_gives_the_bonds_and_the_widened_rows_less_the_bonds() {
        let mut state = 7u64;
        let mut next = || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (state >> 11) as f64 / (1u64 << 53) as f64
        };
        let cell = Cell { lattice: [[9.0, 0.0, 0.0], [2.0, 8.0, 0.0], [1.0, -1.5, 7.0]], origin: [0.0; 3], periodic: [true; 3] };
        let cartesian: Vec<f64> = (0..30_000).map(|_| next() * 9.0 - 1.0).collect();
        let species: Vec<u16> = (0..10_000).map(|site| (site % 3) as u16).collect();
        let table = CutoffTable { kinds: 3, values: vec![0.6, 0.7, 0.0, 0.7, 0.8, 0.5, 0.0, 0.5, 0.9] };
        let widened = CutoffTable { kinds: 3, values: table.values.iter().map(|value| value * 1.25).collect() };
        let found = contact_columns(&cartesian, &cell, &species, &table, 1.25);
        let flat = |rows: Vec<BondRow>| -> Vec<i32> {
            rows.into_iter().flat_map(|(a, b, i)| [a as i32, b as i32, i[0], i[1], i[2]]).collect()
        };
        let bonded = bond_rows(&cartesian, &cell, &species, &table);
        let listed: std::collections::HashSet<BondRow> = bonded.iter().copied().collect();
        let near: Vec<BondRow> = bond_rows(&cartesian, &cell, &species, &widened).into_iter().filter(|row| !listed.contains(row)).collect();
        assert_eq!(found.bonds, flat(bonded));
        assert_eq!(found.near, flat(near));
        assert!(!found.near.is_empty() && found.distances.len() == found.near.len() / 5);
    }
}
