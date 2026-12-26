//! The Python of the app's features: a process a feature, asked in JSON-RPC, that is handed the coordinates on screen and
//! never opens a run (`spec/engine/workers.md`). Nothing here knows a command.
mod folders;
mod messages;
mod worker;

#[cfg(test)]
mod tests;

pub use folders::{Folder, Folders};
use messages::CANCELLED;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
pub use worker::Launch;
use worker::{Event, Worker};

/// How long a cancelled function has to stop before its process is given up.
const GRACE: Duration = Duration::from_millis(500);

#[derive(Debug, PartialEq)]
pub enum Failure {
    Cancelled,
    /// The viewer's coordinates changed after these were written.
    Stale,
    /// The sentence to show.
    Failed(String),
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Failure::Cancelled => "cancelled",
            Failure::Stale => "the coordinates on screen changed while this was worked out",
            Failure::Failed(sentence) => sentence,
        })
    }
}

/// What a page asks for: `work` is its own name for it, `viewer` the picture it is about, and `snapshot` a number that grows
/// whenever that picture's coordinates change.
pub struct Ask {
    pub work: String,
    pub viewer: String,
    pub snapshot: u64,
    pub feature: String,
    pub command: String,
    /// How a sentence names this work: `the cavity search`.
    pub label: String,
    pub parameters: Value,
}

/// The files of a set of coordinates, and what a request says of them.
#[derive(Clone, Debug)]
pub struct Coordinates {
    pub run: String,
    pub first: usize,
    pub last: usize,
    pub symbols: Vec<String>,
}

/// The files `Coordinates` names, in the folder they are written to.
pub const POSITIONS: &str = "positions.npy";
pub const CELLS: &str = "cells.npy";
pub const SPECIES: &str = "species.npy";

/// One feature's process: started by the first request or before it, and again by the next request once it has ended.
struct Host {
    /// Which version of the feature this is, where it has been installed.
    version: String,
    launch: Arc<Launch>,
    current: Mutex<Option<Arc<Worker>>>,
}

impl Host {
    fn worker(&self) -> Arc<Worker> {
        let mut current = lock(&self.current);
        match current.as_ref().filter(|worker| worker.takes_requests()) {
            Some(worker) => worker.clone(),
            None => current.insert(Worker::start(self.launch.clone())).clone(),
        }
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        if let Some(worker) = lock(&self.current).take() {
            worker.close();
        }
    }
}

struct Work {
    viewer: String,
    snapshot: u64,
    cancelled: AtomicBool,
    events: Sender<Event>,
}

impl Work {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
        let _ = self.events.send(Event::Cancelled);
    }
    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

#[derive(Default)]
struct Works {
    running: HashMap<String, Arc<Work>>,
    /// Cancelled before they arrived: two messages of a page may overtake each other.
    early: Vec<String>,
    newest: HashMap<String, u64>,
}

/// The last coordinates written, for the next request about the same.
struct Kept {
    key: String,
    number: u64,
    coordinates: Coordinates,
    folder: Folder,
}

pub struct Hosts {
    hosts: Mutex<HashMap<String, Arc<Host>>>,
    works: Mutex<Works>,
    folders: Arc<Folders>,
    kept: Mutex<Option<Kept>>,
    ids: AtomicU64,
    snapshots: AtomicU64,
}

fn lock<T>(held: &Mutex<T>) -> MutexGuard<'_, T> {
    held.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Hosts {
    pub fn new(temporary: &Path) -> std::io::Result<Hosts> {
        Ok(Hosts {
            hosts: Mutex::default(),
            works: Mutex::default(),
            folders: Folders::new(temporary)?,
            kept: Mutex::default(),
            ids: AtomicU64::new(1),
            snapshots: AtomicU64::new(1),
        })
    }

    /// Answer `feature`'s commands with the process `launch` describes.
    pub fn add(&self, feature: &str, launch: Arc<Launch>) {
        self.add_version(feature, "", launch);
    }

    /// Answer them with the process of one installed version; that of the same version goes on.
    pub fn add_version(&self, feature: &str, version: &str, launch: Arc<Launch>) {
        let mut hosts = lock(&self.hosts);
        if version.is_empty() || hosts.get(feature).is_none_or(|host| host.version != version) {
            hosts.insert(feature.to_owned(), Arc::new(Host { version: version.to_owned(), launch, current: Mutex::default() }));
        }
    }

    /// End `feature`'s process; its requests fail, and later ones find no Python.
    pub fn remove(&self, feature: &str) {
        lock(&self.hosts).remove(feature);
    }

    /// Start `feature`'s process now, so its first request finds it ready.
    pub fn warm(&self, feature: &str) {
        if let Some(host) = lock(&self.hosts).get(feature).cloned() {
            host.worker();
        }
    }

    /// Stop the work the page calls `work`; its `compute` answers `Cancelled`.
    pub fn cancel(&self, work: &str) {
        let mut works = lock(&self.works);
        match works.running.get(work) {
            Some(running) => running.cancel(),
            None => {
                works.early.push(work.to_owned());
                if works.early.len() > 64 {
                    works.early.remove(0);
                }
            }
        }
    }

    /// The pictures `viewer` answers for are gone: stop their work and let their coordinates go.
    pub fn forget(&self, viewer: impl Fn(&str) -> bool, coordinates: impl Fn(&str) -> bool) {
        let mut works = lock(&self.works);
        works.running.values().filter(|work| viewer(&work.viewer)).for_each(|work| work.cancel());
        works.newest.retain(|name, _| !viewer(name));
        drop(works);
        let mut kept = lock(&self.kept);
        if kept.as_ref().is_some_and(|kept| coordinates(&kept.key)) {
            *kept = None;
        }
    }

    /// End every process and remove every folder; the app is closing.
    pub fn close(&self) {
        self.forget(|_| true, |_| true);
        lock(&self.hosts).clear();
        self.folders.remove();
    }

    /// Run a command and answer with its result as one block of bytes (`packed`). `write` puts the coordinates named `key`
    /// into a folder, and stops when what it is given says so; it is not called for the coordinates of the request before.
    pub fn compute(
        &self,
        ask: Ask,
        key: &str,
        write: impl FnOnce(&Path, &dyn Fn() -> bool) -> Result<Coordinates, String>,
        progress: impl Fn(f64, f64),
    ) -> Result<Vec<u8>, Failure> {
        let (events, heard) = channel();
        let work = self.begin(&ask, events)?;
        let answer = self.run(&ask, &work, &heard, key, write, progress);
        let mut works = lock(&self.works);
        works.running.remove(&ask.work);
        match answer {
            _ if work.is_cancelled() => Err(Failure::Cancelled),
            Ok(_) if works.newest.get(&ask.viewer).is_some_and(|&newest| newest > ask.snapshot) => Err(Failure::Stale),
            answer => answer,
        }
    }

    fn begin(&self, ask: &Ask, events: Sender<Event>) -> Result<Arc<Work>, Failure> {
        let mut works = lock(&self.works);
        if let Some(at) = works.early.iter().position(|early| *early == ask.work) {
            works.early.remove(at);
            return Err(Failure::Cancelled);
        }
        if works.running.contains_key(&ask.work) {
            return Err(Failure::Failed(format!("{} was asked for twice under one name", ask.label)));
        }
        let newest = works.newest.entry(ask.viewer.clone()).or_default();
        if ask.snapshot < *newest {
            return Err(Failure::Stale);
        }
        *newest = ask.snapshot;
        works.running.values().filter(|old| old.viewer == ask.viewer && old.snapshot < ask.snapshot).for_each(|old| old.cancel());
        let work = Arc::new(Work { viewer: ask.viewer.clone(), snapshot: ask.snapshot, cancelled: AtomicBool::new(false), events });
        works.running.insert(ask.work.clone(), work.clone());
        Ok(work)
    }

    fn run(
        &self,
        ask: &Ask,
        work: &Work,
        heard: &Receiver<Event>,
        key: &str,
        write: impl FnOnce(&Path, &dyn Fn() -> bool) -> Result<Coordinates, String>,
        progress: impl Fn(f64, f64),
    ) -> Result<Vec<u8>, Failure> {
        let host = lock(&self.hosts).get(&ask.feature).cloned();
        let host = host.ok_or_else(|| Failure::Failed(format!("the app has no Python for {}, which asked for {}", ask.feature, ask.label)))?;
        let worker = host.worker();
        let (folder, number, coordinates) = self.coordinates(work, key, write).map_err(Failure::Failed)?;
        let params = json!({
            "feature": ask.feature, "command": ask.command, "parameters": ask.parameters,
            "run": coordinates.run, "snapshot": number, "first": coordinates.first, "last": coordinates.last, "symbols": coordinates.symbols,
            "folder": folder.path, "positions": POSITIONS, "cells": CELLS, "species": SPECIES,
        });
        let result = self.wait(&host, worker, &ask.label, &params, work, heard, progress)?;
        packed(&result, &folder.path).map_err(|why| Failure::Failed(format!("{}'s answer could not be read: {why}", ask.label)))
    }

    /// The coordinates `key` names in a folder of this request's own.
    fn coordinates(
        &self,
        work: &Work,
        key: &str,
        write: impl FnOnce(&Path, &dyn Fn() -> bool) -> Result<Coordinates, String>,
    ) -> Result<(Folder, u64, Coordinates), String> {
        let folder = self.folders.folder().map_err(|error| error.to_string())?;
        if let Some(kept) = lock(&self.kept).as_ref().filter(|kept| kept.key == key) {
            kept.folder.share(&folder).map_err(|error| error.to_string())?;
            return Ok((folder, kept.number, kept.coordinates.clone()));
        }
        let coordinates = write(&folder.path, &|| work.is_cancelled())?;
        let number = self.snapshots.fetch_add(1, Ordering::Relaxed);
        let again = self.folders.folder().and_then(|again| folder.share(&again).map(|()| again));
        if let Ok(again) = again {
            *lock(&self.kept) = Some(Kept { key: key.to_owned(), number, coordinates: coordinates.clone(), folder: again });
        }
        Ok((folder, number, coordinates))
    }

    #[allow(clippy::too_many_arguments)]
    fn wait(
        &self,
        host: &Host,
        worker: Arc<Worker>,
        label: &str,
        params: &Value,
        work: &Work,
        heard: &Receiver<Event>,
        progress: impl Fn(f64, f64),
    ) -> Result<Value, Failure> {
        let id = self.ids.fetch_add(1, Ordering::Relaxed);
        let mut asked = false;
        let mut given_up_at = None;
        worker.when_ready(&work.events);
        loop {
            let event = match given_up_at {
                None => heard.recv().ok(),
                Some(at) => heard.recv_timeout(Instant::saturating_duration_since(&at, Instant::now())).ok(),
            };
            match event {
                Some(Event::Ready) => {
                    worker.ask(id, params, &work.events);
                    asked = true;
                }
                Some(Event::Progress(done, total)) if given_up_at.is_none() => progress(done, total),
                Some(Event::Progress(..)) => {}
                Some(Event::Answered(Ok(result))) => return Ok(result),
                Some(Event::Answered(Err(refusal))) if refusal.code == CANCELLED => return Err(Failure::Cancelled),
                Some(Event::Answered(Err(refusal))) => return Err(Failure::Failed(refusal.message)),
                Some(Event::NotStarted(why)) => return Err(Failure::Failed(why)),
                Some(Event::Stopped(last)) => return Err(Failure::Failed(format!("{label} stopped: {last}"))),
                Some(Event::Cancelled) if !asked => return Err(Failure::Cancelled),
                Some(Event::Cancelled) => {
                    worker.cancel(id);
                    given_up_at.get_or_insert_with(|| Instant::now() + GRACE);
                }
                None => {
                    worker.retire(id);
                    host.worker();
                    return Err(Failure::Cancelled);
                }
            }
        }
    }
}

/// A result as one block of bytes: the length of a JSON text as a little-endian `u32`, the text, and the `.npy` files it
/// names, the first at the next multiple of 64 bytes and each other at the next after it. The text holds `values` and
/// `layers` as the function gave them, and `arrays` and `layerArrays` with each name's `[start, length]`, counted from the
/// first file.
fn packed(result: &Value, folder: &Path) -> Result<Vec<u8>, String> {
    let mut files = Vec::new();
    let mut size = 0;
    let mut placed = |kind: &str| -> Result<Value, String> {
        let mut places = serde_json::Map::new();
        for (name, file) in result[kind].as_object().into_iter().flatten() {
            let file = file.as_str().filter(|file| !file.contains(['/', '\\', ':'])).ok_or("an array names no file of its own folder")?;
            let bytes = std::fs::read(folder.join(file)).map_err(|error| format!("{file}: {error}"))?;
            places.insert(name.clone(), json!([size, bytes.len()]));
            size += bytes.len().next_multiple_of(64);
            files.push(bytes);
        }
        Ok(Value::Object(places))
    };
    let (arrays, layer_arrays) = (placed("arrays")?, placed("layerArrays")?);
    let text = json!({"values": result["values"], "layers": result["layers"], "arrays": arrays, "layerArrays": layer_arrays}).to_string();
    let mut block = Vec::with_capacity(4 + text.len() + 64 + size);
    block.extend((text.len() as u32).to_le_bytes());
    block.extend(text.as_bytes());
    block.resize(block.len().next_multiple_of(64), b' ');
    for bytes in files {
        block.extend(bytes);
        block.resize(block.len().next_multiple_of(64), 0);
    }
    Ok(block)
}
