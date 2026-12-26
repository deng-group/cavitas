//! An input opened as a scene: its document and pages, the stream its frames are read from, and, for a run whose cell
//! changes, one scene a frame. The app's session and the browser's reader both open a file through it, so a file is
//! the same scene in either.
use crate::{pack::Pages, run_context::RunContext, smooth_frames::{self, Lattice}, PolyhedraInput};
use base64::{engine::general_purpose::STANDARD, Engine};
use cavitas_core::{Cell, Error, FrameSource, Result};
use cavitas_io::desktop::Input;
use cavitas_store::stream::Stream;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{Arc, Mutex}};

pub struct Opened {
    pub document: Value,
    pub stream: Option<Stream>,
    pub input: Arc<Input>,
    pub pages: Pages,
    pub variable_cell: bool,
    /// What the polyhedra are built from where the document says they are not built.
    pub polyhedra: Option<PolyhedraInput>,
    /// A run whose cell changes: its periodic context, laid out once for every frame (`run_context.rs`).
    run_context: Option<RunContext>,
    /// A run whose cell changes: every frame's cell as read, and its spline fit for each damping asked for
    /// (`smooth_frames::fitted_cells`), fitted once.
    cells: Vec<Lattice>,
    fitted: Mutex<HashMap<usize, Arc<Vec<Lattice>>>>,
    /// A run whose cell changes: every pair any of its frames bonds, which every frame is drawn with.
    topology: Vec<[u32; 2]>,
}

/// A cell that moves by less than a millionth of an angstrom is the same cell written again: a run whose writer rounds
/// it differently each frame is still streamed and its cavities followed.
fn same_cell(cell: &Cell, first: &Cell) -> bool {
    cell.periodic == first.periodic
        && cell.origin.iter().zip(&first.origin).all(|(a, b)| (a - b).abs() <= 1e-6)
        && cell.lattice.iter().flatten().zip(first.lattice.iter().flatten()).all(|(a, b)| (a - b).abs() <= 1e-6)
}

impl Opened {
    /// Build `input`'s scene; `id` names it in the resources it is read by, and `check` is asked between the stages
    /// whether to go on.
    pub fn new(input: Arc<Input>, id: &str, check: impl Fn() -> Result<()>) -> Result<Self> {
        let mut stages = cavitas_core::stages::Stages::start("open");
        let mut variable_cell = false;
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
            crate::run_context::run_topology(input.as_ref(), |frame| crate::bond_pairs(&input.frame(frame)?.0))?
        } else {
            Vec::new()
        };
        stages.mark("run bonds");
        check()?;
        let built = if input.frames() > 1 && !variable_cell {
            crate::canonical::streamed(&input.first)?
        } else if variable_cell {
            crate::build_columns_with_topology(&input.first, "", &topology)?
        } else {
            crate::build_columns(&input.first, "")?
        };
        stages.mark("scene");
        check()?;
        let mut document = built.document;
        let columns = built.columns;
        // A run whose cell changes is one scene a frame; its periodic context is the run's, the same at every frame.
        let run_context = if variable_cell {
            let context = RunContext::read(input.as_ref(), &built.units, id)?;
            document["periodicContext"] = context.frame(input.as_ref(), 0, &built.reference, &input.first.cell.lattice)?;
            Some(context)
        } else {
            None
        };
        stages.mark("run context");
        check()?;
        let stream = if input.frames() > 1 && !variable_cell {
            let units: Vec<_> = built.units.into_iter().filter(|unit| unit.len() > 1).collect();
            let paths = crate::context::paths(input.as_ref(), &built.reference, units.clone())?;
            document["periodicContext"] = crate::context::streamed(input.as_ref(), &built.reference, &units, &paths);
            Some(Stream::new(input.clone(), built.reference, paths.units))
        } else {
            None
        };
        if let Some(s) = &stream {
            let meta = s.layout.document(input.frames(), id);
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
            document["periodicContext"]["required"] = json!(required);
        }
        stages.mark("stream and context");
        check()?;
        let (document, pages) = match columns {
            Some(columns) => crate::pack::display_columns(document, columns, id)?,
            None => crate::pack::display(document, id)?,
        };
        stages.mark("pack");
        check()?;
        Ok(Self {
            document,
            stream,
            input,
            pages,
            variable_cell,
            polyhedra: built.polyhedra,
            run_context,
            cells,
            fitted: Mutex::default(),
            topology,
        })
    }

    /// Frame `frame`'s scene, drawn in its cell fitted with `damping` (`smooth_frames.rs`; 1 or less is the frame as
    /// read). Only a run whose cell changes is a scene a frame; any other run's frames are streamed.
    pub fn frame_document(&self, frame: usize, damping: usize) -> Result<Value> {
        let structure = self.frame_structure(frame, damping)?;
        // Every frame bonded by the run's one plan, so no bond or copy comes and goes between frames (`run_topology`).
        let built = if self.variable_cell {
            crate::build_with_topology(&structure, "", &self.topology)?
        } else {
            crate::build(&structure, "")?
        };
        let mut document = built.document;
        if let Some(context) = &self.run_context {
            document["periodicContext"] = context.frame(self.input.as_ref(), frame, &built.reference, &structure.cell.lattice)?;
        }
        Ok(document)
    }

    /// Frame `frame` in the cell it is drawn in: each atom at its own fractional coordinates, in the cell's spline fit
    /// (`smooth_frames.rs`).
    fn frame_structure(&self, frame: usize, damping: usize) -> Result<cavitas_io::Structure> {
        let (mut structure, _) = self.input.frame(frame)?;
        if damping > 1 && self.variable_cell {
            let cell = self.cell_drawn(frame, damping)?;
            structure.sites.cartesian = smooth_frames::in_cell(&structure.sites.cartesian, &structure.cell.lattice, &cell);
            structure.cell.lattice = cell;
        }
        Ok(structure)
    }

    /// The cell frame `frame` is drawn in when a changing cell is smoothed over `damping` frames.
    pub fn cell_drawn(&self, frame: usize, damping: usize) -> Result<Lattice> {
        if damping <= 1 || !self.variable_cell {
            return Ok(self.input.cell_at(frame)?.lattice);
        }
        self.fitted_cells(damping).get(frame).copied().ok_or_else(|| Error::Refused(format!("frame {frame} is past the run's end")))
    }

    /// Every site's coordinates in frame `frame`, and its cell: as they are drawn, or as the file gives them.
    pub fn coordinates(&self, frame: usize, damping: usize, as_read: bool) -> Result<(Vec<f64>, Lattice)> {
        if as_read {
            let (structure, _) = self.input.frame(frame)?;
            return Ok((structure.sites.cartesian, structure.cell.lattice));
        }
        if let Some(stream) = &self.stream {
            return Ok((stream.placed(frame)?, self.input.cell().lattice));
        }
        let structure = self.frame_structure(frame, damping)?;
        let topology = self.variable_cell.then_some(self.topology.as_slice());
        Ok((crate::placed(&structure, topology)?, structure.cell.lattice))
    }

    /// Every frame's cell fitted with `damping` (`smooth_frames::fitted_cells`), fitted on the first ask and kept.
    fn fitted_cells(&self, damping: usize) -> Arc<Vec<Lattice>> {
        let mut held = self.fitted.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        held.entry(damping).or_insert_with(|| Arc::new(smooth_frames::fitted_cells(&self.cells, damping))).clone()
    }

    /// The stream, and which of its pieces `path` names: its kind and its two numbers, checked against the run.
    pub fn stream_piece<'a>(&self, path: &'a str) -> Result<(&Stream, &'a str, usize, usize)> {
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
        Ok((stream, kind, a, b))
    }

    /// The bytes of a page of the scene or a piece of its stream.
    pub fn resource(&self, path: &str) -> Result<Vec<u8>> {
        if let Some(bytes) = self.pages.resources.get(path) {
            return Ok(bytes.clone());
        }
        let (stream, kind, a, b) = self.stream_piece(path)?;
        stream.piece(kind, a, b)
    }
}
