//! GROMACS XTC through the `molly` crate, with positions in angstroms as MDAnalysis gives them: the
//! file's float32 nanometres times ten in float32, then widened to f64. Like the Python reader, a run
//! whose last frame holds another cell than its first is refused.

use std::io::Cursor;

use cavitas_core::{Cell, FrameSource, Result};
use molly::reader::read_nbytes;
use molly::selection::AtomSelection;
use molly::{padding, Frame, Header, XTCReader};

use crate::source::Bytes;
use crate::text::refused;

pub struct Xtc {
    bytes: Bytes,
    starts: Vec<usize>,
    sites: usize,
    cell: Cell,
}

fn angstroms(nanometres: f32) -> f64 {
    f64::from(nanometres * 10.0)
}

fn lattice_of(header: &Header) -> [[f64; 3]; 3] {
    let b = header.boxvec;
    [[angstroms(b[0]), angstroms(b[1]), angstroms(b[2])], [angstroms(b[3]), angstroms(b[4]), angstroms(b[5])], [angstroms(b[6]), angstroms(b[7]), angstroms(b[8])]]
}

fn unreadable(name: &str, error: std::io::Error) -> cavitas_core::Error {
    refused(format!("{name} is not an XTC file molly can read: {error}"))
}

/// Each frame's start and header, read without decompressing any positions.
fn scan(data: &[u8], name: &str) -> Result<Vec<(usize, Header)>> {
    let mut found = Vec::new();
    let mut at = 0usize;
    while data.len() >= at + Header::SIZE {
        let mut cursor = Cursor::new(&data[at..]);
        let header = Header::read(&mut cursor).map_err(|error| unreadable(name, error))?;
        let skip = if header.natoms <= 9 {
            header.natoms * 12
        } else {
            cursor.set_position(cursor.position() + 32);
            let bytes = read_nbytes(&mut cursor, header.magic).map_err(|error| unreadable(name, error))?;
            bytes + padding(bytes)
        };
        let next = at + cursor.position() as usize + skip;
        found.push((at, header));
        at = next;
    }
    Ok(found)
}

impl Xtc {
    pub fn open(bytes: Bytes, name: &str) -> Result<Self> { Self::open_with_cells(bytes,name,false,false) }
    pub fn open_variable(bytes: Bytes, name: &str) -> Result<Self> { Self::open_with_cells(bytes,name,true,false) }
    /// The desktop's open: a variable cell is admitted, and so is a run with no box in any frame (every box entry
    /// zero, as GROMACS writes a vacuum run and MDAnalysis reads as no cell), which is then not periodic.
    pub fn open_desktop(bytes: Bytes, name: &str) -> Result<Self> { Self::open_with_cells(bytes,name,true,true) }
    fn open_with_cells(bytes: Bytes, name: &str, variable:bool, boxless:bool) -> Result<Self> {
        let frames = scan((*bytes).as_ref(), name)?;
        let (first, last) = match (frames.first(), frames.last()) {
            (Some(first), Some(last)) => (&first.1, &last.1),
            _ => return Err(refused(format!("{name} holds no frames"))),
        };
        if let Some((frame, _)) = frames.iter().enumerate().find(|(_, (_, header))| header.natoms != first.natoms) {
            return Err(refused(format!("{name} changes its atom count at frame {frame}; one structure's frames keep theirs")));
        }
        let (lattice, closing) = (lattice_of(first), lattice_of(last));
        let no_box = |header: &Header| lattice_of(header).iter().flatten().all(|&value| value == 0.0);
        if no_box(first) {
            if boxless && frames.iter().all(|(_, header)| no_box(header)) {
                let sites = first.natoms;
                let cell = Cell { lattice, origin: [0.0; 3], periodic: [false; 3] };
                return Ok(Xtc { starts: frames.into_iter().map(|(start, _)| start).collect(), bytes, sites, cell });
            }
            return Err(refused(format!("{name} names no cell in its first frame; a periodic scene needs its cell")));
        }
        let drift = lattice.iter().flatten().zip(closing.iter().flatten()).any(|(a, b)| (a - b).abs() > 1e-4 + 1e-5 * b.abs());
        if drift && !variable {
            return Err(refused(format!(
                "{name} changes its cell between its first and last frames, which is a variable-cell run; a scene is drawn in one cell. \
                 Show its frames as a set instead: cavitas.show(frames, query=...)"
            )));
        }
        let sites = first.natoms;
        let cell = Cell { lattice, origin: [0.0; 3], periodic: [true; 3] };
        Ok(Xtc { starts: frames.into_iter().map(|(start, _)| start).collect(), bytes, sites, cell })
    }

    pub fn frame_cell(&self,frame:usize)->Result<Cell> {
        let start=*self.starts.get(frame).ok_or_else(||refused("frame outside XTC; use its frame count"))?;
        let mut cursor=Cursor::new(&(*self.bytes).as_ref()[start..]);
        let header=Header::read(&mut cursor).map_err(|e|unreadable("XTC",e))?;
        Ok(Cell{lattice:lattice_of(&header),origin:[0.0;3],periodic:self.cell.periodic})
    }
    pub fn starts(&self) -> &[usize] {
        &self.starts
    }

    fn decoded(&self, frame: usize, selection: &AtomSelection) -> Result<Vec<f32>> {
        let start = *self.starts.get(frame).ok_or_else(|| refused(format!("frame {frame} of a trajectory of {} frames", self.starts.len())))?;
        let mut reader = XTCReader::new(Cursor::new(&(*self.bytes).as_ref()[start..]));
        let mut decoded = Frame::default();
        reader.read_frame_with_selection(&mut decoded, selection).map_err(|error| unreadable("this XTC", error))?;
        Ok(decoded.positions)
    }
}

impl FrameSource for Xtc {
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
        for (slot, &value) in out.iter_mut().zip(&self.decoded(frame, &AtomSelection::All)?) {
            *slot = angstroms(value);
        }
        Ok(())
    }

    fn read_sites(&self, frame: usize, sites: &[u32], out: &mut [f64]) -> Result<()> {
        let until = sites.iter().max().map_or(0, |&last| last as usize + 1);
        if until > self.sites {
            return Err(refused(format!("site {} of a frame of {} sites", until - 1, self.sites)));
        }
        let decoded = self.decoded(frame, &AtomSelection::Until(until as u32))?;
        for (slot, &site) in out.chunks_mut(3).zip(sites) {
            let at = 3 * site as usize;
            slot.copy_from_slice(&[angstroms(decoded[at]), angstroms(decoded[at + 1]), angstroms(decoded[at + 2])]);
        }
        Ok(())
    }
}
