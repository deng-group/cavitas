//! A feature's zip and its manifest, checked whole before anything is written, as `cavitas/features/bundle.py` checks them.
use crate::{
    refused, script,
    versions::{satisfies, ENGINE_API},
    zip::{Entry, Zip},
    Refused, Result,
};
use regex::Regex;
use serde_json::{Map, Value};
use std::{collections::HashSet, fs, path::Path};

pub const MANIFEST: &str = "cavitas-feature.json";
pub const WHEELS: &str = "python/wheels/";
pub const PLATFORMS: [&str; 6] = ["darwin-arm64", "darwin-x86_64", "linux-arm64", "linux-x86_64", "windows-arm64", "windows-x86_64"];

const MAX_FILES: usize = 5000;
const MAX_BYTES: u64 = 512 << 20;
const MAX_SCRIPT_BYTES: u64 = 16 << 20;
const MAX_MANIFEST_BYTES: u64 = 64 << 10;
const REQUIRED: [&str; 5] = ["id", "name", "version", "engineApi", "script"];
const OPTIONAL: [&str; 5] = ["$schema", "author", "adds", "platforms", "python"];

/// What `cavitas-feature.json` says.
#[derive(Clone, Debug)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub engine_api: String,
    pub script: String,
    pub author: Option<String>,
    pub adds: Option<String>,
    pub platforms: Vec<String>,
    /// The Python module that offers the feature's commands.
    pub module: Option<String>,
}

pub fn this_platform() -> String {
    let system = if std::env::consts::OS == "macos" { "darwin" } else { std::env::consts::OS };
    let machine = if std::env::consts::ARCH == "aarch64" { "arm64" } else { std::env::consts::ARCH };
    format!("{system}-{machine}")
}

fn whole(pattern: &str, text: &str) -> bool {
    Regex::new(&format!("^(?:{pattern})$")).expect("a pattern").is_match(text) && !text.ends_with('\n')
}

pub fn is_id(text: &str) -> bool {
    text.len() <= 100 && whole(r"[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+", text)
}

pub fn is_version(text: &str) -> bool {
    text.len() <= 64 && whole(r"[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?", text)
}

/// Whether `name` stays in the folder it is unpacked into, on every system.
pub fn inside(name: &str) -> bool {
    let name = name.strip_suffix('/').unwrap_or(name);
    !name.contains(|c: char| c < ' ' || c == '\\' || c == ':') && name.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

/// Whether every system can hold `name` as it is: Windows drops a part's last dot or space, and keeps some names for devices.
fn portable(name: &str) -> bool {
    let device = |part: &str| {
        let stem = part.split('.').next().unwrap_or(part).to_ascii_lowercase();
        matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
            || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && matches!(stem.as_bytes()[3], b'1'..=b'9'))
    };
    let name = name.strip_suffix('/').unwrap_or(name);
    !name.contains(['<', '>', '"', '|', '?', '*']) && !name.split('/').any(|part| part.ends_with(['.', ' ']) || device(part))
}

impl Manifest {
    /// The manifest `raw` holds, or the first thing wrong with it.
    pub fn read(raw: &[u8]) -> Result<Manifest> {
        let Ok(given) = serde_json::from_slice::<Value>(raw) else { return refused(format!("{MANIFEST} is not JSON")) };
        let Value::Object(given) = given else { return refused(format!("{MANIFEST} must hold one object")) };
        if let Some(unknown) = given.keys().find(|key| !REQUIRED.contains(&key.as_str()) && !OPTIONAL.contains(&key.as_str())) {
            return refused(format!("{MANIFEST} has \"{unknown}\", which is no field of a manifest"));
        }
        if let Some(missing) = REQUIRED.iter().find(|key| !given.contains_key(**key)) {
            return refused(format!("{MANIFEST} has no \"{missing}\""));
        }
        let platforms = format!("a list of {}", PLATFORMS.join(", "));
        let held = Fields(&given);
        Ok(Manifest {
            id: held.text("id", is_id, "a reversed domain name such as org.example.paths")?,
            name: held.text("name", |text| is_line(text, 60), "one line of 1 to 60 characters")?,
            version: held.text("version", is_version, "a version such as 0.1.0")?,
            engine_api: held.text("engineApi", |text| satisfies(text).is_some(), "a range of versions such as >=0.2 <0.3")?,
            script: held.text("script", |text| inside(text) && whole(r"web/.*\.m?js", text), "a .js file under web/, such as web/index.js")?,
            author: held.optional("author", |value| line_of(value, 100), "one line of 1 to 100 characters")?,
            adds: held.optional("adds", |value| line_of(value, 200), "one line of 1 to 200 characters")?,
            platforms: held.optional("platforms", platforms_of, &platforms)?.unwrap_or_default(),
            module: held.optional("python", module_of, "an object with the module to import, such as {\"module\": \"paths.commands\"}")?,
        })
    }

    /// Refuse a feature made for another platform or another version of the feature interface.
    fn check_host(&self, here: &str) -> Result<()> {
        if !self.platforms.is_empty() && !self.platforms.iter().any(|platform| platform == here) {
            return refused(format!("{} {} runs on {}, and this is {here}", self.name, self.version, self.platforms.join(", ")));
        }
        if satisfies(&self.engine_api) != Some(true) {
            return refused(format!("{} ({}) requires engineApi {}; running engineApi is {ENGINE_API}", self.name, self.id, self.engine_api));
        }
        Ok(())
    }
}

fn is_line(text: &str, longest: usize) -> bool {
    text.chars().count() <= longest && !text.trim().is_empty() && !text.contains(|c: char| c < ' ' || c == '\x7f')
}

fn line_of(value: &Value, longest: usize) -> Option<String> {
    value.as_str().filter(|text| is_line(text, longest)).map(str::to_owned)
}

fn platforms_of(value: &Value) -> Option<Vec<String>> {
    let given = value.as_array().filter(|given| !given.is_empty())?;
    given.iter().map(|each| each.as_str().filter(|name| PLATFORMS.contains(name)).map(str::to_owned)).collect()
}

fn module_of(value: &Value) -> Option<String> {
    let given = value.as_object().filter(|given| given.len() == 1)?;
    let module = given.get("module")?.as_str()?;
    whole(r"[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*", module).then(|| module.to_owned())
}

struct Fields<'a>(&'a Map<String, Value>);

impl Fields<'_> {
    fn text(&self, key: &str, right: impl Fn(&str) -> bool, expected: &str) -> Result<String> {
        let read = |value: &Value| value.as_str().filter(|text| right(text)).map(str::to_owned);
        Ok(self.optional(key, read, expected)?.expect("a field that is there"))
    }

    fn optional<T>(&self, key: &str, read: impl Fn(&Value) -> Option<T>, expected: &str) -> Result<Option<T>> {
        let Some(value) = self.0.get(key) else { return Ok(None) };
        match read(value) {
            Some(read) => Ok(Some(read)),
            None => refused(format!("{MANIFEST}: \"{key}\" must be {expected}")),
        }
    }
}

/// A feature's zip whose names, sizes, manifest and script have been checked.
pub struct Bundle {
    zip: Zip,
    pub manifest: Manifest,
}

impl Bundle {
    pub fn open(path: &Path) -> Result<Bundle> {
        if fs::metadata(path)?.len() > MAX_BYTES {
            return refused(too_large());
        }
        Bundle::read(fs::read(path)?, &this_platform())
    }

    /// The feature in a zip's bytes, for the platform `here`.
    pub fn read(bytes: Vec<u8>, here: &str) -> Result<Bundle> {
        let zip = Zip::read(bytes)?;
        check_names(&zip.entries)?;
        let Some(entry) = named(&zip, MANIFEST) else { return refused(format!("the zip has no {MANIFEST} at its top")) };
        if entry.size > MAX_MANIFEST_BYTES {
            return refused(format!("{MANIFEST} is larger than {} kB", MAX_MANIFEST_BYTES >> 10));
        }
        let manifest = Manifest::read(&zip.bytes_of(entry)?)?;
        manifest.check_host(here)?;
        let name = &manifest.script;
        let Some(entry) = named(&zip, name) else { return refused(format!("there is no \"{name}\", which {MANIFEST} names as the script")) };
        if entry.size > MAX_SCRIPT_BYTES {
            return refused(format!("\"{name}\" is larger than {} MB", MAX_SCRIPT_BYTES >> 20));
        }
        match String::from_utf8(zip.bytes_of(entry)?) {
            Ok(text) => script::refusal(&text, name).map_or(Ok(()), refused)?,
            Err(_) => return refused(format!("\"{name}\" is not UTF-8 text")),
        }
        let wheels = zip.entries.iter().any(|entry| entry.name.strip_prefix(WHEELS).is_some_and(|name| name.ends_with(".whl") && !name.contains('/')));
        if manifest.module.is_some() && !wheels {
            return refused(format!("{MANIFEST} names a Python module, and there is no wheel under {WHEELS}"));
        }
        if wheels && manifest.module.is_none() {
            return refused(format!("there are wheels under {WHEELS}, and {MANIFEST} names no Python module"));
        }
        Ok(Bundle { zip, manifest })
    }

    /// Write every file under `folder`, which exists.
    pub fn unpack(&self, folder: &Path) -> Result<()> {
        for entry in self.zip.entries.iter().filter(|entry| !entry.name.ends_with('/')) {
            let place = folder.join(&entry.name);
            fs::create_dir_all(place.parent().unwrap_or(folder))?;
            fs::write(place, self.zip.bytes_of(entry)?)?;
        }
        Ok(())
    }
}


fn too_large() -> String {
    format!("the zip unpacks to more than {} MB", MAX_BYTES >> 20)
}

fn named<'a>(zip: &'a Zip, name: &str) -> Option<&'a Entry> {
    zip.entries.iter().find(|entry| entry.name == name)
}

fn check_names(entries: &[Entry]) -> Result<()> {
    if entries.len() > MAX_FILES {
        return refused(format!("the zip holds {} files, and a feature may hold {MAX_FILES}", entries.len()));
    }
    let (mut files, mut folders) = (HashSet::new(), HashSet::new());
    for entry in entries {
        let name = &entry.name;
        if entry.link {
            return refused(format!("the zip holds a link, \"{name}\"; a feature holds files only"));
        }
        if !inside(name) {
            return refused(format!("\"{name}\" is outside the feature's own folder"));
        }
        if !portable(name) {
            return refused(format!("\"{name}\" is a name Windows cannot hold"));
        }
        if entry.encrypted {
            return refused(format!("\"{name}\" is encrypted"));
        }
        let low = name.to_lowercase();
        let path = low.strip_suffix('/').unwrap_or(&low);
        let mut above: Vec<String> = path.match_indices('/').map(|(at, _)| path[..at].to_owned()).collect();
        let mut again = false;
        if low.ends_with('/') {
            above.push(path.to_owned());
        } else {
            again = folders.contains(path) || !files.insert(path.to_owned());
        }
        if again || above.iter().any(|folder| files.contains(folder)) {
            return refused(format!("the zip holds \"{name}\" twice"));
        }
        folders.extend(above);
    }
    if entries.iter().map(|entry| entry.size).sum::<u64>() > MAX_BYTES {
        return refused(too_large());
    }
    Ok(())
}

/// The manifest of the feature unpacked in `folder`.
pub fn manifest_in(folder: &Path) -> Result<Manifest> {
    Manifest::read(&fs::read(folder.join(MANIFEST)).map_err(Refused::from)?)
}
