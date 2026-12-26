//! The envelope of the kernel's streamed documents (`cavitas/studio/periodic_context.py` `travelled`): the reference
//! frame's, widened to where the run takes each site.
use crate::run_context::READ_AT_MOST;
use cavitas_store::layout::WHOLE_FROM_SITES;
use cavitas_core::{FrameSource, Result};
use cavitas_geometry::lattice::{inverse, row_times};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// How far a point goes either way from where it starts, in cells.
#[derive(Clone, Copy, Default)]
struct Reach {
    least: [f64; 3],
    most: [f64; 3],
}
impl Reach {
    fn takes(&mut self, step: [f64; 3]) {
        for d in 0..3 {
            self.least[d] = self.least[d].min(step[d]);
            self.most[d] = self.most[d].max(step[d]);
        }
    }
}

/// How many atoms of no molecule a run follows each on a path of its own.
const LONE_MOST: usize = 100_000;

/// Where the bodies of a run go: a body is a unit of more than one site, or any other atom.
pub struct Paths {
    /// The units the frames are placed by: those given, and each atom of no unit that goes half a cell from where it began
    /// as one of its own. Near its first place it would jump a cell there.
    pub units: Vec<Vec<usize>>,
    /// The bodies that travel a cell or more on some axis, for the page to draw in the cells they pass through
    /// (`spec/rendering/lattice-window.md`, "Bodies that travel"); their reach is none.
    pub travels: Vec<Vec<usize>>,
    reaches: Vec<Reach>,
}

/// Follow each body along its own path, step by step by the minimum image, in cells: a unit by its centre. A run the page
/// draws as points has no copies to lay out, and is not read.
pub fn paths(source: &dyn FrameSource, reference: &[f64], mut units: Vec<Vec<usize>>) -> Result<Paths> {
    let count = reference.len() / 3;
    if count >= WHOLE_FROM_SITES {
        return Ok(Paths { units, travels: Vec::new(), reaches: vec![Reach::default(); count] });
    }
    let periodic = source.cell().periodic;
    let near = |step: [f64; 3]| [0, 1, 2].map(|d| if periodic[d] { step[d] - step[d].round_ties_even() } else { step[d] });
    let away = |to: [f64; 3], from: [f64; 3]| [0, 1, 2].map(|d| to[d] - from[d]);
    // Every site in cells, a unit's all at its centre.
    let bodies = |raw: &[f64], cell: &[[f64; 3]; 3], units: &[Vec<usize>]| {
        let inv = inverse(cell);
        let mut places: Vec<[f64; 3]> = raw.chunks_exact(3).map(|r| row_times(r.try_into().unwrap(), &inv)).collect();
        for unit in units {
            let anchor = places[unit[0]];
            let mut centre = [0.; 3];
            for &site in unit {
                let step = near(away(places[site], anchor));
                for d in 0..3 {
                    centre[d] += (anchor[d] + step[d]) / unit.len() as f64;
                }
            }
            for &site in unit {
                places[site] = centre;
            }
        }
        places
    };
    let start = bodies(reference, &source.cell_at(0)?.lattice, &units);
    let mut path = start.clone();
    let mut reaches = vec![Reach::default(); count];
    let last = source.frames() - 1;
    let stride = (source.frames() * count).div_ceil(READ_AT_MOST).max(1);
    let mut raw = vec![0.; reference.len()];
    for frame in (0..last).step_by(stride).chain([last]) {
        source.read(frame, &mut raw)?;
        for (site, place) in bodies(&raw, &source.cell_at(frame)?.lattice, &units).into_iter().enumerate() {
            let step = near(away(place, path[site]));
            for d in 0..3 {
                path[site][d] += step[d];
            }
            reaches[site].takes(away(path[site], start[site]));
        }
    }
    let mut alone = vec![true; count];
    units.iter().flatten().for_each(|&site| alone[site] = false);
    let half = |reach: &Reach| (0..3).any(|d| periodic[d] && reach.most[d].max(-reach.least[d]) >= 0.5);
    let lone: Vec<usize> = (0..count).filter(|&site| alone[site] && half(&reaches[site])).collect();
    if lone.len() > LONE_MOST {
        for site in lone {
            for d in 0..3 {
                reaches[site].least[d] = reaches[site].least[d].max(-0.5);
                reaches[site].most[d] = reaches[site].most[d].min(0.5);
            }
        }
    } else {
        units.extend(lone.into_iter().map(|site| vec![site]));
    }
    let mut travels = Vec::new();
    for unit in &units {
        let reach = reaches[unit[0]];
        if (0..3).any(|d| periodic[d] && reach.most[d] - reach.least[d] >= 1.) {
            unit.iter().for_each(|&site| reaches[site] = Reach::default());
            travels.push(unit.clone());
        }
    }
    Ok(Paths { units, travels, reaches })
}

/// The periodic context of a streamed run whose first frame stands at `reference`, `units` its molecules.
pub fn streamed(source: &dyn FrameSource, reference: &[f64], units: &[Vec<usize>], paths: &Paths) -> Value {
    let mut context = widened(reference, &source.cell().lattice, units, &paths.reaches);
    if !paths.travels.is_empty() {
        context["travels"] = json!(paths.travels);
    }
    context
}

fn widened(positions: &[f64], matrix: &[[f64; 3]; 3], units: &[Vec<usize>], reaches: &[Reach]) -> Value {
    let inv = inverse(matrix);
    let mut flo: Vec<[f64; 3]> =
        positions.chunks_exact(3).map(|r| row_times(r.try_into().unwrap(), &inv)).collect();
    let mut fhi = flo.clone();
    for unit in units {
        let mut center = [0.; 3];
        for &i in unit {
            for d in 0..3 {
                center[d] += positions[3 * i + d];
            }
        }
        center = center.map(|v| v / unit.len() as f64);
        let radius = unit
            .iter()
            .map(|&i| (0..3).map(|d| (positions[3 * i + d] - center[d]).powi(2)).sum::<f64>().sqrt())
            .fold(0., f64::max);
        let fc = row_times(center, &inv);
        let reach: [f64; 3] = [0, 1, 2].map(|d| radius * (0..3).map(|r| inv[r][d] * inv[r][d]).sum::<f64>().sqrt());
        for &i in unit {
            for d in 0..3 {
                flo[i][d] = flo[i][d].min(fc[d] - reach[d]);
                fhi[i][d] = fhi[i][d].max(fc[d] + reach[d]);
            }
        }
    }
    for (site, reach) in reaches.iter().enumerate() {
        for d in 0..3 {
            flo[site][d] += reach.least[d];
            fhi[site][d] += reach.most[d];
        }
    }
    let digest = Sha256::digest(positions.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<_>>());
    let id: String = digest[..10].iter().map(|v| format!("{v:02x}")).collect();
    json!({"id":id,"index":0,"tracks":(0..flo.len()).collect::<Vec<_>>(),"units":units,"fractionalLow":flo,"fractionalHigh":fhi,"required":[]})
}

#[cfg(test)]
mod tests {
    use super::*;
    use cavitas_core::{Cell, Error};

    struct Run {
        cell: Cell,
        frames: Vec<Vec<f64>>,
    }
    impl FrameSource for Run {
        fn frames(&self) -> usize {
            self.frames.len()
        }
        fn sites(&self) -> usize {
            self.frames[0].len() / 3
        }
        fn cell(&self) -> &Cell {
            &self.cell
        }
        fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
            out.copy_from_slice(self.frames.get(frame).ok_or_else(|| Error::Refused("no such frame".into()))?);
            Ok(())
        }
    }
    fn run(frames: Vec<Vec<f64>>) -> Run {
        Run { cell: Cell { lattice: [[12., 0., 0.], [0., 12., 0.], [0., 0., 12.]], origin: [0.; 3], periodic: [true; 3] }, frames }
    }
    fn laid_out(frames: Vec<Vec<f64>>, units: &[Vec<usize>]) -> (Value, Vec<Vec<usize>>) {
        let run = run(frames);
        let paths = paths(&run, &run.frames[0], units.to_vec()).unwrap();
        (streamed(&run, &run.frames[0], units, &paths), paths.units)
    }
    fn bound(context: &Value, key: &str, site: usize) -> f64 {
        context[key][site][0].as_f64().unwrap()
    }

    #[test]
    fn finite_units_include_the_kernel_rotation_sweep() {
        let first = vec![1., 1., 1., 1.7, 1., 1., 4., 4., 4.];
        let context = laid_out(vec![first.clone()], &[vec![0, 1]]).0;
        for site in [0, 1] {
            assert!((context["fractionalLow"][site][1].as_f64().unwrap() - 0.65 / 12.).abs() < 1e-12);
            assert!((context["fractionalHigh"][site][1].as_f64().unwrap() - 0.1125).abs() < 1e-12);
        }
        assert_eq!(context["fractionalHigh"][2], context["fractionalLow"][2]);
    }

    #[test]
    fn a_site_and_a_unit_that_cross_a_face_late_are_boxed_past_it() {
        // An atom at 0.4 A goes to -0.6, stored on the far side; a unit at 11 A goes to 12.6; both in the last frame.
        let first = vec![0.4, 5., 5., 10.5, 1., 1., 11.5, 1., 1.];
        let last = vec![11.4, 5., 5., 0.1, 1., 1., 1.1, 1., 1.];
        let mut frames = vec![first.clone(); 40];
        frames.push(last);
        let context = laid_out(frames, &[vec![1, 2]]).0;
        assert!((bound(&context, "fractionalLow", 0) + 0.6 / 12.).abs() < 1e-12);
        assert!((bound(&context, "fractionalHigh", 0) - 0.4 / 12.).abs() < 1e-12);
        assert!((bound(&context, "fractionalHigh", 1) - (12.6 + 0.5) / 12.).abs() < 1e-12);
    }

    #[test]
    fn a_unit_that_travels_a_cell_keeps_its_first_box() {
        let frames = (0..5).map(|k| vec![1. + 4. * k as f64, 1., 1., 2. + 4. * k as f64, 1., 1.]).collect::<Vec<_>>();
        let (context, units) = laid_out(frames, &[vec![0, 1]]);
        assert!((bound(&context, "fractionalHigh", 0) - 2. / 12.).abs() < 1e-12);
        assert_eq!(context["travels"], json!([[0, 1]]));
        assert_eq!(units, [vec![0, 1]]);
    }

    #[test]
    fn a_lone_atom_that_goes_half_a_cell_is_placed_on_its_own_path() {
        // Stored wrapped: one goes 7 A and one 26 A back, by steps of the file's own; the third stays.
        let frames = (0..40)
            .map(|k| {
                let gone = k as f64 / 39.;
                vec![1. + 7. * gone, 1., 1., (3. - 26. * gone).rem_euclid(12.), 1., 1., 5., 5., 5.]
            })
            .collect::<Vec<_>>();
        let (context, units) = laid_out(frames, &[]);
        assert_eq!(units, [vec![0], vec![1]]);
        assert_eq!(context["travels"], json!([[1]]));
        assert!((bound(&context, "fractionalHigh", 0) - 8. / 12.).abs() < 1e-9);
    }
}
