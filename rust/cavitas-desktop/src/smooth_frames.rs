//! A run whose cell changes, drawn with its cell's shake taken out (spec/rendering/trajectories.md, "Smooth motion").
//!
//! A barostat redraws the cell about its mean at every saved frame (md_N10: the a length steps 0.158 A rms a frame, as
//! large as its whole spread), and every atom, guest and framework alike, moves with it: a quarter of md_N10's motion
//! is the cell alone (user, 2026-11-07: "I believe the shake is data problem because CO2 and framework shake
//! together"). The design is the user's:
//!
//! - **The cell is the reference, and atoms are placed by it** ("use the unit cell as reference and normalized atom
//!   position based on unit cell, which then we suppress unit cell shake"). Each atom keeps its own fractional
//!   coordinates of its frame, as read; nothing about an atom or a molecule is averaged across frames.
//! - **The cell is fitted by a damped smoothing spline** ("its not using the first cell as we allow unit cell change,
//!   just use spline fit with some dampening to avoid frequent vibration"): a Whittaker smoother of each lattice
//!   component over every frame, the one a followed cavity's path is fitted with (`web/src/engine/smoother.ts`;
//!   Eilers 2003, doi:10.1021/ac034173t). A change of the cell faster than the damping, in frames, goes; a slower one
//!   stays, and a steady drift is kept exactly.
use cavitas_geometry::lattice::{inverse, row_times};

/// A cell's lattice rows.
pub type Lattice = [[f64; 3]; 3];

/// Every frame's cell fitted over the run by a smoothing spline that removes changes faster than `damping` frames; a
/// damping of 1 or less is the cells as read.
pub fn fitted_cells(cells: &[Lattice], damping: usize) -> Vec<Lattice> {
    if damping <= 1 || cells.len() < 3 {
        return cells.to_vec();
    }
    // A Whittaker fit passes features longer than about 2 pi lambda^(1/4) frames and removes shorter ones.
    let mut fitted = cells.to_vec();
    for row in 0..3 {
        for axis in 0..3 {
            let values: Vec<f64> = cells.iter().map(|cell| cell[row][axis]).collect();
            for (cell, value) in fitted.iter_mut().zip(smoother(&values, damping as f64, false, None, 1.0).expect("finite cell components")) {
                cell[row][axis] = value;
            }
        }
    }
    fitted
}

/// Cartesian angstroms read in cell `own`, placed at the same fractional coordinates in cell `drawn`.
pub fn in_cell(cartesian: &[f64], own: &Lattice, drawn: &Lattice) -> Vec<f64> {
    let inv = inverse(own);
    cartesian.chunks_exact(3).flat_map(|r| row_times(row_times([r[0], r[1], r[2]], &inv), drawn)).collect()
}

/// The engine's finite-series contract, used only while preparing desktop frame documents.
/// Robust fits use three Huber residual reweightings; preprocessing belongs to the caller.
pub fn smoother(values: &[f64], damping: f64, robust: bool, weights: Option<&[f64]>, penalty_factor: f64)
    -> Result<Vec<f64>, &'static str>
{
    if !damping.is_finite() || damping < 0.0 || !penalty_factor.is_finite() || penalty_factor <= 0.0 {
        return Err("smoothing needs finite nonnegative damping and a positive finite penalty factor");
    }
    let ones = vec![1.0; values.len()];
    let base = weights.unwrap_or(&ones);
    if base.len() != values.len() || values.iter().any(|value| !value.is_finite())
        || base.iter().any(|weight| !weight.is_finite() || *weight <= 0.0)
    {
        return Err("smoothing needs finite samples and one positive finite weight per sample");
    }
    let lambda = (damping / std::f64::consts::TAU).powi(4) * penalty_factor;
    if !lambda.is_finite() { return Err("smoothing penalty is too large"); }
    let mut fitted = whittaker(values, base, lambda);
    if !robust || values.len() < 5 || damping == 0.0 { return Ok(fitted); }
    for _ in 0..3 {
        let residuals: Vec<_> = values.iter().zip(&fitted).map(|(value, fit)| (value - fit).abs()).collect();
        let mut sorted = residuals.clone();
        sorted.sort_by(f64::total_cmp);
        let middle = sorted.len() / 2;
        let median = if sorted.len() % 2 == 1 { sorted[middle] } else { 0.5 * (sorted[middle - 1] + sorted[middle]) };
        let scale = 1.4826 * median;
        if scale <= 1e-9 { break; }
        let limit = 1.345 * scale;
        let weights: Vec<_> = residuals.iter().zip(base).map(|(residual, weight)|
            weight * if *residual <= limit { 1.0 } else { limit / residual }).collect();
        fitted = whittaker(values, &weights, lambda);
    }
    Ok(fitted)
}

/// The Whittaker fit of `values` with second-difference penalty `lambda`: the curve z minimising
/// sum (y - z)^2 + lambda sum (z[i-1] - 2 z[i] + z[i+1])^2, a discrete smoothing spline, solved in O(n) through its
/// five-band normal matrix factored as L D L' (as `web/src/engine/smoother.ts` does).
fn whittaker(values: &[f64], weights: &[f64], lambda: f64) -> Vec<f64> {
    let n = values.len();
    if n < 3 || lambda <= 0.0 {
        return values.to_vec();
    }
    let mut main = weights.to_vec();
    let mut first = vec![0.0; n];
    let mut second = vec![0.0; n];
    for k in 0..n - 2 {
        main[k] += lambda;
        main[k + 1] += 4.0 * lambda;
        main[k + 2] += lambda;
        first[k] -= 2.0 * lambda;
        first[k + 1] -= 2.0 * lambda;
        second[k] += lambda;
    }
    let (mut pivot, mut below1, mut below2) = (vec![0.0; n], vec![0.0; n], vec![0.0; n]);
    for i in 0..n {
        let l2 = if i >= 2 { second[i - 2] / pivot[i - 2] } else { 0.0 };
        let l1 = if i >= 1 { (first[i - 1] - if i >= 2 { l2 * pivot[i - 2] * below1[i - 1] } else { 0.0 }) / pivot[i - 1] } else { 0.0 };
        below2[i] = l2;
        below1[i] = l1;
        pivot[i] = main[i] - if i >= 1 { l1 * l1 * pivot[i - 1] } else { 0.0 } - if i >= 2 { l2 * l2 * pivot[i - 2] } else { 0.0 };
    }
    // Second differences annihilate an affine path; remove it to preserve
    // constants and drift accurately even for very large penalties.
    let slope = (values[n - 1] - values[0]) / (n - 1) as f64;
    let centred: Vec<_> = values.iter().enumerate().map(|(i, value)| value - (values[0] + slope * i as f64)).collect();
    let solve = |rhs: &[f64]| {
        let mut result = vec![0.0; n];
        for i in 0..n {
            result[i] = rhs[i] - if i >= 1 { below1[i] * result[i - 1] } else { 0.0 }
                - if i >= 2 { below2[i] * result[i - 2] } else { 0.0 };
        }
        for i in 0..n { result[i] /= pivot[i]; }
        for i in (0..n).rev() {
            result[i] -= if i + 1 < n { below1[i + 1] * result[i + 1] } else { 0.0 }
                + if i + 2 < n { below2[i + 2] * result[i + 2] } else { 0.0 };
        }
        result
    };
    let rhs: Vec<_> = centred.iter().zip(weights).map(|(value, weight)| value * weight).collect();
    let mut fitted = solve(&rhs);
    // Stable residual evaluation and two corrections using the same factors.
    for _ in 0..2 {
        let mut residual: Vec<_> = centred.iter().zip(&fitted).zip(weights)
            .map(|((value, fit), weight)| weight * (value - fit)).collect();
        for k in 0..n - 2 {
            let curvature = lambda * ((fitted[k] - fitted[k + 1]) + (fitted[k + 2] - fitted[k + 1]));
            residual[k] -= curvature;
            residual[k + 1] += 2.0 * curvature;
            residual[k + 2] -= curvature;
        }
        for (value, correction) in fitted.iter_mut().zip(solve(&residual)) { *value += correction; }
    }
    for (i, value) in fitted.iter_mut().enumerate() { *value += values[0] + slope * i as f64; }
    fitted
}

#[cfg(test)]
mod tests {
    use super::{fitted_cells, in_cell, smoother};

    fn cube(edge: f64) -> [[f64; 3]; 3] {
        [[edge, 0.0, 0.0], [0.0, edge, 0.0], [0.0, 0.0, edge]]
    }

    #[test]
    fn shared_independent_dense_vectors() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!("../../../tests/data/smoother-vectors.json")).unwrap();
        for vector in fixture["vectors"].as_array().unwrap() {
            let numbers = |key: &str| vector[key].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect::<Vec<_>>();
            let values = numbers("values");
            let expected = numbers("expected");
            let weights = vector["weights"].as_array().map(|_| numbers("weights"));
            let actual = smoother(&values, vector["damping"].as_f64().unwrap(), vector["robust"].as_bool().unwrap(),
                weights.as_deref(), vector["penaltyFactor"].as_f64().unwrap_or(1.0)).unwrap();
            assert_eq!(actual.len(), expected.len());
            for (at, (fit, target)) in actual.iter().zip(expected).enumerate() {
                assert!((fit - target).abs() <= 1e-9, "{} sample {at}: {fit} != {target}", vector["name"]);
            }
        }
    }

    #[test]
    fn invalid_inputs_are_refused_even_when_disabled() {
        for value in [f64::NAN, f64::INFINITY] {
            assert!(smoother(&[value], 0.0, false, None, 1.0).is_err());
        }
        for weight in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(smoother(&[1.0], 10.0, false, Some(&[weight]), 1.0).is_err());
        }
        assert!(smoother(&[1.0], 10.0, false, Some(&[]), 1.0).is_err());
        for damping in [-1.0, f64::NAN, f64::INFINITY, 1e100] {
            assert!(smoother(&[1.0], damping, false, None, 1.0).is_err());
        }
        for factor in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(smoother(&[1.0], 10.0, false, None, factor).is_err());
        }
    }

    #[test]
    fn motion_damping_changes_the_cell_path_and_off_restores_it() {
        let cells: Vec<_> = (0..25).map(|frame| cube(10.0 + 0.2 * (frame as f64 * 1.7).sin())).collect();
        let light = fitted_cells(&cells, 10);
        let heavy = fitted_cells(&cells, 40);
        assert!(light.iter().zip(&heavy).any(|(a, b)| (a[0][0] - b[0][0]).abs() > 1e-4));
        assert!(light.iter().zip(&cells).any(|(a, b)| (a[0][0] - b[0][0]).abs() > 1e-4));
        assert_eq!(fitted_cells(&cells, 1), cells);
        assert_eq!(fitted_cells(&cells, 0), cells);
    }

    #[test]
    fn a_cell_redrawn_about_its_mean_every_frame_is_held_still_and_its_atoms_with_it() {
        // A barostat's cell: its edge 10 A +- 0.2 A frame to frame; an atom held at fractional 0.5 in it.
        let edge = |f: usize| 10.0 + if f % 2 == 0 { 0.2 } else { -0.2 };
        let cells: Vec<_> = (0..60).map(|f| cube(edge(f))).collect();
        let fitted = fitted_cells(&cells, 40);
        // Away from the ends the fitted edge is 10 A, and it steps by well under a hundredth of an angstrom.
        for f in 10..50 {
            assert!((fitted[f][0][0] - 10.0).abs() < 0.01, "frame {f}: {}", fitted[f][0][0]);
            assert!((fitted[f + 1][0][0] - fitted[f][0][0]).abs() < 0.005);
        }
        // Read as is, the atom steps 0.2 A a frame with the cell; placed in the fitted cell, under 0.005 A.
        let at = |f: usize| in_cell(&[0.5 * edge(f), 1.0, 1.0], &cube(edge(f)), &fitted[f]);
        assert!((at(30)[0] - 0.5 * fitted[30][0][0]).abs() < 1e-9);
        assert!((at(31)[0] - at(30)[0]).abs() < 0.005, "{}", at(31)[0] - at(30)[0]);
    }

    #[test]
    fn an_atoms_own_motion_is_kept_as_read() {
        // Nothing about an atom is averaged: in a cell that does not change, every frame is exactly as read.
        let cells = vec![cube(10.0); 9];
        let fitted = fitted_cells(&cells, 40);
        for f in 0..9 {
            let x = 5.0 + if f % 2 == 0 { 0.3 } else { -0.3 };
            let drawn = in_cell(&[x, 9.9, 0.1], &cells[f], &fitted[f]);
            assert!((drawn[0] - x).abs() < 1e-9 && (drawn[1] - 9.9).abs() < 1e-9 && (drawn[2] - 0.1).abs() < 1e-9);
        }
    }

    #[test]
    fn a_cell_that_grows_is_followed_and_off_is_the_cells_as_read() {
        // An NPT run relaxing: the edge grows 0.01 A a frame. A steady drift is kept exactly by the fit.
        let cells: Vec<_> = (0..40).map(|f| cube(10.0 + 0.01 * f as f64)).collect();
        let fitted = fitted_cells(&cells, 40);
        for (f, cell) in fitted.iter().enumerate() {
            assert!((cell[0][0] - cells[f][0][0]).abs() < 1e-9, "frame {f}");
        }
        assert_eq!(fitted_cells(&cells, 1), cells);
        assert_eq!(smoother(&[1.0, 2.0], 100.0, false, None, 1.0).unwrap(), vec![1.0, 2.0]);
    }
}
