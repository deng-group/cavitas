//! What the app's page asks about installed features: the card of a zip dropped on it, and Settings' switches
//! (`spec/engine/extensions.md`). The page runs the scripts; a feature's Python is a process here.
use crate::feature_host::Hosts;
use cavitas_features::{
    bundle::{Bundle, Manifest},
    python::feature_worker,
    store::Store,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc};

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
pub enum Ask {
    List,
    /// What the zip at `path` would install, or why it cannot.
    Look { path: PathBuf },
    Install { path: PathBuf },
    /// The page is about to run this version: its Python answers the feature's commands from now on.
    Start { feature: String, version: String },
    /// A waiting version started in a viewer, or did not.
    Settle { feature: String, version: String, started: bool },
    Turn { feature: String, on: bool },
    Remove { feature: String },
}

impl Ask {
    /// Whether it changes what every window runs.
    pub fn changes(&self) -> bool {
        !matches!(self, Ask::List | Ask::Look { .. } | Ask::Start { .. })
    }
}

pub fn answer(store: &Store, hosts: Option<&Hosts>, ask: Ask) -> Result<Value, String> {
    let stop = |feature: &str| hosts.into_iter().for_each(|hosts| hosts.remove(feature));
    let answered = match ask {
        Ask::List => store.installed().map(|held| Value::Array(held.iter().map(|feature| feature.as_json()).collect())),
        Ask::Look { path } => Bundle::open(&path).map(|bundle| {
            let Manifest { name, version, author, adds, module, .. } = bundle.manifest;
            json!({"name": name, "version": version, "author": author, "adds": adds, "python": module.is_some()})
        }),
        Ask::Install { path } => store.install(&path).map(|feature| feature.as_json()),
        Ask::Start { feature, version } => store.manifest(&feature, &version).map(|manifest| {
            let folder = store.folder_of(&feature, &version);
            match (hosts, manifest.module) {
                (Some(hosts), Some(_)) => hosts.add_version(&feature, &version, Arc::new(move || feature_worker(&folder).map_err(|refusal| refusal.to_string()))),
                _ => stop(&feature),
            }
            Value::Null
        }),
        Ask::Settle { feature, version, started } => {
            if !started {
                stop(&feature);
            }
            store.settle(&feature, &version, started).map(|()| Value::Null)
        }
        Ask::Turn { feature, on } => {
            if !on {
                stop(&feature);
            }
            store.turn(&feature, on).map(|()| Value::Null)
        }
        Ask::Remove { feature } => {
            stop(&feature);
            store.remove(&feature).map(|()| Value::Null)
        }
    };
    answered.map_err(|refusal| refusal.to_string())
}
