//! The readers and the scene builder compiled for a web page (`spec/library/io.md`): a file's bytes in, the scene the
//! app would show and the resources it is drawn from out. `web/src/io/reader.ts` calls these functions.
//!
//! One instance of the module holds one opened file. A call returns 1 when it did what was asked and 0 when it was
//! refused, and leaves its bytes, or the refusal's words, as the answer.
use cavitas_core::{Error, FrameSource, Result};
use cavitas_io::{desktop::Input, identity, source::owned};
use cavitas_scene::Opened;
use serde_json::json;
use std::{cell::RefCell, sync::Arc};

thread_local! {
    static OPENED: RefCell<Option<Opened>> = const { RefCell::new(None) };
    static ANSWER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// The scene of the file `name` holding `bytes`, with a topology's own bytes and name for a run that holds positions
/// only. Its resources are named by the digest of its bytes, so the same file is the same run however often it is opened.
pub fn read(bytes: Vec<u8>, name: &str, topology: Option<(Vec<u8>, &str)>) -> Result<Opened> {
    let digest = |bytes: &[u8]| (identity::file_digest(bytes), bytes.len() as u64);
    let mut files = vec![digest(&bytes)];
    let input = match topology {
        Some((topology, topology_name)) => {
            files.push(digest(&topology));
            Input::over_topology(owned(bytes), name, Input::from_bytes(owned(topology), topology_name)?)?
        }
        None => Input::from_bytes(owned(bytes), name)?,
    };
    Opened::new(Arc::new(input), &identity::run_id(&files).0, || Ok(()))
}

/// What a page is told of an opened file: its scene, how many frames it has, whether each is a scene of its own, and
/// the pages the scene's columns are in.
pub fn summary(opened: &Opened) -> Result<Vec<u8>> {
    let head = json!({"frames": opened.input.frames(), "changing": opened.variable_cell, "pages": opened.pages.resources.keys().collect::<Vec<_>>()});
    let mut out = head.to_string().into_bytes();
    out.pop();
    out.extend(b",\"scene\":");
    serde_json::to_writer(&mut out, &opened.document).map_err(|error| Error::Refused(error.to_string()))?;
    out.push(b'}');
    Ok(out)
}

fn answer(found: Result<Vec<u8>>) -> i32 {
    let done = found.is_ok();
    ANSWER.set(found.unwrap_or_else(|refusal| refusal.to_string().into_bytes()));
    done.into()
}

fn of_opened(ask: impl FnOnce(&Opened) -> Result<Vec<u8>>) -> i32 {
    answer(OPENED.with_borrow(|opened| match opened {
        Some(opened) => ask(opened),
        None => Err(Error::Refused("no file is open; open one first".into())),
    }))
}

/// Memory for `length` bytes the page writes, given back by the call it is handed to. The answer before is let go of.
#[no_mangle]
pub extern "C" fn allocate(length: usize) -> *mut u8 {
    ANSWER.take();
    Box::into_raw(vec![0u8; length].into_boxed_slice()).cast()
}

/// # Safety
/// `at` is `allocate(length)`, handed over once.
unsafe fn taken(at: *mut u8, length: usize) -> Vec<u8> {
    Box::from_raw(std::ptr::slice_from_raw_parts_mut(at, length)).into_vec()
}

/// # Safety
/// As `taken`.
unsafe fn taken_text(at: *mut u8, length: usize) -> String {
    String::from_utf8_lossy(&taken(at, length)).into_owned()
}

/// Open a file; the answer is its `summary`. `topology_name_length` is 0 where there is no topology.
///
/// # Safety
/// Each pointer is `allocate` of the length beside it, handed over once.
#[no_mangle]
pub unsafe extern "C" fn open_file(
    bytes: *mut u8,
    length: usize,
    name: *mut u8,
    name_length: usize,
    topology: *mut u8,
    topology_length: usize,
    topology_name: *mut u8,
    topology_name_length: usize,
) -> i32 {
    std::panic::set_hook(Box::new(|fault| ANSWER.set(fault.to_string().into_bytes())));
    let (bytes, name) = (taken(bytes, length), taken_text(name, name_length));
    let (topology, topology_name) = (taken(topology, topology_length), taken_text(topology_name, topology_name_length));
    let topology = (!topology_name.is_empty()).then_some((topology, topology_name.as_str()));
    answer(read(bytes, &name, topology).and_then(|opened| {
        let told = summary(&opened)?;
        OPENED.set(Some(opened));
        Ok(told)
    }))
}

/// A page of the opened scene or a piece of its stream, by its path.
///
/// # Safety
/// `path` is `allocate(length)`, handed over once.
#[no_mangle]
pub unsafe extern "C" fn read_resource(path: *mut u8, length: usize) -> i32 {
    let path = taken_text(path, length);
    of_opened(|opened| opened.resource(&path))
}

/// Frame `frame`'s own scene, in a run whose cell changes, drawn in its cell damped over `damping` frames.
#[no_mangle]
pub extern "C" fn read_frame(frame: usize, damping: usize) -> i32 {
    ANSWER.take();
    of_opened(|opened| serde_json::to_vec(&opened.frame_document(frame, damping)?).map_err(|error| Error::Refused(error.to_string())))
}

#[no_mangle]
pub extern "C" fn answer_at() -> *const u8 {
    ANSWER.with_borrow(|answer| answer.as_ptr())
}

#[no_mangle]
pub extern "C" fn answer_length() -> usize {
    ANSWER.with_borrow(|answer| answer.len())
}
