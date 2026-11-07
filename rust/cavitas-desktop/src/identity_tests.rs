//! Cases in which reordering or persistence could silently change the atom a user sees.
use cavitas_core::FrameSource;
use cavitas_io::{desktop::Input, source::owned};
use serde_json::Value;
use std::{fs, path::PathBuf};
fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../desktop/fixtures")
}
#[test]
fn ids_restore_file_order_and_refuse_changed_atoms() {
    let comment = "Lattice=\"10 0 0 0 10 0 0 0 10\" Properties=species:S:1:pos:R:3:id:I:1";
    let run = format!("2\n{comment}\nC 1 2 3 21\nO 4 5 6 7\n2\n{comment}\nO 4 5 7 7\nC 1 2 4 21\n");
    let input = Input::from_bytes(owned(run.clone().into_bytes()), "ids.extxyz").unwrap();
    let (actual, ids) = input.frame(1).unwrap();
    assert_eq!(ids, vec![21, 7]);
    assert_eq!(actual.sites.cartesian, vec![1., 2., 4., 4., 5., 7.]);
    let invalid = Input::from_bytes(owned(run.replace("C 1 2 4 21", "N 1 2 4 21").into_bytes()), "ids.extxyz").unwrap();
    assert!(invalid.frame(1).unwrap_err().to_string().contains("21 from C to N"));
    let duplicate =
        Input::from_bytes(owned(format!("2\n{comment}\nC 1 2 3 7\nO 4 5 6 7\n").into_bytes()), "ids.extxyz")
            .err()
            .unwrap();
    assert!(duplicate.to_string().contains("duplicate atom IDs"));
}
#[test]
fn changing_cells_use_frame_documents_and_keep_their_lattice() {
    let temp = std::env::temp_dir().join(format!("cavitas-cells-{}", std::process::id()));
    let session = crate::session::Session::open(&fixtures().join("variable.extxyz"), &temp).unwrap();
    assert!(session.variable_cell);
    assert!(session.stream.is_none());
    let last = session.frame_document(3, 1).unwrap();
    assert_eq!(last["lattice"]["matrix"][0][0], 8.03);
    assert!(session.frame_document(session.input.frames(), 1).is_err());
    let _ = fs::remove_dir_all(temp);
}
#[test]
fn kernel_cache_records_and_old_compressed_bytes_are_reused() {
    let cases: Value = serde_json::from_slice(&fs::read(fixtures().join("cache.expected.json")).unwrap()).unwrap();
    let temp = std::env::temp_dir().join(format!("cavitas-cache-parity-{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp);
    for case in cases.as_array().unwrap() {
        let mut record = case["record"].clone();
        record["sources"][0]["name"] = serde_json::json!("previous-name.extxyz");
        let folder = temp.join(record["run"].as_str().unwrap());
        fs::create_dir_all(folder.join("chunk/0")).unwrap();
        fs::write(folder.join("run.json"), serde_json::to_vec(&record).unwrap()).unwrap();
        let mut bytes = fs::read(fixtures().join("cache-bytes").join(case["file"].as_str().unwrap())).unwrap();
        bytes[4] = 123;
        fs::write(folder.join("chunk/0/0"), &bytes).unwrap();
        let session = crate::session::Session::open(&fixtures().join(case["file"].as_str().unwrap()), &temp).unwrap();
        session.wait_identity();
        if case["file"] == "host-stream.extxyz" {
            // BLAS-dependent subnormal reference differences must not bypass the exact digest: the scene opens, and
            // its cache is refused with the remedy, never reused or overwritten.
            let state = session.identity_state();
            let error = state["cacheRefused"].as_str().expect("incompatible f64 reference must refuse cache reuse");
            assert!(error.contains("layout") && error.contains("fresh cache"), "{error}");
            assert_eq!(fs::read(folder.join("chunk/0/0")).unwrap(), bytes);
            assert_eq!(serde_json::from_slice::<Value>(&fs::read(folder.join("run.json")).unwrap()).unwrap(), record);
            continue;
        }
        assert_eq!(
            session.resource("chunk/0/0").unwrap(),
            bytes,
            "the cache is opaque, including an older gzip timestamp"
        );
    }
    fs::remove_dir_all(temp).unwrap();
}
#[test]
fn a_forgotten_path_leaves_the_recent_list_only() {
    let temp = std::env::temp_dir().join(format!("cavitas-forget-{}", std::process::id()));
    fs::create_dir_all(&temp).unwrap();
    let list = temp.join("recent.json");
    for name in ["a.cif", "b.xyz", "c.vasp"] {
        crate::files::remember(&temp.join(name), &list).unwrap();
    }
    let gone = temp.join("b.xyz").to_string_lossy().to_string();
    let left = crate::files::forget(&gone, &list).unwrap();
    assert_eq!(left.len(), 2);
    assert!(!left.contains(&gone));
    assert_eq!(crate::files::recent(&list), left);
    fs::remove_dir_all(temp).unwrap();
}
#[test]
fn atomic_replacement_leaves_a_complete_file() {
    let temp = std::env::temp_dir().join(format!("cavitas-atomic-{}", std::process::id()));
    fs::create_dir_all(&temp).unwrap();
    let path = temp.join("recent.json");
    std::thread::scope(|scope| {
        for i in 0..8 {
            let path = &path;
            scope.spawn(move || {
                cavitas_store::disk::atomic(path, &vec![i; 65536]).unwrap();
            });
        }
    });
    let bytes = fs::read(&path).unwrap();
    assert_eq!(bytes.len(), 65536);
    assert!(bytes.iter().all(|v| *v == bytes[0]));
    fs::remove_dir_all(temp).unwrap();
}
