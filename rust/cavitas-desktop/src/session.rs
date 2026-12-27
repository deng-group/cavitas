//! An opened input owns its document, indexed source, bounded stream and opaque cache.
use cavitas_core::{Error, FrameSource, Result};
use cavitas_io::{
    desktop::Input,
    identity::{run_id, stream_digest},
};
use cavitas_scene::Opened;
use cavitas_store::{disk::Disk, stream::Stream};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};

/// The packed polyhedra reply the page reads, and the pages its large columns are on.
type PolyhedraReply = (Arc<Vec<u8>>, Arc<std::collections::BTreeMap<String, Vec<u8>>>);

/// A scene's polyhedra, left for later when it was opened: what they are built from, and the reply once asked for.
struct Polyhedra {
    input: Option<cavitas_scene::PolyhedraInput>,
    reply: Option<PolyhedraReply>,
}

/// The run's identity, found after the session opened: the RunId of every input byte, and with it the cache a
/// streamed run's pieces are kept in (spec/desktop/launch.md, "Selections wait for the run's identity").
#[derive(Default)]
pub struct Identity {
    pub run: Option<String>,
    pub cache: Option<Arc<Disk>>,
    /// Why the cache was refused (a layout that does not match), with its remedy; the scene is drawn without it.
    pub refused: Option<String>,
    pub done: bool,
}

pub struct Session {
    pub id: String,
    /// The run's identity, filled in by a thread of its own once every input byte is hashed.
    pub identity: Arc<(Mutex<Identity>, std::sync::Condvar)>,
    pub path: PathBuf,
    opened: Opened,
    encoding: Mutex<()>,
    polyhedra: Mutex<Polyhedra>,
}
/// A session is read as the scene it opened.
impl std::ops::Deref for Session {
    type Target = Opened;
    fn deref(&self) -> &Opened {
        &self.opened
    }
}
impl Session {
    pub fn open(path: &Path, cache_root: &Path) -> Result<Self> {
        Self::with_topology(path, None, cache_root)
    }
    pub fn with_topology(path: &Path, topology: Option<&Path>, cache_root: &Path) -> Result<Self> {
        Self::with_cancellation(path, topology, cache_root, None)
    }
    /// A closed opening stops between the reader, topology, and packing stages; no session is published for it.
    pub fn with_cancellation(path: &Path, topology: Option<&Path>, cache_root: &Path, cancelled: Option<&AtomicBool>) -> Result<Self> {
        let check = || if cancelled.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            Err(Error::Refused("opening was cancelled; the tab was closed".into()))
        } else { Ok(()) };
        check()?;
        let mut stages = cavitas_core::stages::Stages::start("open");
        let mut paths = vec![path.to_path_buf()];
        if let Some(topology) = topology {
            paths.push(topology.to_owned());
        }
        // Every input byte is hashed for the RunId on a thread of its own, while the file is parsed and its scene
        // built; nothing before the cache needs it.
        let hashing = {
            let paths = paths.clone();
            std::thread::spawn(move || paths.iter().map(|p| stream_digest(p)).collect::<Result<Vec<_>>>())
        };
        let input = Arc::new(
            if let Some(topology) = topology { Input::with_topology(path, topology) } else { Input::open(path) }
                .map_err(|e| {
                    let (shown, said) = (path.display().to_string(), e.to_string());
                    let reason = said.strip_prefix(&format!("{shown}: ")).unwrap_or(&said).replace(&shown, "it");
                    Error::Refused(format!("cannot open {shown}: {reason}; check the file path, format and matching topology"))
                })?,
        );
        stages.mark("read and index");
        check()?;
        // The session's own name, apart from the RunId, so nothing waits on the hash for it.
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let id = cavitas_io::identity::file_digest(
            format!(
                "{}:{}:{:?}:{}",
                path.display(),
                std::process::id(),
                std::time::SystemTime::now(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )
            .as_bytes(),
        );
        let mut opened = Opened::new(input.clone(), &id, check)?;
        let polyhedra = Polyhedra { input: opened.polyhedra.take(), reply: None };
        let layout = opened.stream.as_ref().map(layout_digest);
        // The RunId and the cache it names are found behind the open: the hash started on its own thread before
        // the file was read, and the cache needs it. Until they are known the stream's pieces are built without
        // the cache, and a message naming atoms waits for the RunId.
        let identity: Arc<(Mutex<Identity>, std::sync::Condvar)> = Arc::default();
        {
            let identity = identity.clone();
            let cache_root = cache_root.to_owned();
            let (frames, sites) = (input.frames(), input.sites());
            std::thread::spawn(move || {
                let found = (|| -> Result<Identity> {
                    let inputs = hashing.join().map_err(|_| Error::Refused("hashing the input failed; open the file again".into()))??;
                    let run = run_id(&inputs).0;
                    let mut found = Identity { run: Some(run.clone()), ..Identity::default() };
                    if let Some(layout) = layout {
                        let sources: Vec<_> = paths.iter().zip(&inputs).map(|(p, (digest, bytes))| json!({"name":p.file_name().unwrap_or_default().to_string_lossy(),"sha256":digest,"bytes":bytes})).collect();
                        match Disk::open(&cache_root, &run, &json!({"schema":"cavitas-store/1","run":run,"frames":frames,"sites":sites,"layout":layout,"sources":sources})) {
                            Ok(disk) => found.cache = Some(Arc::new(disk)),
                            Err(refusal) => found.refused = Some(refusal.to_string()),
                        }
                    }
                    Ok(found)
                })();
                let (state, settled) = &*identity;
                if let Ok(mut held) = state.lock() {
                    *held = found.unwrap_or_else(|error| Identity { refused: Some(error.to_string()), ..Identity::default() });
                    held.done = true;
                }
                settled.notify_all();
            });
        }
        Ok(Self {
            id,
            identity,
            path: path.to_owned(),
            opened,
            encoding: Mutex::new(()),
            polyhedra: Mutex::new(polyhedra),
        })
    }
    /// The RunId once it is known; `None` while the input is still being hashed.
    pub fn run(&self) -> Option<String> {
        self.identity.0.lock().ok().and_then(|held| held.run.clone())
    }

    /// The run's identity as it stands: its RunId, whether it is still being found, and why the cache was refused.
    pub fn identity_state(&self) -> Value {
        let held = self.identity.0.lock();
        match held {
            Ok(held) => json!({"run": held.run, "pending": !held.done, "cacheRefused": held.refused}),
            Err(_) => json!({"run": null, "pending": false, "cacheRefused": "the identity lock failed; open the file again"}),
        }
    }

    /// Wait until the run's identity is found, for what cannot go on without it (an export, a check).
    pub fn wait_identity(&self) -> Option<String> {
        let (state, settled) = &*self.identity;
        let held = state.lock().ok()?;
        let held = settled.wait_while(held, |held| !held.done).ok()?;
        held.run.clone()
    }

    fn cache(&self) -> Option<Arc<Disk>> {
        self.identity.0.lock().ok().and_then(|held| held.cache.clone())
    }

    /// The packed polyhedra reply and its pages, built on the first request and kept; a second request waits for
    /// the first build rather than starting another. `None` when the document carries its polyhedra itself.
    fn polyhedra_reply(&self) -> Result<Option<PolyhedraReply>> {
        let mut state = self.polyhedra.lock().map_err(|_| Error::Refused("the polyhedra build failed; open the file again".into()))?;
        if let Some(reply) = &state.reply {
            return Ok(Some(reply.clone()));
        }
        let Some(input) = &state.input else { return Ok(None) };
        let columns = cavitas_scene::polyhedra_columns(input);
        let (reply, pages) = cavitas_scene::pack::display_polyhedra(&columns, self.pages.pieces, &self.id)?;
        let built = (
            Arc::new(serde_json::to_vec(&reply).map_err(|e| Error::Refused(e.to_string()))?),
            Arc::new(pages.resources),
        );
        state.reply = Some(built.clone());
        Ok(Some(built))
    }

    /// The document with every layer in it, its polyhedra included: what an export writes, since nothing stands
    /// behind an exported page to build them (spec/desktop/launch.md).
    pub fn complete_document(&self) -> Result<Value> {
        let mut document = self.document.clone();
        let records = {
            let state = self.polyhedra.lock().map_err(|_| Error::Refused("the polyhedra build failed; open the file again".into()))?;
            state.input.as_ref().map(cavitas_scene::polyhedra_records)
        };
        if let Some(records) = records {
            let fields = document.as_object_mut().expect("the document is an object");
            fields.insert("polyhedra".into(), Value::Array(records));
            fields.remove("polyhedraBuilt");
        }
        Ok(document)
    }

    pub fn resource(&self, path: &str) -> Result<Vec<u8>> {
        if path == "opening.json" {
            return serde_json::to_vec(&self.document).map_err(|e| Error::Refused(e.to_string()));
        }
        if path == "document.json" {
            return serde_json::to_vec(&json!({"scene":self.complete_document()?})).map_err(|e| Error::Refused(e.to_string()));
        }
        if path == "polyhedra.json" {
            return match self.polyhedra_reply()? {
                Some((reply, _)) => Ok((*reply).clone()),
                None => Err(Error::Refused("this scene carries its polyhedra in its document; there is nothing to fetch".into())),
            };
        }
        if let Some(bytes) = self.pages.resources.get(path) {
            return Ok(bytes.clone());
        }
        if path.starts_with("scene/") {
            let late = self.polyhedra.lock().ok().and_then(|state| state.reply.as_ref().map(|(_, pages)| pages.clone()));
            if let Some(bytes) = late.as_ref().and_then(|pages| pages.get(path)) {
                return Ok(bytes.clone());
            }
        }
        let (stream, kind, a, b) = self.stream_piece(path)?;
        let _guard =
            self.encoding.lock().map_err(|_| Error::Refused("stream encoder interrupted; reopen the file".into()))?;
        let stored_kind = match kind {
            "whole" => "whole-cvw2",
            "boxes" => "boxes-cvb1",
            other => other,
        };
        let key = format!("{stored_kind}/{a}/{b}");
        let cache = self.cache();
        if let Some(cache) = &cache {
            if let Some(bytes) = cache.read(&key)? {
                return Ok(bytes);
            }
        }
        let bytes = stream.piece(kind, a, b)?;
        if let Some(cache) = &cache {
            cache.put(&key, &bytes)?;
        }
        Ok(bytes)
    }
}
fn layout_digest(stream: &Stream) -> String {
    // Python's json.dumps uses a space after commas, including the format list.
    let header =
        format!("[[\"CVC4\", \"CVS2\", \"CVG1\"], 64, {}, 64.0, {}]", stream.layout.chunk, stream.source.frames());
    let mut hash = Sha256::new();
    hash.update(header.as_bytes());
    for v in &stream.reference {
        hash.update(v.to_le_bytes());
    }
    for values in [&stream.layout.tile_of, &stream.layout.group_of_tile] {
        for &v in values {
            hash.update((v as i64).to_le_bytes());
        }
    }
    for &i in stream.units.iter().flatten() {
        hash.update((i as i64).to_le_bytes());
    }
    if stream.units.is_empty() {
        hash.update(0i64.to_le_bytes());
    }
    let mut start = 0;
    for unit in &stream.units {
        hash.update((start as i64).to_le_bytes());
        start += unit.len();
    }
    for group in &stream.layout.groups {
        for &v in group {
            hash.update((v as i64).to_le_bytes());
        }
    }
    cavitas_io::identity::hex(hash.finalize())
}
