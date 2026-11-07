//! Bonds perceived from a table of pair cutoffs, row for row as `cavitas.topology.periodic_topology` makes them.
//!
//! A pair is bonded when its distance is below its cutoff and the cutoff is positive. Each bond is named once:
//! the lower site first, or a site bonded to its own copy with the copy's image pointing forward (its first
//! non-zero component positive). Rows are ordered by first site, second site and image.

use cavitas_core::{Bonds, Cell};
use crate::neighbours::{Neighbour, PeriodicGrid};
use crate::parallel::map_ranges;

/// Centres handed to one parallel task.
const CHUNK: usize = 4096;

/// A cutoff in angstroms for every pair of kinds, `kinds x kinds` row-major; zero means never bonded.
#[derive(Clone, Debug, PartialEq)]
pub struct CutoffTable {
    pub kinds: usize,
    pub values: Vec<f64>,
}

impl CutoffTable {
    pub fn cutoff(&self, first: u16, second: u16) -> f64 {
        self.values[first as usize * self.kinds + second as usize]
    }

    /// The longest cutoff between kinds that occur in `species`.
    pub fn reach(&self, species: &[u16]) -> f64 {
        let mut present = vec![false; self.kinds];
        for &kind in species {
            present[kind as usize] = true;
        }
        let mut longest = 0.0f64;
        for first in 0..self.kinds {
            for second in 0..self.kinds {
                if present[first] && present[second] {
                    longest = longest.max(self.values[first * self.kinds + second]);
                }
            }
        }
        longest
    }
}

/// One bond as its row: first, second, image.
pub type BondRow = (u32, u32, [i32; 3]);

fn forward(image: [i32; 3]) -> bool {
    image.iter().find(|&&component| component != 0).is_some_and(|&component| component > 0)
}

pub(crate) fn named_once(centre: u32, neighbour: &Neighbour) -> bool {
    neighbour.site > centre || (neighbour.site == centre && forward(neighbour.image))
}

/// Every bond once, in the order `periodic_topology` stores its table. `species` indexes `cutoffs`.
pub fn bond_rows(cartesian: &[f64], cell: &Cell, species: &[u16], cutoffs: &CutoffTable) -> Vec<BondRow> {
    let reach = cutoffs.reach(species);
    if reach <= 0.0 || species.is_empty() {
        return Vec::new();
    }
    let grid = PeriodicGrid::new(cartesian, cell, reach);
    let chunks = map_ranges(species.len(), CHUNK, |centres| {
        let mut rows = Vec::new();
        for centre in centres {
            let start = rows.len();
            let kind = species[centre];
            grid.for_each_neighbour(centre, |neighbour| {
                let cutoff = cutoffs.cutoff(kind, species[neighbour.site as usize]);
                if cutoff > 0.0 && neighbour.distance < cutoff && named_once(centre as u32, &neighbour) {
                    rows.push((centre as u32, neighbour.site, neighbour.image));
                }
            });
            rows[start..].sort_unstable();
        }
        rows
    });
    let mut rows = Vec::with_capacity(chunks.iter().map(Vec::len).sum());
    for chunk in chunks {
        rows.extend(chunk);
    }
    rows
}

/// The same bonds as columns, every order single.
pub fn bonds(cartesian: &[f64], cell: &Cell, species: &[u16], cutoffs: &CutoffTable) -> Bonds {
    let rows = bond_rows(cartesian, cell, species, cutoffs);
    Bonds {
        first: rows.iter().map(|row| row.0).collect(),
        second: rows.iter().map(|row| row.1).collect(),
        image: rows.iter().flat_map(|row| row.2).collect(),
        order: vec![1; rows.len()],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cubic(edge: f64) -> Cell {
        Cell { lattice: [[edge, 0.0, 0.0], [0.0, edge, 0.0], [0.0, 0.0, edge]], origin: [0.0; 3], periodic: [true; 3] }
    }

    #[test]
    fn a_chain_through_the_face_is_one_forward_bond_per_pair() {
        let cartesian = [0.5, 0.0, 0.0, 1.5, 0.0, 0.0];
        let table = CutoffTable { kinds: 1, values: vec![1.1] };
        let rows = bond_rows(&cartesian, &cubic(2.0), &[0, 0], &table);
        assert_eq!(rows, vec![(0, 1, [-1, 0, 0]), (0, 1, [0, 0, 0])]);
    }

    #[test]
    fn a_site_bonds_to_its_own_copy_once() {
        let rows = bond_rows(&[0.0, 0.0, 0.0], &cubic(1.0), &[0], &CutoffTable { kinds: 1, values: vec![1.05] });
        assert_eq!(rows, vec![(0, 0, [0, 0, 1]), (0, 0, [0, 1, 0]), (0, 0, [1, 0, 0])]);
    }

    #[test]
    fn a_zero_cutoff_never_bonds() {
        let cartesian = [0.0, 0.0, 0.0, 0.5, 0.0, 0.0];
        let table = CutoffTable { kinds: 2, values: vec![0.0, 0.0, 0.0, 1.0] };
        assert!(bond_rows(&cartesian, &cubic(10.0), &[0, 1], &table).is_empty());
    }
}
