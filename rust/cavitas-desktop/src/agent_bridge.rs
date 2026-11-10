//! The app's agent carrier (spec/agent/channel.md): requests arriving on the local socket are handed to the page,
//! which holds the workspace and carries every message out with the same `carryOut` Python's pages use, and the
//! page's reply goes back on the socket. The page also says what the human did, which the socket hands to whoever
//! is following `events`.
use cavitas_agent::{refusal, Handler, Request, Server};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};

/// How long the page may take over one message; a capture of a large pane is the slowest.
const ANSWER_WITHIN: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct Bridge {
    waiting: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    next: AtomicU64,
    server: Mutex<Option<Server>>,
    /// The page has started listening for requests. The socket opens before the page has loaded, and a request
    /// sent into that gap reached no listener and waited out its whole minute.
    listening: (Mutex<bool>, std::sync::Condvar),
}

/// How long a request waits for the page to start listening, which a cold launch takes a few seconds to.
const PAGE_WITHIN: Duration = Duration::from_secs(30);

/// Start listening; every request goes to the page as an `agent-request` event and waits for its `agent_reply`.
pub fn start(app: &AppHandle) -> std::io::Result<()> {
    let bridge = app.state::<Arc<Bridge>>().inner().clone();
    let handle = app.clone();
    let asking = bridge.clone();
    let handler: Handler = Arc::new(move |request: Request| ask_page(&handle, &asking, request));
    let server = Server::start("cavitas", handler)?;
    *bridge.server.lock().map_err(|_| std::io::Error::other("bridge lock poisoned"))? = Some(server);
    Ok(())
}

fn ask_page(app: &AppHandle, bridge: &Bridge, request: Request) -> Value {
    // How the app presents itself is the app's own to answer; any other request may say it too, applied first.
    if request.route == "app" && request.body["method"] == "app.present" {
        return crate::present::request(app, &request.body);
    }
    if request.route == "app" && request.body["method"] == "app.windows" {
        return json!({"ok": true, "result": {"windows": crate::window::windows(app)}});
    }
    if request.body.get("present").is_some_and(Value::is_string) {
        let answer = crate::present::request(app, &json!({"present": request.body["present"]}));
        if answer["ok"] == false {
            return answer;
        }
    }
    let (listening, started) = &bridge.listening;
    let ready = listening
        .lock()
        .ok()
        .and_then(|held| started.wait_timeout_while(held, PAGE_WITHIN, |ready| !*ready).ok())
        .is_some_and(|(held, _)| *held);
    if !ready {
        return refusal("the app's page did not start within 30 s", "cavitas launch, then try again");
    }
    let id = bridge.next.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::channel();
    if let Ok(mut waiting) = bridge.waiting.lock() {
        waiting.insert(id, tx);
    }
    let mut body = request.body;
    if let Some(fields) = body.as_object_mut() {
        fields.remove("secret");
        fields.remove("present");
    }
    if app.emit_to("main", "agent-request", json!({"id": id, "route": request.route, "body": body})).is_err() {
        return refusal("the app's window is not open", "open a window of the cavitas app");
    }
    let answer = rx.recv_timeout(ANSWER_WITHIN);
    if let Ok(mut waiting) = bridge.waiting.lock() {
        waiting.remove(&id);
    }
    answer.unwrap_or_else(|_| refusal("the app's window did not answer within a minute", "cavitas viewing"))
}

#[tauri::command]
pub fn agent_reply(id: u64, answer: Value, bridge: State<'_, Arc<Bridge>>) {
    if let Some(tx) = bridge.waiting.lock().ok().and_then(|mut waiting| waiting.remove(&id)) {
        let _ = tx.send(answer);
    }
}

/// The page says it is listening for requests; those already waiting go to it now.
#[tauri::command]
pub fn agent_listening(bridge: State<'_, Arc<Bridge>>) {
    let (listening, started) = &bridge.listening;
    if let Ok(mut ready) = listening.lock() {
        *ready = true;
        started.notify_all();
    }
}

#[tauri::command]
pub fn agent_event(event: Value, bridge: State<'_, Arc<Bridge>>) {
    if let Some(server) = bridge.server.lock().ok().as_ref().and_then(|s| s.as_ref()) {
        server.emit(&event);
    }
}

/// Where the command `cavitas` (the app's own client) stands in the bundle, so the page can offer to put it on the PATH.
#[tauri::command]
pub fn agent_cli_path() -> Option<String> {
    beside_the_app(COMMAND).map(|path| path.to_string_lossy().into_owned())
}

const COMMAND: &str = if cfg!(windows) { "cavitas.exe" } else { "cavitas" };
/// The command's old name, gone since 2026-11-04; a link to it that an app installed is removed.
const RETIRED: &str = if cfg!(windows) { "cavitas-app.exe" } else { "cavitas-app" };

fn beside_the_app(name: &str) -> Option<std::path::PathBuf> {
    let beside = std::env::current_exe().ok()?.parent()?.join(name);
    beside.exists().then_some(beside)
}

/// Help → Install Command Line Tool: link `cavitas` into `~/.local/bin` (Windows: copy it beside the user's other
/// tools), and install the skill `cavitas`.
///
/// A `cavitas` already there that is not the app's (the Python package's entry point) is left alone: it answers the
/// same verbs (`spec/desktop/cloud-link.md`, "One command: `cavitas`"). What an app installed under the old name
/// `cavitas-app` (its link and its skill) is removed.
#[tauri::command(async)]
pub fn install_agent_tools() -> Result<Value, String> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).ok_or("no home folder")?;
    let home = std::path::Path::new(&home);
    let bin = home.join(".local").join("bin");
    std::fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
    let source = beside_the_app(COMMAND).ok_or("cavitas is not inside this build of the app")?;
    let target = bin.join(COMMAND);
    let kept = (target.exists() && !installed_by_an_app(&target)).then(|| target.clone());
    if kept.is_none() {
        let _ = std::fs::remove_file(&target);
        #[cfg(unix)]
        std::os::unix::fs::symlink(&source, &target).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        std::fs::copy(&source, &target).map_err(|e| e.to_string())?;
    }
    let retired = bin.join(RETIRED);
    if std::fs::symlink_metadata(&retired).is_ok() && installed_by_an_app(&retired) {
        let _ = std::fs::remove_file(&retired);
    }
    let skills = home.join(".claude").join("skills");
    let skill = skills.join("cavitas");
    std::fs::create_dir_all(&skill).map_err(|e| e.to_string())?;
    std::fs::write(skill.join("SKILL.md"), cavitas_agent::MANUAL).map_err(|e| e.to_string())?;
    let old = skills.join("cavitas-app").join("SKILL.md");
    if std::fs::read_to_string(&old).is_ok_and(|text| text.starts_with("---\nname: cavitas-app\n")) {
        let _ = std::fs::remove_file(&old);
        let _ = std::fs::remove_dir(old.parent().unwrap_or(&skills));
    }
    Ok(json!({"cli": target, "kept": kept, "skill": skill.join("SKILL.md")}))
}

/// Whether a `cavitas` on the PATH is one an app installed: a link into an app bundle, never a file of its own.
fn installed_by_an_app(path: &std::path::Path) -> bool {
    std::fs::read_link(path).is_ok_and(|to| to.components().any(|part| part.as_os_str().to_string_lossy().ends_with(".app")))
        || (cfg!(windows) && std::fs::read(path).ok() == beside_the_app(COMMAND).and_then(|p| std::fs::read(p).ok()))
}

#[tauri::command]
pub fn agent_manual() -> &'static str {
    cavitas_agent::MANUAL
}
