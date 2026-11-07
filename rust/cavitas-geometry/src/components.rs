//! Bonded components and the lattice shifts that assemble them, site for site as `cavitas.topology._walked` finds
//! them.
//!
//! Components are numbered by their lowest site. Each is walked breadth first from that site, a site taking the
//! shift of the first site to reach it, each site listing its bonds in the order they are stored and each bond read
//! from both ends. A bond of a site to its own copy joins nothing.

use crate::bonds::BondRow;

/// Each site's component and shift, and whether each component reaches its own periodic image.
#[derive(Clone, Debug, PartialEq)]
pub struct Components {
    pub owner: Vec<u32>,
    /// Three a site.
    pub shifts: Vec<i32>,
    pub extended: Vec<bool>,
}

/// Where each site's bond ends begin in a list of directed ends, a bond `k` being end `2k` read from its first
/// site and end `2k + 1` from its second.
fn adjacency(count: usize, rows: &(impl Rows + ?Sized)) -> (Vec<usize>, Vec<u32>) {
    let mut starts = vec![0usize; count + 1];
    for (first, second, _) in (0..rows.count()).map(|at| rows.row(at)).filter(|row| row.0 != row.1) {
        starts[first as usize + 1] += 1;
        starts[second as usize + 1] += 1;
    }
    for site in 0..count {
        starts[site + 1] += starts[site];
    }
    let mut next = starts.clone();
    let mut ends = vec![0u32; starts[count]];
    for (index, (first, second, _)) in (0..rows.count()).map(|at| (at, rows.row(at))).filter(|(_, row)| row.0 != row.1) {
        for (end, site) in [(2 * index, first), (2 * index + 1, second)] {
            ends[next[site as usize]] = end as u32;
            next[site as usize] += 1;
        }
    }
    (starts, ends)
}

/// Bond rows however they are held.
pub trait Rows {
    fn count(&self) -> usize;
    fn row(&self, at: usize) -> BondRow;
}

impl Rows for [BondRow] {
    fn count(&self) -> usize {
        self.len()
    }
    fn row(&self, at: usize) -> BondRow {
        self[at]
    }
}

pub fn components(count: usize, rows: &(impl Rows + ?Sized)) -> Components {
    let (starts, ends) = adjacency(count, rows);
    let mut owner = vec![u32::MAX; count];
    let mut shifts = vec![0i32; 3 * count];
    let mut queue = Vec::new();
    let mut found = 0u32;
    for root in 0..count {
        if owner[root] != u32::MAX {
            continue;
        }
        owner[root] = found;
        queue.clear();
        queue.push(root as u32);
        let mut head = 0;
        while head < queue.len() {
            let site = queue[head] as usize;
            head += 1;
            for &end in &ends[starts[site]..starts[site + 1]] {
                let (first, second, image) = rows.row(end as usize / 2);
                let (reached, sign) = if end % 2 == 0 { (second, 1) } else { (first, -1) };
                if owner[reached as usize] == u32::MAX {
                    owner[reached as usize] = found;
                    for axis in 0..3 {
                        shifts[3 * reached as usize + axis] = shifts[3 * site + axis] + sign * image[axis];
                    }
                    queue.push(reached);
                }
            }
        }
        found += 1;
    }
    let mut extended = vec![false; found as usize];
    for (first, second, image) in (0..rows.count()).map(|at| rows.row(at)) {
        let (first, second) = (first as usize, second as usize);
        if owner[first] == owner[second] && (0..3).any(|axis| shifts[3 * second + axis] - shifts[3 * first + axis] != image[axis]) {
            extended[owner[first] as usize] = true;
        }
    }
    Components { owner, shifts, extended }
}

/// Whether each pair `(firsts[k], seconds[k])` is joined by one bond or by two through a shared neighbour, images
/// aside, as `cavitas.studio.declined._explained` reads its sparse bond matrix.
pub fn joined(count: usize, rows: &(impl Rows + ?Sized), firsts: &[u32], seconds: &[u32]) -> Vec<bool> {
    let mut starts = vec![0usize; count + 1];
    for (first, second, _) in (0..rows.count()).map(|at| rows.row(at)) {
        starts[first as usize + 1] += 1;
        starts[second as usize + 1] += 1;
    }
    for site in 0..count {
        starts[site + 1] += starts[site];
    }
    let mut next = starts.clone();
    let mut neighbours = vec![0u32; starts[count]];
    for (first, second, _) in (0..rows.count()).map(|at| rows.row(at)) {
        for (from, to) in [(first, second), (second, first)] {
            neighbours[next[from as usize]] = to;
            next[from as usize] += 1;
        }
    }
    let of = |site: u32| &neighbours[starts[site as usize]..starts[site as usize + 1]];
    firsts
        .iter()
        .zip(seconds)
        .map(|(&first, &second)| of(first).iter().any(|&middle| middle == second || of(middle).contains(&second)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pair_is_joined_by_a_bond_or_a_shared_neighbour() {
        let rows = [(0, 1, [0, 0, 0]), (1, 2, [1, 0, 0]), (3, 4, [0, 0, 0]), (5, 5, [0, 0, 1])];
        let found = joined(7, &rows[..], &[0, 0, 0, 3, 4, 5, 6, 0], &[1, 2, 3, 3, 4, 5, 6, 0]);
        assert_eq!(found, vec![true, true, false, true, true, true, false, true]);
    }

    #[test]
    fn a_molecule_across_a_face_is_assembled_and_a_chain_through_its_image_is_extended() {
        let rows = [(0, 1, [0, 0, 0]), (1, 2, [-1, 0, 0]), (3, 3, [1, 0, 0]), (4, 5, [0, 1, 0]), (4, 5, [0, 0, 0])];
        let found = components(7, &rows[..]);
        assert_eq!(found.owner, vec![0, 0, 0, 1, 2, 2, 3]);
        assert_eq!(found.shifts[6..9], [-1, 0, 0]);
        assert_eq!(found.shifts[15..18], [0, 1, 0]);
        assert_eq!(found.extended, vec![false, true, true, false]);
    }

    #[test]
    fn a_site_takes_the_shift_of_the_first_site_that_reaches_it() {
        let rows = [(0, 2, [0, 0, 1]), (0, 1, [0, 0, 0]), (1, 2, [0, 0, 0])];
        let found = components(3, &rows[..]);
        assert_eq!(found.shifts, vec![0, 0, 0, 0, 0, 0, 0, 0, 1]);
        assert_eq!(found.extended, vec![true]);
    }
}
