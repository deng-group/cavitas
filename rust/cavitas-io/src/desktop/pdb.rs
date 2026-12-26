// Adapted from megane, MIT, Copyright (c) 2025 hodakamori.
// Revision 864a9b1e2a89b89063bcc5a7ad7cff733e0f719a; see ../../LICENSE-megane.
// Scientific numbers widened to f64; connectivity is built by cavitas-geometry.
use super::atomic::{capitalize, symbol_to_atomic_num, element_from_atom_name_in_residue};
use super::cell::cell_params_to_matrix;
use super::residues::{Row, Span};
/// A dummy atom: a site with no element (`X` in the element columns, or a water model's massless charge or lone-pair site), read as the symbol `X`, as ASE and Biopython name it.
pub(super) const DUMMY: u8 = u8::MAX;

/// The names water models give their massless sites: TIP4P's `M`/`MW`, TIP5P's lone pairs `LP`/`EP`, numbered or not.
fn is_virtual_site(atom_name: &str) -> bool {
    let name = atom_name.trim().to_ascii_uppercase();
    let stem = name.trim_end_matches(|c: char| c.is_ascii_digit());
    matches!(stem, "M" | "MW" | "EP" | "EPW" | "LP")
}

pub struct Atom {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub element: u8,
}

fn parse_element(line: &str) -> u8 {
    let bytes = line.as_bytes();

    // Try element symbol field (columns 77-78, 0-indexed: 76-77)
    if bytes.len() >= 78 {
        let elem_str = line[76..78].trim();
        if elem_str.eq_ignore_ascii_case("X") {
            return DUMMY;
        }
        if elem_str == "D" || elem_str == "T" {
            return 1;
        }
        if !elem_str.is_empty() {
            // Capitalize: first char uppercase, rest lowercase
            let capitalized = capitalize(elem_str);
            let z = symbol_to_atomic_num(&capitalized);
            if z > 0 {
                return z;
            }
        }
    }

    // Fallback: derive from atom name (columns 13-16, 0-indexed: 12-15).
    // The residue name spans columns 18-20, with CHARMM-style 4-letter names
    // ("TIP3") spilling into column 21.
    match line.get(12..16) {
        Some(atom_name) => {
            let res_name = line.get(17..21).unwrap_or("");
            match element_from_atom_name_in_residue(atom_name, res_name) {
                0 if is_virtual_site(atom_name) => DUMMY,
                z => z,
            }
        }
        None => 0, // unknown
    }
}

/// Parse an ATOM/HETATM line to extract coordinates and element.
pub(super) fn parse_atom_line(line: &str) -> Option<(i32, Atom)> {
    if line.len() < 54 {
        return None;
    }

    let serial: i32 = line[6..11].trim().parse().ok()?;
    let x: f64 = line[30..38].trim().parse().ok()?;
    let y: f64 = line[38..46].trim().parse().ok()?;
    let z: f64 = line[46..54].trim().parse().ok()?;
    let element = parse_element(line);

    Some((serial, Atom { x, y, z, element }))
}

/// What an `ATOM` or `HETATM` row says beside its element and place, by the columns of the wwPDB format 3.3. A blank
/// chain takes the segment name MD programs write in columns 73 to 76, and a fourth letter of a residue's name column 21.
pub(super) fn residue_row(line: &str) -> Row<'_> {
    let field = |from: usize, to: usize| line.get(from..to.min(line.len())).unwrap_or("").trim();
    let chain = field(21, 22);
    Row {
        chain: if chain.is_empty() { field(72, 76) } else { chain },
        number: field(22, 26).parse().unwrap_or(0),
        insertion: field(26, 27),
        name: field(17, 21),
        hetero: line.starts_with("HETATM"),
        atom: field(12, 16),
        alternate: field(16, 17),
        b: field(60, 66).parse().unwrap_or(0.0),
    }
}

/// The helices and strands a file's `HELIX` and `SHEET` records give.
pub(super) fn elements(text: &str) -> [Vec<Span<'_>>; 2] {
    let mut found = [Vec::new(), Vec::new()];
    for line in text.lines().take_while(|line| !line.starts_with("ATOM  ") && !line.starts_with("HETATM")) {
        let (kind, first, last) = match line.get(..6) {
            Some("HELIX ") => (0, [19, 21, 25], [31, 33, 37]),
            Some("SHEET ") => (1, [21, 22, 26], [32, 33, 37]),
            _ => continue,
        };
        let field = |from: usize, to: usize| line.get(from..to.min(line.len())).unwrap_or("").trim();
        let end = |[chain, number, insertion]: [usize; 3]| {
            field(number, number + 4).parse::<i32>().ok().map(|parsed| (field(chain, chain + 1), parsed, field(insertion, insertion + 1)))
        };
        if let (Some(first), Some(last)) = (end(first), end(last)) {
            found[kind].push([first, last]);
        }
    }
    found
}

/// Parse CRYST1 record and convert cell parameters to a 3x3 matrix.
pub(super) fn parse_cryst1(line: &str) -> Option<[f64; 9]> {
    if line.len() < 54 {
        return None;
    }

    let a: f64 = line[6..15].trim().parse().ok()?;
    let b: f64 = line[15..24].trim().parse().ok()?;
    let c: f64 = line[24..33].trim().parse().ok()?;
    let alpha: f64 = line[33..40].trim().parse().ok()?;
    let beta: f64 = line[40..47].trim().parse().ok()?;
    let gamma: f64 = line[47..54].trim().parse().ok()?;

    if a <= 0.0 || b <= 0.0 || c <= 0.0 {
        return None;
    }
    // The wwPDB format's mark of a structure not determined by crystallography (NMR, electron microscopy, a model):
    // a = b = c = 1 Å, all angles 90°. It is no cell, as MDAnalysis also reads it.
    if [a, b, c].iter().all(|&v| v == 1.0) && [alpha, beta, gamma].iter().all(|&v| v == 90.0) {
        return None;
    }

    Some(cell_params_to_matrix(a, b, c, alpha, beta, gamma))
}


#[cfg(test)]
mod tests {
    use super::*;

    const WATER_MW: &str = "ATOM      4  MW  SOL   215      30.150  29.750  36.390  1.00  0.00";

    #[test]
    fn a_water_models_massless_site_is_a_dummy_atom() {
        assert_eq!(parse_atom_line(WATER_MW).unwrap().1.element, DUMMY);
        assert_eq!(parse_atom_line("ATOM      2  H1  MET     1      51.188  44.112  31.722  1.00  0.00").unwrap().1.element, 1);
    }

    #[test]
    fn an_x_in_the_element_columns_is_a_dummy_atom() {
        let line = "ATOM      1  X   SYST    1       0.192  -0.797  -1.042  1.00  0.00           X";
        assert_eq!(parse_atom_line(line).unwrap().1.element, DUMMY);
    }

    #[test]
    fn a_name_that_is_no_element_and_no_water_site_stays_unknown() {
        assert_eq!(parse_atom_line("ATOM      1  QQ  UNK     1       0.000   0.000   0.000  1.00  0.00").unwrap().1.element, 0);
    }

    #[test]
    fn the_unit_cube_cryst1_is_no_cell() {
        assert!(parse_cryst1("CRYST1    1.000    1.000    1.000  90.00  90.00  90.00 P 1           1").is_none());
        assert!(parse_cryst1("CRYST1    0.000    0.000    0.000   0.00   0.00   0.00 P 1           1").is_none());
        assert!(parse_cryst1("CRYST1   80.017   80.017   80.017  60.00  60.00  90.00 P 1           1").is_some());
    }
}
