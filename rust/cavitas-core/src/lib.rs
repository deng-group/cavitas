//! The columns every cavitas crate exchanges. The schema is `spec/rust/columns.md`; identity is
//! `spec/rust/identity.md`. Values only: no paths, no file formats, no Python, no GPU.

pub mod stages;

pub const SCHEMA: &str = "cavitas-columns/1";

/// Lattice rows `a`, `b`, `c` in angstroms, the cell's origin, and which axes repeat.
#[derive(Clone, Debug, PartialEq)]
pub struct Cell {
    pub lattice: [[f64; 3]; 3],
    pub origin: [f64; 3],
    pub periodic: [bool; 3],
}

/// The sites of one structure, in the order of the file they came from.
#[derive(Clone, Debug, PartialEq)]
pub struct Sites {
    /// Element symbols, each once; `species` indexes into them.
    pub symbols: Vec<String>,
    pub species: Vec<u16>,
    /// `3 * len` cartesian angstroms, row-major.
    pub cartesian: Vec<f64>,
    /// Which residue and chain each site is of, where the file names them.
    pub residues: Option<Box<Residues>>,
}

/// The residues of a protein or a nucleic acid file, a row each, and what each site is called in its own (`spec/figure/bio.md`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Residues {
    /// The author's chain names, each once; `chain` indexes into them.
    pub chains: Vec<String>,
    pub chain: Vec<u32>,
    /// Residue names, each once; `name` indexes into them.
    pub names: Vec<String>,
    pub name: Vec<u32>,
    pub number: Vec<i32>,
    /// The insertion code of the residues that have one.
    pub insertion: Vec<(u32, String)>,
    /// Whether the residue's rows are `HETATM`.
    pub hetero: Vec<bool>,
    /// Atom names, each once; `atom` indexes into them, a site each.
    pub atoms: Vec<String>,
    pub atom: Vec<u32>,
    /// A site's residue.
    pub of: Vec<u32>,
    /// The alternate location of the sites that have one.
    pub alternate: Vec<(u32, String)>,
    /// A site's B factor in square angstroms; empty where the file gives none.
    pub b: Vec<f32>,
    /// The first and last residue of every helix and strand the file records.
    pub helices: Vec<[u32; 2]>,
    pub strands: Vec<[u32; 2]>,
}

impl Sites {
    pub fn len(&self) -> usize {
        self.species.len()
    }

    pub fn is_empty(&self) -> bool {
        self.species.is_empty()
    }
}

/// Bonds as columns. `image` is the lattice translation of `second`'s copy relative to `first`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Bonds {
    pub first: Vec<u32>,
    pub second: Vec<u32>,
    /// `3 * len`, row-major.
    pub image: Vec<i32>,
    pub order: Vec<u8>,
}

/// What one frame of a run computed, where the file says. Missing values are `None`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FrameProperties {
    pub energy: Option<f64>,
    /// `3 * sites`, eV/angstrom.
    pub forces: Option<Vec<f64>>,
    /// Row-major 3x3, eV/angstrom^3.
    pub stress: Option<[f64; 9]>,
}

#[derive(Debug)]
pub enum Error {
    /// A file or request the reader refuses, with what was missing and how to fix it.
    Refused(String),
    Io(std::io::Error),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Refused(reason) => f.write_str(reason),
            Error::Io(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(error: std::io::Error) -> Self {
        Error::Io(error)
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// A trajectory read in place: any frame, or any sites of a frame, without reading the others.
pub trait FrameSource: Send + Sync {
    fn frames(&self) -> usize;
    fn sites(&self) -> usize;
    fn cell(&self) -> &Cell;
    /// The cell recorded at a particular frame; fixed-cell readers use their first cell.
    fn cell_at(&self, _frame: usize) -> Result<Cell> { Ok(self.cell().clone()) }
    /// Cartesian angstroms of every site of `frame` into `out` (`3 * sites`).
    fn read(&self, frame: usize, out: &mut [f64]) -> Result<()>;
    /// Cartesian angstroms of `sites` of `frame`, in the order given, into `out` (`3 * sites.len()`).
    fn read_sites(&self, frame: usize, sites: &[u32], out: &mut [f64]) -> Result<()> {
        let mut whole = vec![0.0; 3 * self.sites()];
        self.read(frame, &mut whole)?;
        for (slot, &site) in sites.iter().enumerate() {
            let at = 3 * site as usize;
            out[3 * slot..3 * slot + 3].copy_from_slice(&whole[at..at + 3]);
        }
        Ok(())
    }
    fn properties(&self, _frame: usize) -> Result<FrameProperties> {
        Ok(FrameProperties::default())
    }
}

/// A run's identity: lowercase hex SHA-256 over its input files' own digests (`spec/rust/identity.md`).
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct RunId(pub String);

/// One drawn atom: a site of a run, at a frame, in one periodic copy.
///
/// The drawn position is the frame's stored cartesian of `site` plus `image` times the lattice rows.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Selection {
    pub run: RunId,
    pub frame: u32,
    pub site: u32,
    pub image: [i32; 3],
}
