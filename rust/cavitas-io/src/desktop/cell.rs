// Adapted from megane, MIT, Copyright (c) 2025 hodakamori.
// Revision 864a9b1e2a89b89063bcc5a7ad7cff733e0f719a; see ../../LICENSE-megane.
// Scientific numbers widened to f64; connectivity is built by cavitas-geometry.
//! Unit-cell conversions shared by every parser and writer.
//!
//! A cell is stored as a row-major 3×3 matrix whose rows are the cell vectors
//! `a`, `b`, `c` (Å), with `a` along +x and `b` in the xy plane — the standard
//! crystallographic orientation. Parsers that read `(a, b, c, α, β, γ)` build
//! the matrix with [`cell_params_to_matrix`]; the writers go back with
//! [`matrix_to_params`].
//!
//! Angles are always in degrees here. Formats that store something else (the
//! DCD cosine convention, for instance) convert in their own parser before
//! calling in.

/// How far (in degrees) an angle may sit from 90° and still count as a right
/// angle for the exact orthorhombic path of [`cell_params_to_matrix`].
pub const RIGHT_ANGLE_TOLERANCE_DEG: f64 = 0.0;

/// Build the diagonal matrix of an orthorhombic cell with edges `a`, `b`, `c`.
pub fn orthorhombic(a: f64, b: f64, c: f64) -> [f64; 9] {
    [a, 0.0, 0.0, 0.0, b, 0.0, 0.0, 0.0, c]
}

/// Convert crystallographic cell parameters (lengths in Å, angles in degrees)
/// to a row-major 3×3 matrix of cell vectors.
///
/// When all three angles are right angles (within
/// [`RIGHT_ANGLE_TOLERANCE_DEG`]) the result is the exact diagonal matrix:
/// `cos(90°)` evaluated in `f64` is not exactly zero, so the general
/// formula would leave off-diagonal floating-point noise in every
/// orthorhombic box. Near-right angles must retain f64 precision, so only
/// exactly 90° takes this path. Any other cell goes through the general triclinic
/// conversion.
pub fn cell_params_to_matrix(
    a: f64,
    b: f64,
    c: f64,
    alpha: f64,
    beta: f64,
    gamma: f64,
) -> [f64; 9] {
    let right = |ang: f64| (ang - 90.0).abs() <= RIGHT_ANGLE_TOLERANCE_DEG;
    if right(alpha) && right(beta) && right(gamma) {
        orthorhombic(a, b, c)
    } else {
        triclinic_matrix(a, b, c, alpha, beta, gamma)
    }
}

/// The general cell-parameter → matrix conversion, with no special cases.
fn triclinic_matrix(a: f64, b: f64, c: f64, alpha: f64, beta: f64, gamma: f64) -> [f64; 9] {
    let to_rad = std::f64::consts::PI / 180.0;
    let alpha_r = alpha * to_rad;
    let beta_r = beta * to_rad;
    let gamma_r = gamma * to_rad;

    let cos_a = alpha_r.cos();
    let cos_b = beta_r.cos();
    let cos_g = gamma_r.cos();
    let sin_g = gamma_r.sin();

    let cx = c * cos_b;
    let cy = c * (cos_a - cos_b * cos_g) / sin_g;
    let cz = (c * c - cx * cx - cy * cy).max(0.0).sqrt();

    [
        a,
        0.0,
        0.0, // va
        b * cos_g,
        b * sin_g,
        0.0, // vb
        cx,
        cy,
        cz, // vc
    ]
}

/// Convert fractional coordinates to Cartesian: `frac_a·a + frac_b·b + frac_c·c`
/// for the row-major cell matrix `m` (rows are the cell vectors).
pub fn frac_to_cart(fa: f64, fb: f64, fc: f64, m: &[f64; 9]) -> (f64, f64, f64) {
    (
        fa * m[0] + fb * m[3] + fc * m[6],
        fa * m[1] + fb * m[4] + fc * m[7],
        fa * m[2] + fb * m[5] + fc * m[8],
    )
}

/// Convert a row-major cell matrix back to crystallographic
/// `(a, b, c, α, β, γ)` (Å, degrees) — the inverse of
/// [`cell_params_to_matrix`]. A zero-length vector reports 90° for the angles
/// it takes part in.
pub fn matrix_to_params(m: &[f64; 9]) -> (f64, f64, f64, f64, f64, f64) {
    let a = [m[0], m[1], m[2]];
    let b = [m[3], m[4], m[5]];
    let c = [m[6], m[7], m[8]];
    let norm = |v: &[f64; 3]| (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    let dot = |u: &[f64; 3], v: &[f64; 3]| u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    let la = norm(&a);
    let lb = norm(&b);
    let lc = norm(&c);
    let angle = |u: &[f64; 3], v: &[f64; 3], lu: f64, lv: f64| {
        if lu == 0.0 || lv == 0.0 {
            90.0
        } else {
            (dot(u, v) / (lu * lv)).clamp(-1.0, 1.0).acos().to_degrees()
        }
    };
    (
        la,
        lb,
        lc,
        angle(&b, &c, lb, lc),
        angle(&a, &c, la, lc),
        angle(&a, &b, la, lb),
    )
}


/// CIF orientation used by pymatgen Lattice.from_parameters (MIT, pymatgen-core v2026.8.13).
/// PDB keeps the upstream a-along-x convention, matching ASE's PDB oracle.
pub fn cif_matrix(a:f64,b:f64,c:f64,alpha:f64,beta:f64,gamma:f64)->[f64;9] {
    let(alpha,beta,gamma)=(alpha.to_radians(),beta.to_radians(),gamma.to_radians());
    let val=((alpha.cos()*beta.cos()-gamma.cos())/(alpha.sin()*beta.sin())).clamp(-1.0,1.0);
    let star=val.acos();
    [a*beta.sin(),0.0,a*beta.cos(),-b*alpha.sin()*star.cos(),b*alpha.sin()*star.sin(),b*alpha.cos(),0.0,0.0,c]
}

#[cfg(test)]
mod precision_tests {
    #[test]
    fn near_right_angle_is_not_snapped_by_the_original_f32_tolerance() {
        let m=super::cell_params_to_matrix(12.,12.,12.,90.,90.,89.9995);
        // ASE cellpar_to_cell: b_x = b*cos(gamma), b_y = b*sin(gamma).
        assert!((m[3]-0.00010471975512095847).abs()<1e-12);
        assert!(m[4]<12.);
    }
}
