//! Find cavities in the app: the cavity search run in a Python of the Mac's own.
//!
//! The app reads and draws structures with no Python behind them, and the cavity search lives in Python
//! (`cavitas.cavity`). So Find cavities asks `python -m cavitas.studio.app_search` in the first Python on this machine
//! that has cavitas, and hands its one line of JSON to the page (user, 2026-11-06: "I mean the search cavity button u
//! need to ahve", choosing the Mac's Python). That Python is started in the background as the app launches and kept
//! running with the search imported (`--serve`), so a search never waits for Python to start (user, 2026-11-06: "cavity
//! feature should be default imported in background in the app (thus alwaays hot loaded)"). Nothing listens: it reads
//! the app's requests on its input. If it cannot be kept, each search runs in a process of its own.
//!
//! Which Python: `CAVITAS_PYTHON`, then the path written in `~/.config/cavitas/python`, then the usual places
//! (`~/.local/bin`, Homebrew, python.org, conda, the system's). The first that imports cavitas is kept for the session.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;

static FOUND: Mutex<Option<PathBuf>> = Mutex::new(None);
/// The resident search: started by `warm`, or by the first search if it is not running.
static RESIDENT: Mutex<Option<Resident>> = Mutex::new(None);

struct Resident {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

impl Resident {
    /// Start `python`'s resident search and wait for it to say it is ready.
    fn start(python: &Path) -> Result<Resident, String> {
        let mut child = Command::new(python)
            .args(["-m", "cavitas.studio.app_search", "--serve"])
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|e| format!("{} did not start: {e}", python.display()))?;
        let input = child.stdin.take().ok_or("the search's input was not opened")?;
        let mut output = BufReader::new(child.stdout.take().ok_or("the search's output was not opened")?);
        let mut line = String::new();
        output.read_line(&mut line).map_err(|e| e.to_string())?;
        if serde_json::from_str::<Value>(&line).ok().and_then(|ready| ready["ready"].as_bool()) != Some(true) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("this cavitas has no resident search".into());
        }
        Ok(Resident { child, input, output })
    }

    /// One request and its answer; an error means the resident search is gone.
    fn ask(&mut self, request: &Value) -> Result<Value, String> {
        if !matches!(self.child.try_wait(), Ok(None)) {
            return Err("the resident search stopped".into());
        }
        writeln!(self.input, "{request}").and_then(|()| self.input.flush()).map_err(|e| e.to_string())?;
        let mut line = String::new();
        if self.output.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("the resident search stopped".into());
        }
        serde_json::from_str(&line).map_err(|e| e.to_string())
    }
}

impl Drop for Resident {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Start the resident search in the background, so the first Find cavities finds it ready. A Python that cannot be
/// found, or a cavitas without `--serve`, leaves nothing running; the search then starts one when it is asked.
pub fn warm() {
    std::thread::spawn(|| {
        let Ok(mut resident) = RESIDENT.lock() else { return };
        if resident.is_none() {
            *resident = python().ok().and_then(|python| Resident::start(&python).ok());
        }
    });
}

/// Ask the resident search, starting it if it is not running and once more if it stopped mid-request.
fn ask_resident(request: &Value) -> Result<Value, String> {
    let mut resident = RESIDENT.lock().map_err(|e| e.to_string())?;
    for _ in 0..2 {
        if resident.is_none() {
            *resident = Some(Resident::start(&python()?)?);
        }
        match resident.as_mut().map(|running| running.ask(request)) {
            Some(Ok(answer)) => return Ok(answer),
            _ => *resident = None,
        }
    }
    Err("the resident search stopped twice".into())
}

/// Where the search could run, in the order they are tried.
fn candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(named) = std::env::var_os("CAVITAS_PYTHON") {
        out.push(PathBuf::from(named));
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if let Some(home) = &home {
        if let Ok(text) = std::fs::read_to_string(home.join(".config/cavitas/python")) {
            if let Some(line) = text.lines().map(str::trim).find(|line| !line.is_empty() && !line.starts_with('#')) {
                out.push(PathBuf::from(line));
            }
        }
        for rel in [".local/bin/python3", "miniforge3/bin/python", "miniconda3/bin/python", "anaconda3/bin/python"] {
            out.push(home.join(rel));
        }
    }
    for abs in [
        "/opt/homebrew/bin/python3",
        "/usr/local/bin/python3",
        "/Library/Frameworks/Python.framework/Versions/Current/bin/python3",
        "/usr/bin/python3",
    ] {
        out.push(PathBuf::from(abs));
    }
    out
}

/// Whether `python` runs and has the app's search module.
fn has_cavitas(python: &Path) -> bool {
    python.exists()
        && Command::new(python)
            .args(["-c", "import cavitas.studio.app_search"])
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
}

fn python() -> Result<PathBuf, String> {
    let mut found = FOUND.lock().map_err(|e| e.to_string())?;
    if let Some(python) = found.as_ref().filter(|python| python.exists()) {
        return Ok(python.clone());
    }
    let python = candidates().into_iter().find(|python| has_cavitas(python)).ok_or_else(|| {
        "No Python with cavitas was found on this Mac. Install cavitas into a Python (pip install cavitas), \
         or write that Python's path in ~/.config/cavitas/python."
            .to_owned()
    })?;
    *found = Some(python.clone());
    Ok(python)
}

/// Search frame `frame` of `path`; answers `{ok, fields, ms}` or `{ok: false, error}` (`cavitas/studio/app_search.py`).
#[tauri::command]
pub async fn search_cavities(
    path: String,
    frame: u32,
    min_radius: Option<f64>,
    min_separation: Option<f64>,
    accuracy: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let accuracy = accuracy.filter(|value| ["low", "medium", "exact"].contains(&value.as_str()));
        let min_radius = min_radius.filter(|value| value.is_finite());
        let min_separation = min_separation.filter(|value| value.is_finite());
        let request = json!({"path": path, "frame": frame, "min_radius": min_radius, "min_separation": min_separation,
                             "accuracy": accuracy});
        if let Ok(answer) = ask_resident(&request) {
            return Ok(answer);
        }
        let python = python()?;
        let mut command = Command::new(&python);
        command
            .args(["-m", "cavitas.studio.app_search", &path, "--frame", &frame.to_string()])
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(radius) = min_radius {
            command.args(["--min-radius", &radius.to_string()]);
        }
        if let Some(separation) = min_separation {
            command.args(["--min-separation", &separation.to_string()]);
        }
        if let Some(accuracy) = accuracy {
            command.args(["--accuracy", &accuracy]);
        }
        let out = command.output().map_err(|e| format!("{} did not start: {e}", python.display()))?;
        let stdout = String::from_utf8_lossy(&out.stdout);
        let line = stdout.lines().rev().find(|line| line.starts_with('{'));
        match line.map(serde_json::from_str::<Value>) {
            Some(Ok(answer)) => Ok(answer),
            _ => {
                let said = String::from_utf8_lossy(&out.stderr);
                let last = said.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("it printed nothing");
                Err(format!("the cavity search stopped: {last}"))
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// One step of following a run's cavities through its frames, in the resident search only, since a step reads the
/// frames the steps before it kept: `step` is `{"follow": [start, end]}`, `{"cachedTrack": end}` or `{"track": true}`,
/// and `frame` the frame the cavities on screen were found on (`cavitas/studio/app_search.py`, `follow`).
#[tauri::command]
pub async fn follow_cavities(
    path: String,
    frame: u32,
    min_radius: Option<f64>,
    min_separation: Option<f64>,
    accuracy: Option<String>,
    step: Value,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let accuracy = accuracy.filter(|value| ["low", "medium", "exact"].contains(&value.as_str()));
        let mut request = json!({"path": path, "frame": frame, "min_radius": min_radius.filter(|value| value.is_finite()),
                                 "min_separation": min_separation.filter(|value| value.is_finite()), "accuracy": accuracy});
        for key in ["follow", "cachedTrack", "track"] {
            if let Some(value) = step.get(key) {
                request[key] = value.clone();
            }
        }
        ask_resident(&request)
    })
    .await
    .map_err(|e| e.to_string())?
}
