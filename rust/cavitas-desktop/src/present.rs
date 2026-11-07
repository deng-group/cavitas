//! Whether the app comes forward (spec/agent/channel.md, "Whether the app comes forward").
//!
//! `pop` brings the window forward with focus. `quiet` draws it without ever taking focus from the app the person is
//! using. `hidden` keeps it off screen while its scenes are still built, drawn and captured: the window is shown, so
//! the page keeps drawing, but beyond every screen, where nobody sees it.
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{Manager, PhysicalPosition, Runtime, WebviewWindow};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Present {
    Pop,
    Quiet,
    Hidden,
}

impl Present {
    pub fn parse(text: &str) -> Option<Present> {
        match text {
            "pop" => Some(Present::Pop),
            "quiet" => Some(Present::Quiet),
            "hidden" => Some(Present::Hidden),
            _ => None,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Present::Pop => "pop",
            Present::Quiet => "quiet",
            Present::Hidden => "hidden",
        }
    }
}

/// How the app was asked to present itself, and where its window stood before it was hidden.
pub struct Presentation {
    pub mode: Mutex<Present>,
    shown_at: Mutex<Option<PhysicalPosition<i32>>>,
}

impl Presentation {
    /// From the launch arguments: `--present MODE` or `--present=MODE`; a person's own launch pops.
    pub fn from_args(args: &[String]) -> Presentation {
        let named = args.iter().enumerate().find_map(|(at, arg)| {
            arg.strip_prefix("--present=").map(str::to_owned).or_else(|| (arg == "--present").then(|| args.get(at + 1).cloned()).flatten())
        });
        let mode = named.as_deref().and_then(Present::parse).unwrap_or(Present::Pop);
        Presentation { mode: Mutex::new(mode), shown_at: Mutex::new(None) }
    }
}

/// Present `window` as `mode` says, and remember the mode for the next first paint.
pub fn apply<R: Runtime>(window: &WebviewWindow<R>, presentation: &Presentation, mode: Present) -> tauri::Result<()> {
    if let Ok(mut held) = presentation.mode.lock() {
        *held = mode;
    }
    let mut shown_at = presentation.shown_at.lock().ok();
    match mode {
        Present::Hidden => {
            if let Some(slot) = shown_at.as_deref_mut() {
                if slot.is_none() {
                    *slot = window.outer_position().ok();
                }
            }
            window.set_position(PhysicalPosition::new(-30_000, -30_000))?;
            window.show()?;
        }
        Present::Quiet | Present::Pop => {
            if let Some(back) = shown_at.as_deref_mut().and_then(Option::take) {
                window.set_position(back)?;
            }
            window.show()?;
            if mode == Present::Pop {
                window.set_focus()?;
            }
        }
    }
    Ok(())
}

/// Show a window made after the first as the app's presentation says: a person's Move to New Window comes in front of
/// their active app, an agent's never takes focus while the app is quiet, and a hidden app's stays off screen. Only
/// the first window keeps the place a hidden window comes back to.
pub fn show_new<R: Runtime>(window: &WebviewWindow<R>, presentation: &Presentation) -> tauri::Result<()> {
    let mode = presentation.mode.lock().map(|m| *m).unwrap_or(Present::Pop);
    if mode == Present::Hidden {
        window.set_position(PhysicalPosition::new(-30_000, -30_000))?;
    }
    window.show()?;
    if mode == Present::Pop {
        window.set_focus()?;
    }
    Ok(())
}

/// `app.present {mode}`, answered by the app itself rather than its page.
pub fn request<R: Runtime>(app: &tauri::AppHandle<R>, body: &Value) -> Value {
    let Some(mode) = body["params"]["mode"].as_str().or(body["present"].as_str()) else {
        let mode = app.state::<Presentation>().mode.lock().map(|m| m.name()).unwrap_or("pop");
        return json!({"ok": true, "result": {"present": mode}});
    };
    let Some(mode) = Present::parse(mode) else {
        return cavitas_agent::refusal(&format!("present is pop, quiet or hidden, not {mode}"), "cavitas --present quiet viewing");
    };
    let Some(window) = app.get_webview_window("main") else {
        return cavitas_agent::refusal("the app's window is not open", "cavitas launch");
    };
    match apply(&window, &app.state::<Presentation>(), mode) {
        Ok(()) => json!({"ok": true, "result": {"present": mode.name()}}),
        Err(error) => cavitas_agent::refusal(&format!("the window could not be presented: {error}"), "cavitas viewing"),
    }
}
