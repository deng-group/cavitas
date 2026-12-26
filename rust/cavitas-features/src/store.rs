//! The features installed on this machine: the folder and the record `cavitas/features/store.py` shares, changed under one
//! lock and written whole.
use crate::{
    bundle::{is_id, is_version, manifest_in, Bundle, Manifest},
    python, refused, Refused, Result,
};
use serde_json::{json, Map, Value};
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::Duration,
};

pub const RECORD: &str = ".installed.json";
const LOCK: &str = ".lock";
/// Folders being filled or emptied; a name of a feature never starts with a point.
const ARRIVING: &str = ".arriving-";
const LEAVING: &str = ".leaving-";
/// After which such a folder was left by a process that died.
const LEFT: Duration = Duration::from_secs(86400);

/// One installed feature: the version in use, and a newer one that replaces it once it has started in a viewer.
#[derive(Clone, Debug)]
pub struct Installed {
    pub manifest: Manifest,
    pub next: Option<String>,
    pub on: bool,
}

impl Installed {
    /// As the page's Settings and the Python package's `Installed.as_dict` have it.
    pub fn as_json(&self) -> Value {
        let Manifest { id, name, version, engine_api, script, author, adds, module, .. } = &self.manifest;
        json!({"id": id, "name": name, "version": version, "next": self.next, "on": self.on, "engineApi": engine_api, "script": script,
            "author": author, "adds": adds, "python": module.is_some()})
    }
}

/// Where features are kept: `$CAVITAS_FEATURES`, else in the system's folder for a user's application data.
pub fn features_folder() -> PathBuf {
    let named = |name: &str| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from);
    if let Some(folder) = named("CAVITAS_FEATURES") {
        return folder;
    }
    let home = std::env::home_dir().unwrap_or_default();
    let data = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else if cfg!(windows) {
        named("APPDATA").unwrap_or_else(|| home.join("AppData").join("Roaming"))
    } else {
        named("XDG_DATA_HOME").filter(|folder| folder.is_absolute()).unwrap_or_else(|| home.join(".local/share"))
    };
    data.join("cavitas").join("features")
}

/// The features kept in one folder.
#[derive(Clone, Debug)]
pub struct Store {
    pub root: PathBuf,
}

impl Default for Store {
    fn default() -> Store {
        Store { root: features_folder() }
    }
}

type Features = Map<String, Value>;

impl Store {
    pub fn folder_of(&self, id: &str, version: &str) -> PathBuf {
        self.root.join(id).join(version)
    }

    fn record(&self) -> Result<Features> {
        let path = self.root.join(RECORD);
        let text = match fs::read(&path) {
            Ok(text) => text,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Map::new()),
            Err(error) => return Err(error.into()),
        };
        let held: Value = serde_json::from_slice(&text).unwrap_or_default();
        match held["features"].as_object() {
            Some(features) if held["version"] == 1 => Ok(features.clone()),
            _ => refused(format!("{} is not a record this cavitas can read; update cavitas, or move that file away", path.display())),
        }
    }

    /// Change the record under the lock every writer takes; nothing is written where `change` refuses.
    fn changing<T>(&self, change: impl FnOnce(&mut Features) -> Result<T>) -> Result<T> {
        fs::create_dir_all(&self.root)?;
        let lock = fs::File::options().read(true).append(true).create(true).open(self.root.join(LOCK))?;
        lock.lock()?;
        let mut features = self.record()?;
        let changed = change(&mut features)?;
        let mut text = serde_json::to_string_pretty(&json!({"version": 1, "features": features})).map_err(|error| Refused(error.to_string()))?;
        text.push('\n');
        let written = self.root.join(format!("{RECORD}.{}", random()));
        fs::write(&written, text)?;
        fs::rename(&written, self.root.join(RECORD))?;
        Ok(changed)
    }

    /// Take a folder away: out of its place at once, then off the disk.
    fn discard(&self, folder: &Path) -> Result<()> {
        if folder.exists() {
            let leaving = self.root.join(format!("{LEAVING}{}", random()));
            fs::rename(folder, &leaving)?;
            let _ = fs::remove_dir_all(leaving);
        }
        Ok(())
    }

    /// Remove what a process that died left half made.
    fn sweep(&self) {
        for left in fs::read_dir(&self.root).into_iter().flatten().flatten() {
            let name = left.file_name().to_string_lossy().into_owned();
            let old = left.metadata().and_then(|held| held.modified()).is_ok_and(|made| made.elapsed().is_ok_and(|age| age > LEFT));
            if old && (name.starts_with(ARRIVING) || name.starts_with(LEAVING)) {
                let _ = fs::remove_dir_all(left.path());
            }
        }
    }

    /// The features installed on this machine, by name.
    pub fn installed(&self) -> Result<Vec<Installed>> {
        let mut held = Vec::new();
        for (id, entry) in self.record()? {
            let current = entry["current"].as_str().unwrap_or_default();
            if let Ok(manifest) = manifest_in(&self.folder_of(&id, current)) {
                held.push(Installed { manifest, next: entry["next"].as_str().map(str::to_owned), on: entry["on"] == true });
            }
        }
        held.sort_by_key(|feature| (feature.manifest.name.to_lowercase(), feature.manifest.id.clone()));
        Ok(held)
    }

    pub fn named(&self, id: &str) -> Result<Installed> {
        let held = self.installed()?;
        let names: Vec<&str> = held.iter().map(|feature| feature.manifest.id.as_str()).collect();
        let names = if names.is_empty() { "none".to_owned() } else { names.join(", ") };
        held.into_iter().find(|feature| feature.manifest.id == id).ok_or_else(|| Refused(format!("no feature \"{id}\" is installed; installed: {names}")))
    }

    /// The manifest of an installed version, the one in use or the one that waits.
    pub fn manifest(&self, id: &str, version: &str) -> Result<Manifest> {
        let held = self.named(id)?;
        if held.manifest.version != version && held.next.as_deref() != Some(version) {
            return refused(format!("{id} {version} is not installed any more"));
        }
        manifest_in(&self.folder_of(id, version))
    }

    /// Install the feature in the zip `path` and turn it on; beside an older version the new one waits (`settle`).
    pub fn install(&self, path: &Path) -> Result<Installed> {
        self.put(&Bundle::open(path)?, python::environment)
    }

    /// Install a checked zip, its Python made ready by `build`. A refusal leaves nothing behind.
    pub fn put(&self, bundle: &Bundle, build: impl FnOnce(&Path) -> Result<()>) -> Result<Installed> {
        let manifest = &bundle.manifest;
        self.refuse_again(&self.record()?, manifest)?;
        let made = !self.root.exists();
        let arriving = self.root.join(format!("{ARRIVING}{}", random()));
        let placed = (|| {
            fs::create_dir_all(&arriving)?;
            self.sweep();
            bundle.unpack(&arriving)?;
            if manifest.module.is_some() {
                build(&arriving)?;
            }
            self.changing(|features| self.place(features, &arriving, manifest))
        })();
        if let Err(refusal) = placed {
            let _ = fs::remove_dir_all(&arriving);
            if made {
                let _ = fs::remove_file(self.root.join(LOCK));
                let _ = fs::remove_dir(&self.root);
            }
            return Err(refusal);
        }
        self.named(&manifest.id)
    }

    fn refuse_again(&self, features: &Features, manifest: &Manifest) -> Result<()> {
        let Manifest { id, name, version, .. } = manifest;
        let entry = &features.get(id).cloned().unwrap_or_default();
        if (entry["current"] == *version || entry["next"] == *version) && self.folder_of(id, version).is_dir() {
            return refused(format!("{name} {version} is installed already; remove it first, or give the new one another version"));
        }
        Ok(())
    }

    fn place(&self, features: &mut Features, arriving: &Path, manifest: &Manifest) -> Result<()> {
        self.refuse_again(features, manifest)?;
        let Manifest { id, version, .. } = manifest;
        let place = self.folder_of(id, version);
        self.discard(&place)?; // a folder the record does not name
        fs::create_dir_all(self.root.join(id))?;
        fs::rename(arriving, &place)?;
        let entry = features.entry(id).or_insert_with(|| json!({"current": version}));
        entry["on"] = json!(true);
        let current = entry["current"].as_str().unwrap_or_default();
        if current == version || !self.folder_of(id, current).is_dir() {
            entry["current"] = json!(version);
            return Ok(());
        }
        let waiting = entry["next"].as_str().map(str::to_owned);
        entry["next"] = json!(version);
        waiting.map_or(Ok(()), |waiting| self.discard(&self.folder_of(id, &waiting)))
    }

    /// Turn a feature on or off, for every viewer opened from now on.
    pub fn turn(&self, id: &str, on: bool) -> Result<()> {
        self.changing(|features| {
            entry_of(features, id)?["on"] = json!(on);
            Ok(())
        })
    }

    /// The waiting version `version` started in a viewer, and replaces the current one; or it did not, and goes.
    pub fn settle(&self, id: &str, version: &str, started: bool) -> Result<()> {
        self.changing(|features| {
            let Some(entry) = features.get_mut(id).and_then(Value::as_object_mut) else { return Ok(()) };
            if entry.get("next").and_then(Value::as_str) != Some(version) {
                return Ok(());
            }
            entry.remove("next");
            let gone = if started { entry.insert("current".into(), json!(version)) } else { Some(json!(version)) };
            self.discard(&self.folder_of(id, gone.as_ref().and_then(Value::as_str).unwrap_or(version)))
        })
    }

    /// Remove a feature, every version of it and its Python environment.
    pub fn remove(&self, id: &str) -> Result<()> {
        self.changing(|features| {
            entry_of(features, id)?;
            features.remove(id);
            self.discard(&self.root.join(id))
        })
    }

    /// The bytes and the content type of a file under `web/` of an installed version, for the address `<id>/<version>/<file>`.
    pub fn resource(&self, address: &str) -> Result<(Vec<u8>, &'static str)> {
        let mut parts = address.splitn(3, '/');
        let (id, version, file) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""));
        if !is_id(id) || !is_version(version) || !file.starts_with("web/") || !crate::bundle::inside(file) {
            return refused(format!("no feature has a file at {address}"));
        }
        let bytes = fs::read(self.folder_of(id, version).join(file)).map_err(|_| Refused(format!("{id} {version} has no {file}; it may have been removed")))?;
        Ok((bytes, content_type(file)))
    }
}

/// A module is run only where its type says JavaScript.
fn content_type(file: &str) -> &'static str {
    match file.rsplit('.').next().unwrap_or("") {
        "js" | "mjs" => "text/javascript",
        "json" => "application/json",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn entry_of<'a>(features: &'a mut Features, id: &str) -> Result<&'a mut Value> {
    features.get_mut(id).ok_or_else(|| Refused(format!("no feature \"{id}\" is installed")))
}

fn random() -> String {
    let mut bytes = [0u8; 6];
    getrandom::fill(&mut bytes).expect("the system's random numbers");
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}
