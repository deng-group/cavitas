//! Desktop adapters. The legacy Python readers retain their original fixed-cell contracts.
#[allow(dead_code)]
mod atomic;
mod order;
#[allow(dead_code)]
mod cell;
#[allow(dead_code)]
mod cif;
#[allow(dead_code)]
mod cif_lex;
mod pdb;
#[allow(dead_code)]
mod vasp;
mod indexed;
mod sniff;
mod frame_ids;
mod mmcif;
mod residues;
mod symmetry;
pub use indexed::Input;

#[allow(dead_code)]
#[derive(Default)]
struct ParsedStructure {
    n_atoms: usize,
    positions: Vec<f64>,
    elements: Vec<u8>,
    bonds: Vec<(u32, u32)>,
    n_file_bonds: usize,
    box_matrix: Option<[f64; 9]>,
    atom_labels: Option<Vec<String>>,
    symmetry_ops: Vec<String>,
    warnings: Vec<String>,
}

fn structure(parsed: ParsedStructure) -> cavitas_core::Result<crate::Structure> {
    use crate::text::refused;
    if !parsed.warnings.is_empty() {
        return Err(refused(format!("{}; repair the input before opening it", parsed.warnings.join("; "))));
    }
    let keys = parsed.elements.iter().map(|&z| {
        (if z == pdb::DUMMY { Some(&"X") } else { crate::elements::SYMBOLS.get(z as usize) }).filter(|s| !s.is_empty())
            .ok_or_else(|| refused("unknown element in file; supply chemical element symbols"))
            .and_then(|s| crate::structure::symbol_key(s.as_bytes()))
    }).collect::<cavitas_core::Result<Vec<_>>>()?;
    let lattice = match parsed.box_matrix {
        Some(m) => [m[..3].try_into().unwrap(), m[3..6].try_into().unwrap(), m[6..].try_into().unwrap()],
        None => molecular_box(&parsed.positions),
    };
    let periodic = parsed.box_matrix.is_some();
    let mut result = crate::Structure {
        sites: crate::structure::sites_of(&keys, parsed.positions)?,
        cell: cavitas_core::Cell { lattice, origin: [0.0; 3], periodic: [periodic; 3] }, bonds: None,
    };
    if !parsed.symmetry_ops.is_empty() { symmetry::expand(&mut result, &parsed.symmetry_ops)?; }
    Ok(result)
}

pub(super) fn molecular_box(xyz: &[f64]) -> [[f64; 3]; 3] {
    let mut size = [10.0f64; 3];
    for point in xyz.chunks_exact(3) {
        for axis in 0..3 { size[axis] = size[axis].max(2.0 * point[axis].abs() + 10.0); }
    }
    [[size[0], 0.0, 0.0], [0.0, size[1], 0.0], [0.0, 0.0, size[2]]]
}
