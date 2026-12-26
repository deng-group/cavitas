//! A run's coordinates as they are on screen, written as `.npy` files for a feature's Python (`spec/engine/workers.md`).
use crate::feature_host::{Coordinates, CELLS, POSITIONS, SPECIES};
use crate::session::Session;
use cavitas_scene::smooth_frames::in_cell;
use cavitas_core::{Error, FrameSource, Result};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

/// Which frames are asked for, and what the page did to them.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Frames {
    /// Both are included.
    pub first: usize,
    pub last: usize,
    /// How many frames a changing cell is smoothed over (`smooth_frames::fitted_cells`).
    pub cell_damping: usize,
    /// Every site in the image and the cell the file gives it, rather than those it is drawn in; what was moved is moved still.
    pub as_read: bool,
    pub moved: Vec<Moved>,
}

/// Sites the page moved in one frame, and where it draws them.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Moved {
    pub frame: usize,
    pub sites: Vec<usize>,
    /// `x y z` a site, in Å.
    pub positions: Vec<f64>,
}

impl Session {
    /// Write the frames into `folder`, a frame at a time, and stop as soon as `stopped` says so.
    pub fn write_run(&self, folder: &Path, frames: &Frames, stopped: &dyn Fn() -> bool) -> Result<Coordinates> {
        let (count, sites) = (self.input.frames(), self.input.sites());
        if frames.first > frames.last || frames.last >= count {
            return Err(Error::Refused(format!("frames {} to {} are not in this run (0 to {})", frames.first, frames.last, count - 1)));
        }
        let given = frames.last - frames.first + 1;
        let mut positions = Npy::new(&folder.join(POSITIONS), "<f8", &[given, sites, 3])?;
        let mut cells = Npy::new(&folder.join(CELLS), "<f8", &[given, 3, 3])?;
        for frame in frames.first..=frames.last {
            if stopped() {
                return Err(Error::Refused("cancelled".into()));
            }
            let (mut coordinates, lattice) = self.coordinates(frame, frames.cell_damping, frames.as_read)?;
            for moved in frames.moved.iter().filter(|moved| moved.frame == frame) {
                let drawn = self.cell_drawn(frame, frames.cell_damping)?;
                let there = if drawn == lattice { moved.positions.clone() } else { in_cell(&moved.positions, &drawn, &lattice) };
                for (&site, position) in moved.sites.iter().zip(there.chunks_exact(3)) {
                    let place = coordinates.get_mut(3 * site..3 * site + 3);
                    place.ok_or_else(|| Error::Refused(format!("site {site} was moved, and the run has {sites}")))?.copy_from_slice(position);
                }
            }
            positions.write(coordinates.iter().flat_map(|value| value.to_le_bytes()))?;
            cells.write(lattice.iter().flatten().flat_map(|value| value.to_le_bytes()))?;
        }
        positions.finish()?;
        cells.finish()?;
        let named = &self.input.first.sites;
        let mut species = Npy::new(&folder.join(SPECIES), "<u2", &[sites])?;
        species.write(named.species.iter().flat_map(|value| value.to_le_bytes()))?;
        species.finish()?;
        Ok(Coordinates { run: self.run().unwrap_or_else(|| self.id.clone()), first: frames.first, last: frames.last, symbols: named.symbols.clone() })
    }
}

/// A `.npy` file, version 1.0, written in C order.
struct Npy(BufWriter<File>);

impl Npy {
    fn new(path: &Path, kind: &str, shape: &[usize]) -> Result<Npy> {
        let shape: String = shape.iter().map(|size| format!("{size},")).collect();
        let mut header = format!("{{'descr': '{kind}', 'fortran_order': False, 'shape': ({shape}), }}");
        // The ten bytes before it, the header and the line's end fill a multiple of 64 bytes.
        header.push_str(&" ".repeat((10 + header.len() + 1).next_multiple_of(64) - (10 + header.len() + 1)));
        header.push('\n');
        let mut file = BufWriter::with_capacity(1 << 20, File::create(path)?);
        file.write_all(b"\x93NUMPY\x01\x00")?;
        file.write_all(&(header.len() as u16).to_le_bytes())?;
        file.write_all(header.as_bytes())?;
        Ok(Npy(file))
    }

    fn write(&mut self, bytes: impl Iterator<Item = u8>) -> Result<()> {
        Ok(self.0.write_all(&bytes.collect::<Vec<u8>>())?)
    }

    fn finish(mut self) -> Result<()> {
        Ok(self.0.flush()?)
    }
}
