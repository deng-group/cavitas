//! Which Python the app's cavity search runs in, and the environment an installed feature's own Python has: `CAVITAS_PYTHON`, then the path written in `~/.config/cavitas/python`,
//! then the usual places (`~/.local/bin`, Homebrew, python.org, conda, the system's). The first that imports cavitas is
//! kept for the session.
//!
//! The app reads and draws structures with no Python behind them, and the cavity search lives in Python
//! (`cavitas.cavity`), so Find cavities runs in a Python of the machine's own (user, 2026-11-06: "I mean the search
//! cavity button u need to ahve", choosing the Mac's Python).
use crate::{bundle::manifest_in, refused, Refused, Result as Made};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

static FOUND: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The command that offers `module`'s commands to the app (`cavitas/feature_worker.py`).
pub fn worker(python: &Path, module: &str) -> Command {
    let mut command = Command::new(python);
    command.args(["-m", "cavitas.feature_worker", module]).current_dir(std::env::temp_dir());
    command
}

/// The command that offers the commands of the feature unpacked in `folder`, from its own environment, which is made anew
/// where the Python it came from has gone.
pub fn feature_worker(folder: &Path) -> Made<Command> {
    let Some(module) = manifest_in(folder)?.module else { return refused("this feature has no Python") };
    let python = folder.join("environment").join(if cfg!(windows) { "Scripts/python.exe" } else { "bin/python" });
    if !python.exists() {
        environment(folder)?;
    }
    let mut command = worker(&python, &module);
    command.env_remove("PYTHONPATH").env_remove("PYTHONHOME").env_remove("VIRTUAL_ENV");
    Ok(command)
}

/// Make the environment of the feature unpacked in `folder`, with the Python of this machine that has cavitas.
pub fn environment(folder: &Path) -> Made<()> {
    let made = Command::new(found().map_err(Refused)?)
        .args(["-m", "cavitas.features.environment"])
        .arg(folder)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .output()?;
    if made.status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&made.stderr).lines().map(str::trim).rfind(|line| !line.is_empty()).unwrap_or("").to_owned();
    if said.contains("No module named") {
        return refused("The Python here has an older cavitas, which cannot set up a feature's Python; update it (pip install -U cavitas)");
    }
    refused(said)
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
            .args(["-c", "import cavitas.feature_worker, cavitas.studio.app_search"])
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
}

/// The first Python with cavitas, or what to install.
pub fn found() -> Result<PathBuf, String> {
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

