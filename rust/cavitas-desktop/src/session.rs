//! An opened input owns its document, indexed source, bounded stream and opaque cache.
use base64::{engine::general_purpose::STANDARD, Engine};
use cavitas_core::{Error, FrameSource, Result};
use cavitas_io::{
    desktop::Input,
    identity::{run_id, stream_digest},
};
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
    pub document: Value,
    pub stream: Option<Stream>,
    pub input: Arc<Input>,
    pub pages: cavitas_scene::pack::Pages,
    pub variable_cell: bool,
    /// A run whose cell changes: its periodic context, laid out once for every frame (`run_context.rs`).
    run_context: Option<crate::run_context::RunContext>,
    /// A run whose cell changes: every frame's cell as read, and its spline fit for each damping asked for
    /// (`smooth_frames::fitted_cells`), fitted once.
    cells: Vec<crate::smooth_frames::Lattice>,
    fitted: Mutex<std::collections::HashMap<usize, Arc<Vec<crate::smooth_frames::Lattice>>>>,
    /// A run whose cell changes: every pair any of its frames bonds, which every frame is drawn with.
    topology: Vec<[u32; 2]>,
    encoding: Mutex<()>,
    polyhedra: Mutex<Polyhedra>,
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
                    Error::Refused(format!(
                        "cannot open {}: {e}; check the file path, format and matching topology",
                        path.display()
                    ))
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
        let mut variable_cell = false;
        // A cell that moves by less than a millionth of an angstrom is the same cell written again: a run whose
        // writer rounds it differently each frame is still streamed and its cavities followed.
        let same_cell = |cell: &cavitas_core::Cell, first: &cavitas_core::Cell| {
            cell.periodic == first.periodic
                && cell.origin.iter().zip(&first.origin).all(|(a, b)| (a - b).abs() <= 1e-6)
                && cell.lattice.iter().flatten().zip(first.lattice.iter().flatten()).all(|(a, b)| (a - b).abs() <= 1e-6)
        };
        for frame in 1..input.frames() {
            if !same_cell(&input.cell_at(frame)?, &input.first.cell) {
                variable_cell = true;
                break;
            }
        }
        // A run whose cell changes keeps every frame's cell, which its smoothing fits as one curve.
        let cells = if variable_cell {
            (0..input.frames()).map(|frame| input.cell_at(frame).map(|cell| cell.lattice)).collect::<Result<Vec<_>>>()?
        } else {
            Vec::new()
        };
        stages.mark("cell scan");
        check()?;
        // A run whose cell changes is one scene a frame, each bonded by the run's one plan: every pair any frame bonds.
        let topology = if variable_cell {
            let reader = input.clone();
            crate::run_context::run_topology(input.as_ref(), move |frame| cavitas_scene::bond_pairs(&reader.frame(frame)?.0))?
        } else {
            Vec::new()
        };
        stages.mark("run bonds");
        check()?;
        let built = if input.frames() > 1 && !variable_cell {
            cavitas_scene::canonical::streamed(&input.first)?
        } else if variable_cell {
            cavitas_scene::build_columns_with_topology(&input.first, "", &topology)?
        } else {
            cavitas_scene::build_columns(&input.first, "")?
        };
        stages.mark("scene");
        check()?;
        let mut document = built.document;
        let columns = built.columns;
        // A run whose cell changes is one scene a frame; its periodic context is the run's, the same at every frame.
        let run_context = if variable_cell {
            let context = crate::run_context::RunContext::read(input.as_ref(), &built.units, &id)?;
            document["periodicContext"] = context.frame(input.as_ref(), 0, &built.reference, &input.first.cell.lattice)?;
            Some(context)
        } else {
            None
        };
        stages.mark("run context");
        check()?;
        let polyhedra = Polyhedra { input: built.polyhedra, reply: None };
        let stream = if input.frames() > 1 && !variable_cell {
            Some(Stream::new(input.clone(), built.reference, built.units.into_iter().filter(|u| u.len() > 1).collect()))
        } else {
            None
        };
        let mut layout = None;
        if let Some(s) = &stream {
            let meta = s.layout.document(input.frames(), &id);
            document["frames"] = json!({"count":input.frames(),"sites":input.sites(),"positions":STANDARD.encode(s.reference.iter().flat_map(|v|(*v as f32).to_le_bytes()).collect::<Vec<_>>()),
                "fps":12,"autoplay":false,"mode":"loop","movingFramework":true,"reference":0,"stream":meta,"labels":[],"steps":[],"interpolate":true});
            let mut required = Vec::new();
            if let Some(columns) = &columns {
                for (&[start, end], image) in columns.crossing.ends.iter().zip(&columns.crossing.image) {
                    required.push(json!({"site":end,"image":image}));
                    required.push(json!({"site":start,"image":image.map(|v| -v)}));
                }
            } else {
                for b in document["crossBonds"].as_array().unwrap() {
                    let image = b["image"].as_array().unwrap();
                    required.push(json!({"site":b["end"],"image":image}));
                    required.push(
                        json!({"site":b["start"],"image":image.iter().map(|v|-v.as_i64().unwrap()).collect::<Vec<_>>()}),
                    );
                }
            }
            document["periodicContext"] =
                cavitas_scene::context::reference(&s.reference, &input.first.cell.lattice, &s.units);
            document["periodicContext"]["required"] = json!(required);
            layout = Some(layout_digest(s));
        }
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
        stages.mark("stream and context");
        check()?;
        let (document, pages) = match columns {
            Some(columns) => cavitas_scene::pack::display_columns(document, columns, &id)?,
            None => cavitas_scene::pack::display(document, &id)?,
        };
        stages.mark("pack");
        check()?;
        Ok(Self {
            id,
            identity,
            path: path.to_owned(),
            document,
            stream,
            input,
            pages,
            variable_cell,
            run_context,
            cells,
            fitted: Mutex::default(),
            topology,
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

    /// Frame `frame`'s scene, drawn in its cell fitted with `damping` (`smooth_frames.rs`; 1 or less is the frame as
    /// read). Only a run whose cell changes is a scene a frame; any other run's frames are streamed.
    pub fn frame_document(&self, frame: usize, damping: usize) -> Result<Value> {
        let (mut structure, _) = self.input.frame(frame)?;
        if damping > 1 && self.variable_cell {
            // Each atom at its own fractional coordinates, in the cell's spline fit (`smooth_frames.rs`).
            let cell = self.fitted_cells(damping).get(frame).copied().ok_or_else(|| Error::Refused(format!("frame {frame} is past the run's end")))?;
            structure.sites.cartesian = crate::smooth_frames::in_cell(&structure.sites.cartesian, &structure.cell.lattice, &cell);
            structure.cell.lattice = cell;
        }
        // Every frame bonded by the run's one plan, so no bond or copy comes and goes between frames (`run_topology`).
        let built = if self.variable_cell {
            cavitas_scene::build_with_topology(&structure, "", &self.topology)?
        } else {
            cavitas_scene::build(&structure, "")?
        };
        let mut document = built.document;
        if let Some(context) = &self.run_context {
            document["periodicContext"] = context.frame(self.input.as_ref(), frame, &built.reference, &structure.cell.lattice)?;
        }
        Ok(document)
    }
    /// Every frame's cell fitted with `damping` (`smooth_frames::fitted_cells`), fitted on the first ask and kept.
    fn fitted_cells(&self, damping: usize) -> Arc<Vec<crate::smooth_frames::Lattice>> {
        let mut held = self.fitted.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        held.entry(damping).or_insert_with(|| Arc::new(crate::smooth_frames::fitted_cells(&self.cells, damping))).clone()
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
        let parts: Vec<_> = path.split('/').collect();
        if parts.len() != 3
            || !parts[1..].iter().all(|p| !p.is_empty() && p.len() < 12 && p.bytes().all(|b| b.is_ascii_digit()))
        {
            return Err(Error::Refused(format!("invalid resource {path}; use the document's kind/index/group paths")));
        }
        let kind = parts[0];
        let a: usize = parts[1]
            .parse()
            .map_err(|_| Error::Refused("resource index overflows; use the matching document".into()))?;
        let b: usize = parts[2]
            .parse()
            .map_err(|_| Error::Refused("resource group overflows; use the matching document".into()))?;
        let stream = self
            .stream
            .as_ref()
            .ok_or_else(|| Error::Refused("this scene has no trajectory resources; open a trajectory".into()))?;
        let _guard =
            self.encoding.lock().map_err(|_| Error::Refused("stream encoder interrupted; reopen the file".into()))?;
        let count = self.input.frames();
        let levels = (count as f64 / 64.0).max(1.0).log2().ceil() as usize;
        let valid = match kind {
            "chunk" => a < count.div_ceil(stream.layout.chunk) && b < stream.layout.groups.len(),
            "frame" => a < count && b < stream.layout.groups.len(),
            "whole" => a < count && b == 0,
            "boxes" | "gaps" => a < count.div_ceil(64) && b == 0,
            "shifts" => a <= levels && b < count.div_ceil(64 * (1 << a)),
            _ => false,
        };
        if !valid {
            return Err(Error::Refused(format!(
                "resource {path} outside run layout; use this document's frame/group counts"
            )));
        }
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
