//! One scan stores byte ranges, never frame coordinate arrays. Decoding touches one frame.
use super::{cif, pdb, structure, vasp, ParsedStructure};
use crate::{
    source,
    structure::{sites_of, symbol_key},
    text::{line_at, refused},
    Bytes, Structure,
};
use cavitas_core::{Cell, FrameSource, Result};

pub struct Input {
    bytes: Bytes,
    ranges: Vec<(usize, usize)>,
    name: String,
    kind: Kind,
    xtc: Option<crate::xtc::Xtc>,
    traj: Option<crate::traj::Traj>,
    mmcif: Option<super::mmcif::Mmcif>,
    pub first: Structure,
    pub ids: Vec<i64>,
}
#[derive(Clone, Copy)]
pub(super) enum Kind {
    Cif,
    Vasp,
    Xyz,
    Pdb,
    Data,
    Dump,
    Xtc,
    Traj,
}

impl Input {
    #[cfg(not(target_arch = "wasm32"))]
    pub fn open(path: &std::path::Path) -> Result<Self> {
        Self::from_bytes(source::mapped(path)?, &path.to_string_lossy())
    }
    #[cfg(not(target_arch = "wasm32"))]
    pub fn with_topology(path: &std::path::Path, topology: &std::path::Path) -> Result<Self> {
        Self::over_topology(source::mapped(path)?, &path.to_string_lossy(), Self::open(topology)?)
    }
    /// An XTC, which holds positions only, over the structure whose sites it moves.
    pub fn over_topology(bytes: Bytes, name: &str, topology: Input) -> Result<Self> {
        let ids = topology.ids;
        let mut first = topology.first;
        let file = crate::xtc::Xtc::open_desktop(bytes.clone(), name)?;
        if file.sites() != first.sites.len() {
            return Err(refused("XTC site count differs from topology; choose the topology used to write this run"));
        }
        let mut positions = vec![0.0; 3 * file.sites()];
        file.read(0, &mut positions)?;
        first.sites.cartesian = positions;
        first.cell = file.frame_cell(0)?;
        if !first.cell.periodic[0] {
            first.cell = Cell { lattice: super::molecular_box(&first.sites.cartesian), origin: [0.0; 3], periodic: [false; 3] };
        }
        let starts = file.starts().to_vec();
        let ranges = ranges_from(starts, (*bytes).as_ref().len());
        Ok(Self {
            bytes,
            ranges,
            name: name.into(),
            kind: Kind::Xtc,
            xtc: Some(file),
            traj: None,
            mmcif: None,
            first,
            ids,
        })
    }
    pub fn from_bytes(bytes: Bytes, name: &str) -> Result<Self> {
        let lower = source::file_name(name).to_ascii_lowercase();
        let kind = if lower.ends_with(".cif") || lower.ends_with(".mmcif") {
            Kind::Cif
        } else if lower.contains("poscar")
            || lower.contains("contcar")
            || lower.contains("xdatcar")
            || lower.ends_with(".vasp")
        {
            Kind::Vasp
        } else if lower.ends_with(".xyz") || lower.ends_with(".extxyz") {
            Kind::Xyz
        } else if lower.ends_with(".pdb") || lower.ends_with(".ent") {
            Kind::Pdb
        } else if lower.ends_with(".data") || lower.ends_with(".lmp") {
            Kind::Data
        } else if lower.ends_with(".dump") || lower.ends_with(".lammpstrj") || lower.ends_with(".lammpsdump") {
            Kind::Dump
        } else if lower.ends_with(".xtc") {
            Kind::Xtc
        } else if lower.ends_with(".traj") || (*bytes).as_ref().starts_with(b"- of Ulm") {
            Kind::Traj
        } else if let Some(kind) = super::sniff::sniff((*bytes).as_ref()) {
            kind
        } else {
            return Err(refused(format!(
                "{name}: its name names no format and its first lines are none of {}; open CIF, POSCAR, XYZ, PDB, \
                 LAMMPS, XDATCAR, an ASE trajectory or XTC with topology",
                super::sniff::SNIFFED
            )));
        };
        let data = (*bytes).as_ref();
        if matches!(kind, Kind::Cif) && (memchr::memmem::find(data, b"_atom_site.").is_some()) {
            let file = super::mmcif::Mmcif::open(bytes.clone())?;
            let ranges = file.ranges();
            let (first, ids) = file.read(0)?;
            super::frame_ids::check(&first, &ids)?;
            return Ok(Self { bytes, ranges, name: name.into(), kind, xtc: None, traj: None, mmcif: Some(file), first, ids });
        }
        if matches!(kind, Kind::Traj) {
            // ASE's binary trajectory: its records are read once, a frame's positions when asked for.
            let file = crate::traj::Traj::open(bytes.clone(), name)?;
            let mut first = crate::traj::read_structure(bytes.clone(), name)?;
            if !first.cell.periodic.iter().any(|&periodic| periodic) {
                first.cell = Cell { lattice: super::molecular_box(&first.sites.cartesian), origin: [0.0; 3], periodic: [false; 3] };
            }
            let ids: Vec<i64> = (1..=first.sites.len() as i64).collect();
            super::frame_ids::check(&first, &ids)?;
            let ranges = ranges_from(file.starts().to_vec(), data.len());
            return Ok(Self { bytes, ranges, name: name.into(), kind, xtc: None, traj: Some(file), mmcif: None, first, ids });
        }
        let ranges = match kind {
            Kind::Xyz => scan_xyz(data)?,
            Kind::Pdb => scan_pdb(data)?,
            Kind::Vasp => scan_vasp(data)?,
            Kind::Dump => {
                let mut offsets = Vec::new();
                let mut at = 0;
                while at < data.len() {
                    let (line, next) = line_at(data, at);
                    if line.starts_with(b"ITEM: TIMESTEP") {
                        offsets.push(at);
                    }
                    at = next;
                }
                ranges_from(offsets, data.len())
            }
            Kind::Xtc => {
                return Err(refused(format!(
                    "{name}: XTC contains no species; choose its topology file before opening this trajectory"
                )))
            }
            _ => vec![(0, data.len())],
        };
        if ranges.is_empty() {
            return Err(refused(format!("{name}: no complete frames; repair the input file")));
        }
        let (first, ids) = decode(bytes.clone(), name, kind, ranges[0])?;
        super::frame_ids::check(&first, &ids)?;
        Ok(Self { bytes, ranges, name: name.into(), kind, xtc: None, traj: None, mmcif: None, first, ids })
    }
    pub fn frame(&self, frame: usize) -> Result<(Structure, Vec<i64>)> {
        let (structure, ids) = if let Some(file) = &self.mmcif {
            file.read(frame)?
        } else if let Some(file) = &self.traj {
            let mut result = self.first.clone();
            file.read(frame, &mut result.sites.cartesian)?;
            result.cell = self.frame_cell(frame)?;
            (result, self.ids.clone())
        } else if let Some(file) = &self.xtc {
            let mut result = self.first.clone();
            file.read(frame, &mut result.sites.cartesian)?;
            result.cell = self.frame_cell(frame)?;
            (result, self.ids.clone())
        } else {
            let range = *self.ranges.get(frame).ok_or_else(|| {
                refused(format!("frame {frame} outside {} frames; seek within this run", self.ranges.len()))
            })?;
            decode(self.bytes.clone(), &self.name, self.kind, range)?
        };
        super::frame_ids::align(structure, ids, &self.first, &self.ids, frame)
    }
    pub fn frame_cell(&self, frame: usize) -> Result<Cell> {
        if let Some(traj) = &self.traj {
            // A run with no periodic cell keeps the molecule's box it was opened with.
            return if self.first.cell.periodic.iter().any(|&periodic| periodic) { traj.cell_at(frame) } else { Ok(self.first.cell.clone()) };
        }
        if let Some(xtc) = &self.xtc {
            // A run with no box keeps the molecule's box it was opened with, so its cell never changes.
            return if xtc.cell().periodic[0] { xtc.frame_cell(frame) } else { Ok(self.first.cell.clone()) };
        }
        let &(start, end) =
            self.ranges.get(frame).ok_or_else(|| refused("frame outside input; use its frame count"))?;
        let data = (*self.bytes).as_ref();
        let selected = &data[start..end];
        match self.kind {
            Kind::Xyz => {
                let header = line_at(selected, line_at(selected, 0).1).0;
                let text = std::str::from_utf8(header).map_err(|_| refused("invalid XYZ header; save UTF-8 text"))?;
                let fields = crate::extxyz_comment::comment_fields(text);
                let lattice = crate::extxyz_comment::lattice(&fields)?;
                Ok(Cell {
                    lattice: lattice.unwrap_or(self.first.cell.lattice),
                    origin: [0.0; 3],
                    periodic: if lattice.is_some() { crate::extxyz_comment::periodic(&fields) } else { [false; 3] },
                })
            }
            Kind::Vasp => {
                let text = std::str::from_utf8(selected).map_err(|_| refused("invalid VASP text"))?;
                let header = if text.to_lowercase().starts_with("direct configuration")
                    || text.to_lowercase().starts_with("cartesian configuration")
                {
                    std::str::from_utf8(data).unwrap()
                } else {
                    text
                };
                let lines: Vec<_> = header.lines().take(8).collect();
                let h = vasp::parse_header(&lines, 0).map_err(refused)?;
                Ok(Cell {
                    lattice: [
                        h.cell[..3].try_into().unwrap(),
                        h.cell[3..6].try_into().unwrap(),
                        h.cell[6..].try_into().unwrap(),
                    ],
                    origin: [0.0; 3],
                    periodic: [true; 3],
                })
            }
            Kind::Pdb => {
                let text = std::str::from_utf8(selected).map_err(|_| refused("invalid PDB text"))?;
                let m = text.lines().take_while(|l| !l.starts_with("ATOM") && !l.starts_with("HETATM")).find_map(|l| {
                    if l.starts_with("CRYST1") {
                        pdb::parse_cryst1(l)
                    } else {
                        None
                    }
                });
                Ok(m.map(|m| Cell {
                    lattice: [m[..3].try_into().unwrap(), m[3..6].try_into().unwrap(), m[6..].try_into().unwrap()],
                    origin: [0.0; 3],
                    periodic: [true; 3],
                })
                .unwrap_or_else(|| self.first.cell.clone()))
            }
            Kind::Dump => crate::lammps_dump::read_cell(selected),
            _ => Ok(self.first.cell.clone()),
        }
    }
    pub fn offsets(&self) -> Vec<usize> {
        self.ranges.iter().map(|r| r.0).collect()
    }
}
impl FrameSource for Input {
    fn frames(&self) -> usize {
        self.ranges.len()
    }
    fn sites(&self) -> usize {
        self.first.sites.len()
    }
    fn cell(&self) -> &Cell {
        &self.first.cell
    }
    fn cell_at(&self, frame: usize) -> Result<Cell> {
        self.frame_cell(frame)
    }
    fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
        if out.len() != 3 * self.sites() {
            return Err(refused("frame output size differs from site count; allocate three coordinates per site"));
        }
        out.copy_from_slice(&self.frame(frame)?.0.sites.cartesian);
        Ok(())
    }
}
fn ranges_from(starts: Vec<usize>, end: usize) -> Vec<(usize, usize)> {
    starts.iter().enumerate().map(|(i, &at)| (at, starts.get(i + 1).copied().unwrap_or(end))).collect()
}
fn scan_xyz(data: &[u8]) -> Result<Vec<(usize, usize)>> {
    let mut ranges = Vec::new();
    let mut at = 0;
    while at < data.len() {
        let start = at;
        let (line, next) = line_at(data, at);
        at = next;
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let n = std::str::from_utf8(line)
            .ok()
            .and_then(|s| s.trim().parse::<usize>().ok())
            .ok_or_else(|| refused("XYZ atom count is invalid; supply an integer count per frame"))?;
        if n == 0 {
            return Err(refused("XYZ has zero atoms; supply a nonempty frame"));
        }
        for _ in 0..n + 1 {
            if at >= data.len() {
                return Err(refused("XYZ frame is truncated; restore the comment and all atom rows"));
            }
            at = line_at(data, at).1;
        }
        ranges.push((start, at));
    }
    Ok(ranges)
}
fn scan_pdb(data: &[u8]) -> Result<Vec<(usize, usize)>> {
    let mut starts = Vec::new();
    let mut at = 0;
    let mut cell = None;
    while at < data.len() {
        let (line, next) = line_at(data, at);
        if line.starts_with(b"CRYST1") {
            cell = Some(at);
        }
        if line.starts_with(b"MODEL ") {
            starts.push(cell.take().unwrap_or(at));
        }
        at = next;
    }
    if starts.is_empty() {
        starts.push(0);
    }
    Ok(ranges_from(starts, data.len()))
}
fn scan_vasp(data: &[u8]) -> Result<Vec<(usize, usize)>> {
    // Fixed-header XDATCAR frames reference their first header; variable runs include their own.
    let text = std::str::from_utf8(data).map_err(|_| refused("VASP file is not UTF-8; save a text POSCAR"))?;
    let lines: Vec<_> = text.lines().take(10).collect();
    let h = vasp::parse_header(&lines, 0).map_err(refused)?;
    let (_, first, _) = vasp::read_mode(&lines, h.next)
        .ok_or_else(|| refused("VASP has no coordinate mode; add Direct or Cartesian"))?;
    let mut ranges = vec![(0, byte_line(data, first + h.elements.len()))];
    let mut at = ranges[0].1;
    while at < data.len() {
        let (line, next) = line_at(data, at);
        let t = String::from_utf8_lossy(line);
        let t = t.trim();
        if t.is_empty() {
            at = next;
            continue;
        }
        if t.to_lowercase().starts_with("direct configuration")
            || t.to_lowercase().starts_with("cartesian configuration")
        {
            let mut end = next;
            for _ in 0..h.elements.len() {
                end = line_at(data, end).1;
            }
            ranges.push((at, end));
            at = end;
        } else {
            let rest = std::str::from_utf8(&data[at..]).map_err(|_| refused("VASP text is invalid"))?;
            let ls: Vec<_> = rest.lines().take(10).collect();
            if let Ok(header) = vasp::parse_header(&ls, 0) {
                if let Some((_, start, _)) = vasp::read_mode(&ls, header.next) {
                    let end = at + byte_line(&data[at..], start + header.elements.len());
                    ranges.push((at, end));
                    at = end;
                    continue;
                }
            }
            break;
        }
    }
    Ok(ranges)
}
fn byte_line(data: &[u8], n: usize) -> usize {
    let mut at = 0;
    for _ in 0..n {
        at = line_at(data, at).1;
    }
    at
}
fn decode(bytes: Bytes, name: &str, kind: Kind, (start, end): (usize, usize)) -> Result<(Structure, Vec<i64>)> {
    let data = (*bytes).as_ref();
    let selected = &data[start..end];
    if matches!(kind, Kind::Data | Kind::Dump) {
        let mapped = source::owned(selected.to_vec());
        if matches!(kind, Kind::Dump) {
            let dump = crate::lammps_dump::Dump::open_variable(mapped.clone(), name)?;
            let ids = dump.ids().to_vec();
            let structure = crate::lammps_dump::read_structure(mapped, name)?;
            return Ok((structure, ids));
        }
        return crate::lammps_data::read_with_ids(mapped, name);
    }
    let text = std::str::from_utf8(selected)
        .map_err(|_| refused(format!("{name}: file is not UTF-8 text; choose the matching format")))?;
    let mut ids = Vec::new();
    let mut residues = super::residues::Gatherer::default();
    let parsed = match kind {
        Kind::Cif => cif::parse(text).map_err(refused)?,
        Kind::Vasp => {
            let lines: Vec<_> = text.lines().collect();
            let (h, mode) = if start > 0
                && (text.to_lowercase().starts_with("direct configuration")
                    || text.to_lowercase().starts_with("cartesian configuration"))
            {
                let all = std::str::from_utf8(data).unwrap();
                let first: Vec<_> = all.lines().take(9).collect();
                (vasp::parse_header(&first, 0).map_err(refused)?, 0)
            } else {
                let h = vasp::parse_header(&lines, 0).map_err(refused)?;
                let mode = h.next;
                (h, mode)
            };
            let (direct, at, _) = vasp::read_mode(&lines, mode)
                .ok_or_else(|| refused("VASP coordinate mode missing; add Direct or Cartesian"))?;
            if h.placeholder_labels.is_some() {
                return Err(refused(
                    "VASP 4 file omits chemical species; add the element-symbol line before the counts",
                ));
            }
            let n = h.elements.len();
            let positions = vasp::read_positions(&lines, at, n, direct, &h.cell, h.scale).map_err(refused)?;
            ParsedStructure {
                n_atoms: n,
                positions,
                elements: h.elements,
                box_matrix: Some(h.cell),
                ..Default::default()
            }
        }
        Kind::Pdb => {
            let mut p = ParsedStructure::default();
            // CRYST1 is commonly before MODEL; retain it without scanning the other models.
            for line in
                std::str::from_utf8(&data[..start]).unwrap_or("").lines().take_while(|l| !l.starts_with("MODEL"))
            {
                if line.starts_with("CRYST1") {
                    p.box_matrix = pdb::parse_cryst1(line);
                }
            }
            for line in text.lines().take_while(|l| !l.starts_with("ENDMDL")) {
                if line.starts_with("CRYST1") {
                    p.box_matrix = pdb::parse_cryst1(line);
                }
                if line.starts_with("ATOM  ") || line.starts_with("HETATM") {
                    let (id, a) = pdb::parse_atom_line(line).ok_or_else(|| {
                        refused("invalid PDB atom row; restore serial, coordinates and element columns")
                    })?;
                    ids.push(id as i64);
                    p.positions.extend([a.x, a.y, a.z]);
                    p.elements.push(a.element);
                    residues.push(pdb::residue_row(line));
                }
            }
            p.n_atoms = p.elements.len();
            p
        }
        Kind::Xyz => return xyz(text),
        _ => unreachable!(),
    };
    let mut result = structure(parsed)?;
    if matches!(kind, Kind::Pdb) {
        let [helices, strands] = pdb::elements(std::str::from_utf8(data).unwrap_or(""));
        result.sites.residues = residues.finish(&helices, &strands);
    }
    if ids.is_empty() {
        ids = (0..result.sites.len()).map(|i| i as i64).collect();
    }
    if result.sites.is_empty() {
        return Err(refused(format!("{name}: no atoms; open a nonempty structure")));
    }
    if ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len() {
        return Err(refused("duplicate atom IDs; assign one persistent ID per site"));
    }
    Ok((result, ids))
}
fn xyz(text: &str) -> Result<(Structure, Vec<i64>)> {
    let mut lines = text.lines();
    let n: usize = lines.next().unwrap_or("").trim().parse().map_err(|_| refused("invalid XYZ count"))?;
    let header = lines.next().unwrap_or("");
    let fields = crate::extxyz_comment::comment_fields(header);
    let lattice = crate::extxyz_comment::lattice(&fields)?;
    let pos = crate::extxyz_comment::column(header, &["pos"])?.unwrap_or(1);
    let mut column = 0;
    let mut idcol = None;
    if let Some((_, properties)) = fields.iter().find(|(key, _)| key.eq_ignore_ascii_case("Properties")) {
        for triple in properties.split(':').collect::<Vec<_>>().chunks_exact(3) {
            let width = triple[2]
                .parse::<usize>()
                .map_err(|_| refused("invalid XYZ Properties width; supply an integer column count"))?;
            if ["id", "ids"].contains(&triple[0]) {
                idcol = Some(column);
            }
            column += width;
        }
    }
    // Atom symbol + Cartesian parsing follows megane xyz.rs parse_frame0, widened to f64. Rows are parsed in
    // chunks on the native build's workers and joined in file order; a refusal names the first bad row, as one pass
    // did. At a million rows one thread spent most of a quarter-second here.
    let rows: Vec<&str> = lines.take(n).collect();
    const CHUNK: usize = 16_384;
    let parsed: Vec<Result<(Vec<u64>, Vec<f64>, Vec<i64>)>> = crate::parallel::map(rows.len().div_ceil(CHUNK), |chunk| {
        let rows = &rows[chunk * CHUNK..rows.len().min((chunk + 1) * CHUNK)];
        let mut keys = Vec::with_capacity(rows.len());
        let mut positions = Vec::with_capacity(3 * rows.len());
        let mut ids = Vec::with_capacity(rows.len());
        for (offset, line) in rows.iter().enumerate() {
            let i = chunk * CHUNK + offset;
            let parts: Vec<_> = line.split_whitespace().collect();
            if parts.len() < pos + 3 {
                return Err(refused(format!("XYZ atom {i} has too few coordinates; supply x y z")));
            }
            let symbol = super::atomic::capitalize(parts[0]);
            keys.push(symbol_key(symbol.as_bytes())?);
            for field in &parts[pos..pos + 3] {
                positions.push(
                    field
                        .parse::<f64>()
                        .map_err(|_| refused(format!("XYZ coordinate {field:?} is not a number; repair this atom row")))?,
                );
            }
            ids.push(if let Some(col) = idcol {
                parts
                    .get(col)
                    .and_then(|v| v.parse().ok())
                    .ok_or_else(|| refused("XYZ id column has invalid ID; supply integers"))?
            } else {
                i as i64
            });
        }
        Ok((keys, positions, ids))
    });
    let mut ids = Vec::with_capacity(n);
    let mut keys = Vec::with_capacity(n);
    let mut positions = Vec::with_capacity(3 * n);
    for chunk in parsed {
        let (k, p, i) = chunk?;
        keys.extend(k);
        positions.extend(p);
        ids.extend(i);
    }
    if keys.len() != n {
        return Err(refused("XYZ frame is incomplete; restore missing atoms"));
    }
    let cell = Cell {
        lattice: lattice.unwrap_or_else(|| super::molecular_box(&positions)),
        origin: [0.0; 3],
        periodic: if lattice.is_some() { crate::extxyz_comment::periodic(&fields) } else { [false; 3] },
    };
    Ok((Structure { sites: sites_of(&keys, positions)?, cell, bonds: None }, ids))
}

#[cfg(test)]
mod traj_tests {
    use super::Input;
    use crate::source::owned;
    use cavitas_core::FrameSource;

    #[test]
    fn an_ase_trajectory_opens_with_its_cell_per_frame_and_by_its_header_alone() {
        let run = crate::traj::tests::written(&[13, 8], &[(vec![0.0, 0.0, 0.0, 1.0, 1.0, 1.0], 9.0, false), (vec![0.5, 0.0, 0.0, 1.0, 1.5, 1.0], 9.5, false)], false);
        for name in ["md.traj", "run-without-a-suffix"] {
            let input = Input::from_bytes(owned(run.clone()), name).unwrap();
            assert_eq!((input.frames(), input.sites()), (2, 2));
            assert_eq!(input.first.sites.symbols, vec!["Al", "O"]);
            let (second, _) = input.frame(1).unwrap();
            assert_eq!(second.sites.cartesian, vec![0.5, 0.0, 0.0, 1.0, 1.5, 1.0]);
            assert_eq!(input.cell_at(1).unwrap().lattice[2][2], 9.5);
        }
    }
}
