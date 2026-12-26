//! Validate identity before exposing a frame, and restore the first frame's file order.
use crate::{text::refused, Structure};
use cavitas_core::Result;
use std::collections::{HashMap, HashSet};
pub(super) fn check(structure: &Structure, ids: &[i64]) -> Result<()> {
    let sites = &structure.sites;
    if sites.is_empty() || ids.len() != sites.len() || sites.cartesian.len() != 3 * sites.len() {
        return Err(refused("frame has missing atoms or coordinates; supply one ID and xyz row for every site"));
    }
    if ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err(refused("frame has duplicate atom IDs; assign one persistent ID per site"));
    }
    if !sites.cartesian.iter().all(|v| v.is_finite())
        || sites.species.iter().any(|&s| s as usize >= sites.symbols.len())
    {
        return Err(refused("frame has nonfinite coordinates or an invalid species; repair the input atom rows"));
    }
    Ok(())
}
pub(super) fn align(
    mut structure: Structure,
    ids: Vec<i64>,
    first: &Structure,
    expected: &[i64],
    frame: usize,
) -> Result<(Structure, Vec<i64>)> {
    check(&structure, &ids)?;
    if ids.len() != expected.len() {
        return Err(refused(format!("frame {frame} changes site count; open frames as separate structures")));
    }
    if ids != expected {
        let order: HashMap<_, _> = ids.iter().enumerate().map(|(i, &id)| (id, i)).collect();
        let indices = expected
            .iter()
            .map(|id| {
                order
                    .get(id)
                    .copied()
                    .ok_or_else(|| refused(format!("frame {frame} changes atom ID {id}; open as separate structures")))
            })
            .collect::<Result<Vec<_>>>()?;
        structure.sites.cartesian =
            indices.iter().flat_map(|&i| structure.sites.cartesian[3 * i..3 * i + 3].iter().copied()).collect();
        structure.sites.species = indices.iter().map(|&i| structure.sites.species[i]).collect();
        structure.sites.residues = first.sites.residues.clone();
    }
    for (i, &id) in expected.iter().enumerate() {
        let actual = &structure.sites.symbols[structure.sites.species[i] as usize];
        let before = &first.sites.symbols[first.sites.species[i] as usize];
        if actual != before {
            return Err(refused(format!("frame {frame} changes atom ID {id} from {before} to {actual}; open changed compositions as separate structures")));
        }
    }
    Ok((structure, expected.to_vec()))
}
