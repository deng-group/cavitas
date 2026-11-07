use cavitas_io::desktop::Input;
use serde_json::Value;
use std::{path::PathBuf, sync::Arc};
fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../desktop/fixtures")
}
#[test]
fn stream_resources_equal_the_kernel_encoder() {
    let input = Arc::new(Input::open(&fixtures().join("stream.extxyz")).unwrap());
    let reference = input.first.sites.cartesian.clone();
    let stream = cavitas_store::stream::Stream::new(input, reference, vec![vec![0, 1]]);
    let expected: Value =
        serde_json::from_slice(&std::fs::read(fixtures().join("stream-layout.expected.json")).unwrap()).unwrap();
    let actual = stream.layout.document(137, "");
    for key in
        ["tileOf", "groupSites", "groupStarts", "groupOfTile", "chunk", "block", "levels", "tiles", "matchTolerance"]
    {
        assert_eq!(actual[key], expected[key], "{key}");
    }
    for (kind, a, b) in [
        ("chunk", 0, 0),
        ("chunk", 1, 0),
        ("chunk", 2, 0),
        ("frame", 130, 0),
        ("shifts", 2, 0),
        ("gaps", 2, 0),
        ("whole-cvw2", 130, 0),
        ("boxes-cvb1", 2, 0),
    ] {
        let expected = std::fs::read(fixtures().join(format!("stream-bytes/{kind}/{a}/{b}"))).unwrap();
        let actual = stream.piece(kind, a, b).unwrap();
        assert_eq!(actual, expected, "{kind}/{a}/{b}");
    }
}
#[test]
fn protocol_is_confined_to_an_open_session() {
    let temp = std::env::temp_dir().join(format!("cavitas-protocol-{}", std::process::id()));
    let session = crate::session::Session::open(&fixtures().join("triclinic.vasp"), &temp).unwrap();
    let id = session.id.clone();
    let sessions = crate::protocol::Sessions::default();
    sessions.opened.lock().unwrap().insert(id.clone(), Arc::new(session));
    let uri = format!("cavitas://localhost/{id}/document.json");
    let response = sessions.handle(&uri);
    assert_eq!(response.status, 200);
    let doc: Value = serde_json::from_slice(&response.bytes).unwrap();
    assert_eq!(doc["scene"]["version"], 10);
    for path in ["../Cargo.toml", "%2e%2e/Cargo.toml", "document.json?path=/etc/passwd", "chunk/99999999999999999/0"] {
        assert_eq!(sessions.handle(&format!("cavitas://localhost/{id}/{path}")).status, 404);
    }
    assert_eq!(sessions.handle(&format!("https://example.org/{id}/document.json")).status, 404);
    sessions.opened.lock().unwrap().clear();
    assert_eq!(sessions.handle(&uri).status, 404);
    let _ = std::fs::remove_dir_all(temp);
}
#[test]
fn static_folder_has_correct_manifest_and_exact_resources() {
    let temp = std::env::temp_dir().join(format!("cavitas-export-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(&temp).unwrap();
    let session = crate::session::Session::open(&fixtures().join("triclinic.vasp"), &temp.join("cache")).unwrap();
    let dest = temp.join("export");
    let player = b"<!doctype html>player";
    crate::export::folder(&session, &dest, player).unwrap();
    let manifest: Value = serde_json::from_slice(&std::fs::read(dest.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["format"], "cavitas-static/1");
    assert_eq!(manifest["playerSha256"], cavitas_io::identity::file_digest(player));
    for (path, meta) in manifest["resources"].as_object().unwrap() {
        let bytes = std::fs::read(dest.join(path)).unwrap();
        assert_eq!(meta["bytes"], bytes.len());
        assert_eq!(meta["sha256"], cavitas_io::identity::file_digest(&bytes));
        assert_eq!(bytes, session.resource(path).unwrap());
    }
    assert!(crate::export::folder(&session, &dest, player)
        .unwrap_err()
        .to_string()
        .contains("choose a new export folder"));
    std::fs::remove_dir_all(temp).unwrap();
}
#[test]
fn a_file_whose_name_names_no_format_is_read_by_its_content() {
    let temp = std::env::temp_dir().join(format!("cavitas-sniff-{}", std::process::id()));
    std::fs::create_dir_all(&temp).unwrap();
    for (fixture, renamed, sites) in [("molecule.xyz", "notes.txt", 9), ("alf-3x3x3.vasp", "ALF-structure", 0)] {
        let path = temp.join(renamed);
        std::fs::copy(fixtures().join(fixture), &path).unwrap();
        let named = Input::open(&fixtures().join(fixture)).unwrap();
        let sniffed = Input::open(&path).unwrap();
        assert_eq!(sniffed.first.sites.cartesian, named.first.sites.cartesian, "{renamed}");
        if sites > 0 {
            assert_eq!(sniffed.first.sites.cartesian.len(), sites, "{renamed}: three atoms, three coordinates each");
        }
    }
    let prose = temp.join("readme.txt");
    std::fs::write(&prose, "These are notes, not a structure.\n").unwrap();
    let refused = Input::open(&prose).err().expect("prose is refused").to_string();
    assert!(refused.contains("names no format") && refused.contains("XYZ"), "{refused}");
    std::fs::remove_dir_all(&temp).ok();
}
/// A supercell of `structure`, `copies` times along each lattice vector, so a fixture reaches the packed size.
fn supercell(structure: &cavitas_io::Structure, copies: [usize; 3]) -> cavitas_io::Structure {
    let mut big = structure.clone();
    let lattice = structure.cell.lattice;
    big.sites.cartesian.clear();
    big.sites.species.clear();
    for a in 0..copies[0] {
        for b in 0..copies[1] {
            for c in 0..copies[2] {
                let shift: [f64; 3] = [0, 1, 2].map(|d| a as f64 * lattice[0][d] + b as f64 * lattice[1][d] + c as f64 * lattice[2][d]);
                for (row, &species) in structure.sites.cartesian.chunks_exact(3).zip(&structure.sites.species) {
                    big.sites.cartesian.extend([0, 1, 2].map(|d| row[d] + shift[d]));
                    big.sites.species.push(species);
                }
            }
        }
    }
    big.cell.lattice = [0, 1, 2].map(|v| lattice[v].map(|x| x * copies[v] as f64));
    big.bonds = None;
    big
}
#[test]
fn a_scene_built_as_columns_packs_to_the_bytes_its_records_pack_to() {
    let input = Input::open(&fixtures().join("alf-3x3x3.vasp")).unwrap();
    let big = supercell(&input.first, [2, 2, 1]);
    assert!(big.sites.species.len() >= cavitas_scene::pack::PACK_FROM_SITES, "the fixture must reach the packed size");
    let (from_records, record_pages) = cavitas_scene::pack::display(cavitas_scene::build(&big, "").unwrap().document, "t").unwrap();
    let mut built = cavitas_scene::build_columns(&big, "").unwrap();
    assert!(built.document.get("sites").is_none(), "a typed build carries no site records");
    assert_eq!(built.document["polyhedraBuilt"], false, "a typed build leaves its polyhedra for later");
    // Built later, the polyhedra are the records an eager build writes.
    let fields = built.document.as_object_mut().unwrap();
    fields.insert("polyhedra".into(), serde_json::Value::Array(cavitas_scene::polyhedra_records(built.polyhedra.as_ref().unwrap())));
    fields.remove("polyhedraBuilt");
    let (from_columns, column_pages) = cavitas_scene::pack::display_columns(built.document, built.columns.unwrap(), "t").unwrap();
    assert_eq!(from_columns, from_records);
    assert_eq!(column_pages.resources, record_pages.resources);
    assert_eq!((column_pages.pieces, column_pages.bytes), (record_pages.pieces, record_pages.bytes));
}
#[test]
fn deferred_polyhedra_come_as_the_packed_block_on_pages_after_the_scenes() {
    let temp = std::env::temp_dir().join(format!("cavitas-lazy-{}", std::process::id()));
    std::fs::create_dir_all(&temp).unwrap();
    let input = Input::open(&fixtures().join("alf-3x3x3.vasp")).unwrap();
    let big = supercell(&input.first, [2, 2, 1]);
    let path = temp.join("big.xyz");
    let mut text = format!("{}\nLattice=\"{}\" Properties=species:S:1:pos:R:3\n", big.sites.species.len(),
        big.cell.lattice.iter().flatten().map(|v| format!("{v:.10}")).collect::<Vec<_>>().join(" "));
    for (row, &s) in big.sites.cartesian.chunks_exact(3).zip(&big.sites.species) {
        text += &format!("{} {:.10} {:.10} {:.10}\n", big.sites.symbols[s as usize], row[0], row[1], row[2]);
    }
    std::fs::write(&path, text).unwrap();
    let session = crate::session::Session::open(&path, &temp.join("cache")).unwrap();
    assert_eq!(session.document["polyhedraBuilt"], false);
    let reply: Value = serde_json::from_slice(&session.resource("polyhedra.json").unwrap()).unwrap();
    let block = &reply["polyhedra"];
    assert_eq!(block["columns"], 1);
    let count = block["count"].as_u64().unwrap() as usize;
    let records = session.complete_document().unwrap()["polyhedra"].as_array().unwrap().len();
    assert_eq!(count, records, "the block holds every polyhedron the records do");
    let first = reply["pieces"]["pages"].as_u64().map(|_| session.pages.pieces).unwrap_or(0);
    let vertices_piece = block["vertices"]["piece"].as_u64();
    if let Some(piece) = vertices_piece {
        assert!(piece as usize >= first, "late pages are numbered after the scene's own");
        assert!(session.resource(&format!("scene/{piece}/0")).is_ok(), "a late page is served");
    }
    std::fs::remove_dir_all(&temp).ok();
}
