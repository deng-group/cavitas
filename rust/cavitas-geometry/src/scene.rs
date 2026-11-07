//! The arithmetic of a scene's bonds as columns: which bonds a drawn picture joins side by side and which still hop
//! a cell (`cavitas.studio.molecules.molecule_geometry`), how long each plain bond is, and its strain against the
//! median of its own element pair (`cavitas.studio.document._bond_documents`).

use crate::bonds::BondRow;
use crate::parallel::map_indices;

/// How a bond is drawn once the shifts have moved its ends.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Drawn {
    /// Its two ends stand side by side.
    SideBySide,
    /// It still needs a cell hop, on the drawn images: `image - (shift[second] - shift[first])`.
    Hopping([i32; 3]),
    /// A bond of a site to its own copy that the shifts close.
    Neither,
}

/// How bond `(first, second, image)` is drawn; `shifts` holds three a site.
pub fn drawn((first, second, image): BondRow, shifts: &[i32]) -> Drawn {
    let (from, to) = (3 * first as usize, 3 * second as usize);
    let hop = [0, 1, 2].map(|axis| image[axis] - (shifts[to + axis] - shifts[from + axis]));
    if hop != [0, 0, 0] {
        Drawn::Hopping(hop)
    } else if first != second {
        Drawn::SideBySide
    } else {
        Drawn::Neither
    }
}

/// The length of each bond between two drawn positions, `sqrt((dx² + dy²) + dz²)` as `numpy.linalg.norm` sums it
/// along a row.
pub fn lengths(coordinates: &[f64], ends: &[[u32; 2]]) -> Vec<f64> {
    map_indices(ends.len(), |at| {
        let [first, second] = ends[at].map(|site| 3 * site as usize);
        let [x, y, z] = [0, 1, 2].map(|axis| coordinates[second + axis] - coordinates[first + axis]);
        (x * x + y * y + z * z).sqrt()
    })
}

/// The median as `numpy.median` takes it: the middle value, or the mean of the two middle values.
fn median(values: &mut [f64]) -> f64 {
    let middle = values.len() / 2;
    let (_, &mut high, _) = values.select_nth_unstable_by(middle, f64::total_cmp);
    if values.len() % 2 == 1 {
        return high;
    }
    let low = values[..middle].iter().copied().fold(f64::NEG_INFINITY, f64::max);
    (low + high) / 2.0
}

/// Each bond's strain against the median length of the bonds of its own pair: `length / median - 1`, or zero where
/// the median is zero. `pairs[k]` names bond `k`'s element pair.
pub fn strains(lengths: &[f64], pairs: &[u32]) -> Vec<f64> {
    let groups = pairs.iter().copied().max().map_or(0, |largest| largest as usize + 1);
    let mut members: Vec<Vec<f64>> = vec![Vec::new(); groups];
    for (&length, &pair) in lengths.iter().zip(pairs) {
        members[pair as usize].push(length);
    }
    let medians: Vec<f64> = members.iter_mut().map(|values| if values.is_empty() { 0.0 } else { median(values) }).collect();
    drop(members);
    lengths
        .iter()
        .zip(pairs)
        .map(|(&length, &pair)| {
            let baseline = medians[pair as usize];
            if baseline == 0.0 { 0.0 } else { length / baseline - 1.0 }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bond_the_shifts_close_is_drawn_side_by_side() {
        let shifts = [0, 0, 0, 1, 0, 0, 0, 0, 0];
        assert_eq!(drawn((0, 1, [1, 0, 0]), &shifts), Drawn::SideBySide);
        assert_eq!(drawn((1, 2, [0, 0, 0]), &shifts), Drawn::Hopping([1, 0, 0]));
        assert_eq!(drawn((2, 2, [0, 1, 0]), &shifts), Drawn::Hopping([0, 1, 0]));
        assert_eq!(drawn((1, 1, [0, 0, 0]), &shifts), Drawn::Neither);
    }

    #[test]
    fn an_even_pair_takes_the_mean_of_its_two_middle_lengths() {
        let found = strains(&[1.0, 3.0, 2.0, 4.0, 5.0, 0.0], &[0, 0, 0, 0, 1, 2]);
        assert_eq!(found, vec![1.0 / 2.5 - 1.0, 3.0 / 2.5 - 1.0, 2.0 / 2.5 - 1.0, 4.0 / 2.5 - 1.0, 0.0, 0.0]);
    }
}
