use cavitas_core::FrameSource;
use cavitas_io::desktop::Input;
use serde_json::Value;
use std::path::PathBuf;
fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../desktop/fixtures")
}
fn load(name: &str) -> Value {
    serde_json::from_slice(&std::fs::read(fixtures().join(name)).unwrap()).unwrap()
}
fn close(a: f64, b: f64, t: f64, what: &str) {
    assert!((a - b).abs() <= t, "{what}: {a} vs {b}");
}
#[test]
fn indexed_readers_match_stored_python_expectations() {
    let cases = load("readers.expected.json");
    for case in cases.as_array().unwrap() {
        let name = case["path"].as_str().unwrap();
        let input = if let Some(topology) = case["topology"].as_str() {
            Input::with_topology(&fixtures().join(name), &fixtures().join(topology)).unwrap()
        } else {
            Input::open(&fixtures().join(name)).unwrap()
        };
        let frames = case["frames"].as_array().unwrap();
        assert_eq!(input.frames(), frames.len(), "{name}");
        for (at, expected) in frames.iter().enumerate().rev() {
            let (actual, ids) = input.frame(at).unwrap();
            assert_eq!(
                ids,
                expected["ids"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap()).collect::<Vec<_>>(),
                "{name} IDs"
            );
            let positions = expected["positions"].as_array().unwrap();
            assert_eq!(actual.sites.len(), positions.len(), "{name} site count");
            for i in 0..actual.sites.len() {
                assert_eq!(
                    actual.sites.symbols[actual.sites.species[i] as usize],
                    expected["species"][i].as_str().unwrap(),
                    "{name} species {i}"
                );
                for d in 0..3 {
                    close(
                        actual.sites.cartesian[3 * i + d],
                        positions[i][d].as_f64().unwrap(),
                        1e-6,
                        &format!("{name} frame {at} site {i} axis {d}"),
                    );
                }
            }
            if !expected["cell"].is_null() {
                for r in 0..3 {
                    for c in 0..3 {
                        close(
                            actual.cell.lattice[r][c],
                            expected["cell"][r][c].as_f64().unwrap(),
                            1e-6,
                            &format!("{name} cell {r},{c}"),
                        );
                    }
                }
            }
        }
    }
}
#[test]
fn scenes_match_python_bonds_declined_and_positions() {
    for name in ["alf-3x3x3", "triclinic", "disordered"] {
        let input = Input::open(&fixtures().join(format!("{name}.vasp"))).unwrap();
        let actual = cavitas_scene::build(&input.first, "").unwrap().document;
        let expected = load(&format!("{name}.expected.json"));
        for field in ["sites", "bonds", "crossBonds", "declined", "polyhedra"] {
            assert_eq!(
                actual[field].as_array().unwrap().len(),
                expected[field].as_array().unwrap().len(),
                "{name} {field} count"
            );
        }
        for (i, site) in actual["sites"].as_array().unwrap().iter().enumerate() {
            assert_eq!(site["symbol"], expected["sites"][i]["symbol"], "{name} site {i}");
            for d in 0..3 {
                close(
                    site["cartesian"][d].as_f64().unwrap(),
                    expected["sites"][i]["cartesian"][d].as_f64().unwrap(),
                    1e-6,
                    "scene position",
                );
            }
        }
        for field in ["bonds", "crossBonds", "declined"] {
            for (i, row) in actual[field].as_array().unwrap().iter().enumerate() {
                let e = &expected[field][i];
                for key in ["start", "end", "image", "order"] {
                    assert_eq!(row[key], e[key], "{name} {field} row {i} {key}");
                }
                for key in ["length", "strain", "cutoff"] {
                    if let Some(value) = row[key].as_f64() {
                        close(value, e[key].as_f64().unwrap(), 1e-12, &format!("{name} {field} {i} {key}"));
                    }
                }
            }
        }
    }
}
