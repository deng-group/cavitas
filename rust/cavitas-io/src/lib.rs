//! Indexed trajectory and structure readers: files to `Sites`, `Cell` and a `FrameSource`
//! (`spec/rust/workspace.md`). A file is scanned once for where its frames start; a frame, or some
//! sites of it, is then parsed alone. Numbers are read correctly rounded, so a value is the same f64
//! Python's `float()` gives for the same text.

pub mod elements;
pub mod extxyz;
pub mod extxyz_comment;
pub mod identity;
pub mod lammps_data;
pub mod lammps_dump;
pub mod parallel;
pub mod source;
pub mod structure;
pub mod text;
pub mod traj;
pub mod xdatcar;
pub mod xtc;

#[cfg(feature = "python")]
pub mod python;
#[cfg(feature = "python")]
mod python_frames;

use cavitas_core::{FrameSource, Result};

pub use source::Bytes;
pub use structure::Structure;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Extxyz,
    Xdatcar,
    LammpsDump,
    LammpsData,
    Xtc,
    Traj,
}

impl Format {
    /// The format a file's name says it is in, as `cavitas/studio/readers.py` decides.
    pub fn of(name: &str) -> Option<Format> {
        let name = source::file_name(name);
        let lower = name.to_ascii_lowercase();
        let suffix = lower.rsplit_once('.').map_or("", |(_, suffix)| suffix);
        match suffix {
            "xtc" => Some(Format::Xtc),
            "traj" => Some(Format::Traj),
            _ if name.to_ascii_uppercase().contains("XDATCAR") => Some(Format::Xdatcar),
            "xyz" | "extxyz" => Some(Format::Extxyz),
            "lammpstrj" | "lammpsdump" | "dump" => Some(Format::LammpsDump),
            "data" | "lmp" => Some(Format::LammpsData),
            _ => None,
        }
    }
}

fn unknown(name: &str) -> cavitas_core::Error {
    text::refused(format!(
        "{} is not an extended XYZ, an XDATCAR, a LAMMPS dump or data file, an XTC file or an ASE trajectory, which are \
         the formats cavitas_native reads; read it in Python instead",
        source::file_name(name)
    ))
}

/// A trajectory read in place, whatever its format.
pub enum Frames {
    Extxyz(extxyz::Extxyz),
    Xdatcar(xdatcar::Xdatcar),
    Dump(lammps_dump::Dump),
    Xtc(xtc::Xtc),
    Traj(traj::Traj),
}

impl Frames {
    /// The frames of the file `name` holding `bytes`.
    pub fn open(bytes: Bytes, name: &str) -> Result<Frames> {
        let shown = source::file_name(name);
        match Format::of(name) {
            Some(Format::Extxyz) => Ok(Frames::Extxyz(extxyz::Extxyz::open(bytes, shown)?)),
            Some(Format::Xdatcar) => Ok(Frames::Xdatcar(xdatcar::Xdatcar::open(bytes, shown)?)),
            Some(Format::LammpsDump) => Ok(Frames::Dump(lammps_dump::Dump::open(bytes, shown)?)),
            Some(Format::Xtc) => Ok(Frames::Xtc(xtc::Xtc::open(bytes, shown)?)),
            Some(Format::Traj) => Ok(Frames::Traj(traj::Traj::open(bytes, shown)?)),
            Some(Format::LammpsData) => Err(text::refused(format!("{shown} is one structure, not a trajectory: read it with read_structure"))),
            None => Err(unknown(name)),
        }
    }

    pub fn source(&self) -> &dyn FrameSource {
        match self {
            Frames::Extxyz(file) => file,
            Frames::Xdatcar(file) => file,
            Frames::Dump(file) => file,
            Frames::Xtc(file) => file,
            Frames::Traj(file) => file,
        }
    }

    /// The byte offset where each frame starts.
    pub fn starts(&self) -> &[usize] {
        match self {
            Frames::Extxyz(file) => file.starts(),
            Frames::Xdatcar(file) => file.starts(),
            Frames::Dump(file) => file.starts(),
            Frames::Xtc(file) => file.starts(),
            Frames::Traj(file) => file.starts(),
        }
    }
}

/// The structure in the file `name` holding `bytes`: a trajectory's first frame, or a data file.
pub fn read_structure(bytes: Bytes, name: &str) -> Result<Structure> {
    let shown = source::file_name(name);
    match Format::of(name) {
        Some(Format::Extxyz) => extxyz::read_structure(bytes, shown),
        Some(Format::Xdatcar) => xdatcar::read_structure(bytes, shown),
        Some(Format::LammpsDump) => lammps_dump::read_structure(bytes, shown),
        Some(Format::LammpsData) => lammps_data::read_structure(bytes, shown),
        Some(Format::Xtc) => Err(text::refused(format!("{shown} holds positions only; read the structure from the topology it was written with"))),
        Some(Format::Traj) => traj::read_structure(bytes, shown),
        None => Err(unknown(name)),
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn open_path(path: &std::path::Path) -> Result<Frames> {
    Frames::open(source::mapped(path)?, &path.to_string_lossy())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn read_structure_path(path: &std::path::Path) -> Result<Structure> {
    read_structure(source::mapped(path)?, &path.to_string_lossy())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_follow_the_file_name() {
        assert_eq!(Format::of("/runs/300K/empty-300K.extxyz"), Some(Format::Extxyz));
        assert_eq!(Format::of("runs/XDATCAR_1"), Some(Format::Xdatcar));
        assert_eq!(Format::of("M2.lammpstrj"), Some(Format::LammpsDump));
        assert_eq!(Format::of("S2.data"), Some(Format::LammpsData));
        assert_eq!(Format::of("M2.XTC"), Some(Format::Xtc));
        assert_eq!(Format::of("relax/md.traj"), Some(Format::Traj));
        assert_eq!(Format::of("run.trr"), None);
    }
}

pub mod desktop;
