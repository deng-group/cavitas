//! VASP's XDATCAR in one fixed cell, read as `cavitas/studio/readers.py` reads it. A run with a cell
//! before every configuration is variable-cell and refused, as there.

use cavitas_core::{Cell, FrameSource, Result};

use crate::parallel;
use crate::source::Bytes;
use crate::structure::{cartesian_of, periodic_cell, sites_of, symbol_key, Structure};
use crate::text::{fields, integer, is_blank, is_space, line_at, number, parse_rows, periodic_line_starts, refused};

pub struct Xdatcar {
    bytes: Bytes,
    starts: Vec<usize>,
    sites: usize,
    cell: Cell,
    symbols: Vec<String>,
    counts: Vec<usize>,
}

fn opens_configuration(line: &[u8]) -> bool {
    let start = line.iter().position(|&byte| !is_space(byte)).unwrap_or(line.len());
    let word = &line[start..];
    [&b"direct"[..], b"cartesian"].iter().any(|kind| word.len() >= kind.len() && word[..kind.len()].eq_ignore_ascii_case(kind))
}

fn variable_cell(name: &str) -> cavitas_core::Error {
    refused(format!(
        "{name} holds a cell per configuration, which is a variable-cell run; a scene is drawn in one cell. \
         Show its frames as a set instead: cavitas.show(frames, query=...)"
    ))
}

fn numbers(line: &[u8], take: usize, what: &str) -> Result<Vec<f64>> {
    let values: Option<Vec<f64>> = fields(line).take(take).map(number).collect();
    values.filter(|values| values.len() == take).ok_or_else(|| refused(format!("{what}: {:?} is not {take} numbers", String::from_utf8_lossy(line))))
}

/// The configuration starts, read line by line exactly as the Python reader walks the file.
fn walk(bytes: &[u8], from: usize, sites: usize, name: &str) -> Result<Vec<usize>> {
    let mut starts = Vec::new();
    let mut at = from;
    while at < bytes.len() {
        let (line, next) = line_at(bytes, at);
        if opens_configuration(line) {
            starts.push(at);
            at = next;
            for _ in 0..sites {
                at = line_at(bytes, at).1;
            }
        } else if is_blank(line) {
            at = next;
        } else {
            return Err(variable_cell(name));
        }
    }
    Ok(starts)
}

/// The starts found in parallel when the configurations follow each other with nothing between.
fn scan_regular(bytes: &[u8], from: usize, sites: usize) -> Option<Vec<usize>> {
    let mut starts = periodic_line_starts(&bytes[from..], sites + 1);
    starts.iter_mut().for_each(|start| *start += from);
    let checks = parallel::map(starts.len(), |frame| opens_configuration(line_at(bytes, starts[frame]).0));
    let regular = checks.iter().take_while(|&&ok| ok).count();
    if starts.get(regular).is_some_and(|&start| !is_blank(&bytes[start..])) {
        return None;
    }
    starts.truncate(regular);
    Some(starts)
}

impl Xdatcar {
    pub fn open(bytes: Bytes, name: &str) -> Result<Self> {
        let data = (*bytes).as_ref();
        let mut header = Vec::with_capacity(7);
        let mut at = 0;
        for _ in 0..7 {
            let (line, next) = line_at(data, at);
            header.push(line);
            at = next;
        }
        let scale = numbers(header[1], 1, name)?[0];
        let mut lattice = [[0.0; 3]; 3];
        for (row, line) in lattice.iter_mut().zip(&header[2..5]) {
            let values = numbers(line, 3, name)?;
            *row = [values[0] * scale, values[1] * scale, values[2] * scale];
        }
        let symbols: Vec<String> = fields(header[5]).map(|symbol| String::from_utf8_lossy(symbol).into_owned()).collect();
        let counts: Vec<usize> = fields(header[6])
            .map(|count| integer(count).and_then(|count| usize::try_from(count).ok()))
            .collect::<Option<_>>()
            .ok_or_else(|| refused(format!("{name}: its seventh line is not the count of each element")))?;
        let sites = counts.iter().sum();
        let starts = match scan_regular(data, at, sites) {
            Some(starts) => starts,
            None => walk(data, at, sites, name)?,
        };
        if starts.is_empty() {
            return Err(refused(format!("{name} holds no configurations")));
        }
        Ok(Xdatcar { bytes, starts, sites, cell: periodic_cell(lattice), symbols, counts })
    }

    pub fn starts(&self) -> &[usize] {
        &self.starts
    }

    pub fn symbols(&self) -> Vec<&str> {
        self.symbols.iter().zip(&self.counts).flat_map(|(symbol, &count)| std::iter::repeat_n(symbol.as_str(), count)).collect()
    }
}

impl FrameSource for Xdatcar {
    fn frames(&self) -> usize {
        self.starts.len()
    }

    fn sites(&self) -> usize {
        self.sites
    }

    fn cell(&self) -> &Cell {
        &self.cell
    }

    fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
        let data = (*self.bytes).as_ref();
        let start = *self.starts.get(frame).ok_or_else(|| refused(format!("frame {frame} of a trajectory of {} frames", self.starts.len())))?;
        let end = self.starts.get(frame + 1).copied().unwrap_or(data.len());
        let (kind, atoms) = line_at(&data[..end], start);
        let cartesian = String::from_utf8_lossy(kind).trim().to_lowercase().starts_with("cartesian");
        let lattice = self.cell.lattice;
        parse_rows(&data[atoms..end], self.sites, 3, out, |_, line, slot| {
            let values = numbers(line, 3, "an XDATCAR position")?;
            let position = [values[0], values[1], values[2]];
            slot.copy_from_slice(&if cartesian { position } else { cartesian_of(position, &lattice) });
            Ok(())
        })
    }
}

/// The first configuration as a structure.
pub fn read_structure(bytes: Bytes, name: &str) -> Result<Structure> {
    let file = Xdatcar::open(bytes, name)?;
    let mut cartesian = vec![0.0; 3 * file.sites];
    file.read(0, &mut cartesian)?;
    let keys: Vec<u64> = file.symbols().iter().map(|symbol| symbol_key(symbol.as_bytes())).collect::<Result<_>>()?;
    Ok(Structure { sites: sites_of(&keys, cartesian)?, cell: file.cell.clone(), bonds: None })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source::owned;

    const RUN: &str = "walk\n1.0\n9 0 0\n0 9 0\n0 0 9\nNi O\n1 1\n\
        Direct configuration=     1\n0.5 0.5 0.5\n0.25 0 0\n\
        Direct configuration=     2\n0.5 0.5 0.25\n0.25 0 0\n";

    #[test]
    fn configurations_are_frames_in_cartesian() {
        let file = Xdatcar::open(owned(RUN.into()), "XDATCAR").unwrap();
        assert_eq!((file.frames(), file.sites()), (2, 2));
        let mut out = [0.0; 6];
        file.read(1, &mut out).unwrap();
        assert_eq!(out, [4.5, 4.5, 2.25, 2.25, 0.0, 0.0]);
        assert_eq!(read_structure(owned(RUN.into()), "XDATCAR").unwrap().sites.symbols, vec!["Ni", "O"]);
    }

    #[test]
    fn a_cell_per_configuration_is_refused() {
        let lines: Vec<&str> = RUN.lines().collect();
        let variable = [&lines[..10], &lines[..7], &lines[10..]].concat().join("\n");
        let refusal = Xdatcar::open(owned(variable.into()), "XDATCAR").err().unwrap().to_string();
        assert!(refusal.contains("variable-cell"), "{refusal}");
    }
}
