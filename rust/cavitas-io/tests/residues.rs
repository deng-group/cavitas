//! Chains and residues of the stored entries (`tests/data/bio`), against the answers the Python reader is held to as well.
use cavitas_core::{FrameSource, Residues};
use cavitas_io::{desktop::Input, source::owned};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::PathBuf};

fn folder() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/data/bio")
}
fn open(name: &str, text: &str) -> Input {
    Input::from_bytes(owned(text.as_bytes().to_vec()), name).unwrap()
}
fn digest(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}
/// Every column as text, a line a site and a line a helix or strand (`tests/data/bio/generate.py`).
fn lines(residues: &Residues) -> String {
    let insertion: HashMap<_, _> = residues.insertion.iter().cloned().collect();
    let alternate: HashMap<_, _> = residues.alternate.iter().cloned().collect();
    let none = String::new();
    let mut out = String::new();
    for (site, &residue) in residues.of.iter().enumerate() {
        let r = residue as usize;
        out += &format!(
            "{}|{}|{}|{}|{}|{residue}|{}|{}|{:.2}\n",
            residues.chains[residues.chain[r] as usize],
            residues.number[r],
            insertion.get(&residue).unwrap_or(&none),
            residues.names[residues.name[r] as usize],
            if residues.hetero[r] { "HETATM" } else { "ATOM" },
            residues.atoms[residues.atom[site] as usize],
            alternate.get(&(site as u32)).unwrap_or(&none),
            residues.b.get(site).copied().unwrap_or(0.0),
        );
    }
    for (kind, ranges) in [("H", &residues.helices), ("E", &residues.strands)] {
        for [first, last] in ranges {
            out += &format!("{kind}|{first}|{last}\n");
        }
    }
    out
}

#[test]
fn every_stored_entry_is_read_as_python_reads_it() {
    let expected: serde_json::Value = serde_json::from_slice(&std::fs::read(folder().join("expected.json")).unwrap()).unwrap();
    for (name, entry) in expected.as_object().unwrap() {
        let input = open(name, &std::fs::read_to_string(folder().join(name)).unwrap());
        let sites = &input.first.sites;
        let residues = sites.residues.as_ref().unwrap_or_else(|| panic!("{name} has no residues"));
        let symbols: Vec<_> = sites.species.iter().map(|&s| sites.symbols[s as usize].as_str()).collect();
        assert_eq!((sites.len(), input.frames(), residues.number.len()), (entry["sites"].as_u64().unwrap() as usize, entry["models"].as_u64().unwrap() as usize, entry["residues"].as_u64().unwrap() as usize), "{name}");
        assert_eq!(digest(&symbols.join(" ")), entry["symbols"], "{name}: elements");
        assert_eq!(digest(&lines(residues)), entry["columns"], "{name}: columns");
        assert_eq!(input.first.cell.periodic[0], entry["periodic"], "{name}: cell");
    }
}

#[test]
fn a_later_model_keeps_the_first_ones_residues() {
    let input = open("1l2y.pdb", &std::fs::read_to_string(folder().join("1l2y.pdb")).unwrap());
    let (second, _) = input.frame(1).unwrap();
    assert_eq!(second.sites.residues, input.first.sites.residues);
    assert_ne!(second.sites.cartesian, input.first.sites.cartesian);
}

/// `ATOM` rows of `(name, residue, chain, number)`, a line apart.
fn rows(atoms: &[(&str, &str, &str, i32)]) -> String {
    atoms.iter().enumerate().map(|(at, (atom, residue, chain, number))| {
        format!("ATOM  {:5} {atom:^4} {residue:>3} {chain:1}{number:4}    {:8.3}{:8.3}{:8.3}  1.00  0.00      SEGA {:>2}\n", at + 1, at as f64 * 2.0, 0.0, 0.0, &atom[..1])
    }).collect()
}

#[test]
fn a_file_of_neither_has_none() {
    // As a crystal is written out: one residue for everything, or one a calcium.
    let crystal: Vec<_> = (0..4).map(|_| ("CA", "MOL", " ", 1)).chain((0..4).map(|at| ("CA", "CA", "A", at))).collect();
    assert!(open("crystal.pdb", &rows(&crystal)).first.sites.residues.is_none());
    let one = [("N", "GLY", "A", 1), ("CA", "GLY", "A", 1), ("C", "GLY", "A", 1), ("O", "HOH", "A", 2), ("O", "HOH", "A", 3)];
    assert!(open("glycine.pdb", &rows(&one)).first.sites.residues.is_none());
}

#[test]
fn a_blank_chain_takes_its_segment_and_unnumbered_waters_stay_apart() {
    let atoms = [("N", "GLY", " ", 1), ("CA", "GLY", " ", 1), ("C", "GLY", " ", 1), ("N", "ALA", " ", 2), ("CA", "ALA", " ", 2), ("C", "ALA", " ", 2), ("O", "HOH", " ", 0), ("H1", "HOH", " ", 0), ("O", "HOH", " ", 0)];
    let input = open("run.pdb", &rows(&atoms));
    let residues = input.first.sites.residues.as_ref().unwrap();
    assert_eq!(residues.chains, ["SEGA"]);
    assert_eq!(residues.of, [0, 0, 0, 1, 1, 1, 2, 2, 3]);
    assert!(residues.b.is_empty());
}

#[test]
fn an_element_of_two_letters_is_named_as_the_tables_name_it() {
    let columns = "loop_\n_atom_site.id\n_atom_site.type_symbol\n_atom_site.label_atom_id\n_atom_site.label_comp_id\n_atom_site.label_asym_id\n_atom_site.label_seq_id\n_atom_site.Cartn_x\n_atom_site.Cartn_y\n_atom_site.Cartn_z\n";
    for written in ["MG", "Mg"] {
        let input = open("ion.cif", &format!("data_ion\n{columns}1 {written} MG MG A 1 0 0 0\n2 O O HOH B 2 2.1 0 0\n"));
        assert_eq!(input.first.sites.symbols, ["Mg", "O"], "{written}");
    }
}
