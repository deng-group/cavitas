//! An extended XYZ comment line, read as `cavitas/studio/readers.py` reads it.
//!
//! `Lattice=` and `Properties=` handling started from megane's `parse_lattice` and
//! `parse_properties` (crates/megane-core/src/xyz.rs, MIT, see rust/THIRD-PARTY.md), widened to
//! f64 and to Python's reading: a `key=value` pair is what the pattern `(\w+)=(?:"([^"]*)"|(\S+))`
//! finds, and a column is located through every `name:kind:width` triple, not a fixed layout.

use cavitas_core::Result;

use crate::text::{number, refused};

pub const ENERGY_KEYS: [&str; 4] = ["energy", "REF_energy", "MACE_energy", "free_energy"];
pub const FORCE_KEYS: [&str; 3] = ["forces", "REF_forces", "MACE_forces"];
pub const STRESS_KEYS: [&str; 3] = ["stress", "REF_stress", "MACE_stress"];
pub const VIRIAL_KEYS: [&str; 3] = ["virial", "REF_virial", "MACE_virial"];

fn is_word(character: char) -> bool {
    character.is_alphanumeric() || character == '_'
}

/// Python's `str.isspace`.
fn is_python_space(character: char) -> bool {
    character.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&character)
}

/// Every `key=value` pair in order; a later key stands over an earlier one, as in a dict.
pub fn comment_fields(comment: &str) -> Vec<(&str, &str)> {
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(offset) = comment[from..].find('=') {
        let equals = from + offset;
        let key_start = comment[from..equals]
            .char_indices()
            .rev()
            .take_while(|&(_, character)| is_word(character))
            .last()
            .map_or(equals, |(at, _)| from + at);
        let rest = &comment[equals + 1..];
        let value = if key_start == equals {
            None
        } else if let Some(inner) = rest.strip_prefix('"').and_then(|quoted| quoted.find('"').map(|end| &quoted[..end])) {
            Some((inner, equals + 1 + inner.len() + 2))
        } else {
            let length = rest.find(is_python_space).unwrap_or(rest.len());
            (length > 0).then(|| (&rest[..length], equals + 1 + length))
        };
        match value {
            Some((value, end)) => {
                found.push((&comment[key_start..equals], value));
                from = end;
            }
            None => from = equals + 1,
        }
    }
    found
}

/// The value of the first of `keys` the comment holds, its last occurrence standing.
pub fn first_field<'a>(fields: &[(&'a str, &'a str)], keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| fields.iter().rev().find(|(name, _)| name == key).map(|&(_, value)| value))
}

/// A value as Python's `float()` reads a string: surrounding whitespace allowed.
pub fn scalar(text: &str) -> Option<f64> {
    number(text.trim_matches(is_python_space).as_bytes())
}

/// What the comment says was computed on the frame's cell: a stress (eV/A^3) or a virial (eV).
#[derive(Clone, Debug, PartialEq)]
pub enum Tensor {
    Stress(Vec<f64>),
    Virial(Vec<f64>),
}

/// The stress, else the virial; a stress that is not all numbers is none at all.
pub fn tensor(fields: &[(&str, &str)]) -> Option<Tensor> {
    let read = |text: &str| text.split(is_python_space).filter(|part| !part.is_empty()).map(scalar).collect::<Option<Vec<f64>>>();
    if let Some(text) = first_field(fields, &STRESS_KEYS) {
        return read(text).map(Tensor::Stress);
    }
    first_field(fields, &VIRIAL_KEYS).and_then(read).map(Tensor::Virial)
}

/// The value of the first `Properties=` in the line, matched in any case.
fn properties_value(comment: &str) -> Option<&str> {
    let lowered = comment.to_ascii_lowercase();
    let mut from = 0;
    while let Some(offset) = lowered[from..].find("properties=") {
        let start = from + offset + "properties=".len();
        let rest = &comment[start..];
        let length = rest.find(is_python_space).unwrap_or(rest.len());
        if length > 0 {
            return Some(&rest[..length]);
        }
        from = start;
    }
    None
}

/// The first column of the three-wide property named first among `names`, any case.
pub fn column(comment: &str, names: &[&str]) -> Result<Option<usize>> {
    let Some(value) = properties_value(comment) else { return Ok(None) };
    let parts: Vec<&str> = value.split(':').collect();
    let mut found: Vec<(String, usize)> = Vec::new();
    let mut column = 0usize;
    let mut at = 0;
    while at + 2 < parts.len() {
        let width: usize = parts[at + 2].trim_matches(is_python_space).parse().map_err(|_| {
            refused(format!("Properties={value} gives {:?} as a column count, which is not a number", parts[at + 2]))
        })?;
        let name = parts[at].to_lowercase();
        if width == 3 && !found.iter().any(|(known, _)| *known == name) {
            found.push((name, column));
        }
        column += width;
        at += 3;
    }
    Ok(names.iter().find_map(|name| found.iter().find(|(known, _)| *known == name.to_lowercase()).map(|&(_, at)| at)))
}

/// Which column of an atom line holds its element, from `Properties=`; the first without one.
pub fn species_column(comment: &str) -> usize {
    let Some(value) = properties_value(comment) else { return 0 };
    let parts: Vec<&str> = value.split(':').collect();
    let mut column = 0usize;
    for triple in parts.chunks(3).filter(|triple| triple.len() == 3) {
        if triple[0].eq_ignore_ascii_case("species") {
            return column;
        }
        column += triple[2].parse::<usize>().unwrap_or(0);
    }
    0
}

/// `Lattice="ax ay az bx by bz cx cy cz"`: the rows a, b and c.
pub fn lattice(fields: &[(&str, &str)]) -> Result<Option<[[f64; 3]; 3]>> {
    let Some(text) = first_field(fields, &["Lattice"]) else { return Ok(None) };
    let values: Vec<f64> = text
        .split(|character: char| is_python_space(character) || character == ',')
        .filter(|part| !part.is_empty())
        .map(scalar)
        .collect::<Option<_>>()
        .unwrap_or_default();
    if values.len() != 9 {
        return Err(refused(format!("Lattice=\"{text}\" is not nine numbers: the rows a, b and c of the cell")));
    }
    Ok(Some([[values[0], values[1], values[2]], [values[3], values[4], values[5]], [values[6], values[7], values[8]]]))
}

/// `pbc="T T F"`, every direction periodic when the line names a lattice and no `pbc`.
pub fn periodic(fields: &[(&str, &str)]) -> [bool; 3] {
    let Some(text) = first_field(fields, &["pbc"]) else { return [true; 3] };
    let flags: Vec<bool> = text
        .split(|character: char| is_python_space(character) || character == ',')
        .filter(|part| !part.is_empty())
        .map(|part| matches!(part, "T" | "t" | "True" | "true" | "TRUE" | "1"))
        .collect();
    match flags.as_slice() {
        [a, b, c] => [*a, *b, *c],
        [all] => [*all; 3],
        _ => [true; 3],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fields_are_found_as_the_python_pattern_finds_them() {
        let line = "Lattice=\"1 0 0 0 1 0 0 0 1\" Properties=species:S:1:pos:R:3 energy=-1.5 a-b=2 x= y=\"open c=3 q=a=b\n";
        let fields = comment_fields(line);
        assert_eq!(
            fields,
            vec![
                ("Lattice", "1 0 0 0 1 0 0 0 1"),
                ("Properties", "species:S:1:pos:R:3"),
                ("energy", "-1.5"),
                ("b", "2"),
                ("y", "\"open"),
                ("c", "3"),
                ("q", "a=b"),
            ]
        );
        assert_eq!(first_field(&fields, &ENERGY_KEYS), Some("-1.5"));
        assert_eq!(lattice(&fields).unwrap().unwrap()[1], [0.0, 1.0, 0.0]);
    }

    #[test]
    fn columns_count_every_triple() {
        let line = "Properties=species:S:1:pos:R:3:REF_forces:R:3:charge:R:1:forces:R:3";
        assert_eq!(column(line, &["pos"]).unwrap(), Some(1));
        assert_eq!(column(line, &FORCE_KEYS).unwrap(), Some(8));
        assert_eq!(column(line, &["velocities"]).unwrap(), None);
        assert_eq!(species_column(line), 0);
    }

    #[test]
    fn a_bad_stress_is_no_tensor() {
        assert_eq!(tensor(&comment_fields("stress=\"1 x 3\" virial=\"1 2 3 4 5 6\"")), None);
        assert_eq!(tensor(&comment_fields("virial=\"1 2 3 4 5 6\"")), Some(Tensor::Virial(vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0])));
    }
}
