//! `cavitas install` and `cavitas feature` of the app's own command, answered as the Python package's `cavitas` answers them
//! (`cavitas/features/cli.py`). Writing a feature (`new`, `dev`, `pack`) needs the package.
use crate::{refused, store::Store, Result};
use serde_json::Value;
use std::{path::Path, process::ExitCode};

const USAGE: &str = "usage: cavitas install FEATURE.zip | cavitas feature list [--json] | cavitas feature on|off|remove ID";

/// Carry out `words` where they are one of these commands.
pub fn run(words: &[String]) -> Option<ExitCode> {
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    if !matches!(words.first(), Some(&"install" | &"feature")) {
        return None;
    }
    Some(match answer(&Store::default(), &words) {
        Ok(said) => {
            println!("{said}");
            ExitCode::SUCCESS
        }
        Err(refusal) => {
            eprintln!("cavitas: {refusal}");
            ExitCode::from(2)
        }
    })
}

fn answer(store: &Store, words: &[&str]) -> Result<String> {
    match *words {
        ["install", zip] if !zip.starts_with('-') => {
            let feature = store.install(Path::new(zip))?;
            let (name, version) = (feature.manifest.name, feature.manifest.version);
            Ok(match feature.next {
                Some(next) => format!("{name} {next} is installed; it replaces {version} once it has started in a viewer"),
                None => format!("{name} {version} is installed"),
            })
        }
        ["feature", "list", "--json"] => Ok(Value::Array(store.installed()?.iter().map(|feature| feature.as_json()).collect()).to_string()),
        ["feature", "list"] => {
            let mut lines = Vec::new();
            for feature in store.installed()? {
                let version = feature.next.as_ref().unwrap_or(&feature.manifest.version);
                lines.push(format!("{}  {version}  {}  {}", feature.manifest.id, if feature.on { "on" } else { "off" }, feature.manifest.name));
            }
            Ok(if lines.is_empty() { "no feature is installed; cavitas install x.zip installs one".to_owned() } else { lines.join("\n") })
        }
        ["feature", turned @ ("on" | "off"), id] => {
            store.turn(id, turned == "on")?;
            Ok(format!("{id} is {turned}"))
        }
        ["feature", "remove", id] => {
            store.remove(id)?;
            Ok(format!("{id} is removed"))
        }
        ["feature", verb @ ("new" | "dev" | "pack"), ..] => refused(format!("feature {verb} needs the cavitas Python package: pip install cavitas")),
        _ => refused(USAGE),
    }
}
