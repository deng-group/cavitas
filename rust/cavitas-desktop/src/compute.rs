//! What the page asks a feature's Python for, about a file that is open here.
use crate::feature_host::{Ask, Hosts};
use crate::run_files::Frames;
use crate::session::Session;
use cavitas_features::python;
use serde::Deserialize;
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;

/// The built-in cavity search, whose process is started with the app: a search never waits for Python to start (user,
/// 2026-11-06: "cavity feature should be default imported in background in the app (thus alwaays hot loaded)").
pub const CAVITY: &str = "cavitas.cavity";
const CAVITY_MODULE: &str = "cavitas.studio.app_search";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    /// The page's name for this work, which `Hosts::cancel` takes and its progress carries.
    pub work: String,
    /// Which of the page's pictures of this file asks, and the number of its coordinates.
    pub viewer: String,
    pub snapshot: u64,
    pub feature: String,
    pub command: String,
    pub parameters: Value,
    #[serde(default)]
    pub frames: Frames,
}

/// The features the app comes with, their files under `temporary`.
pub fn hosts(temporary: &Path) -> std::io::Result<Hosts> {
    let hosts = Hosts::new(temporary)?;
    hosts.add(CAVITY, Arc::new(|| Ok(python::worker(&python::found()?, CAVITY_MODULE))));
    Ok(hosts)
}

/// Run a command on `session`'s coordinates and answer with its result as one block (`feature_host::packed`), or the sentence
/// to show.
pub fn compute(hosts: &Hosts, session: &Session, request: Request, progress: impl Fn(f64, f64)) -> Result<Vec<u8>, String> {
    let label = if request.feature == CAVITY { "the cavity search".into() } else { format!("\"{}\"", request.command) };
    let key = format!("{}/{}", session.id, serde_json::to_string(&request.frames).map_err(|error| error.to_string())?);
    let ask = Ask {
        work: request.work,
        viewer: format!("{}/{}", session.id, request.viewer),
        snapshot: request.snapshot,
        feature: request.feature,
        command: request.command,
        label,
        parameters: request.parameters,
    };
    let write = |folder: &Path, stopped: &dyn Fn() -> bool| session.write_run(folder, &request.frames, stopped).map_err(|error| error.to_string());
    hosts.compute(ask, &key, write, progress).map_err(|failure| failure.to_string())
}

/// The file opened as `session` is closed: stop the work on it and let its coordinates go.
pub fn closed(hosts: &Hosts, session: &str) {
    let of_it = |name: &str| name.starts_with(session);
    hosts.forget(of_it, of_it);
}
