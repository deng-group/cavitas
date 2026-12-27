// Symmetry expression evaluation ported from megane, MIT, Copyright (c) 2025 hodakamori.
// Revision 864a9b1e2a89b89063bcc5a7ad7cff733e0f719a, src/pipeline/executors/symmetry.ts.
// See ../../LICENSE-megane. Expansion preserves source species and removes special-position copies.
use crate::{structure::cartesian_of, text::refused, Structure};
use cavitas_core::Result;

pub(super) fn inverse(m: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let [[a, b, c], [d, e, f], [g, h, i]] = *m;
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    [
        [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
        [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
        [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
    ]
}
fn number(term: &str) -> Option<f64> {
    if let Some((n, d)) = term.split_once('/') {
        Some(n.parse::<f64>().ok()? / d.parse::<f64>().ok()?)
    } else {
        term.parse().ok()
    }
}
fn component(expression: &str, xyz: [f64; 3]) -> Result<f64> {
    let clean = expression.replace(' ', "").to_ascii_lowercase();
    let mut starts = vec![0];
    for (at, ch) in clean.char_indices().skip(1) {
        if ch == '+' || ch == '-' {
            starts.push(at);
        }
    }
    starts.push(clean.len());
    let mut value = 0.0;
    for window in starts.windows(2) {
        let raw = &clean[window[0]..window[1]];
        let (sign, body) =
            if let Some(t) = raw.strip_prefix('-') { (-1.0, t) } else { (1.0, raw.trim_start_matches('+')) };
        let term = if let Some(axis) = body.find(['x', 'y', 'z']) {
            let d = match body.as_bytes()[axis] {
                b'x' => 0,
                b'y' => 1,
                _ => 2,
            };
            let coef = body[..axis].trim_end_matches('*');
            (if coef.is_empty() {
                1.0
            } else {
                number(coef).ok_or_else(|| {
                    refused(format!("invalid symmetry operation {expression:?}; repair its coefficients"))
                })?
            }) * xyz[d]
        } else {
            number(body)
                .ok_or_else(|| refused(format!("invalid symmetry operation {expression:?}; supply x,y,z expressions")))?
        };
        value += sign * term;
    }
    Ok(value)
}
pub(super) fn expand(structure: &mut Structure, operations: &[String]) -> Result<()> {
    let inverse = inverse(&structure.cell.lattice);
    let mut points = Vec::<([f64; 3], u16)>::new();
    for (site, position) in structure.sites.cartesian.chunks_exact(3).enumerate() {
        let frac = cartesian_of(position.try_into().unwrap(), &inverse);
        for op in operations {
            let terms: Vec<_> = op.split(',').collect();
            if terms.len() != 3 {
                return Err(refused(format!("invalid CIF symmetry {op:?}; provide three components")));
            }
            let mut p = [0.0; 3];
            for d in 0..3 {
                p[d] = component(terms[d], frac)?.rem_euclid(1.0);
                if (1.0 - p[d]).abs() < 1e-8 {
                    p[d] = 0.0;
                }
            }
            let kind = structure.sites.species[site];
            if !points.iter().any(|(q, k)| {
                *k == kind
                    && (0..3).all(|d| {
                        let dx = (p[d] - q[d]).abs();
                        dx.min(1.0 - dx) < 1e-5
                    })
            }) {
                points.push((p, kind));
            }
        }
    }
    points.sort_by(|a, b| {
        let rank = |p: &([f64; 3], u16)| {
            let symbol = &structure.sites.symbols[p.1 as usize];
            let z = super::atomic::symbol_to_atomic_num(symbol) as usize;
            super::order::ORDER[z]
        };
        rank(a)
            .total_cmp(&rank(b))
            .then(structure.sites.symbols[a.1 as usize].cmp(&structure.sites.symbols[b.1 as usize]))
    });
    structure.sites.species = points.iter().map(|p| p.1).collect();
    structure.sites.cartesian = points.iter().flat_map(|p| cartesian_of(p.0, &structure.cell.lattice)).collect();
    Ok(())
}
