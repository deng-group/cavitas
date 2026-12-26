//! Thin platform shell. All science and resource routing live outside this module.
use crate::{compute, feature_host::Hosts, protocol::Sessions, session::Session};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc};
use tauri::{Emitter, Manager, RunEvent, State, WebviewWindow, WindowEvent};

struct AppState {
    sessions: Arc<Sessions>,
    cache: PathBuf,
    recents: PathBuf,
    /// Paths the system asked the app to open (Finder's Open With, a double-click, a Windows command line) before
    /// the page could take them; it takes them once it is ready.
    pending: std::sync::Mutex<Vec<String>>,
    windows: crate::windows::Windows,
    opening: std::sync::Mutex<std::collections::HashMap<String, Arc<Opening>>>,
    /// The features' Python, or why it cannot run.
    features: Result<Arc<Hosts>, String>,
}
#[derive(Default)]
struct Opening {
    cancelled: std::sync::atomic::AtomicBool,
    session: std::sync::Mutex<Option<String>>,
}
#[tauri::command]
async fn open_file(path: String, topology: Option<String>, request: String, window: WebviewWindow, state: State<'_, AppState>) -> Result<Value, String> {
    let began = std::time::Instant::now();
    let cancelled = Arc::new(Opening::default());
    state.opening.lock().map_err(|e| e.to_string())?.insert(request.clone(), cancelled.clone());
    let flag = cancelled.clone();
    let path = PathBuf::from(path);
    let cache = state.cache.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        Session::with_cancellation(&path, topology.as_deref().map(std::path::Path::new), &cache, Some(&flag.cancelled))
    })
    .await;
    let session = match result.map_err(|e| e.to_string()).and_then(|session| session.map_err(|e| e.to_string())) {
        Ok(session) => session,
        Err(error) => {
            state.opening.lock().map_err(|e| e.to_string())?.remove(&request);
            return Err(error);
        }
    };
    if cancelled.cancelled.load(std::sync::atomic::Ordering::Relaxed) { return Err("opening was cancelled; the tab was closed".into()); }
    let session_ms = began.elapsed().as_secs_f64() * 1e3;
    let id = session.id.clone();
    let run = session.run();
    let sites = cavitas_core::FrameSource::sites(session.input.as_ref());
    let variable_cell = session.variable_cell;
    let frames = cavitas_core::FrameSource::frames(session.input.as_ref());
    let path = session.path.to_string_lossy().to_string();
    let recents = crate::files::remember(std::path::Path::new(&path), &state.recents).map_err(|e| e.to_string())?;
    state.sessions.opened.lock().map_err(|e| e.to_string())?.insert(id.clone(), Arc::new(session));
    state.windows.hold(&id, window.label());
    *cancelled.session.lock().map_err(|e| e.to_string())? = Some(id.clone());
    if cancelled.cancelled.load(std::sync::atomic::Ordering::Relaxed) {
        state.windows.release(&id, window.label());
        state.sessions.opened.lock().map_err(|e| e.to_string())?.remove(&id);
        return Err("opening was cancelled; the tab was closed".into());
    }
    Ok(json!({"id":id,"run":run,"sites":sites,"path":path,"recents":recents,"variableCell":variable_cell,"frameCount":frames,
        "ms":{"native":session_ms,"reply":began.elapsed().as_secs_f64()*1e3-session_ms}}))
}
#[tauri::command]
fn cancel_open(request: String, window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    let opening = state.opening.lock().map_err(|e| e.to_string())?.remove(&request);
    if let Some(job) = opening {
        job.cancelled.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(id) = job.session.lock().map_err(|e| e.to_string())?.as_ref() {
            state.windows.release(id, window.label());
            let released = state.sessions.opened.lock().map_err(|e| e.to_string())?.remove(id);
            tauri::async_runtime::spawn_blocking(move || drop(released));
        }
    }
    Ok(())
}
#[tauri::command]
fn finish_open(request: String, state: State<'_, AppState>) -> Result<(), String> {
    state.opening.lock().map_err(|e| e.to_string())?.remove(&request);
    Ok(())
}
/// The structure the page builds once at launch, so the first file a person opens finds the viewer made
/// (`spec/desktop/workspace.md`, "A file opens at once"): a small framework read by the same session code as any file,
/// never put on the recent list. The page closes it once built.
const WARM_CIF: &str = include_str!("../../../sample_data/Al_0co2-1.cif");
#[tauri::command]
async fn warm_file(window: WebviewWindow, state: State<'_, AppState>) -> Result<Value, String> {
    let folder = state.cache.join("warm");
    let cache = state.cache.clone();
    let session = tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let path = folder.join("warm-up.cif");
        if std::fs::read_to_string(&path).ok().as_deref() != Some(WARM_CIF) {
            std::fs::write(&path, WARM_CIF).map_err(|e| e.to_string())?;
        }
        Session::with_topology(&path, None, &cache).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    let id = session.id.clone();
    let document = session.document.clone();
    state.sessions.opened.lock().map_err(|e| e.to_string())?.insert(id.clone(), Arc::new(session));
    state.windows.hold(&id, window.label());
    Ok(json!({"id":id,"scene":document,"title":"warm-up.cif"}))
}
/// A tab moved here from another window takes the session that window opened: the same answer as `open_file`,
/// without reading the file again.
#[tauri::command]
fn adopt_file(id: String, window: WebviewWindow, state: State<'_, AppState>) -> Result<Value, String> {
    let session = state.sessions.opened.lock().map_err(|e| e.to_string())?.get(&id).cloned().ok_or("file is closed; open it again")?;
    state.windows.hold(&id, window.label());
    let frames = cavitas_core::FrameSource::frames(session.input.as_ref());
    Ok(json!({"id":id,"run":session.run(),"sites":cavitas_core::FrameSource::sites(session.input.as_ref()),"path":session.path.to_string_lossy(),
              "recents":crate::files::recent(&state.recents),"variableCell":session.variable_cell,"frameCount":frames}))
}
/// Move tabs (`{id, path, camera, frame, settings}` each) to a new window; it takes them once its page is ready.
#[tauri::command]
fn move_to_window(tabs: Vec<Value>, app: tauri::AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    crate::windows::open(&app, &state.windows, tabs).map_err(|e| e.to_string())
}
/// The tabs handed to this window when it was made.
#[tauri::command]
fn take_handed(window: WebviewWindow, state: State<'_, AppState>) -> Vec<Value> {
    state.windows.take(window.label())
}
#[tauri::command]
async fn seek_file(id: String, frame: usize, damping: Option<usize>, state: State<'_, AppState>) -> Result<Value, String> {
    let session = state
        .sessions
        .opened
        .lock()
        .map_err(|e| e.to_string())?
        .get(&id)
        .cloned()
        .ok_or("file is closed; open it again")?;
    tauri::async_runtime::spawn_blocking(move || session.frame_document(frame, damping.unwrap_or(1)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn close_file(id: String, window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    if state.windows.release(&id, window.label()) {
        if let Ok(features) = &state.features {
            compute::closed(features, &id);
        }
        let released = state.sessions.opened.lock().map_err(|e| e.to_string())?.remove(&id);
        tauri::async_runtime::spawn_blocking(move || drop(released));
    }
    Ok(())
}
/// Run a feature's command on the file opened as `id`; its progress comes as `feature-progress` events, and its result as
/// one block of bytes (`feature_host`).
#[tauri::command]
async fn feature_compute(id: String, request: compute::Request, window: WebviewWindow, state: State<'_, AppState>) -> Result<tauri::ipc::Response, String> {
    let features = state.features.clone()?;
    let session = state.sessions.opened.lock().map_err(|e| e.to_string())?.get(&id).cloned().ok_or("file is closed; open it again")?;
    let work = request.work.clone();
    let told = move |done: f64, total: f64| {
        let _ = window.emit_to(window.label(), "feature-progress", json!({"work": work, "done": done, "total": total}));
    };
    let block = tauri::async_runtime::spawn_blocking(move || compute::compute(&features, &session, request, told)).await.map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(block))
}
#[tauri::command]
fn feature_cancel(work: String, state: State<'_, AppState>) {
    if let Ok(features) = &state.features {
        features.cancel(&work);
    }
}
/// What the page asks about installed features (`features`); a change is told to every window, which runs what is on now.
#[tauri::command]
async fn feature_ask(ask: crate::features::Ask, app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let (sessions, hosts, changes) = (state.sessions.clone(), state.features.clone().ok(), ask.changes());
    let answered = tauri::async_runtime::spawn_blocking(move || crate::features::answer(&sessions.features, hosts.as_deref(), ask)).await.map_err(|e| e.to_string())?;
    if changes && answered.is_ok() {
        let _ = app.emit("features-changed", ());
    }
    answered
}
#[tauri::command]
fn opening_resources(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!({"sessions":state.sessions.opened.lock().map_err(|e| e.to_string())?.len(),
        "opening":state.opening.lock().map_err(|e| e.to_string())?.len()}))
}
/// The run's identity for an opened file: its RunId once hashed, whether that is still under way, and why its
/// cache was refused, if it was.
#[tauri::command]
fn file_identity(id: String, state: State<'_, AppState>) -> Result<Value, String> {
    let session = state.sessions.opened.lock().map_err(|e| e.to_string())?.get(&id).cloned().ok_or("file is closed; open it again")?;
    Ok(session.identity_state())
}
#[tauri::command]
fn recent_files(state: State<'_, AppState>) -> Vec<String> {
    crate::files::recent(&state.recents)
}
#[tauri::command]
fn forget_recent(path: String, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    crate::files::forget(&path, &state.recents).map_err(|e| e.to_string())
}
#[tauri::command]
async fn export_static(id: String, path: String, state: State<'_, AppState>) -> Result<(), String> {
    let session = state
        .sessions
        .opened
        .lock()
        .map_err(|e| e.to_string())?
        .get(&id)
        .cloned()
        .ok_or("file is closed; open a scene first")?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::export::folder(
            &session,
            &PathBuf::from(path),
            include_bytes!("../../../cavitas/studio/assets/cavitas-static.html"),
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}
#[tauri::command(async)]
fn save_image(path: String, png: String) -> Result<(), String> {
    crate::files::image(&PathBuf::from(path), &png).map_err(|e| e.to_string())
}
/// The paths waiting to be opened; the page asks once it can open them, then hears the rest as `open-paths`.
#[tauri::command]
fn take_pending_paths(state: State<'_, AppState>) -> Vec<String> {
    state.pending.lock().map(|mut paths| std::mem::take(&mut *paths)).unwrap_or_default()
}
/// `app.windows`: every window, whether it is shown and in front, and the files (session ids) it holds. An agent
/// drives the first; the others are a person's, and this is how an agent sees them.
pub(crate) fn windows<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Value {
    let Some(state) = app.try_state::<AppState>() else { return json!([]) };
    let mut all: Vec<Value> = app
        .webview_windows()
        .into_iter()
        .map(|(label, window)| {
            json!({"window": label, "shown": window.is_visible().unwrap_or(false), "focused": window.is_focused().unwrap_or(false),
                   "agent": label == "main", "files": state.windows.held_by(&label), "waiting": state.windows.waiting(&label)})
        })
        .collect();
    all.sort_by(|a, b| (a["window"] != "main", a["window"].as_str()).cmp(&(b["window"] != "main", b["window"].as_str())));
    Value::Array(all)
}

fn hand_paths(app: &tauri::AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut pending) = state.pending.lock() {
            pending.extend(paths);
        }
    }
    if let Some(window) = crate::windows::focused(app) {
        let _ = app.emit_to(window.label(), "open-paths", ());
    }
}

pub fn run() {
    let sessions = Arc::new(Sessions::default());
    let protocol = sessions.clone();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let presentation = crate::present::Presentation::from_args(&args);
    let opened_at_launch: Vec<String> =
        args.into_iter().filter(|arg| !arg.starts_with('-') && std::path::Path::new(arg).exists()).collect();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Arc::new(crate::agent_bridge::Bridge::default()))
        .manage(presentation)
        .manage(crate::cloud_link::Links::default())
        .register_asynchronous_uri_scheme_protocol("cavitas", move |_context, request, responder| {
            let protocol = protocol.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let response = protocol.handle(&request.uri().to_string());
                responder.respond(
                    tauri::http::Response::builder()
                        .status(response.status)
                        .header("Content-Type", response.content_type)
                        .header("Access-Control-Allow-Origin", "*")
                        .header("Cache-Control", "no-store")
                        .body(response.bytes)
                        .expect("valid protocol response"),
                );
            });
        })
        .setup(move |app| {
            let config = app.path().app_config_dir()?;
            let cache = app.path().app_cache_dir()?.join("store");
            std::fs::create_dir_all(&config)?;
            app.manage(AppState {
                sessions,
                cache,
                recents: config.join("recent-files.json"),
                pending: std::sync::Mutex::new(opened_at_launch),
                windows: crate::windows::Windows::default(),
                opening: Default::default(),
                features: compute::hosts(&std::env::temp_dir()).map(Arc::new).map_err(|error| format!("no folder for a feature's files could be made: {error}")),
            });
            // The window is shown the moment it exists, before its page has loaded (`spec/desktop/launch.md`).
            if let Some(main) = app.get_webview_window("main") {
                let presentation = app.state::<crate::present::Presentation>();
                let mode = presentation.mode.lock().map(|m| *m).unwrap_or(crate::present::Present::Pop);
                crate::present::apply(&main, &presentation, mode)?;
            }
            if let Ok(features) = &app.state::<AppState>().features {
                features.warm(compute::CAVITY);
            }
            // Windows has no menu bar: the tabs stand in the title bar's place, and the page answers the keys (`spec/desktop/app.md`).
            if !cfg!(windows) {
                app.set_menu(crate::menu::build(app.handle())?)?;
            }
            app.on_menu_event(|app, event| crate::menu::chosen(app, event.id().as_ref()));
            if let Err(error) = crate::agent_bridge::start(app.handle()) {
                eprintln!("cavitas: the agent channel did not start: {error}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let state = window.state::<AppState>();
                let orphaned = state.windows.closed(window.label());
                if let Ok(features) = &state.features {
                    orphaned.iter().for_each(|id| compute::closed(features, id));
                }
                let opened = state.sessions.opened.lock();
                if let Ok(mut opened) = opened {
                    for id in orphaned {
                        opened.remove(&id);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_file,
            cancel_open,
            finish_open,
            opening_resources,
            warm_file,
            adopt_file,
            move_to_window,
            take_handed,
            seek_file,
            close_file,
            recent_files,
            forget_recent,
            export_static,
            save_image,
            take_pending_paths,
            file_identity,
            crate::agent_bridge::agent_reply,
            crate::agent_bridge::agent_listening,
            crate::agent_bridge::agent_event,
            crate::agent_bridge::agent_cli_path,
            crate::agent_bridge::install_agent_tools,
            crate::agent_bridge::agent_manual,
            feature_compute,
            feature_cancel,
            feature_ask,
            crate::issue::issue_setting,
            crate::issue::issue_login,
            crate::issue::issue_submit,
            crate::issue::issue_page,
            crate::cloud_link::cloud_list,
            crate::cloud_link::cloud_save,
            crate::cloud_link::cloud_remove,
            crate::cloud_link::cloud_settings,
            crate::cloud_link::cloud_settings_save,
            crate::cloud_link::cloud_restart,
            crate::cloud_link::link_peer,
            crate::cloud_link::link_check,
            crate::cloud_link::link_connect,
            crate::cloud_link::link_call,
            crate::cloud_link::link_pull,
            crate::cloud_link::link_push,
            crate::cloud_link::link_disconnect,
            crate::cloud_link::link_list
        ])
        .build(tauri::generate_context!())
        .expect("could not start desktop window")
        .run(|app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let RunEvent::Opened { urls } = &event {
                let paths = urls.iter().filter_map(|url| url.to_file_path().ok()).map(|p| p.to_string_lossy().into_owned());
                hand_paths(app, paths.collect());
                // A notebook's linked view, offered to the app by its page (`spec/desktop/app.md`): its address joins the
                // paths to open, and the window reads the scene from the session's `data` route and opens it as a tab.
                let linked = urls.iter().filter(|url| url.scheme() == crate::linked::SCHEME).filter_map(|url| crate::linked::page(url.as_str()));
                hand_paths(app, linked.map(|page| page.url).collect());
            }
            if let RunEvent::Exit = &event {
                crate::cloud_link::close_all(app);
                if let Ok(features) = &app.state::<AppState>().features {
                    features.close();
                }
            }
            let _ = (app, event);
        });
}
