//! Element symbols and standard atomic masses, for a LAMMPS data file that names its types by mass.
//!
//! Copied from megane (`SYMBOLS` and `mass_to_atomic_num` in crates/megane-core/src/atomic.rs, MIT,
//! see rust/THIRD-PARTY.md), masses held as f64.

/// Element symbols indexed by atomic number; `SYMBOLS[0]` is empty.
pub const SYMBOLS: [&str; 119] = [
    "", "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne", "Na", "Mg", "Al", "Si", "P",
    "S", "Cl", "Ar", "K", "Ca", "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn", "Ga",
    "Ge", "As", "Se", "Br", "Kr", "Rb", "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag",
    "Cd", "In", "Sn", "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd", "Pm", "Sm", "Eu",
    "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb", "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au",
    "Hg", "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th", "Pa", "U", "Np", "Pu", "Am",
    "Cm", "Bk", "Cf", "Es", "Fm", "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds", "Rg",
    "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
];

/// Standard atomic masses (amu) and atomic numbers.
const MASSES: &[(f64, u8)] = &[
    (1.008, 1), (4.003, 2), (6.941, 3), (9.012, 4), (10.81, 5), (12.011, 6),
    (14.007, 7), (15.999, 8), (18.998, 9), (20.180, 10), (22.990, 11), (24.305, 12),
    (26.982, 13), (28.086, 14), (30.974, 15), (32.065, 16), (35.453, 17), (39.948, 18),
    (39.098, 19), (40.078, 20), (44.956, 21), (47.867, 22), (50.942, 23), (51.996, 24),
    (54.938, 25), (55.845, 26), (58.933, 27), (58.693, 28), (63.546, 29), (65.380, 30),
    (69.723, 31), (72.630, 32), (74.922, 33), (78.971, 34), (79.904, 35), (83.798, 36),
    (85.468, 37), (87.620, 38), (88.906, 39), (91.224, 40), (95.950, 42), (101.07, 44),
    (102.91, 45), (106.42, 46), (107.87, 47), (112.41, 48), (114.82, 49), (118.71, 50),
    (121.76, 51), (127.60, 52), (126.90, 53), (131.29, 54), (132.91, 55), (137.33, 56),
    (138.91, 57), (140.12, 58), (144.24, 60), (150.36, 62), (151.96, 63), (157.25, 64),
    (158.93, 65), (162.50, 66), (164.93, 67), (167.26, 68), (173.05, 70), (174.97, 71),
    (178.49, 72), (180.95, 73), (183.84, 74), (186.21, 75), (190.23, 76), (192.22, 77),
    (195.08, 78), (196.97, 79), (200.59, 80), (204.38, 81), (207.20, 82), (208.98, 83),
    (232.04, 90), (238.03, 92),
];

/// The element whose standard mass is nearest `mass`, within half an atomic mass unit.
pub fn element_of_mass(mass: f64) -> Option<&'static str> {
    MASSES
        .iter()
        .map(|&(standard, number)| ((mass - standard).abs(), number))
        .filter(|&(difference, _)| difference < 0.5)
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map(|(_, number)| SYMBOLS[number as usize])
}

/// `symbol` when it names an element.
pub fn element_named(symbol: &str) -> Option<&'static str> {
    SYMBOLS.iter().skip(1).find(|&&known| known == symbol).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masses_name_their_elements() {
        assert_eq!(element_of_mass(26.9815), Some("Al"));
        assert_eq!(element_of_mass(1.008), Some("H"));
        assert_eq!(element_of_mass(500.0), None);
        assert_eq!(element_named("Zr"), Some("Zr"));
        assert_eq!(element_named("Xx"), None);
    }
}
