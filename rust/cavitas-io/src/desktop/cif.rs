// Adapted from megane, MIT, Copyright (c) 2025 hodakamori.
// Revision 864a9b1e2a89b89063bcc5a7ad7cff733e0f719a; see ../../LICENSE-megane.
// Scientific numbers widened to f64; connectivity is built by cavitas-geometry.
/// CIF (Crystallographic Information File) text parser.
///
/// Parses cell parameters (_cell_length_a/b/c, _cell_angle_alpha/beta/gamma)
/// and atom sites (_atom_site loop) with fractional or Cartesian coordinates.


use super::atomic::element_from_symbol;

use super::cell::cif_matrix as cell_params_to_matrix;
use super::cif_lex::{contains_ci, split_line, starts_with_ci, strip_quotes, Document, Item};
use super::ParsedStructure;

/// Determine column indices from the loop_ header tags.
struct AtomSiteColumns {
    type_symbol: Option<usize>,
    label: Option<usize>,
    fract_x: Option<usize>,
    fract_y: Option<usize>,
    fract_z: Option<usize>,
    cartn_x: Option<usize>,
    cartn_y: Option<usize>,
    cartn_z: Option<usize>,
}

impl AtomSiteColumns {
    fn new() -> Self {
        Self {
            type_symbol: None,
            label: None,
            fract_x: None,
            fract_y: None,
            fract_z: None,
            cartn_x: None,
            cartn_y: None,
            cartn_z: None,
        }
    }

    fn assign(&mut self, idx: usize, tag: &str) {
        let tag_lower = tag.to_ascii_lowercase();
        match tag_lower.as_str() {
            "_atom_site_type_symbol" => self.type_symbol = Some(idx),
            "_atom_site_label" => self.label = Some(idx),
            "_atom_site_fract_x" => self.fract_x = Some(idx),
            "_atom_site_fract_y" => self.fract_y = Some(idx),
            "_atom_site_fract_z" => self.fract_z = Some(idx),
            "_atom_site_cartn_x" => self.cartn_x = Some(idx),
            "_atom_site_cartn_y" => self.cartn_y = Some(idx),
            "_atom_site_cartn_z" => self.cartn_z = Some(idx),
            _ => {}
        }
    }

    fn has_fractional(&self) -> bool {
        self.fract_x.is_some() && self.fract_y.is_some() && self.fract_z.is_some()
    }

    fn has_cartesian(&self) -> bool {
        self.cartn_x.is_some() && self.cartn_y.is_some() && self.cartn_z.is_some()
    }
}

// Fractional → Cartesian with the row-major cell matrix (rows va, vb, vc);
// the shared implementation lives in `crate::cell`.
use super::cell::frac_to_cart as fract_to_cart;

/// CIF/mmCIF loop tags whose column holds a symmetry operation string.
const SYMOP_TAGS: [&str; 2] = [
    "_symmetry_equiv_pos_as_xyz",
    "_space_group_symop_operation_xyz",
];

fn is_symop_tag(tag: &str) -> bool {
    SYMOP_TAGS.iter().any(|t| t.eq_ignore_ascii_case(tag))
}

/// Extract the symop field from a single data row of a symmetry loop.
fn extract_symop_field(line: &str, col: usize, col_count: usize) -> Option<String> {
    let line = line.trim();
    // Single-column loop: the entire (possibly quoted) line is the symop.
    if col_count == 1 {
        let v = strip_quotes(line);
        return (!v.is_empty()).then(|| v.to_string());
    }
    let fields = split_line(line);
    if fields.len() < col_count {
        // Some malformed-but-common files omit the id/flag columns and provide
        // only the operation. Preserve the existing comma-token fallback.
        return fields
            .into_iter()
            .find(|field| field.contains(','))
            .map(str::to_string);
    }
    fields.get(col).map(|f| f.to_string())
}

/// The rest of the line `value` starts on, for an unquoted symop written with
/// spaces (`_symmetry_equiv_pos_as_xyz x, y, z`), which is malformed but
/// common enough that the parser has always accepted it.
fn rest_of_line<'a>(text: &'a str, value: &'a str) -> &'a str {
    let base = text.as_ptr() as usize;
    let ptr = value.as_ptr() as usize;
    if ptr < base || ptr + value.len() > base + text.len() {
        return value;
    }
    let start = ptr - base;
    let line = &text[start..];
    line.split('\n').next().unwrap_or(line).trim()
}

/// Extract crystallographic symmetry operations from CIF/mmCIF text.
///
/// Recognizes both the loop form (`loop_ _symmetry_equiv_pos_as_xyz ...`) with
/// an optional id column, and the single key-value form
/// (`_symmetry_equiv_pos_as_xyz 'x,y,z'`). Returns the raw operation strings
/// (e.g. `"-x+1/2,y+1/2,-z"`) without applying them.
pub fn extract_symmetry_ops(text: &str) -> Vec<String> {
    // Every symop tag ends in `xyz`; skip lexing documents (most mmCIF
    // entries) that cannot hold one.
    if !contains_ci(text, "xyz") {
        return Vec::new();
    }
    symmetry_ops(text, &Document::parse(text))
}

/// [`extract_symmetry_ops`] over an already-lexed document.
///
/// Symmetry loops are read line by line on purpose: unlike atom-site rows,
/// symop rows are conventionally one per line, and real files write unquoted
/// operations containing spaces (`x, y, z`) that a strict token stream would
/// split into three values.
pub(crate) fn symmetry_ops(text: &str, doc: &Document) -> Vec<String> {
    let mut ops: Vec<String> = Vec::new();
    for item in &doc.items {
        match item {
            Item::Loop(lp) => {
                let Some(col) = lp.tags.iter().position(|t| is_symop_tag(t)) else {
                    continue;
                };
                for line in lp.body().lines() {
                    let t = line.trim();
                    if t.is_empty() || t.starts_with('#') {
                        continue;
                    }
                    if let Some(op) = extract_symop_field(t, col, lp.tags.len()) {
                        ops.push(op);
                    }
                }
            }
            Item::Pair { tag, value } => {
                if !is_symop_tag(tag) {
                    continue;
                }
                let v = if value.quoted {
                    value.text
                } else {
                    rest_of_line(text, value.text)
                };
                if !v.is_empty() {
                    ops.push(v.to_string());
                }
            }
        }
    }
    ops
}

pub fn parse(text: &str) -> Result<ParsedStructure, String> {
    let doc = Document::parse(text);

    // --- Cell parameters (last occurrence wins) ---
    let cell = |tag: &str| doc.value(tag).and_then(|v| v.as_f64());
    let cell_a = cell("_cell_length_a");
    let cell_b = cell("_cell_length_b");
    let cell_c = cell("_cell_length_c");
    let cell_alpha = cell("_cell_angle_alpha");
    let cell_beta = cell("_cell_angle_beta");
    let cell_gamma = cell("_cell_angle_gamma");

    let box_matrix = match (cell_a, cell_b, cell_c, cell_alpha, cell_beta, cell_gamma) {
        (Some(a), Some(b), Some(c), Some(alpha), Some(beta), Some(gamma))
            if a > 0.0 && b > 0.0 && c > 0.0 =>
        {
            Some(cell_params_to_matrix(a, b, c, alpha, beta, gamma))
        }
        _ => None,
    };

    // --- Parse atom_site loop ---
    let mut positions: Vec<f64> = Vec::new();
    let mut elements: Vec<u8> = Vec::new();
    let mut atom_labels: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    // Loop rows are a CIF token stream (see `cif_lex`): a row may wrap lines,
    // quoted values may contain spaces, and blank/comment lines inside the
    // loop body are ignored (Issue #458).
    for lp in doc.loops() {
        if !lp.has_tag_prefix("_atom_site") {
            continue;
        }
        let mut cols = AtomSiteColumns::new();
        for (idx, tag) in lp.tags.iter().enumerate() {
            if starts_with_ci(tag, "_atom_site") {
                cols.assign(idx, tag);
            }
        }

        let use_fractional = cols.has_fractional() && box_matrix.is_some();
        let use_cartesian = cols.has_cartesian();
        if !use_fractional && !use_cartesian {
            continue;
        }

        let mut rows = lp.cursor();
        while let Some(row) = rows.next_row() {
            let num = |c: usize| row[c].as_f64().unwrap_or(0.0);
            // Extract coordinates first to avoid desyncing
            // elements/atom_labels from positions on missing coords
            let coords = if let (true, Some(fx_col), Some(fy_col), Some(fz_col), Some(bm)) = (
                use_fractional,
                cols.fract_x,
                cols.fract_y,
                cols.fract_z,
                box_matrix.as_ref(),
            ) {
                Some(fract_to_cart(num(fx_col), num(fy_col), num(fz_col), bm))
            } else if let (Some(cx), Some(cy), Some(cz)) =
                (cols.cartn_x, cols.cartn_y, cols.cartn_z)
            {
                Some((num(cx), num(cy), num(cz)))
            } else {
                None
            };

            let Some((x, y, z)) = coords else {
                continue;
            };

            // Element: type_symbol, falling back to the label when the type
            // symbol column is absent or holds a `?`/`.` null.
            let label = cols.label.and_then(|c| row[c].get());
            let elem = cols
                .type_symbol
                .and_then(|c| row[c].get())
                .or(label)
                .map(element_from_symbol)
                .unwrap_or(0);
            elements.push(elem);
            atom_labels.push(label.unwrap_or_default().to_string());

            positions.push(x);
            positions.push(y);
            positions.push(z);
        }

        if lp.partial_row_len() > 0 {
            warnings.push(format!(
                "_atom_site loop ends with an incomplete row ({} of {} values); it was skipped",
                lp.partial_row_len(),
                lp.tags.len()
            ));
        }

        // Only parse the first atom_site loop
        if !elements.is_empty() {
            break;
        }
    }

    let n_atoms = elements.len();
    if n_atoms == 0 {
        // Macromolecular CIFs use dotted `_atom_site.` tags (mmCIF grammar)
        // rather than the small-molecule `_atom_site_` ones, yet ship under
        // the same `.cif` extension (e.g. wwPDB downloads). Delegate instead
        // of erroring so hosts don't need to sniff the dialect themselves.
        if doc.has_tag_prefix("_atom_site.") {
            return Err("mmCIF atom_site dialect requires a supported mmCIF reader; convert to PDB or crystallographic CIF".into());
        }
        return Err("CIF file contains no atom sites".to_string());
    }

    // Infer periodic connectivity without changing the crystallographic atom
    // sites. Moving atoms to make a finite molecule whole is invalid for an
    // extended inorganic network and corrupts which atoms belong to the home
    // cell. Downstream bond rendering resolves cross-boundary bond images.
    let bonds = Vec::new();

    let labels = if atom_labels.iter().any(|l| !l.is_empty()) {
        Some(atom_labels)
    } else {
        None
    };

    // A CIF lists only the asymmetric unit. The space-group operations are
    // captured verbatim and returned in `symmetry_ops`; filling the unit cell
    // (VESTA-style packing) is the `symmetry` pipeline node's job, so the user
    // can see and toggle the expansion instead of it being baked in at parse
    // time.
    let mut symmetry_ops = symmetry_ops(text, &doc);
    if symmetry_ops.is_empty() {
        let data: serde_json::Value = serde_json::from_str(include_str!("space-groups.json")).expect("frozen symmetry table");
        let symbol = ["_space_group_name_H-M_alt", "_symmetry_space_group_name_H-M"]
            .iter().find_map(|key| doc.value(key).and_then(|v|v.get())).map(|s|s.replace([' ', '_'], "").to_ascii_lowercase());
        let number = ["_space_group_IT_number", "_symmetry_Int_Tables_number"]
            .iter().find_map(|key|doc.value(key).and_then(|v|v.as_u32()));
        let ops = symbol.as_ref().and_then(|s|data["symbols"][s].as_array())
            .or_else(||number.and_then(|n|data["numbers"][n.to_string()].as_array()));
        if let Some(ops)=ops {symmetry_ops=ops.iter().map(|v|v.as_str().unwrap().to_owned()).collect();}
        else if symbol.is_some() || number.is_some() {
            return Err(format!("CIF space group {symbol:?}/{number:?} is unknown; include explicit _space_group_symop_operation_xyz operations"));
        } else {symmetry_ops.push("x,y,z".into());}
    }

    Ok(ParsedStructure {
        n_atoms,
        positions,
        elements,
        bonds,
        n_file_bonds: 0,
        box_matrix,
        atom_labels: labels,
        symmetry_ops,
        warnings,
        ..Default::default()
    })
}

