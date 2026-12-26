//! The fixtures `tests/test_features.py` reads, read here: the same zips refused in the same words, the same ranges, the
//! same record after each step of a feature's life.
use crate::{
    bundle::{Bundle, MANIFEST},
    store::{Store, RECORD},
    versions::{satisfies, ENGINE_API},
};
use serde_json::{json, Value};
use std::{fs, path::PathBuf, process::Command};

fn cases() -> Value {
    serde_json::from_str(include_str!("../../../tests/data/feature-bundles.json")).unwrap()
}

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Folder {
        let folder = std::env::temp_dir().join(format!("cavitas-features-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        Folder(folder)
    }
    fn store(&self) -> Store {
        Store { root: self.0.join("features") }
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn crc(bytes: &[u8]) -> u32 {
    let mut crc = flate2::Crc::new();
    crc.update(bytes);
    crc.sum()
}

/// A stored zip whose headers say what each file is told to say, true or not.
fn raw_zip(files: &[Value]) -> Vec<u8> {
    let (mut body, mut list) = (Vec::new(), Vec::new());
    for file in files {
        let (name, data) = (file["name"].as_str().unwrap().as_bytes(), file["text"].as_str().unwrap().as_bytes());
        let flags = file["flags"].as_u64().unwrap_or(0) as u16;
        let mode: u32 = if file["link"] == true { 0o120777 } else { 0o100644 };
        let mut shared = Vec::new();
        for part in [20u16, flags, 0, 0, 33] {
            shared.extend(part.to_le_bytes());
        }
        let said = file["says"].as_u64().unwrap_or(data.len() as u64) as u32;
        for part in [file["crc"].as_u64().map_or_else(|| crc(data), |crc| crc as u32), data.len() as u32, said] {
            shared.extend(part.to_le_bytes());
        }
        shared.extend((name.len() as u16).to_le_bytes());
        list.extend(b"PK\x01\x02\x14\x03");
        list.extend(&shared);
        list.extend([0u8; 8]);
        list.extend((mode << 16).to_le_bytes());
        list.extend((body.len() as u32).to_le_bytes());
        list.extend(name);
        body.extend(b"PK\x03\x04");
        body.extend(shared);
        body.extend([0u8; 2]);
        body.extend(name);
        body.extend(data);
    }
    let from = body.len() as u32;
    let count = (files.len() as u16).to_le_bytes();
    body.extend(&list);
    body.extend(b"PK\x05\x06\0\0\0\0");
    body.extend(count);
    body.extend(count);
    body.extend((list.len() as u32).to_le_bytes());
    body.extend(from.to_le_bytes());
    body.extend([0u8; 2]);
    body
}

fn zip_of(cases: &Value, case: &Value) -> Vec<u8> {
    let mut manifest = cases["manifest"].clone();
    for (key, value) in case["manifest"].as_object().into_iter().flatten() {
        manifest[key] = value.clone();
    }
    manifest.as_object_mut().unwrap().retain(|_, value| !value.is_null());
    let mut script = json!({"name": "web/index.js", "text": case["script"].as_str().unwrap_or(cases["script"].as_str().unwrap())});
    if let Some(crc) = case.get("scriptCrc") {
        script["crc"] = crc.clone();
    }
    let text = case["manifestText"].as_str().map_or_else(|| manifest.to_string(), str::to_owned);
    let mut files = vec![json!({"name": MANIFEST, "text": text}), script];
    files.extend(case["files"].as_array().into_iter().flatten().cloned());
    for number in 0..case["many"].as_u64().unwrap_or(0) {
        files.push(json!({"name": format!("f{number}"), "text": ""}));
    }
    files.retain(|file| file["name"] != case["without"]);
    raw_zip(&files)
}

#[test]
fn the_version_ranges_are_read_as_the_page_reads_them() {
    let cases = cases();
    assert_eq!(cases["engineApi"], ENGINE_API);
    for range in cases["ranges"].as_array().unwrap() {
        assert_eq!(satisfies(range[0].as_str().unwrap()), range[1].as_bool(), "{range}");
    }
}

#[test]
fn a_zip_is_installed_or_refused_by_name_and_then_leaves_nothing_behind() {
    let cases = cases();
    let folder = Folder::new("refused");
    let store = folder.store();
    for case in cases["bundles"].as_array().unwrap() {
        let read = Bundle::read(zip_of(&cases, case), cases["platform"].as_str().unwrap());
        let put = read.and_then(|bundle| store.put(&bundle, |_| Ok(())));
        assert_eq!(put.as_ref().err().map(|refusal| refusal.0.as_str()), case["refused"].as_str(), "{}", case["case"]);
        if put.is_ok() {
            assert!(store.root.join("org.example.paths/0.1.0/web/index.js").is_file());
            fs::remove_dir_all(&store.root).unwrap();
        }
        assert!(!store.root.exists(), "{}", case["case"]);
    }
}

#[test]
fn a_feature_whose_python_cannot_be_made_leaves_nothing_behind() {
    let cases = cases();
    let folder = Folder::new("python");
    let store = folder.store();
    let bundle = Bundle::read(zip_of(&cases, &cases["bundles"][1]), "linux-x86_64").unwrap();
    let refusal = store.put(&bundle, |_| crate::refused("no Python")).unwrap_err();
    assert_eq!(refusal.0, "no Python");
    assert!(!store.root.exists());
}

#[test]
fn what_is_no_zip_is_refused() {
    for bytes in [&b""[..], b"no zip", b"PK\x05\x06\0\0\0\0\x05\0\x05\0\x05\0\0\0\0\0\0\0\0\0", &[0; 100]] {
        assert_eq!(Bundle::read(bytes.to_vec(), "linux-x86_64").err().unwrap().0, "this is not a zip archive");
    }
}

#[test]
fn any_zip_cut_short_or_changed_is_refused_and_never_ends_the_app() {
    let cases = cases();
    let whole = zip_of(&cases, &json!({}));
    for at in 0..whole.len() {
        let _ = Bundle::read(whole[..at].to_vec(), "linux-x86_64");
        let mut changed = whole.clone();
        changed[at] ^= 0xff;
        let _ = Bundle::read(changed, "linux-x86_64");
    }
}

#[test]
fn a_features_life_leaves_the_record_python_reads() {
    let cases = cases();
    let folder = Folder::new("life");
    let store = folder.store();
    let id = "org.example.paths";
    for step in cases["life"].as_array().unwrap() {
        let version = step["version"].as_str().unwrap_or("");
        let did = match step["do"].as_str().unwrap() {
            "install" => Bundle::read(zip_of(&cases, &json!({"manifest": {"version": version}})), "linux-x86_64").and_then(|bundle| store.put(&bundle, |_| Ok(()))).map(drop),
            "turn" => store.turn(id, step["on"] == true),
            "settle" => store.settle(id, version, step["started"] == true),
            _ => store.remove(id),
        };
        assert_eq!(did.err().map(|refusal| refusal.0).as_deref(), step["refused"].as_str(), "{step}");
        let record: Value = serde_json::from_slice(&fs::read(store.root.join(RECORD)).unwrap()).unwrap();
        assert_eq!(record["features"], step["record"], "{step}");
        let mut held: Vec<String> = fs::read_dir(store.root.join(id)).into_iter().flatten().flatten().map(|entry| entry.file_name().into_string().unwrap()).collect();
        held.sort();
        assert_eq!(json!(held), step["folders"], "{step}");
    }
}

#[test]
fn many_writers_at_once_lose_nothing() {
    let cases = cases();
    let folder = Folder::new("many");
    let store = folder.store();
    std::thread::scope(|scope| {
        for number in 0..12 {
            let (cases, store) = (&cases, &store);
            scope.spawn(move || {
                let id = format!("org.example.paths{number}");
                let bundle = Bundle::read(zip_of(cases, &json!({"manifest": {"id": id}})), "linux-x86_64").unwrap();
                store.put(&bundle, |_| Ok(())).unwrap();
                store.turn(&id, false).unwrap();
            });
        }
    });
    let held = store.installed().unwrap();
    assert_eq!(held.len(), 12);
    assert!(held.iter().all(|feature| !feature.on));
}

#[test]
fn a_file_is_served_from_a_features_web_folder_alone() {
    let cases = cases();
    let folder = Folder::new("served");
    let store = folder.store();
    store.put(&Bundle::read(zip_of(&cases, &json!({})), "linux-x86_64").unwrap(), |_| Ok(())).unwrap();
    let (bytes, kind) = store.resource("org.example.paths/0.1.0/web/index.js").unwrap();
    assert_eq!((bytes, kind), (cases["script"].as_str().unwrap().as_bytes().to_vec(), "text/javascript"));
    for address in [
        "org.example.paths/0.1.0/cavitas-feature.json", "org.example.paths/0.1.0/web/../cavitas-feature.json", "org.example.paths/0.2.0/web/index.js",
        "../features/0.1.0/web/index.js", "org.example.paths/../web/index.js", "org.example.paths", "", ".installed.json",
    ] {
        assert!(store.resource(address).is_err(), "{address}");
    }
}

/// Run with `CAVITAS_PYTHON` naming a Python that has this cavitas.
#[test]
#[ignore]
fn a_real_environment_is_made_and_the_worker_starts_in_it() {
    let python = std::env::var("CAVITAS_PYTHON").expect("CAVITAS_PYTHON");
    let folder = Folder::new("environment");
    let made = "import sys\nsys.path.insert(0, 'tests')\nfrom pathlib import Path\nfrom test_features import MODULE, raw_zip\nfiles = {'paths_python/__init__.py': '', 'paths_python/commands.py': MODULE, 'paths_python-0.1.0.dist-info/METADATA': 'Metadata-Version: 2.1\\nName: paths-python\\nVersion: 0.1.0\\n', 'paths_python-0.1.0.dist-info/WHEEL': 'Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n', 'paths_python-0.1.0.dist-info/RECORD': ''}\nPath(sys.argv[1]).write_bytes(raw_zip([{'name': name, 'text': text} for name, text in files.items()]))";
    let wheels = folder.0.join("python/wheels");
    fs::create_dir_all(&wheels).unwrap();
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
    let ran = Command::new(python).args(["-c", made]).arg(wheels.join("paths_python-0.1.0-py3-none-any.whl")).current_dir(root).status().unwrap();
    assert!(ran.success());
    let mut manifest = cases()["manifest"].clone();
    manifest["python"] = json!({"module": "paths_python.commands"});
    fs::write(folder.0.join(MANIFEST), manifest.to_string()).unwrap();
    let mut worker = crate::python::feature_worker(&folder.0).unwrap();
    use std::io::Write;
    let mut child = worker.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(b"{\"jsonrpc\":\"2.0\",\"id\":0,\"method\":\"initialize\",\"params\":{\"protocol\":1}}\n").unwrap();
    let said = String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap();
    assert!(said.contains("\"commands\":[\"end\",\"spread\",\"wait\"]"), "{said}");
}
