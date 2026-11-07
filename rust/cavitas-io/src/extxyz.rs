//! Extended XYZ, single- and multi-frame, indexed once and read a frame at a time, as
//! `cavitas/studio/readers.py` reads it: every frame keeps the first frame's atom count and cell, the
//! positions are the first comment's `pos` columns, and each frame's energy, stress or virial and
//! forces are what its own comment line names.

use cavitas_core::{Cell, FrameProperties, FrameSource, Result};

use crate::extxyz_comment::{self as comment, Tensor};
use crate::parallel;
use crate::source::Bytes;
use crate::structure::{periodic_cell, sites_of, symbol_key, Structure};
use crate::text::{fields, integer, is_blank, line_at, number, parse_rows, periodic_line_starts, refused};

/// What one frame's comment line says it computed, before any unit is changed.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Computed {
    pub energy: Option<f64>,
    pub tensor: Option<Tensor>,
    /// `3 * sites` eV/A, from the frame's own forces column.
    pub forces: Option<Vec<f64>>,
}

pub struct Extxyz {
    bytes: Bytes,
    starts: Vec<usize>,
    sites: usize,
    cell: Cell,
    positions: usize,
}

fn site_count(line: &[u8]) -> Option<usize> {
    fields(line).next().and_then(integer).and_then(|count| usize::try_from(count).ok())
}

fn comment_text(line: &[u8]) -> Result<&str> {
    std::str::from_utf8(line).map_err(|_| refused("an extended XYZ comment line is not UTF-8 text"))
}

/// The frame starts, read line by line exactly as the Python reader walks the file.
fn walk(bytes: &[u8], name: &str) -> Result<Vec<usize>> {
    let mut starts = Vec::new();
    let mut sites = None;
    let mut at = 0;
    while at < bytes.len() {
        let (line, next) = line_at(bytes, at);
        if is_blank(line) {
            at = next;
            continue;
        }
        let count = site_count(line).ok_or_else(|| refused(format!("{name}: {:?} is not an atom count", String::from_utf8_lossy(line))))?;
        match sites {
            None => sites = Some(count),
            Some(sites) if sites != count => {
                return Err(refused(format!("{name} changes its atom count at frame {}; one structure's frames keep theirs", starts.len())))
            }
            _ => {}
        }
        starts.push(at);
        at = next;
        for _ in 0..count + 1 {
            at = line_at(bytes, at).1;
        }
    }
    Ok(starts)
}

/// The frame starts found in parallel when every frame is its count line, its comment and its
/// atoms with nothing between; `None` when the file is laid out any other way.
fn scan_regular(bytes: &[u8], first: usize, sites: usize) -> Option<Vec<usize>> {
    let mut starts = periodic_line_starts(&bytes[first..], sites + 2);
    starts.iter_mut().for_each(|start| *start += first);
    let lone_count = |start: usize| {
        let line = line_at(bytes, start).0;
        let mut parts = fields(line);
        parts.next().and_then(integer) == Some(sites as i64) && parts.next().is_none()
    };
    let checks = parallel::map(starts.len(), |frame| lone_count(starts[frame]));
    let regular = checks.iter().take_while(|&&ok| ok).count();
    let tail_blank = starts.get(regular).is_none_or(|&start| is_blank(&bytes[start..]));
    if !tail_blank {
        return None;
    }
    starts.truncate(regular);
    Some(starts)
}

impl Extxyz {
    pub fn open(bytes: Bytes, name: &str) -> Result<Self> {
        let data = (*bytes).as_ref();
        let mut first = 0;
        while first < data.len() && is_blank(line_at(data, first).0) {
            first = line_at(data, first).1;
        }
        if first >= data.len() {
            return Err(refused(format!("{name} holds no frames")));
        }
        let sites = site_count(line_at(data, first).0)
            .ok_or_else(|| refused(format!("{name}: its first line is not an atom count")))?;
        let starts = match scan_regular(data, first, sites) {
            Some(starts) => starts,
            None => walk(data, name)?,
        };
        let header = comment_text(line_at(data, line_at(data, first).1).0)?;
        let fields = comment::comment_fields(header);
        let lattice = comment::lattice(&fields)?.ok_or_else(|| {
            refused(format!("{name} names no Lattice in its comment line; a periodic scene needs its cell"))
        })?;
        let positions = comment::column(header, &["pos"])?.unwrap_or(1);
        let cell = Cell { periodic: comment::periodic(&fields), ..periodic_cell(lattice) };
        Ok(Extxyz { bytes, starts, sites, cell, positions })
    }

    /// The byte offset of each frame's atom-count line.
    pub fn starts(&self) -> &[usize] {
        &self.starts
    }

    fn data(&self) -> &[u8] {
        (*self.bytes).as_ref()
    }

    fn frame_lines(&self, frame: usize) -> Result<(&str, &[u8])> {
        let start = *self.starts.get(frame).ok_or_else(|| refused(format!("frame {frame} of a trajectory of {} frames", self.starts.len())))?;
        let end = self.starts.get(frame + 1).copied().unwrap_or(self.data().len());
        let block = &self.data()[..end];
        let (comment_line, atoms) = line_at(block, line_at(block, start).1);
        Ok((comment_text(comment_line)?, &block[atoms..]))
    }

    fn read_columns(&self, lines: &[u8], column: usize, out: &mut [f64]) -> Result<()> {
        parse_rows(lines, self.sites, 3, out, |_, line, slot| read_three(line, column, slot))
    }

    /// What frame `frame`'s comment line and forces column say, as the file writes them.
    pub fn computed(&self, frame: usize) -> Result<Computed> {
        let (header, atoms) = self.frame_lines(frame)?;
        let mut computed = summary(header);
        if let Some(column) = comment::column(header, &comment::FORCE_KEYS)? {
            let mut forces = vec![0.0; 3 * self.sites];
            self.read_columns(atoms, column, &mut forces)?;
            computed.forces = Some(forces);
        }
        Ok(computed)
    }

    /// Every frame's energy and tensor, and whether it has forces, read from the comment lines only.
    pub fn summaries(&self) -> Result<Vec<(Computed, bool)>> {
        parallel::map(self.starts.len(), |frame| {
            let (header, _) = self.frame_lines(frame)?;
            Ok((summary(header), comment::column(header, &comment::FORCE_KEYS)?.is_some()))
        })
        .into_iter()
        .collect()
    }

    pub fn volume(&self) -> f64 {
        let [a, b, c] = self.cell.lattice;
        let cross = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]];
        (a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2]).abs()
    }
}

fn summary(header: &str) -> Computed {
    let fields = comment::comment_fields(header);
    Computed {
        energy: comment::first_field(&fields, &comment::ENERGY_KEYS).and_then(comment::scalar),
        tensor: comment::tensor(&fields),
        forces: None,
    }
}

fn read_three(line: &[u8], column: usize, slot: &mut [f64]) -> Result<()> {
    let mut parts = fields(line).skip(column);
    for value in slot.iter_mut() {
        let field = parts.next().ok_or_else(|| refused(format!("an atom line has no column {}: {:?}", column + 3, String::from_utf8_lossy(line))))?;
        *value = number(field).ok_or_else(|| refused(format!("{:?} is not a number", String::from_utf8_lossy(field))))?;
    }
    Ok(())
}

/// A 3x3 stress in eV/A^3 from what a comment line gives: a stress as 6 Voigt or 9 values, or a
/// virial divided by the cell volume with its sign turned.
pub fn stress_tensor(tensor: &Tensor, volume: f64) -> Option<[f64; 9]> {
    let (values, scale) = match tensor {
        Tensor::Stress(values) => (values, 1.0),
        Tensor::Virial(values) => (values, -1.0 / volume),
    };
    let full = match values.len() {
        9 => [values[0], values[1], values[2], values[3], values[4], values[5], values[6], values[7], values[8]],
        6 => [values[0], values[5], values[4], values[5], values[1], values[3], values[4], values[3], values[2]],
        _ => return None,
    };
    Some(full.map(|value| value * scale))
}

impl FrameSource for Extxyz {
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
        let (_, atoms) = self.frame_lines(frame)?;
        self.read_columns(atoms, self.positions, out)
    }

    fn read_sites(&self, frame: usize, sites: &[u32], out: &mut [f64]) -> Result<()> {
        let (_, atoms) = self.frame_lines(frame)?;
        let starts = crate::text::line_starts(atoms, self.sites)?;
        for (slot, &site) in out.chunks_mut(3).zip(sites) {
            let start = *starts.get(site as usize).ok_or_else(|| refused(format!("site {site} of a frame of {} sites", self.sites)))?;
            read_three(line_at(atoms, start).0, self.positions, slot)?;
        }
        Ok(())
    }

    fn properties(&self, frame: usize) -> Result<FrameProperties> {
        let computed = self.computed(frame)?;
        Ok(FrameProperties {
            energy: computed.energy,
            forces: computed.forces,
            stress: computed.tensor.as_ref().and_then(|tensor| stress_tensor(tensor, self.volume())),
        })
    }
}

/// The first frame as a structure: its elements, its positions and its cell.
pub fn read_structure(bytes: Bytes, name: &str) -> Result<Structure> {
    let data = (*bytes).as_ref();
    let mut first = 0;
    while first < data.len() && is_blank(line_at(data, first).0) {
        first = line_at(data, first).1;
    }
    let sites = site_count(line_at(data, first).0).ok_or_else(|| refused(format!("{name}: its first line is not an atom count")))?;
    let (header, atoms) = line_at(data, line_at(data, first).1);
    let header = comment_text(header)?;
    let pairs = comment::comment_fields(header);
    let positions = comment::column(header, &["pos"])?.unwrap_or(1);
    let species = comment::species_column(header);
    let end = crate::text::nth_line_start(&data[atoms..], sites).map_or(data.len(), |end| atoms + end);
    let mut rows = vec![(0u64, [0.0f64; 3]); sites];
    parse_rows(&data[atoms..end], sites, 1, &mut rows, |_, line, slot| {
        let symbol = fields(line).nth(species).ok_or_else(|| refused("an atom line names no element"))?;
        let mut position = [0.0; 3];
        read_three(line, positions, &mut position)?;
        slot[0] = (symbol_key(symbol)?, position);
        Ok(())
    })?;
    let keys: Vec<u64> = rows.iter().map(|row| row.0).collect();
    let cartesian: Vec<f64> = rows.iter().flat_map(|row| row.1).collect();
    let cell = match comment::lattice(&pairs)? {
        Some(lattice) => Cell { periodic: comment::periodic(&pairs), ..periodic_cell(lattice) },
        None => Cell { lattice: [[0.0; 3]; 3], origin: [0.0; 3], periodic: [false; 3] },
    };
    Ok(Structure { sites: sites_of(&keys, cartesian)?, cell, bonds: None })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source::owned;

    const WALK: &str = "2\nLattice=\"9 0 0 0 9 0 0 0 9\" Properties=species:S:1:pos:R:3:forces:R:3 energy=-1.5 stress=\"1 2 3 4 5 6\"\n\
        Al 0.1 0.2 0.3 1 2 3\nC 1.5 2.5 3.5 4 5 6\n\
        2\nLattice=\"9 0 0 0 9 0 0 0 9\" Properties=species:S:1:pos:R:3 virial=\"9 0 0 0 9 0 0 0 9\"\n\
        Al 0.2 0.2 0.3\nC 1.6 2.5 3.5\n";

    #[test]
    fn frames_and_what_they_computed() {
        let file = Extxyz::open(owned(WALK.into()), "walk.extxyz").unwrap();
        assert_eq!((file.frames(), file.sites()), (2, 2));
        let mut out = [0.0; 6];
        file.read(1, &mut out).unwrap();
        assert_eq!(out, [0.2, 0.2, 0.3, 1.6, 2.5, 3.5]);
        let mut one = [0.0; 3];
        file.read_sites(0, &[1], &mut one).unwrap();
        assert_eq!(one, [1.5, 2.5, 3.5]);
        let first = file.computed(0).unwrap();
        assert_eq!(first.energy, Some(-1.5));
        assert_eq!(first.forces, Some(vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0]));
        assert_eq!(file.properties(1).unwrap().stress.unwrap()[0], -9.0 / 729.0);
    }

    #[test]
    fn blank_lines_between_frames_are_walked_as_python_walks_them() {
        let spaced = WALK.replace("\n2\n", "\n\n2\n");
        let file = Extxyz::open(owned(spaced.clone().into()), "walk.extxyz").unwrap();
        assert_eq!(file.starts(), &[0, spaced.find("\n\n2\n").unwrap() + 2]);
        let structure = read_structure(owned(spaced.into()), "walk.extxyz").unwrap();
        assert_eq!(structure.sites.symbols, vec!["Al", "C"]);
        assert_eq!(structure.cell.lattice[2], [0.0, 0.0, 9.0]);
    }
}
