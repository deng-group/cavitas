//! More than one window (`spec/desktop/workspace.md`, Move to New Window). Every window is the same page. A tab moved
//! to a new window is adopted there from the session already open, never read again, and a session lives while any
//! window holds it.
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Default)]
pub struct Windows {
    /// The windows holding each open session, by session id.
    holders: Mutex<HashMap<String, HashSet<String>>>,
    /// Tabs handed to a window whose page has not taken them yet, by window label.
    handed: Mutex<HashMap<String, Vec<Value>>>,
    made: AtomicUsize,
}

impl Windows {
    pub fn hold(&self, id: &str, label: &str) {
        if let Ok(mut holders) = self.holders.lock() {
            holders.entry(id.to_owned()).or_default().insert(label.to_owned());
        }
    }

    /// The window lets the session go: true when no window holds it any longer.
    pub fn release(&self, id: &str, label: &str) -> bool {
        let Ok(mut holders) = self.holders.lock() else { return false };
        let Some(held) = holders.get_mut(id) else { return true };
        held.remove(label);
        if !held.is_empty() {
            return false;
        }
        holders.remove(id);
        true
    }

    /// A window closed: the sessions it alone held.
    pub fn closed(&self, label: &str) -> Vec<String> {
        if let Ok(mut handed) = self.handed.lock() {
            handed.remove(label);
        }
        let Ok(mut holders) = self.holders.lock() else { return Vec::new() };
        let mut orphaned = Vec::new();
        holders.retain(|id, held| {
            held.remove(label);
            if held.is_empty() {
                orphaned.push(id.clone());
            }
            !held.is_empty()
        });
        orphaned
    }

    /// The sessions a window holds, by id.
    pub fn held_by(&self, label: &str) -> Vec<String> {
        let Ok(holders) = self.holders.lock() else { return Vec::new() };
        let mut ids: Vec<String> = holders.iter().filter(|(_, held)| held.contains(label)).map(|(id, _)| id.clone()).collect();
        ids.sort();
        ids
    }

    /// Tabs handed to a window whose page has not taken them yet.
    pub fn waiting(&self, label: &str) -> usize {
        self.handed.lock().map(|handed| handed.get(label).map_or(0, Vec::len)).unwrap_or(0)
    }

    pub fn take(&self, label: &str) -> Vec<Value> {
        self.handed.lock().ok().and_then(|mut handed| handed.remove(label)).unwrap_or_default()
    }
}

/// The window a person is working in: the focused one, else the first window, else any.
pub fn focused<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    let windows = app.webview_windows();
    windows
        .values()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| windows.get("main"))
        .or_else(|| windows.values().next())
        .cloned()
}

/// A new window of the same page and glass as the first, a step down and right of the one in front, which takes
/// `tabs` (each `{id, path, camera, frame, settings}`) once its page is ready. It is shown at once, before its page has loaded.
pub fn open<R: Runtime>(app: &AppHandle<R>, windows: &Windows, tabs: Vec<Value>) -> tauri::Result<String> {
    let label = format!("window-{}", windows.made.fetch_add(1, Ordering::Relaxed) + 1);
    for tab in &tabs {
        if let Some(id) = tab["id"].as_str() {
            windows.hold(id, &label);
        }
    }
    if let Ok(mut handed) = windows.handed.lock() {
        handed.insert(label.clone(), tabs);
    }
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("cavitas")
        .inner_size(1280.0, 820.0)
        .min_inner_size(360.0, 280.0)
        .visible(false)
        .transparent(true);
    if let Some(front) = focused(app) {
        if let (Ok(at), Ok(scale), Ok(size)) = (front.outer_position(), front.scale_factor(), front.inner_size()) {
            let at: LogicalPosition<f64> = at.to_logical(scale);
            let size: LogicalSize<f64> = size.to_logical(scale);
            builder = builder.position(at.x + 28.0, at.y + 28.0).inner_size(size.width, size.height);
        }
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::window::{Effect, EffectState, EffectsBuilder};
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(LogicalPosition::new(14.0, 21.0))
            .effects(EffectsBuilder::new().effect(Effect::UnderWindowBackground).state(EffectState::FollowsWindowActiveState).build());
    }
    #[cfg(target_os = "windows")]
    {
        use tauri::window::{Effect, EffectsBuilder};
        builder = builder.decorations(false).min_inner_size(480.0, 360.0).effects(EffectsBuilder::new().effect(Effect::Mica).build());
    }
    let window = builder.build()?;
    crate::present::show_new(&window, &app.state::<crate::present::Presentation>())?;
    Ok(label)
}

#[cfg(test)]
mod tests {
    use super::Windows;

    #[test]
    fn a_session_lives_while_any_window_holds_it() {
        let windows = Windows::default();
        windows.hold("a", "main");
        windows.hold("a", "window-1");
        windows.hold("b", "window-1");
        assert!(!windows.release("a", "main"), "window-1 still holds a");
        let mut orphaned = windows.closed("window-1");
        orphaned.sort();
        assert_eq!(orphaned, ["a", "b"]);
        assert!(windows.release("c", "main"), "a session no window held is let go");
    }
}

