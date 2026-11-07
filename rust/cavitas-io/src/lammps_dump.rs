//! LAMMPS text dumps (`dump atom`/`dump custom`), indexed once, every frame ordered by atom id.
//!
//! Column and box handling are megane's (`parse_column_layout`, `read_frame_header`,
//! `image_shift` in crates/megane-core/src/lammpstrj.rs, MIT, see rust/THIRD-PARTY.md), widened to
//! f64, with the triclinic origin taken as LAMMPS defines it and scaled coordinates converted
//! through the whole cell.

use cavitas_core::{Cell, FrameSource, Result};

use crate::parallel;
use crate::source::Bytes;
use crate::structure::{cartesian_of, sites_of, symbol_key, Structure};
use crate::text::{fields, integer, line_at, nth_line_start, number, parse_rows, periodic_line_starts, refused, Fields};

#[derive(Clone, Copy, PartialEq)]
enum Coordinates {
    Unwrapped,
    Wrapped,
    Scaled,
}

#[derive(Clone)]
struct Layout {
    id: usize,
    element: Option<usize>,
    position: [usize; 3],
    coordinates: Coordinates,
    image: Option<[usize; 3]>,
}

fn layout(header: &[u8]) -> Result<Layout> {
    let names: Vec<&[u8]> = fields(header).skip(2).collect();
    let find = |name: &str| names.iter().position(|&column| column == name.as_bytes());
    let triple = |x: &str, y: &str, z: &str| Some([find(x)?, find(y)?, find(z)?]);
    let (position, coordinates) = if let Some(columns) = triple("xu", "yu", "zu") {
        (columns, Coordinates::Unwrapped)
    } else if let Some(columns) = triple("x", "y", "z") {
        (columns, Coordinates::Wrapped)
    } else if let Some(columns) = triple("xs", "ys", "zs").or_else(|| triple("xsu", "ysu", "zsu")) {
        (columns, Coordinates::Scaled)
    } else {
        return Err(refused("a LAMMPS dump's ATOMS line names no x y z, xu yu zu, xs ys zs or xsu ysu zsu columns"));
    };
    Ok(Layout {
        id: find("id").ok_or_else(|| refused("a LAMMPS dump's ATOMS line names no id column; sites are ordered by id"))?,
        element: find("element"),
        position,
        coordinates,
        image: if coordinates == Coordinates::Unwrapped { None } else { triple("ix", "iy", "iz") },
    })
}

/// One frame's header: its atom count, its cell, and where its atom lines begin.
struct Header {
    sites: usize,
    cell: Cell,
    layout: Layout,
    atoms: usize,
}

fn header(bytes: &[u8], start: usize) -> Result<Header> {
    let mut lines = Vec::with_capacity(9);
    let mut at = start;
    for _ in 0..9 {
        let (line, next) = line_at(bytes, at);
        lines.push(line);
        at = next;
    }
    if !lines[0].starts_with(b"ITEM: TIMESTEP") || !lines[2].starts_with(b"ITEM: NUMBER OF ATOMS") || !lines[4].starts_with(b"ITEM: BOX BOUNDS") || !lines[8].starts_with(b"ITEM: ATOMS") {
        return Err(refused("a LAMMPS dump frame is ITEM: TIMESTEP, NUMBER OF ATOMS, BOX BOUNDS and ATOMS, in that order"));
    }
    let sites = fields(lines[3]).next().and_then(integer).and_then(|count| usize::try_from(count).ok()).ok_or_else(|| refused("a LAMMPS dump's atom count is not a number"))?;
    let triclinic = fields(lines[4]).any(|word| word == b"xy");
    let periodic_flags: Vec<&[u8]> = fields(lines[4]).skip(if triclinic { 6 } else { 3 }).collect();
    let mut bounds = [[0.0f64; 3]; 3];
    for (row, line) in bounds.iter_mut().zip(&lines[5..8]) {
        let values: Vec<f64> = fields(line).map(number).collect::<Option<_>>().ok_or_else(|| refused("a LAMMPS dump's box bounds are not numbers"))?;
        let wanted = if triclinic { 3 } else { 2 };
        if values.len() < wanted {
            return Err(refused("a LAMMPS dump's box line holds fewer bounds than its BOX BOUNDS line names"));
        }
        row[..wanted].copy_from_slice(&values[..wanted]);
    }
    let [[xlo_bound, xhi_bound, xy], [ylo_bound, yhi_bound, xz], [zlo, zhi, yz]] = bounds;
    let xlo = xlo_bound - 0.0f64.min(xy).min(xz).min(xy + xz);
    let xhi = xhi_bound - 0.0f64.max(xy).max(xz).max(xy + xz);
    let ylo = ylo_bound - 0.0f64.min(yz);
    let yhi = yhi_bound - 0.0f64.max(yz);
    let cell = Cell {
        lattice: [[xhi - xlo, 0.0, 0.0], [xy, yhi - ylo, 0.0], [xz, yz, zhi - zlo]],
        origin: [xlo, ylo, zlo],
        periodic: [0, 1, 2].map(|axis| periodic_flags.get(axis).is_none_or(|flag| flag.starts_with(b"p"))),
    };
    Ok(Header { sites, cell, layout: layout(lines[8])?, atoms: at })
}

/// Atom ids mapped to sites: the ids of the first frame, in increasing order.
struct Ids {
    sorted: Vec<i64>,
}

impl Ids {
    fn site(&self, id: i64) -> Option<usize> {
        let dense = usize::try_from(id - 1).ok().filter(|&at| self.sorted.get(at) == Some(&id));
        dense.or_else(|| self.sorted.binary_search(&id).ok())
    }
}

pub struct Dump {
    bytes: Bytes,
    starts: Vec<usize>,
    first: Header,
    ids: Ids,
}

type Row = (i64, u64, [f64; 3]);

impl Dump {
    pub fn open(bytes: Bytes, name: &str) -> Result<Self> { Self::open_with_cells(bytes,name,false) }
    pub fn open_variable(bytes: Bytes, name: &str) -> Result<Self> { Self::open_with_cells(bytes,name,true) }
    fn open_with_cells(bytes: Bytes, name: &str, variable:bool) -> Result<Self> {
        let data = (*bytes).as_ref();
        let first = header(data, 0).map_err(|refusal| refused(format!("{name}: {refusal}")))?;
        let starts = scan(data, first.sites)?;
        let last = header(data, *starts.last().unwrap_or(&0))?;
        let drift = first.cell.lattice.iter().flatten().zip(last.cell.lattice.iter().flatten()).any(|(a, b)| (a - b).abs() > 1e-4 + 1e-5 * b.abs());
        if drift && !variable {
            return Err(refused(format!(
                "{name} changes its cell between its first and last frames, which is a variable-cell run; a scene is drawn in one cell"
            )));
        }
        let rows = rows(data, &first, false)?;
        let mut sorted: Vec<i64> = rows.iter().map(|row| row.0).collect();
        sorted.sort_unstable();
        if sorted.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err(refused(format!("{name} lists an atom id twice in its first frame")));
        }
        Ok(Dump { bytes, starts, first, ids: Ids { sorted } })
    }

    pub fn ids(&self) -> &[i64] { &self.ids.sorted }
    pub fn frame_cell(&self,frame:usize)->Result<Cell> {
        let start=*self.starts.get(frame).ok_or_else(||refused("frame outside dump; use its frame count"))?;
        Ok(header(self.data(),start)?.cell)
    }
    pub fn starts(&self) -> &[usize] {
        &self.starts
    }

    fn data(&self) -> &[u8] {
        (*self.bytes).as_ref()
    }

    fn frame_rows(&self, frame: usize, elements: bool) -> Result<Vec<Row>> {
        let start = *self.starts.get(frame).ok_or_else(|| refused(format!("frame {frame} of a trajectory of {} frames", self.starts.len())))?;
        rows(self.data(), &header(self.data(), start)?, elements)
    }

    /// Each row placed at its atom's site.
    fn placed(&self, rows: &[Row]) -> Result<Vec<usize>> {
        let mut filled = vec![false; rows.len()];
        rows.iter()
            .map(|row| {
                let site = self.ids.site(row.0).filter(|&site| !std::mem::replace(&mut filled[site], true));
                site.ok_or_else(|| refused(format!("atom id {} is not one of the first frame's atoms, or appears twice", row.0)))
            })
            .collect()
    }
}

fn scan(data: &[u8], sites: usize) -> Result<Vec<usize>> {
    let candidates = periodic_line_starts(data, sites + 9);
    let checks = parallel::map(candidates.len(), |frame| header(data, candidates[frame]).is_ok_and(|found| found.sites == sites));
    let regular = checks.iter().take_while(|&&ok| ok).count();
    if candidates.get(regular).is_none_or(|&start| crate::text::is_blank(&data[start..])) {
        return Ok(candidates[..regular].to_vec());
    }
    let mut starts = Vec::new();
    let mut at = 0;
    while at < data.len() && !crate::text::is_blank(&data[at..]) {
        let found = header(data, at)?;
        if found.sites != sites {
            return Err(refused(format!("a LAMMPS dump changes its atom count at frame {}; one structure's frames keep theirs", starts.len())));
        }
        starts.push(at);
        at = found.atoms;
        for _ in 0..sites {
            at = line_at(data, at).1;
        }
    }
    Ok(starts)
}

fn rows(data: &[u8], header: &Header, elements: bool) -> Result<Vec<Row>> {
    let layout = &header.layout;
    let element = layout.element.filter(|_| elements);
    let lattice = header.cell.lattice;
    let origin = header.cell.origin;
    let mut rows = vec![(0i64, 0u64, [0.0; 3]); header.sites];
    let atoms = &data[header.atoms..];
    let end = nth_line_start(atoms, header.sites).unwrap_or(atoms.len());
    parse_rows(&atoms[..end], header.sites, 1, &mut rows, |_, line, slot| {
        let parts = Fields::of(line);
        let column = |at: usize| parts.get(at).ok_or_else(|| refused(format!("a LAMMPS dump atom line has no column {}", at + 1)));
        let value = |at: usize| column(at).and_then(|field| number(field).ok_or_else(|| refused("a LAMMPS dump value is not a number")));
        let id = integer(column(layout.id)?).ok_or_else(|| refused("a LAMMPS dump atom id is not an integer"))?;
        let given = [value(layout.position[0])?, value(layout.position[1])?, value(layout.position[2])?];
        let mut position = match layout.coordinates {
            Coordinates::Scaled => {
                let inside = cartesian_of(given, &lattice);
                [inside[0] + origin[0], inside[1] + origin[1], inside[2] + origin[2]]
            }
            _ => given,
        };
        if let Some(image) = layout.image {
            let shift = cartesian_of([value(image[0])?, value(image[1])?, value(image[2])?], &lattice);
            position = [position[0] + shift[0], position[1] + shift[1], position[2] + shift[2]];
        }
        let symbol = match element {
            Some(at) => symbol_key(column(at)?)?,
            None => 0,
        };
        slot[0] = (id, symbol, position);
        Ok(())
    })?;
    Ok(rows)
}

impl FrameSource for Dump {
    fn frames(&self) -> usize {
        self.starts.len()
    }

    fn sites(&self) -> usize {
        self.first.sites
    }

    fn cell(&self) -> &Cell {
        &self.first.cell
    }

    fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
        let rows = self.frame_rows(frame, false)?;
        for (row, site) in rows.iter().zip(self.placed(&rows)?) {
            out[3 * site..3 * site + 3].copy_from_slice(&row.2);
        }
        Ok(())
    }
}

/// The first frame as a structure, its elements from the `element` column.
pub fn read_structure(bytes: Bytes, name: &str) -> Result<Structure> {
    let dump = Dump::open(bytes, name)?;
    if dump.first.layout.element.is_none() {
        return Err(refused(format!("{name} has no element column; dump it with `dump_modify element ...` and an `element` column")));
    }
    let rows = dump.frame_rows(0, true)?;
    let mut keys = vec![0u64; rows.len()];
    let mut cartesian = vec![0.0; 3 * rows.len()];
    for (row, site) in rows.iter().zip(dump.placed(&rows)?) {
        keys[site] = row.1;
        cartesian[3 * site..3 * site + 3].copy_from_slice(&row.2);
    }
    Ok(Structure { sites: sites_of(&keys, cartesian)?, cell: dump.first.cell.clone(), bonds: None })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source::owned;

    fn frame(step: u32, rows: &str) -> String {
        format!("ITEM: TIMESTEP\n{step}\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n0.0 10.0\n0.0 10.0\n-1.0 9.0\nITEM: ATOMS id type element x y z\n{rows}")
    }

    #[test]
    fn frames_are_ordered_by_atom_id() {
        let text = frame(0, "2 1 H 1.0 2.0 3.0\n1 2 O 0.5 0.5 0.5\n3 1 H 4.0 5.0 6.0\n") + &frame(10, "3 1 H 4.5 5.0 6.0\n1 2 O 0.25 0.5 0.5\n2 1 H 1.5 2.0 3.0\n");
        let dump = Dump::open(owned(text.clone().into()), "run.lammpstrj").unwrap();
        assert_eq!((dump.frames(), dump.sites()), (2, 3));
        let mut out = [0.0; 9];
        dump.read(1, &mut out).unwrap();
        assert_eq!(out, [0.25, 0.5, 0.5, 1.5, 2.0, 3.0, 4.5, 5.0, 6.0]);
        assert_eq!(dump.cell().origin, [0.0, 0.0, -1.0]);
        let structure = read_structure(owned(text.into()), "run.lammpstrj").unwrap();
        assert_eq!(structure.sites.symbols, vec!["O", "H"]);
        assert_eq!(structure.sites.species, vec![0, 1, 1]);
    }

    #[test]
    fn scaled_coordinates_go_through_the_cell() {
        let text = frame(0, "1 1 H 0.5 0.5 0.5\n2 1 H 0 0 0\n3 1 H 1 1 1\n").replace("x y z", "xs ys zs");
        let dump = Dump::open(owned(text.into()), "run.lammpstrj").unwrap();
        let mut out = [0.0; 9];
        dump.read(0, &mut out).unwrap();
        assert_eq!(out, [5.0, 5.0, 4.0, 0.0, 0.0, -1.0, 10.0, 10.0, 9.0]);
    }
}

/// Cell metadata without parsing any atom coordinates.
pub fn read_cell(bytes:&[u8])->Result<Cell> { Ok(header(bytes,0)?.cell) }
