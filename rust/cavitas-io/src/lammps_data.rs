//! LAMMPS data files: the box, the atoms ordered by id, their elements, and the bonds they list.
//!
//! The atom styles, the `Atoms # style` hint and the mass-to-element step follow megane's reader
//! (crates/megane-core/src/lammps_data.rs, MIT, see rust/THIRD-PARTY.md), widened to f64, to the
//! molecular style and to trailing image flags. A Masses comment naming an element wins over the
//! mass. Image flags move an atom to the copy they name, as ASE's reader does.

use cavitas_core::{Bonds, Cell, Result};

use crate::elements::{element_named, element_of_mass};
use crate::source::Bytes;
use crate::structure::{cartesian_of, sites_of, symbol_key, Structure};
use crate::text::{fields, integer, is_blank, line_at, nth_line_start, number, parse_rows, refused, Fields};

#[derive(Clone, Copy, Debug, PartialEq)]
enum Style {
    Atomic,
    Charge,
    Molecular,
    Full,
}

impl Style {
    /// The columns of `type` and of `x` in an atom line.
    fn columns(self) -> (usize, usize) {
        match self {
            Style::Atomic => (1, 2),
            Style::Charge => (1, 3),
            Style::Molecular => (2, 3),
            Style::Full => (2, 4),
        }
    }

    fn named(hint: &str) -> Option<Style> {
        match hint.trim().to_ascii_lowercase().as_str() {
            "atomic" => Some(Style::Atomic),
            "charge" => Some(Style::Charge),
            "molecular" | "bond" | "angle" => Some(Style::Molecular),
            "full" => Some(Style::Full),
            _ => None,
        }
    }

    fn counted(columns: usize) -> Option<Style> {
        match columns {
            5 | 8 => Some(Style::Atomic),
            7 | 10 => Some(Style::Full),
            _ => None,
        }
    }
}

fn before_comment(line: &[u8]) -> &[u8] {
    memchr::memchr(b'#', line).map_or(line, |at| &line[..at])
}

fn words(line: &[u8]) -> Vec<&[u8]> {
    fields(before_comment(line)).collect()
}

fn count_of(words: &[&[u8]]) -> Option<usize> {
    words.first().and_then(|word| integer(word)).and_then(|count| usize::try_from(count).ok())
}

#[derive(Default)]
struct Header {
    atoms: usize,
    bonds: usize,
    bounds: [[f64; 2]; 3],
    tilt: [f64; 3],
}

fn read_header(header: &mut Header, words: &[&[u8]]) -> Result<()> {
    let tail: Vec<&str> = words.iter().skip(1).map(|word| std::str::from_utf8(word).unwrap_or("")).collect();
    let value = |at: usize| number(words[at]).ok_or_else(|| refused("a LAMMPS data file's box line is not numbers"));
    match tail.as_slice() {
        ["atoms"] => header.atoms = count_of(words).unwrap_or(0),
        ["bonds"] => header.bonds = count_of(words).unwrap_or(0),
        [_, "xlo", "xhi"] => header.bounds[0] = [value(0)?, value(1)?],
        [_, "ylo", "yhi"] => header.bounds[1] = [value(0)?, value(1)?],
        [_, "zlo", "zhi"] => header.bounds[2] = [value(0)?, value(1)?],
        [_, _, "xy", "xz", "yz"] => header.tilt = [value(0)?, value(1)?, value(2)?],
        _ => {}
    }
    Ok(())
}

fn is_section(words: &[&[u8]]) -> bool {
    words.first().is_some_and(|word| word[0].is_ascii_alphabetic())
}

/// The lines of one section: where its first data line starts, and where the section ends.
fn section_lines(data: &[u8], keyword_end: usize, rows: Option<usize>) -> (usize, usize) {
    let mut start = keyword_end;
    while start < data.len() && is_blank(line_at(data, start).0) {
        start = line_at(data, start).1;
    }
    let end = match rows {
        Some(rows) => nth_line_start(&data[start..], rows).map_or(data.len(), |end| start + end),
        None => {
            let mut at = start;
            while at < data.len() && !is_section(&words(line_at(data, at).0)) {
                at = line_at(data, at).1;
            }
            at
        }
    };
    (start, end)
}

fn elements_of_masses(lines: &[u8]) -> Result<Vec<(i64, String)>> {
    let mut types = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        let (line, next) = line_at(lines, at);
        at = next;
        let parts = words(line);
        let (Some(kind), Some(mass)) = (parts.first().and_then(|word| integer(word)), parts.get(1).and_then(|word| number(word))) else { continue };
        let comment = memchr::memchr(b'#', line).map(|hash| String::from_utf8_lossy(&line[hash + 1..]).trim().to_string());
        let element = comment.as_deref().and_then(element_named).or_else(|| element_of_mass(mass)).ok_or_else(|| {
            refused(format!("atom type {kind} has mass {mass}, which is no element's; name it in the Masses section, as `{kind} {mass} # Fe`"))
        })?;
        types.push((kind, element.to_string()));
    }
    Ok(types)
}

type Atom = (i64, i64, [f64; 3]);

fn atoms(lines: &[u8], rows: usize, style: Style, lattice: &[[f64; 3]; 3]) -> Result<Vec<Atom>> {
    let (type_column, x_column) = style.columns();
    let mut atoms = vec![(0i64, 0i64, [0.0; 3]); rows];
    parse_rows(lines, rows, 1, &mut atoms, |_, line, slot| {
        let parts = Fields::of(before_comment(line));
        let value = |at: usize| parts.get(at).and_then(number).ok_or_else(|| refused(format!("a LAMMPS atom line has no number in column {}", at + 1)));
        let whole = |at: usize| parts.get(at).and_then(integer).ok_or_else(|| refused(format!("a LAMMPS atom line has no integer in column {}", at + 1)));
        let mut position = [value(x_column)?, value(x_column + 1)?, value(x_column + 2)?];
        if parts.len() >= x_column + 6 {
            let image = [whole(x_column + 3)?, whole(x_column + 4)?, whole(x_column + 5)?];
            let shift = cartesian_of(image.map(|flag| flag as f64), lattice);
            position = [position[0] + shift[0], position[1] + shift[1], position[2] + shift[2]];
        }
        slot[0] = (whole(0)?, whole(type_column)?, position);
        Ok(())
    })?;
    Ok(atoms)
}

fn inverse(lattice: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let [a, b, c] = *lattice;
    let cofactor = |p: [f64; 3], q: [f64; 3]| [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let (bc, ca, ab) = (cofactor(b, c), cofactor(c, a), cofactor(a, b));
    let volume = a[0] * bc[0] + a[1] * bc[1] + a[2] * bc[2];
    [0, 1, 2].map(|row| [bc[row] / volume, ca[row] / volume, ab[row] / volume])
}

/// The lattice translation that brings `second` nearest `first`, along the periodic axes.
fn nearest_image(first: &[f64], second: &[f64], inverse: &[[f64; 3]; 3], periodic: [bool; 3]) -> [i32; 3] {
    let gap = [second[0] - first[0], second[1] - first[1], second[2] - first[2]];
    let fraction = cartesian_of(gap, inverse);
    [0, 1, 2].map(|axis| if periodic[axis] { -fraction[axis].round() as i32 } else { 0 })
}

fn bonds(lines: &[u8], rows: usize, site_of: impl Fn(i64) -> Option<usize> + Sync + Send, cartesian: &[f64], cell: &Cell) -> Result<Bonds> {
    let mut pairs = vec![(0u32, 0u32); rows];
    parse_rows(lines, rows, 1, &mut pairs, |_, line, slot| {
        let parts = Fields::of(before_comment(line));
        let site = |at: usize| {
            parts.get(at).and_then(integer).and_then(&site_of).and_then(|site| u32::try_from(site).ok()).ok_or_else(|| refused("a LAMMPS bond names an atom id the Atoms section does not hold"))
        };
        slot[0] = (site(2)?, site(3)?);
        Ok(())
    })?;
    let inverse = inverse(&cell.lattice);
    let mut found = Bonds::default();
    for (first, second) in pairs {
        let (a, b) = (3 * first as usize, 3 * second as usize);
        found.image.extend(nearest_image(&cartesian[a..a + 3], &cartesian[b..b + 3], &inverse, cell.periodic));
        found.first.push(first);
        found.second.push(second);
        found.order.push(0);
    }
    Ok(found)
}

/// The structure a LAMMPS data file describes, sites in increasing atom id.
pub fn read_structure(bytes: Bytes, name: &str) -> Result<Structure> {
    Ok(read_with_ids(bytes,name)?.0)
}
/// Desktop retains the persistent IDs that the legacy structure interface leaves implicit.
pub fn read_with_ids(bytes: Bytes, name: &str) -> Result<(Structure,Vec<i64>)> {
    let data = (*bytes).as_ref();
    let mut header = Header::default();
    let mut at = line_at(data, 0).1;
    while at < data.len() && !is_section(&words(line_at(data, at).0)) {
        read_header(&mut header, &words(line_at(data, at).0))?;
        at = line_at(data, at).1;
    }
    let [[xlo, xhi], [ylo, yhi], [zlo, zhi]] = header.bounds;
    let [xy, xz, yz] = header.tilt;
    let cell = Cell { lattice: [[xhi - xlo, 0.0, 0.0], [xy, yhi - ylo, 0.0], [xz, yz, zhi - zlo]], origin: [xlo, ylo, zlo], periodic: [true; 3] };
    let mut types = Vec::new();
    let mut found_atoms = None;
    let mut bond_lines = None;
    while at < data.len() {
        let (line, keyword_end) = line_at(data, at);
        let keyword = String::from_utf8_lossy(before_comment(line)).trim().to_string();
        let rows = match keyword.as_str() {
            "Atoms" | "Velocities" => Some(header.atoms),
            "Bonds" => Some(header.bonds),
            _ => None,
        };
        let (start, end) = section_lines(data, keyword_end, rows);
        match keyword.as_str() {
            "Masses" => types = elements_of_masses(&data[start..end])?,
            "Atoms" => {
                let hint = memchr::memchr(b'#', line).and_then(|hash| Style::named(&String::from_utf8_lossy(&line[hash + 1..])));
                let columns = words(line_at(data, start).0).len();
                let style = hint.or_else(|| Style::counted(columns)).ok_or_else(|| {
                    refused(format!("{name}: an atom line of {columns} columns could be more than one atom style; name it, as `Atoms # full`"))
                })?;
                found_atoms = Some(atoms(&data[start..end], header.atoms, style, &cell.lattice)?);
            }
            "Bonds" => bond_lines = Some((start, end)),
            _ => {}
        }
        at = end;
        while at < data.len() && is_blank(line_at(data, at).0) {
            at = line_at(data, at).1;
        }
    }
    let mut atoms = found_atoms.ok_or_else(|| refused(format!("{name} has no Atoms section")))?;
    atoms.sort_unstable_by_key(|atom| atom.0);
    if atoms.windows(2).any(|pair| pair[0].0 == pair[1].0) {
        return Err(refused(format!("{name} lists an atom id twice")));
    }
    let keys: Vec<u64> = atoms
        .iter()
        .map(|atom| {
            let element = types.iter().find(|(kind, _)| *kind == atom.1).map(|(_, element)| element.as_str());
            symbol_key(element.ok_or_else(|| refused(format!("{name}: atom type {} has no mass in a Masses section to name its element", atom.1)))?.as_bytes())
        })
        .collect::<Result<_>>()?;
    let cartesian: Vec<f64> = atoms.iter().flat_map(|atom| atom.2).collect();
    let site_of = |id: i64| atoms.binary_search_by_key(&id, |atom| atom.0).ok();
    let bonds = match bond_lines {
        Some((start, end)) => Some(bonds(&data[start..end], header.bonds, site_of, &cartesian, &cell)?),
        None => None,
    };
    Ok((Structure { sites: sites_of(&keys, cartesian)?, cell, bonds },atoms.iter().map(|a|a.0).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source::owned;

    const WATER: &str = "water\n\n3 atoms\n2 bonds\n2 atom types\n\n0.0 10.0 xlo xhi\n0.0 10.0 ylo yhi\n0.0 10.0 zlo zhi\n\n\
        Masses\n\n1 1.008 # H\n2 15.999\n\nAtoms # full\n\n3 1 1 0.4 9.5 0.0 0.0\n1 1 2 -0.8 0.2 0.0 0.0\n2 1 1 0.4 1.0 0.0 0.0\n\n\
        Bonds\n\n1 1 1 2\n2 1 1 3\n";

    #[test]
    fn atoms_by_id_elements_and_bonds_across_the_box() {
        let structure = read_structure(owned(WATER.into()), "water.data").unwrap();
        assert_eq!(structure.sites.symbols, vec!["O", "H"]);
        assert_eq!(structure.sites.cartesian[..3], [0.2, 0.0, 0.0]);
        let bonds = structure.bonds.unwrap();
        assert_eq!((bonds.first.clone(), bonds.second.clone()), (vec![0, 0], vec![1, 2]));
        assert_eq!(bonds.image, vec![0, 0, 0, -1, 0, 0]);
    }
}
