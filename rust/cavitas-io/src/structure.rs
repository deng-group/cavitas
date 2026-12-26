//! A structure file read whole: its sites, its cell, and the bonds it states.

use cavitas_core::{Bonds, Cell, Result, Sites};

use crate::text::refused;

#[derive(Clone, Debug, PartialEq)]
pub struct Structure {
    pub sites: Sites,
    pub cell: Cell,
    /// The bonds the file lists, when it lists any.
    pub bonds: Option<Bonds>,
}

/// An element symbol packed into eight bytes, so a million sites' symbols are compared as numbers.
pub fn symbol_key(symbol: &[u8]) -> Result<u64> {
    if symbol.is_empty() || symbol.len() > 8 {
        return Err(refused(format!(
            "{:?} is not an element symbol: a site's element is named in one to eight characters",
            String::from_utf8_lossy(symbol)
        )));
    }
    let mut packed = [0u8; 8];
    packed[..symbol.len()].copy_from_slice(symbol);
    Ok(u64::from_le_bytes(packed))
}

fn key_symbol(key: u64) -> String {
    let bytes = key.to_le_bytes();
    let length = bytes.iter().position(|&byte| byte == 0).unwrap_or(8);
    String::from_utf8_lossy(&bytes[..length]).into_owned()
}

/// Sites from each one's packed symbol and its cartesian coordinates: symbols each once, in the
/// order they first appear.
pub fn sites_of(keys: &[u64], cartesian: Vec<f64>) -> Result<Sites> {
    let mut seen: Vec<u64> = Vec::new();
    let mut species = Vec::with_capacity(keys.len());
    let mut last = (u64::MAX, 0u16);
    for &key in keys {
        if key != last.0 {
            let index = match seen.iter().position(|&known| known == key) {
                Some(index) => index,
                None => {
                    seen.push(key);
                    seen.len() - 1
                }
            };
            last = (key, u16::try_from(index).map_err(|_| refused("a structure names more than 65535 elements"))?);
        }
        species.push(last.1);
    }
    Ok(Sites { symbols: seen.into_iter().map(key_symbol).collect(), species, cartesian, residues: None })
}

/// A cell in three periodic directions with its origin at zero.
pub fn periodic_cell(lattice: [[f64; 3]; 3]) -> Cell {
    Cell { lattice, origin: [0.0; 3], periodic: [true; 3] }
}

/// `fractional` · `lattice`, summed term by term in a fixed order with no fused multiply-add, so
/// the same numbers give the same bits on every machine.
pub fn cartesian_of(fractional: [f64; 3], lattice: &[[f64; 3]; 3]) -> [f64; 3] {
    let mut cartesian = [0.0; 3];
    for (axis, value) in cartesian.iter_mut().enumerate() {
        *value = fractional[0] * lattice[0][axis] + fractional[1] * lattice[1][axis] + fractional[2] * lattice[2][axis];
    }
    cartesian
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn symbols_are_listed_once_in_order_of_appearance() {
        let keys: Vec<u64> = ["Al", "C", "Al", "H", "C"].iter().map(|symbol| symbol_key(symbol.as_bytes()).unwrap()).collect();
        let sites = sites_of(&keys, vec![0.0; 15]).unwrap();
        assert_eq!(sites.symbols, vec!["Al", "C", "H"]);
        assert_eq!(sites.species, vec![0, 1, 0, 2, 1]);
    }
}
