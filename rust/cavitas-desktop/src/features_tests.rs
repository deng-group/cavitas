//! An installed feature in the app: what the page asks, the address its script is served at, and its Python.
use crate::{compute, features::{answer, Ask}, protocol::Sessions, session::Session};
use cavitas_features::store::Store;
use serde_json::{json, Value};
use std::{path::{Path, PathBuf}, process::Command};

const ID: &str = "org.example.paths";

struct App {
    folder: PathBuf,
    sessions: Sessions,
}

impl App {
    fn new(name: &str) -> App {
        let folder = std::env::temp_dir().join(format!("cavitas-app-features-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let sessions = Sessions { features: Store { root: folder.join("features") }, ..Sessions::default() };
        App { folder, sessions }
    }

    fn ask(&self, hosts: Option<&crate::feature_host::Hosts>, ask: Value) -> Result<Value, String> {
        answer(&self.sessions.features, hosts, serde_json::from_value::<Ask>(ask).unwrap())
    }

    /// Put a version in its folder and in the record, as an install would.
    fn put(&self, version: &str, entry: Value) {
        let folder = self.sessions.features.folder_of(ID, version);
        std::fs::create_dir_all(folder.join("web")).unwrap();
        let manifest = json!({"id": ID, "name": "Paths", "version": version, "engineApi": ">=0.2 <0.3", "script": "web/index.js"});
        std::fs::write(folder.join("cavitas-feature.json"), manifest.to_string()).unwrap();
        std::fs::write(folder.join("web/index.js"), "export default { activate() {} };").unwrap();
        std::fs::write(self.sessions.features.root.join(".installed.json"), json!({"version": 1, "features": {ID: entry}}).to_string()).unwrap();
    }
}

impl Drop for App {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

#[test]
fn an_installed_script_is_served_as_javascript_under_each_systems_address_until_it_is_removed() {
    let app = App::new("served");
    app.put("0.1.0", json!({"current": "0.1.0", "on": true}));
    for origin in ["cavitas://localhost", "http://cavitas.localhost", "https://cavitas.localhost"] {
        let served = app.sessions.handle(&format!("{origin}/features/{ID}/0.1.0/web/index.js"));
        assert_eq!((served.status, served.content_type), (200, "text/javascript"));
        assert_eq!(app.sessions.handle(&format!("{origin}/features/{ID}/0.1.0/web/index.js#1")).status, 200);
        assert_eq!(app.sessions.handle(&format!("{origin}/features/{ID}/0.1.0/cavitas-feature.json")).status, 404);
        assert_eq!(app.sessions.handle(&format!("{origin}/features/{ID}/0.1.0/web/%2e%2e/cavitas-feature.json")).status, 404);
    }
    assert_eq!(app.sessions.handle(&format!("https://example.org/features/{ID}/0.1.0/web/index.js")).status, 404);
    app.ask(None, json!({"do": "remove", "feature": ID})).unwrap();
    assert_eq!(app.sessions.handle(&format!("cavitas://localhost/features/{ID}/0.1.0/web/index.js")).status, 404);
}

#[test]
fn the_page_lists_switches_tries_and_removes_features() {
    let app = App::new("asked");
    app.put("0.1.0", json!({}));
    app.put("0.2.0", json!({"current": "0.1.0", "next": "0.2.0", "on": true}));
    let listed = app.ask(None, json!({"do": "list"})).unwrap();
    assert_eq!((&listed[0]["version"], &listed[0]["next"], &listed[0]["on"]), (&json!("0.1.0"), &json!("0.2.0"), &json!(true)));
    app.ask(None, json!({"do": "start", "feature": ID, "version": "0.2.0"})).unwrap();
    assert!(app.ask(None, json!({"do": "start", "feature": ID, "version": "../0.2.0"})).is_err());
    app.ask(None, json!({"do": "settle", "feature": ID, "version": "0.2.0", "started": false})).unwrap();
    let listed = app.ask(None, json!({"do": "list"})).unwrap();
    assert_eq!((&listed[0]["version"], &listed[0]["next"]), (&json!("0.1.0"), &Value::Null));
    app.ask(None, json!({"do": "turn", "feature": ID, "on": false})).unwrap();
    assert_eq!(app.ask(None, json!({"do": "list"})).unwrap()[0]["on"], false);
    app.ask(None, json!({"do": "remove", "feature": ID})).unwrap();
    assert_eq!(app.ask(None, json!({"do": "list"})).unwrap(), json!([]));
    assert_eq!(app.ask(None, json!({"do": "remove", "feature": ID})), Err(format!("no feature \"{ID}\" is installed")));
}

/// Run with `CAVITAS_PYTHON` naming a Python that has this cavitas: a zip packed by the package is installed, its Python
/// runs in its own environment, and removing it ends the process.
#[test]
#[ignore]
fn a_features_real_python_runs_from_its_zip_and_goes_with_it() {
    let app = App::new("python");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let pack = "import sys, json\nsys.path.insert(0, 'tests')\nfrom pathlib import Path\nfrom cavitas.features import author\nfrom test_features import wheel\nhere = Path(sys.argv[1])\nfolder = author.new('paths', here)\n(folder / 'python/wheels').mkdir(parents=True)\nwheel(folder / 'python/wheels')\npath = folder / 'cavitas-feature.json'\npath.write_text(json.dumps({**json.loads(path.read_text()), 'python': {'module': 'paths_python.commands'}}))\nauthor.pack(folder, here)";
    let python = std::env::var("CAVITAS_PYTHON").expect("CAVITAS_PYTHON");
    assert!(Command::new(python).args(["-c", pack]).arg(&app.folder).current_dir(&root).status().unwrap().success());
    let hosts = compute::hosts(&app.folder).unwrap();
    let card = app.ask(None, json!({"do": "look", "path": app.folder.join("paths-0.1.0.zip")})).unwrap();
    assert_eq!((&card["name"], &card["python"]), (&json!("Paths"), &json!(true)));
    app.ask(Some(&hosts), json!({"do": "install", "path": app.folder.join("paths-0.1.0.zip")})).unwrap();
    app.ask(Some(&hosts), json!({"do": "start", "feature": ID, "version": "0.1.0"})).unwrap();
    let session = Session::open(&root.join("desktop/fixtures/stream.extxyz"), &app.folder.join("cache")).unwrap();
    let request = |work: &str| {
        serde_json::from_value(json!({"work": work, "viewer": "v", "snapshot": 1, "feature": ID, "command": "spread", "parameters": {"scale": 2.0}, "frames": {"first": 0, "last": 9}})).unwrap()
    };
    let block = compute::compute(&hosts, &session, request("one"), |_, _| {}).unwrap();
    let said = String::from_utf8_lossy(&block);
    let process: u32 = said.split("\"process\":").nth(1).unwrap().split(|c: char| !c.is_ascii_digit()).next().unwrap().parse().unwrap();
    assert!(Path::new(&format!("/proc/{process}")).exists() && said.contains("\"frames\":10"));
    app.ask(Some(&hosts), json!({"do": "remove", "feature": ID})).unwrap();
    assert!(!app.sessions.features.root.join(ID).exists());
    assert!(compute::compute(&hosts, &session, request("two"), |_, _| {}).is_err());
    assert!(!std::fs::read_to_string(format!("/proc/{process}/status")).is_ok_and(|status| !status.contains("(zombie)")), "the process has ended");
    hosts.close();
}
