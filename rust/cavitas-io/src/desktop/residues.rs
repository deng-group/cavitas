//! A file's rows gathered into residues, for PDB and PDBx/mmCIF alike (`spec/figure/bio.md`).
use cavitas_core::Residues;
use std::collections::HashMap;

/// What one atom row says beside its element and place.
pub(super) struct Row<'a> {
    pub chain: &'a str,
    pub number: i32,
    pub insertion: &'a str,
    pub name: &'a str,
    pub hetero: bool,
    pub atom: &'a str,
    pub alternate: &'a str,
    pub b: f32,
}

/// A helix or strand as a file records it: the chain, number and insertion code of its first and last residue.
pub(super) type Span<'a> = [(&'a str, i32, &'a str); 2];

/// The amino acids and nucleotides a file of trace atoms alone is known by.
const MONOMERS: [&str; 28] = [
    "ALA", "ARG", "ASN", "ASP", "CYS", "GLN", "GLU", "GLY", "HIS", "ILE", "LEU", "LYS", "MET", "PHE", "PRO", "SER", "THR", "TRP", "TYR", "VAL", "A",
    "C", "G", "U", "DA", "DC", "DG", "DT",
];

/// Whether two residues or more are links of a protein or a nucleic acid: they hold its backbone, or, named as one, its trace atom.
fn is_polymer(residues: &Residues) -> bool {
    let bits: Vec<u8> = residues.atoms.iter().map(|atom| match atom.as_str() {
        "N" => 1,
        "CA" => 2,
        "C" => 4,
        "C4'" | "C4*" => 8,
        "P" => 16,
        _ => 0,
    }).collect();
    let mut held = vec![0u8; residues.number.len()];
    for (&residue, &atom) in residues.of.iter().zip(&residues.atom) {
        held[residue as usize] |= bits[atom as usize];
    }
    let named: Vec<bool> = residues.names.iter().map(|name| MONOMERS.contains(&name.as_str())).collect();
    held.iter().zip(&residues.name).filter(|&(&held, &name)| held & 7 == 7 || held & 8 != 0 || named[name as usize] && held & 18 != 0).nth(1).is_some()
}

#[derive(Default)]
struct Names {
    listed: Vec<String>,
    at: HashMap<String, u32>,
}

impl Names {
    fn index(&mut self, name: &str) -> u32 {
        if let Some(&at) = self.at.get(name) {
            return at;
        }
        let at = self.listed.len() as u32;
        self.listed.push(name.into());
        self.at.insert(name.into(), at);
        at
    }
}

/// A residue still being read: what tells its rows from the next one's, and the atoms it has.
struct Open {
    residue: u32,
    name: u32,
    hetero: bool,
    atoms: Vec<(u32, String)>,
}

#[derive(Default)]
pub(super) struct Gatherer {
    out: Residues,
    chains: Names,
    names: Names,
    atoms: Names,
    /// The chain, number and insertion code the last rows were of, and the residues there: two, atom about atom, where a position holds either of two.
    place: Option<(u32, i32, String)>,
    open: Vec<Open>,
}

impl Gatherer {
    pub fn push(&mut self, row: Row) {
        let site = self.out.of.len() as u32;
        let (chain, name, atom) = (self.chains.index(row.chain), self.names.index(row.name), self.atoms.index(row.atom));
        if !self.place.as_ref().is_some_and(|(c, n, i)| (*c, *n, i.as_str()) == (chain, row.number, row.insertion)) {
            self.place = Some((chain, row.number, row.insertion.into()));
            self.open.clear();
        }
        let found = self.open.iter().rposition(|open| (open.name, open.hetero) == (name, row.hetero));
        let again = found.is_some_and(|at| self.open[at].atoms.iter().any(|(a, alternate)| *a == atom && alternate == row.alternate));
        let at = match found {
            Some(at) if !again => at,
            _ => {
                if again {
                    self.open.clear();
                }
                let residue = self.out.number.len() as u32;
                self.out.chain.push(chain);
                self.out.name.push(name);
                self.out.number.push(row.number);
                self.out.hetero.push(row.hetero);
                if !row.insertion.is_empty() {
                    self.out.insertion.push((residue, row.insertion.into()));
                }
                self.open.push(Open { residue, name, hetero: row.hetero, atoms: Vec::new() });
                self.open.len() - 1
            }
        };
        let open = &mut self.open[at];
        open.atoms.push((atom, row.alternate.into()));
        self.out.of.push(open.residue);
        self.out.atom.push(atom);
        self.out.b.push(row.b);
        if !row.alternate.is_empty() {
            self.out.alternate.push((site, row.alternate.into()));
        }
    }

    /// Everything read, with the file's `helices` and `strands`; nothing for a file of neither proteins nor nucleic acids.
    pub fn finish(mut self, helices: &[Span], strands: &[Span]) -> Option<Box<Residues>> {
        self.out.chains = self.chains.listed;
        self.out.names = self.names.listed;
        self.out.atoms = self.atoms.listed;
        if !is_polymer(&self.out) {
            return None;
        }
        if self.out.b.iter().all(|&b| b == 0.0) {
            self.out.b.clear();
        }
        if !(helices.is_empty() && strands.is_empty()) {
            let inserted: HashMap<u32, &str> = self.out.insertion.iter().map(|(residue, code)| (*residue, code.as_str())).collect();
            let mut placed = HashMap::new();
            for residue in 0..self.out.number.len() {
                let key = (self.out.chains[self.out.chain[residue] as usize].as_str(), self.out.number[residue], inserted.get(&(residue as u32)).copied().unwrap_or(""));
                placed.entry(key).or_insert(residue as u32);
            }
            let ranges = |spans: &[Span]| {
                let mut ranges: Vec<[u32; 2]> = Vec::new();
                for [first, last] in spans {
                    let (Some(&first), Some(&last)) = (placed.get(first), placed.get(last)) else { continue };
                    if first <= last && !ranges.contains(&[first, last]) {
                        ranges.push([first, last]);
                    }
                }
                ranges
            };
            let (helices, strands) = (ranges(helices), ranges(strands));
            self.out.helices = helices;
            self.out.strands = strands;
        }
        Some(Box::new(self.out))
    }
}
