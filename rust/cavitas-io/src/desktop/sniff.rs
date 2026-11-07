//! A file whose name says nothing is read by what it starts with (spec/desktop/app.md, "Any file can be offered").
//!
//! Each test looks at the first lines only and asks for the shape a reader needs, so a guess that passes here is
//! still checked in full by that reader, and a refusal from it names the format it was read as.
use super::indexed::Kind;

/// The format the first lines of `data` have, or `None` when none of them fits.
pub(super) fn sniff(data: &[u8]) -> Option<Kind> {
    let head = std::str::from_utf8(&data[..data.len().min(64 * 1024)]).ok().or_else(|| {
        // A head cut inside a multi-byte character is still text up to that character.
        let cut = &data[..data.len().min(64 * 1024)];
        std::str::from_utf8(&cut[..std::str::from_utf8(cut).err()?.valid_up_to()]).ok()
    })?;
    let lines: Vec<&str> = head.lines().collect();
    let significant: Vec<&str> =
        lines.iter().map(|line| line.trim()).filter(|line| !line.is_empty() && !line.starts_with('#')).collect();
    let first = *significant.first()?;
    if first.starts_with("ITEM: TIMESTEP") {
        return Some(Kind::Dump);
    }
    if significant.iter().take(50).any(|line| line.starts_with("data_")) {
        return Some(Kind::Cif);
    }
    if significant.iter().take(200).any(|line| ["ATOM  ", "HETATM", "CRYST1"].iter().any(|tag| line.starts_with(tag)))
        && ["HEADER", "REMARK", "CRYST1", "ATOM", "HETATM", "MODEL", "TITLE", "COMPND"]
            .iter()
            .any(|tag| first.starts_with(tag))
    {
        return Some(Kind::Pdb);
    }
    if is_xyz(&lines) {
        return Some(Kind::Xyz);
    }
    if is_poscar(&lines) {
        return Some(Kind::Vasp);
    }
    if significant.iter().take(30).any(|line| {
        let words: Vec<&str> = line.split_whitespace().collect();
        words.len() == 2 && words[1] == "atoms" && words[0].parse::<u64>().is_ok()
    }) {
        return Some(Kind::Data);
    }
    None
}

/// The formats a sniff can find, for a refusal to list.
pub(super) const SNIFFED: &str = "CIF, POSCAR/XDATCAR, XYZ, PDB, LAMMPS data or dump";

/// A count, a comment, then that many rows of a symbol and three numbers (at least the first few).
fn is_xyz(lines: &[&str]) -> bool {
    let mut rows = lines.iter().skip_while(|line| line.trim().is_empty());
    let Some(count) = rows.next().and_then(|line| line.trim().parse::<usize>().ok()) else { return false };
    if count == 0 || rows.next().is_none() {
        return false;
    }
    let atoms: Vec<&&str> = rows.take(count.min(8)).collect();
    atoms.len() == count.min(8)
        && atoms.iter().all(|row| {
            let words: Vec<&str> = row.split_whitespace().collect();
            words.len() >= 4
                && words[0].chars().next().is_some_and(|c| c.is_ascii_alphabetic())
                && words[1..4].iter().all(|word| word.parse::<f64>().is_ok())
        })
}

/// A comment, a scale (one or three numbers), then three lattice rows of three numbers each.
fn is_poscar(lines: &[&str]) -> bool {
    let numbers = |line: &str| line.split_whitespace().map(str::parse::<f64>).collect::<Result<Vec<_>, _>>().ok();
    lines.len() >= 6
        && numbers(lines[1]).is_some_and(|scale| scale.len() == 1 || scale.len() == 3)
        && lines[2..5].iter().all(|row| numbers(row).is_some_and(|values| values.len() == 3))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind(text: &str) -> Option<Kind> {
        sniff(text.as_bytes())
    }

    #[test]
    fn each_format_is_known_by_its_first_lines() {
        assert!(matches!(kind("3\nwater\nO 0 0 0\nH 0.76 0.59 0\nH -0.76 0.59 0\n"), Some(Kind::Xyz)));
        assert!(matches!(
            kind("2\nLattice=\"5 0 0 0 5 0 0 0 5\" Properties=species:S:1:pos:R:3\nAl 0 0 0\nAl 2.5 2.5 2.5\n"),
            Some(Kind::Xyz)
        ));
        assert!(matches!(
            kind("Al\n1.0\n4.05 0 0\n0 4.05 0\n0 0 4.05\nAl\n1\nDirect\n0 0 0\n"),
            Some(Kind::Vasp)
        ));
        assert!(matches!(kind("# made by hand\ndata_alf\n_cell_length_a 10\n"), Some(Kind::Cif)));
        assert!(matches!(
            kind("CRYST1   10.000   10.000   10.000  90.00  90.00  90.00 P 1\nATOM      1  O   HOH A   1       0.000   0.000   0.000\n"),
            Some(Kind::Pdb)
        ));
        assert!(matches!(kind("ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\n"), Some(Kind::Dump)));
        assert!(matches!(kind("LAMMPS data\n\n2 atoms\n1 atom types\n"), Some(Kind::Data)));
    }

    #[test]
    fn prose_and_binary_are_nothing() {
        assert!(kind("These are my notes about the run.\nNothing here is a structure.\n").is_none());
        assert!(sniff(&[0, 159, 146, 150, 255, 0, 1]).is_none());
        assert!(kind("3\ncomment\nnot a row\n").is_none());
    }
}
