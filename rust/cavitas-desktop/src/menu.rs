//! The native menu bar (spec/desktop/app.md). Every item is said to the page as a `menu` event with its id, and the
//! page acts on it as it would on the same key; on macOS the first submenu is the app's own.
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder},
    AppHandle, Emitter, Runtime,
};

fn item<R: Runtime>(app: &AppHandle<R>, id: &str, label: &str, keys: Option<&str>) -> tauri::Result<tauri::menu::MenuItem<R>> {
    let builder = MenuItemBuilder::with_id(id, label);
    match keys {
        Some(keys) => builder.accelerator(keys).build(app),
        None => builder.build(app),
    }
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let file = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new-tab", "New Tab", Some("CmdOrCtrl+T"))?)
        .item(&item(app, "open", "Open…", Some("CmdOrCtrl+O"))?)
        .separator()
        .item(&item(app, "close-tab", "Close Tab", Some("CmdOrCtrl+W"))?)
        .item(&item(app, "reopen-tab", "Reopen Closed Tab", Some("CmdOrCtrl+Shift+T"))?)
        .separator()
        .item(&item(app, "save-image", "Save Image…", Some("CmdOrCtrl+Shift+S"))?)
        .item(&item(app, "export-static", "Export Static Folder…", None)?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;
    let frames = SubmenuBuilder::new(app, "Frames")
        .item(&item(app, "frames-leading", "Leading", None)?)
        .item(&item(app, "frames-normalize", "Normalize", None)?)
        .build()?;
    let link = SubmenuBuilder::new(app, "Link")
        .item(&item(app, "link-rotation", "Rotation", None)?)
        .item(&item(app, "link-pan", "Pan", None)?)
        .item(&item(app, "link-zoom", "Zoom", None)?)
        .item(&item(app, "link-playhead", "Playhead", None)?)
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item(app, "split-right", "Split Right", Some("CmdOrCtrl+\\"))?)
        .item(&item(app, "split-down", "Split Down", Some("CmdOrCtrl+Shift+\\"))?)
        .separator()
        .item(&frames)
        .item(&link)
        .separator()
        .item(&item(app, "toggle-panel", "Show or Hide Panel", Some("CmdOrCtrl+Alt+P"))?)
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&item(app, "next-tab", "Show Next Tab", Some("Ctrl+Tab"))?)
        .item(&item(app, "previous-tab", "Show Previous Tab", Some("Ctrl+Shift+Tab"))?)
        .item(&item(app, "new-window", "Move Tab to New Window", None)?)
        .build()?;
    let help = SubmenuBuilder::new(app, "Help")
        .item(&item(app, "agent-manual", "Agent Manual", None)?)
        .item(&item(app, "install-agent-tools", "Install Command Line Tool and Agent Skill", None)?)
        .item(&item(app, "graphics", "Graphics Report", None)?)
        .build()?;
    let mut menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    {
        let about = SubmenuBuilder::new(app, "cavitas")
            .item(&PredefinedMenuItem::about(app, None, None)?)
            .separator()
            .item(&PredefinedMenuItem::hide(app, None)?)
            .item(&PredefinedMenuItem::hide_others(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::quit(app, None)?)
            .build()?;
        menu = menu.item(&about);
    }
    menu.items(&[&file, &edit, &view, &window, &help]).build()
}

/// Say a chosen item to the focused window's page, and to no other: ⌘W closes one tab, not one in every window.
pub fn chosen<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if let Some(window) = crate::windows::focused(app) {
        let _ = app.emit_to(window.label(), "menu", id);
    }
}
