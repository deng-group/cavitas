//! Periodic context for a run whose cell changes.
//!
//! The app shows such a run as one scene per frame (`spec/desktop/app.md`), and a scene of one frame has no periodic
//! context of its own, so its switch was greyed on every MD run whose cell breathes (user, 2026-11-06: "for some
//! reason perodic context is locked no it should not be disabled and I should be able to enable it"). This is the run's
//! context, laid out once for the whole run: the first frame's crop (each guest boxed whole),
//! in fractional coordinates (the cell changes, the fractional box is what stays put), carried with each atom through
//! the run, so every frame draws the same copies and nothing pops in or out at a face while the run plays.
//!
//! The run is unwrapped once when it opens: each frame's fractional coordinates continue the frame before's along the
//! minimum image, and each guest is made whole on the first frame. A frame's scene places its atoms itself (a guest is
//! drawn whole), so its context is the run's moved by the whole cells that frame's own coordinates sit from the
//! unwrapped run: the atoms drawn are then the same atoms at every frame.
use cavitas_core::{FrameSource, Result};
use cavitas_geometry::lattice::{inverse, row_times};
use serde_json::{json, Value};

/// How many site positions the opening reads to lay the context out; a longer run is read every few frames.
pub(crate) const READ_AT_MOST: usize = 20_000_000;

pub struct RunContext {
    id: String,
    sites: usize,
    stride: usize,
    units: Vec<Vec<usize>>,
    /// The guests and lone atoms that travel a cell or more, drawn in the cells they pass through (`context.rs` `Paths`).
    travels: Vec<Vec<usize>>,
    /// Per read frame, per site, per axis: the whole cells from the frame's file coordinates to the unwrapped run.
    shifts: Vec<i8>,
    fractional_low: Vec<[f64; 3]>,
    fractional_high: Vec<[f64; 3]>,
    low: Vec<[f64; 3]>,
    high: Vec<[f64; 3]>,
}

fn fractional(input: &dyn FrameSource, frame: usize, raw: &mut [f64]) -> Result<(Vec<[f64; 3]>, [[f64; 3]; 3])> {
    input.read(frame, raw)?;
    let matrix = input.cell_at(frame)?.lattice;
    let inv = inverse(&matrix);
    Ok((raw.chunks_exact(3).map(|r| row_times([r[0], r[1], r[2]], &inv)).collect(), matrix))
}

/// Every pair of sites any frame of the run bonds, each once: the run's one bond plan (user, 2026-11-06: "u need a
/// systematic method, e.g. scan all the outer atoms together to splot all differences to plan for perodic context").
/// Every frame is drawn with these bonds, so the molecules, the copies completing a bond across a face and the bonds
/// themselves are the same at every frame, and a bond that only forms now and then is drawn throughout, stretched
/// where it is long. A long run is read every few frames, as for its context.
pub fn run_topology(input: &dyn FrameSource, bonds: impl Fn(usize) -> Result<Vec<[u32; 2]>>) -> Result<Vec<[u32; 2]>> {
    let frames = input.frames();
    let stride = (frames * input.sites()).div_ceil(READ_AT_MOST).max(1);
    let mut every = std::collections::BTreeSet::new();
    for frame in (0..frames).step_by(stride) {
        every.extend(bonds(frame)?);
    }
    Ok(every.into_iter().collect())
}

impl RunContext {
    /// Read the run and lay its context out; `units` are the guests of the first frame's scene, `id` names the run.
    pub fn read(input: &dyn FrameSource, units: &[Vec<usize>], id: &str) -> Result<RunContext> {
        let frames = input.frames();
        let sites = input.sites();
        let stride = (frames * sites).div_ceil(READ_AT_MOST).max(1);
        let mut raw = vec![0.0; 3 * sites];
        let mut shifts = Vec::new();
        let mut previous: Option<Vec<[f64; 3]>> = None;
        let mut fractional_low = vec![[f64::INFINITY; 3]; sites];
        let mut fractional_high = vec![[f64::NEG_INFINITY; 3]; sites];
        let mut low = vec![[f64::INFINITY; 3]; sites];
        let mut high = vec![[f64::NEG_INFINITY; 3]; sites];
        let mut span = vec![([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]); sites];
        for frame in (0..frames).step_by(stride) {
            let (file, matrix) = fractional(input, frame, &mut raw)?;
            let mut unwrapped = file.clone();
            match &previous {
                Some(before) => {
                    for (site, point) in unwrapped.iter_mut().enumerate() {
                        for axis in 0..3 {
                            point[axis] += (before[site][axis] - point[axis]).round();
                        }
                    }
                }
                None => {
                    for unit in units.iter().filter(|unit| unit.len() > 1) {
                        let anchor = unwrapped[unit[0]];
                        for &site in &unit[1..] {
                            for axis in 0..3 {
                                unwrapped[site][axis] += (anchor[axis] - unwrapped[site][axis]).round();
                            }
                        }
                    }
                }
            }
            let first = previous.is_none();
            for site in 0..sites {
                let cartesian = row_times(unwrapped[site], &matrix);
                for axis in 0..3 {
                    span[site].0[axis] = span[site].0[axis].min(unwrapped[site][axis]);
                    span[site].1[axis] = span[site].1[axis].max(unwrapped[site][axis]);
                    shifts.push((unwrapped[site][axis] - file[site][axis]).round().clamp(-127.0, 127.0) as i8);
                    // The copies are the first frame's crop, carried with the run: boxed over every frame, an atom
                    // that brushed a face once was drawn past it at every frame, without its neighbours.
                    if first {
                        fractional_low[site][axis] = unwrapped[site][axis];
                        fractional_high[site][axis] = unwrapped[site][axis];
                        low[site][axis] = cartesian[axis];
                        high[site][axis] = cartesian[axis];
                    }
                }
            }
            previous = Some(unwrapped);
        }
        let mut alone = vec![true; sites];
        let guests = units.iter().filter(|unit| unit.len() > 1);
        guests.clone().flatten().for_each(|&site| alone[site] = false);
        let far = |site: usize| (0..3).any(|axis| span[site].1[axis] - span[site].0[axis] >= 1.0);
        let mut travels: Vec<Vec<usize>> = guests.filter(|unit| unit.iter().any(|&site| far(site))).cloned().collect();
        travels.extend((0..sites).filter(|&site| alone[site] && far(site)).map(|site| vec![site]));
        // A guest's every atom is boxed as the whole guest, so its copies are drawn whole.
        for unit in units.iter().filter(|unit| unit.len() > 1) {
            let mut box_low = [f64::INFINITY; 3];
            let mut box_high = [f64::NEG_INFINITY; 3];
            let mut cart_low = [f64::INFINITY; 3];
            let mut cart_high = [f64::NEG_INFINITY; 3];
            for &site in unit {
                for axis in 0..3 {
                    box_low[axis] = box_low[axis].min(fractional_low[site][axis]);
                    box_high[axis] = box_high[axis].max(fractional_high[site][axis]);
                    cart_low[axis] = cart_low[axis].min(low[site][axis]);
                    cart_high[axis] = cart_high[axis].max(high[site][axis]);
                }
            }
            for &site in unit {
                fractional_low[site] = box_low;
                fractional_high[site] = box_high;
                low[site] = cart_low;
                high[site] = cart_high;
            }
        }
        Ok(RunContext { id: format!("run-{id}"), sites, stride, units: units.to_vec(), travels, shifts, fractional_low, fractional_high, low, high })
    }

    /// The context of frame `frame`, whose scene draws its sites at `placed` (cartesian, `3 * sites`) in `matrix`:
    /// the run's boxes moved by the whole cells between where the scene puts each site and the unwrapped run.
    pub fn frame(&self, input: &dyn FrameSource, frame: usize, placed: &[f64], matrix: &[[f64; 3]; 3]) -> Result<Value> {
        let read = ((frame + self.stride / 2) / self.stride).min(self.shifts.len() / (3 * self.sites).max(1) - 1);
        let mut raw = vec![0.0; 3 * self.sites];
        let (file, _) = fractional(input, read * self.stride, &mut raw)?;
        let inv = inverse(matrix);
        let shifts = &self.shifts[3 * self.sites * read..3 * self.sites * (read + 1)];
        let mut fractional_low = Vec::with_capacity(self.sites);
        let mut fractional_high = Vec::with_capacity(self.sites);
        let mut low = Vec::with_capacity(self.sites);
        let mut high = Vec::with_capacity(self.sites);
        for site in 0..self.sites {
            let here = row_times([placed[3 * site], placed[3 * site + 1], placed[3 * site + 2]], &inv);
            // Where the unwrapped run has this site on the nearest frame read, and the whole cells to the scene's.
            let cells: [f64; 3] = std::array::from_fn(|axis| {
                let unwrapped = file[site][axis] + f64::from(shifts[3 * site + axis]);
                (here[axis] - unwrapped).round()
            });
            let offset = row_times(cells, matrix);
            fractional_low.push(std::array::from_fn::<f64, 3, _>(|axis| self.fractional_low[site][axis] + cells[axis]));
            fractional_high.push(std::array::from_fn::<f64, 3, _>(|axis| self.fractional_high[site][axis] + cells[axis]));
            low.push(std::array::from_fn::<f64, 3, _>(|axis| self.low[site][axis] + offset[axis]));
            high.push(std::array::from_fn::<f64, 3, _>(|axis| self.high[site][axis] + offset[axis]));
        }
        let mut context = json!({"id": self.id, "index": frame, "tracks": (0..self.sites).collect::<Vec<_>>(), "units": self.units,
                  "low": low, "high": high, "fractionalLow": fractional_low, "fractionalHigh": fractional_high,
                  "required": []});
        if !self.travels.is_empty() {
            context["travels"] = json!(self.travels);
        }
        Ok(context)
    }
}

#[cfg(test)]
mod tests {
    use super::RunContext;
    use cavitas_core::{Cell, FrameSource, Result};

    struct Breathing {
        cell: Cell,
        positions: Vec<Vec<f64>>,
    }

    impl FrameSource for Breathing {
        fn frames(&self) -> usize {
            self.positions.len()
        }
        fn sites(&self) -> usize {
            self.positions[0].len() / 3
        }
        fn cell(&self) -> &Cell {
            &self.cell
        }
        fn cell_at(&self, frame: usize) -> Result<Cell> {
            let mut cell = self.cell.clone();
            let scale = 1.0 + 0.1 * frame as f64;
            cell.lattice = cell.lattice.map(|row| row.map(|v| v * scale));
            Ok(cell)
        }
        fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
            out.copy_from_slice(&self.positions[frame]);
            Ok(())
        }
    }

    #[test]
    fn the_run_bonds_every_pair_any_frame_bonds_once() {
        let cell = Cell { lattice: [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]], origin: [0.0; 3], periodic: [true; 3] };
        let run = Breathing { cell, positions: vec![vec![0.0; 9]; 3] };
        let plan = super::run_topology(&run, |frame| Ok(if frame == 1 { vec![[0, 2], [0, 1]] } else { vec![[0, 1]] })).unwrap();
        assert_eq!(plan, vec![[0, 1], [0, 2]]);
    }

    #[test]
    fn a_site_that_wraps_in_the_file_keeps_the_first_frames_box_moved_to_each_frames_own_coordinates() {
        let cell = Cell { lattice: [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]], origin: [0.0; 3], periodic: [true; 3] };
        // Site 0 crosses the x face between frames 1 and 2 (cell 11 then 12 wide): 0.95 then 0.05 in the file.
        let run = Breathing { cell, positions: vec![vec![9.0, 5.0, 5.0], vec![10.45, 5.5, 5.5], vec![0.6, 6.0, 6.0]] };
        let context = RunContext::read(&run, &[], "x").unwrap();
        let low = context.fractional_low[0][0];
        let high = context.fractional_high[0][0];
        assert!((low - 0.9).abs() < 1e-9 && (high - 0.9).abs() < 1e-9, "{low} {high}");
        // Frame 2's scene has the site at 0.05, unwrapped 1.05: its box is the first frame's moved one cell down.
        let matrix = run.cell_at(2).unwrap().lattice;
        let frame = context.frame(&run, 2, &[0.6, 6.0, 6.0], &matrix).unwrap();
        let moved = frame["fractionalLow"][0][0].as_f64().unwrap();
        assert!((moved - (low - 1.0)).abs() < 1e-9, "{moved}");
        assert_eq!(frame["index"], 2);
        assert_eq!(frame["id"], "run-x");
    }

    #[test]
    fn a_site_that_travels_a_cell_is_named_at_every_frame() {
        let cell = Cell { lattice: [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]], origin: [0.0; 3], periodic: [true; 3] };
        // In cells: one goes 0.3 a frame, stored wrapped; the other stays.
        let positions = (0..5).map(|k| {
            let scale = 10.0 * (1.0 + 0.1 * k as f64);
            vec![(0.1 + 0.3 * k as f64).fract() * scale, 5.0, 5.0, 0.5 * scale, 5.0, 5.0]
        });
        let run = Breathing { cell, positions: positions.collect() };
        let context = RunContext::read(&run, &[], "x").unwrap();
        let matrix = run.cell_at(4).unwrap().lattice;
        let frame = context.frame(&run, 4, &run.positions[4], &matrix).unwrap();
        assert_eq!(frame["travels"], serde_json::json!([[0]]));
    }
}
