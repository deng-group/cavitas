//! FrameStream's layout/placement and wire encoders. At most one block/group plus a whole frame is resident.
use crate::layout::Layout;
use cavitas_core::{Error, FrameSource, Result};
use cavitas_geometry::lattice::{inverse, row_times};
use std::sync::{Arc, Mutex};

pub struct Stream {
    pub source: Arc<dyn FrameSource>,
    pub reference: Vec<f64>,
    pub units: Vec<Vec<usize>>,
    pub layout: Layout,
    // One checkpoint, independent of trajectory length; backward reads may recompute.
    images: Mutex<Option<(usize, Vec<[i32; 3]>)>>,
}
impl Stream {
    pub fn new(source: Arc<dyn FrameSource>, reference: Vec<f64>, units: Vec<Vec<usize>>) -> Self {
        let layout = Layout::new(&reference, &units);
        Self { source, reference, units, layout, images: Mutex::new(None) }
    }
    pub(super) fn raw(&self, frame: usize) -> Result<Vec<f64>> {
        let mut out = vec![0.0; self.reference.len()];
        self.source.read(frame, &mut out)?;
        Ok(out)
    }
    fn whole_units(&self, raw: &[f64]) -> (Vec<Vec<[f64; 3]>>, Vec<[f64; 3]>) {
        let matrix = self.source.cell().lattice;
        let periodic = self.source.cell().periodic;
        let inv = inverse(&matrix);
        let mut whole = Vec::new();
        let mut centres = Vec::new();
        for unit in &self.units {
            let anchor = point(raw, unit[0]);
            let mut sum = [0.0; 3];
            let positions = unit
                .iter()
                .map(|&site| {
                    let p = point(raw, site);
                    let delta = row_times([0, 1, 2].map(|d| p[d] - anchor[d]), &inv);
                    let near = cells(delta, periodic);
                    let cart = row_times([0, 1, 2].map(|d| delta[d] - near[d]), &matrix);
                    let placed = [0, 1, 2].map(|d| anchor[d] + cart[d]);
                    for d in 0..3 {
                        sum[d] += placed[d];
                    }
                    placed
                })
                .collect();
            whole.push(positions);
            centres.push(sum.map(|v| v / unit.len() as f64));
        }
        (whole, centres)
    }
    fn image(&self, frame: usize) -> Result<Vec<[i32; 3]>> {
        if self.units.is_empty() {
            return Ok(Vec::new());
        }
        let matrix = self.source.cell().lattice;
        let periodic = self.source.cell().periodic;
        let inv = inverse(&matrix);
        let mut images = self
            .images
            .lock()
            .map_err(|_| Error::Refused("molecule path lock failed; reopen the trajectory".into()))?;
        if images.as_ref().is_none_or(|(at, _)| *at > frame) {
            let (_, raw) = self.whole_units(&self.raw(0)?);
            let (_, reference) = self.whole_units(&self.reference);
            *images = Some((
                0,
                raw.iter()
                    .zip(reference)
                    .map(|(p, r)| cells(row_times([0, 1, 2].map(|d| r[d] - p[d]), &inv), periodic).map(|v| v as i32))
                    .collect(),
            ));
        }
        let (first, before) = images.as_ref().unwrap();
        let found = self.walk(*first, frame, before)?;
        *images = Some((frame, found.clone()));
        Ok(found)
    }

    fn walk(&self, first: usize, last: usize, image: &[[i32; 3]]) -> Result<Vec<[i32; 3]>> {
        let matrix = self.source.cell().lattice;
        let periodic = self.source.cell().periodic;
        let inv = inverse(&matrix);
        let (_, mut before) = self.whole_units(&self.raw(first)?);
        let mut path: Vec<_> = before
            .iter()
            .zip(image)
            .map(|(p, im)| {
                let shift = row_times(im.map(f64::from), &matrix);
                [0, 1, 2].map(|d| p[d] + shift[d])
            })
            .collect();
        for frame in first + 1..=last {
            let (_, now) = self.whole_units(&self.raw(frame)?);
            for u in 0..now.len() {
                let step = [0, 1, 2].map(|d| now[u][d] - before[u][d]);
                let remove = row_times(cells(row_times(step, &inv), periodic), &matrix);
                for d in 0..3 {
                    path[u][d] += step[d] - remove[d];
                }
            }
            before = now;
        }
        Ok(before
            .iter()
            .zip(path)
            .map(|(p, q)| cells(row_times([0, 1, 2].map(|d| q[d] - p[d]), &inv), periodic).map(|v| v as i32))
            .collect())
    }
    pub fn placed(&self, frame: usize) -> Result<Vec<f64>> {
        let raw = self.raw(frame)?;
        let matrix = self.source.cell().lattice;
        let periodic = self.source.cell().periodic;
        let inv = inverse(&matrix);
        let mut placed: Vec<_> = (0..self.source.sites())
            .flat_map(|i| {
                let p = point(&raw, i);
                let r = point(&self.reference, i);
                let f = row_times([0, 1, 2].map(|d| p[d] - r[d]), &inv);
                let near = cells(f, periodic);
                let shift = row_times([0, 1, 2].map(|d| f[d] - near[d]), &matrix);
                [0, 1, 2].map(|d| r[d] + shift[d])
            })
            .collect();
        if !self.units.is_empty() {
            let (whole, _) = self.whole_units(&raw);
            let images = self.image(frame)?;
            for (u, unit) in self.units.iter().enumerate() {
                let shift = row_times(images[u].map(f64::from), &matrix);
                for (at, &i) in unit.iter().enumerate() {
                    for d in 0..3 {
                        placed[3 * i + d] = whole[u][at][d] + shift[d];
                    }
                }
            }
        }
        Ok(placed)
    }
}

/// The whole cells in a fractional step, counted only along the axes that repeat: a molecule's box is no lattice, so
/// across it a step is never the nearest image of something farther (`spec/desktop/app.md`, a molecule's box).
fn cells(fractional: [f64; 3], periodic: [bool; 3]) -> [f64; 3] {
    [0, 1, 2].map(|d| if periodic[d] { fractional[d].round_ties_even() } else { 0.0 })
}

fn point(p: &[f64], i: usize) -> [f64; 3] {
    p[3 * i..3 * i + 3].try_into().unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Run {
        cell: cavitas_core::Cell,
    }
    impl FrameSource for Run {
        fn frames(&self) -> usize {
            2048
        }
        fn sites(&self) -> usize {
            2
        }
        fn cell(&self) -> &cavitas_core::Cell {
            &self.cell
        }
        fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
            let x = (1.0 + frame as f64 * 0.18).rem_euclid(12.0);
            out.copy_from_slice(&[x, 1., 1., x + 0.7, 1., 1.]);
            Ok(())
        }
    }
    #[test]
    fn image_checkpoint_is_bounded_and_backward_seek_restores_the_path() {
        let run = Arc::new(Run {
            cell: cavitas_core::Cell {
                lattice: [[12., 0., 0.], [0., 12., 0.], [0., 0., 12.]],
                origin: [0.; 3],
                periodic: [true; 3],
            },
        });
        let stream = Stream::new(run, vec![1., 1., 1., 1.7, 1., 1.], vec![vec![0, 1]]);
        let last = stream.placed(2047).unwrap();
        assert!((last[0] - (1.0 + 2047.0 * 0.18)).abs() < 1e-9);
        {
            let images = stream.images.lock().unwrap();
            let (at, rows) = images.as_ref().unwrap();
            assert_eq!(*at, 2047);
            assert_eq!(rows.len(), 1);
        }
        let earlier = stream.placed(3).unwrap();
        assert!((earlier[0] - 1.54).abs() < 1e-9);
        {
            let images = stream.images.lock().unwrap();
            let (at, rows) = images.as_ref().unwrap();
            assert_eq!(*at, 3);
            assert_eq!(rows.len(), 1);
        }
    }

    /// A molecule in the box an NMR ensemble is given (no cell): wider than half its box, it once came apart into
    /// pieces a box apart, joined by long bonds, because each atom was taken as the nearest image of the first.
    struct Molecule {
        cell: cavitas_core::Cell,
    }
    impl FrameSource for Molecule {
        fn frames(&self) -> usize {
            3
        }
        fn sites(&self) -> usize {
            3
        }
        fn cell(&self) -> &cavitas_core::Cell {
            &self.cell
        }
        fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
            let s = frame as f64 * 0.3;
            out.copy_from_slice(&[-11. + s, 0., 0., 0. + s, 0., 0., 12. + s, 0., 0.]);
            Ok(())
        }
    }
    #[test]
    fn a_molecule_wider_than_half_its_box_stays_whole() {
        let size = 2.0 * 12.6 + 10.0;
        let run = Arc::new(Molecule {
            cell: cavitas_core::Cell {
                lattice: [[size, 0., 0.], [0., 10., 0.], [0., 0., 10.]],
                origin: [0.; 3],
                periodic: [false; 3],
            },
        });
        let reference = vec![-11., 0., 0., 0., 0., 0., 12., 0., 0.];
        let stream = Stream::new(run, reference, vec![vec![0, 1, 2]]);
        for frame in 0..3 {
            let s = frame as f64 * 0.3;
            let placed = stream.placed(frame).unwrap();
            for (got, want) in [placed[0], placed[3], placed[6]].iter().zip([-11. + s, s, 12. + s]) {
                assert!((got - want).abs() < 1e-9, "frame {frame}: {placed:?}");
            }
        }
    }
}
