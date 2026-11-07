// Adapted from megane, MIT, Copyright (c) 2025 hodakamori.
// Revision 864a9b1e2a89b89063bcc5a7ad7cff733e0f719a; see ../../LICENSE-megane.
// Scientific numbers widened to f64; connectivity is built by cavitas-geometry.
//! VASP structure file parser (POSCAR / CONTCAR / XDATCAR, also `.vasp`).
//!
//! Layout of a POSCAR / CONTCAR:
//!
//! ```text
//! comment line
//!   1.0                      universal scaling factor
//!     a1x a1y a1z            lattice vector a
//!     a2x a2y a2z            lattice vector b
//!     a3x a3y a3z            lattice vector c
//!   Si  O                    species names (VASP 5+; absent in VASP 4)
//!    2  4                    atom counts per species
//! Selective dynamics         optional
//! Direct                     or Cartesian
//!   0.0 0.0 0.0  T T T       coordinates (+ optional selective-dynamics flags)
//!   ...
//! ```
//!
//! An XDATCAR repeats the same header and then carries one
//! `Direct configuration=  N` block per frame. Variable-cell runs (ISIF ≥ 3)
//! re-emit the whole header before every configuration, so the cell — and in
//! principle the species — may change between frames; both shapes are handled.
//!
//! Notes:
//! - `Selective dynamics` flags are not rendered, but they are kept as a
//!   static `selective_dynamics` scalar channel (see [`selective_flags`]) so
//!   the information the file carries is not discarded.
//! - A VASP 4 file has no species line. Rather than erroring, the species index
//!   (1, 2, 3, …) is used as an atomic-number *proxy* — exactly the convention
//!   the LAMMPS dump reader uses for its integer `type` ids — and every atom is
//!   labelled `Type<N> (no species line)` so the viewer surfaces the situation.
//! - A trailing velocity / predictor-corrector block is skipped, not parsed.

use super::atomic::{capitalize, symbol_to_atomic_num};
/// The fixed header of a POSCAR / XDATCAR block.
pub(super) struct Header {
    /// Row-major 3×3 lattice, already multiplied by the universal scaling factor.
    pub(super) cell: [f64; 9],
    /// Per-atom atomic numbers (species expanded by their counts).
    pub(super) elements: Vec<u8>,
    /// Per-atom label, only populated for VASP 4 files with no species line.
    pub(super) placeholder_labels: Option<Vec<String>>,
    /// Universal scaling factor, needed to scale `Cartesian` coordinates.
    pub(super) scale: [f64;3],
    /// Line index (into `lines`) just past the header.
    pub(super) next: usize,
}

/// Row-major 3×3 determinant, i.e. the (signed) cell volume.
fn det3(m: &[f64; 9]) -> f64 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6])
        + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/// Parse whitespace-separated floats from a line.
fn floats(line: &str) -> Vec<f64> {
    line.split_whitespace()
        .filter_map(|t| t.parse().ok())
        .collect()
}

/// True when every whitespace-separated token parses as a positive integer.
/// This is how the atom-count line is told apart from the species-name line.
fn is_count_line(line: &str) -> bool {
    let mut any = false;
    for tok in line.split_whitespace() {
        match tok.parse::<usize>() {
            Ok(_) => any = true,
            Err(_) => return false,
        }
    }
    any
}

/// Parse the header block starting at `start`.
pub(super) fn parse_header(lines: &[&str], start: usize) -> Result<Header, String> {
    // Line 1: free-form comment (in VASP 4 it often holds the species names,
    // but that is a convention we deliberately do not guess at).
    let mut i = start + 1;
    if i >= lines.len() {
        return Err("VASP file truncated after comment line".into());
    }

    // Line 2: universal scaling factor. A single value scales all three
    // vectors; three values scale each axis independently; a negative single
    // value is the *target volume* in Å³.
    let scale_vals = floats(lines[i]);
    if scale_vals.is_empty() {
        return Err(format!("VASP: missing scaling factor at line {}", i + 1));
    }
    i += 1;

    // Lines 3–5: lattice vectors.
    if i + 3 > lines.len() {
        return Err("VASP: truncated lattice block".into());
    }
    let mut cell = [0.0f64; 9];
    for row in 0..3 {
        let v = floats(lines[i + row]);
        if v.len() < 3 {
            return Err(format!("VASP: bad lattice vector at line {}", i + row + 1));
        }
        cell[row * 3] = v[0];
        cell[row * 3 + 1] = v[1];
        cell[row * 3 + 2] = v[2];
    }
    i += 3;

    // Apply the scaling factor to the cell.
    let uniform_scale = if scale_vals.len() >= 3 {
        for row in 0..3 {
            for col in 0..3 {
                cell[row * 3 + col] *= scale_vals[col];
            }
        }
        1.0
    } else {
        let s = scale_vals[0];
        let factor = if s < 0.0 {
            // Negative ⇒ target volume; derive the isotropic scale from it.
            let vol = det3(&cell).abs();
            if vol <= 0.0 {
                return Err("VASP: negative scaling factor with a degenerate cell".into());
            }
            (-s / vol).cbrt()
        } else {
            s
        };
        for c in cell.iter_mut() {
            *c *= factor;
        }
        factor
    };

    // Optional species line (VASP 5+), then the per-species counts.
    if i >= lines.len() {
        return Err("VASP: truncated before atom counts".into());
    }
    let species: Option<Vec<String>> = if is_count_line(lines[i]) {
        None
    } else {
        let names: Vec<String> = lines[i]
            .split_whitespace()
            .map(|t| capitalize(t.split(['_', '/']).next().unwrap_or(t)))
            .collect();
        i += 1;
        Some(names)
    };

    if i >= lines.len() || !is_count_line(lines[i]) {
        return Err(format!(
            "VASP: expected per-species atom counts at line {}",
            i + 1
        ));
    }
    let counts: Vec<usize> = lines[i]
        .split_whitespace()
        .filter_map(|t| t.parse().ok())
        .collect();
    i += 1;

    // Expand species × counts into per-atom atomic numbers.
    let total: usize = counts.iter().sum();
    if total == 0 {
        return Err("VASP: file declares zero atoms".into());
    }
    let mut elements = Vec::with_capacity(total);
    let mut placeholder_labels = None;
    match &species {
        Some(names) => {
            for (si, &n) in counts.iter().enumerate() {
                let z = names.get(si).map(|s| symbol_to_atomic_num(s)).unwrap_or(0);
                elements.extend(std::iter::repeat_n(z, n));
            }
        }
        None => {
            // VASP 4: no species names (they live in POTCAR). Use the 1-based
            // species index as an atomic-number proxy and say so in the labels.
            let mut labels = Vec::with_capacity(total);
            for (si, &n) in counts.iter().enumerate() {
                let proxy = (si + 1).min(u8::MAX as usize) as u8;
                elements.extend(std::iter::repeat_n(proxy, n));
                for _ in 0..n {
                    labels.push(format!("Type{} (no species line)", si + 1));
                }
            }
            placeholder_labels = Some(labels);
        }
    }

    Ok(Header {
        cell,
        elements,
        placeholder_labels,
        scale: if scale_vals.len()>=3{[scale_vals[0],scale_vals[1],scale_vals[2]]}else{[uniform_scale;3]},
        next: i,
    })
}

/// Strict coordinate-mode test: recognises only the spellings VASP writers
/// actually emit (`Direct`, `Direct configuration=  N`, `Cartesian`, `D`, `C`,
/// `K`). Used to spot the start of the *next* XDATCAR frame, where a loose
/// first-character rule would misfire on a header comment such as `Cu bulk`.
fn strict_mode(line: &str) -> Option<bool> {
    let lower = line.trim().to_ascii_lowercase();
    if lower.starts_with("direct") || lower == "d" {
        Some(true)
    } else if lower.starts_with("cartesian") || lower == "c" || lower == "k" {
        Some(false)
    } else {
        None
    }
}

/// VASP's own rule for the mode line: only the first non-blank character
/// matters, and anything that is not `D`/`d` means Cartesian. Applied as a
/// fallback in the one position where the line is guaranteed to be a mode line
/// (immediately after the header).
fn loose_mode(line: &str) -> Option<bool> {
    let c = line.trim_start().chars().next()?.to_ascii_lowercase();
    match c {
        'd' => Some(true),
        'c' | 'k' => Some(false),
        _ => None,
    }
}

/// Consume the optional `Selective dynamics` flag line plus the mandatory
/// `Direct` / `Cartesian` mode line, starting at `i`.
/// Returns `(direct, index of the first coordinate line, selective dynamics)`.
pub(super) fn read_mode(lines: &[&str], mut i: usize) -> Option<(bool, usize, bool)> {
    let skip_blank = |lines: &[&str], mut k: usize| {
        while k < lines.len() && lines[k].trim().is_empty() {
            k += 1;
        }
        k
    };
    i = skip_blank(lines, i);
    if i >= lines.len() {
        return None;
    }
    if let Some(d) = strict_mode(lines[i]).or_else(|| loose_mode(lines[i])) {
        return Some((d, i + 1, false));
    }
    // Not a mode line — in this position that can only be the optional
    // `Selective dynamics` flag, so skip it and require a mode line next.
    i = skip_blank(lines, i + 1);
    if i >= lines.len() {
        return None;
    }
    let d = strict_mode(lines[i]).or_else(|| loose_mode(lines[i]))?;
    Some((d, i + 1, true))
}

/// Decode the selective-dynamics `T`/`F` flags on one coordinate line into a
/// bitmask stored as a float: x = 1, y = 2, z = 4, with a set bit meaning `T`
/// (the atom may move along that axis). `7.0` is fully movable, `0.0` fully
/// frozen. A missing flag defaults to movable, matching VASP.
fn selective_flags(line: &str) -> f64 {
    let toks: Vec<&str> = line.split_whitespace().collect();
    let mut mask = 0u8;
    for (k, bit) in [(3usize, 1u8), (4, 2), (5, 4)] {
        let movable = toks
            .get(k)
            .map(|t| t.starts_with('T') || t.starts_with('t'))
            .unwrap_or(true);
        if movable {
            mask |= bit;
        }
    }
    mask as f64
}

/// Read `n` coordinate lines starting at `start`, converting to Cartesian Å.
pub(super) fn read_positions(
    lines: &[&str],
    start: usize,
    n: usize,
    direct: bool,
    cell: &[f64; 9],
    scale: [f64;3],
) -> Result<Vec<f64>, String> {
    if start + n > lines.len() {
        return Err("VASP: truncated coordinate block".into());
    }
    let mut positions = Vec::with_capacity(n * 3);
    for k in 0..n {
        let v = floats(lines[start + k]);
        if v.len() < 3 {
            return Err(format!("VASP: bad coordinate line {}", start + k + 1));
        }
        let (a, b, c) = (v[0], v[1], v[2]);
        if direct {
            positions.push(a * cell[0] + b * cell[3] + c * cell[6]);
            positions.push(a * cell[1] + b * cell[4] + c * cell[7]);
            positions.push(a * cell[2] + b * cell[5] + c * cell[8]);
        } else {
            positions.push(a * scale[0]);
            positions.push(b * scale[1]);
            positions.push(c * scale[2]);
        }
    }
    Ok(positions)
}

