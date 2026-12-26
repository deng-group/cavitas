//! A structure's chains and residues as the document carries them; Python writes the same (`cavitas/residues.py`).
use crate::pack::{index_dtype, inline_block};
use cavitas_core::Residues;
use serde_json::{json, Value};

/// How a file with chains opens (`OPENING_STYLE` in `cavitas/residues.py`): no cavity search, no bond greyed for being a single one among double ones, and nothing of the crystal it may have been solved in, whose cell a chain seldom lies in.
pub fn opening_style() -> Value {
    json!({"findCavitiesOnOpen": false, "showPeriodicContext": false, "showDeclinedBonds": false, "stretchedBondThreshold": 0.5, "showUnitCell": false})
}

pub fn document(residues: &Residues) -> Value {
    let Residues { chains, chain, names, name, number, insertion, hetero, atoms, atom, of, alternate, b, helices, strands } = residues;
    let index = |values: &[u32], names: usize| {
        let (width, dtype) = index_dtype(names);
        inline_block(values.iter().flat_map(|value| value.to_le_bytes()[..width].to_vec()).collect(), dtype, &[values.len()], width)
    };
    let mut document = json!({
        "columns": 1, "count": number.len(), "sites": of.len(),
        "chains": chains, "chainOf": index(chain, chains.len()),
        "names": names, "nameOf": index(name, names.len()),
        "number": inline_block(number.iter().flat_map(|number| number.to_le_bytes()).collect(), "i32", &[number.len()], 4),
        "hetero": inline_block(hetero.iter().map(|&hetero| hetero.into()).collect(), "u8", &[hetero.len()], 1),
        "atoms": atoms, "atomOf": index(atom, atoms.len()),
        "residueOf": index(of, number.len()),
    });
    if !insertion.is_empty() {
        document["insertions"] = json!(insertion);
    }
    if !alternate.is_empty() {
        document["alternates"] = json!(alternate);
    }
    if !b.is_empty() {
        document["b"] = inline_block(b.iter().flat_map(|b| b.to_le_bytes()).collect(), "f32", &[b.len()], 4);
    }
    if !helices.is_empty() {
        document["helices"] = json!(helices);
    }
    if !strands.is_empty() {
        document["strands"] = json!(strands);
    }
    document
}
