//! The Mac and Windows app's agent channel (spec/agent/channel.md, "The Mac app as a carrier").
//!
//! A running app listens on a local socket (a Unix socket; a named pipe on Windows) and writes a descriptor beside
//! the Python interpreters' hub records in `$CAVITAS_AGENT_DIR`, readable by the user alone. The socket speaks the
//! hub's own routes with the same JSON: `views`, `call {view, method, params}` and `events {view?, after?}`, plus
//! `app {method, params}` for what only the app has (its windows, groups and tabs). One request is one line of JSON
//! carrying the descriptor's secret; one answer is one line, and `events` answers with a line per event until the
//! client hangs up. Nothing here listens on TCP.
//!
//! An app that ends leaves nothing behind: its socket and descriptor go when the server is dropped, when the process
//! is ended by SIGTERM, SIGINT or SIGHUP, and, for one killed outright, at the next app's start, which removes what
//! apps on this machine that are no longer running left (`sweep`).
use interprocess::local_socket::{prelude::*, GenericFilePath, ListenerOptions, Name, Stream};
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, BufReader, Write},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    thread,
};

pub mod cli;

/// The manual an agent reads, built into the app and printed by `cavitas manual` (skill/SKILL.md).
pub const MANUAL: &str = include_str!("../../../skill/SKILL.md");

/// The skill `cavitas` as an agent's folder holds it: the manual, and the pages it sends to for writing a feature.
const SKILL: [(&str, &str); 3] = [
    ("SKILL.md", MANUAL),
    ("build-a-feature.md", include_str!("../../../docs/build-a-feature.md")),
    ("feature-reference.md", include_str!("../../../docs/feature-reference.md")),
];

/// Write the skill into `folder`, made where there is none, and answer where its manual stands.
pub fn write_skill(folder: &Path) -> io::Result<PathBuf> {
    std::fs::create_dir_all(folder)?;
    for (name, text) in SKILL {
        std::fs::write(folder.join(name), text)?;
    }
    Ok(folder.join("SKILL.md"))
}

/// Every message the app answers. A test fails when the manual leaves one out.
pub const METHODS: &[&str] = &[
    "app.state", "app.present", "tab.open", "tab.close", "tab.focus", "group.split", "group.set", "app.capture",
    "app.graphics", "app.measure", "tab.window", "app.windows", "app.issue",
    "view.state", "view.set", "view.keywords", "view.show", "view.annotate", "view.findCavities", "view.capture", "selection.get",
    "link.connect", "link.disconnect", "link.state",
];

/// What a request asks: its route (`views`, `call`, `events`, `app`) and the rest of its line.
pub struct Request {
    pub route: String,
    pub body: Value,
}

/// Answers one request. It may block (the app hands the request to its page and waits for the reply).
pub type Handler = Arc<dyn Fn(Request) -> Value + Send + Sync>;

/// Where descriptors are written: `$CAVITAS_AGENT_DIR`, else `~/.cache/cavitas/agent`, as the Python hub's.
pub fn agent_dir() -> PathBuf {
    if let Some(named) = std::env::var_os("CAVITAS_AGENT_DIR") {
        return PathBuf::from(named);
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).unwrap_or_default();
    PathBuf::from(home).join(".cache").join("cavitas").join("agent")
}

/// The machine's name as the Python hub writes it (`socket.gethostname()` up to the first dot).
pub fn host_name() -> String {
    #[cfg(unix)]
    let full = {
        let mut buffer = [0u8; 256];
        // SAFETY: the buffer outlives the call and its length is passed with it.
        let status = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len()) };
        let end = buffer.iter().position(|&b| b == 0).unwrap_or(buffer.len());
        if status == 0 { String::from_utf8_lossy(&buffer[..end]).into_owned() } else { String::new() }
    };
    #[cfg(windows)]
    let full = std::env::var("COMPUTERNAME").unwrap_or_default();
    full.split('.').next().unwrap_or_default().to_owned()
}

fn secret() -> io::Result<String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// The socket's name: a file beside the descriptor, or a named pipe on Windows.
fn socket_name(socket: &str) -> io::Result<Name<'_>> {
    socket.to_fs_name::<GenericFilePath>()
}

/// A listening app: its descriptor and socket are removed when it is dropped.
pub struct Server {
    descriptor: PathBuf,
    socket: String,
    watchers: Arc<Mutex<Vec<mpsc::Sender<String>>>>,
}

impl Server {
    /// Listen, write the descriptor, and answer every request on a thread of its own.
    pub fn start(title: &str, handler: Handler) -> io::Result<Server> {
        Self::start_in(&agent_dir(), title, handler)
    }

    /// As [`Server::start`], with the descriptor in `dir`.
    pub fn start_in(dir: &Path, title: &str, handler: Handler) -> io::Result<Server> {
        let dir = dir.to_path_buf();
        create_private_dir(&dir)?;
        sweep(&dir);
        let pid = std::process::id();
        let host = host_name();
        #[cfg(unix)]
        let socket = dir.join(format!("app-{pid}.sock")).to_string_lossy().into_owned();
        #[cfg(windows)]
        let socket = format!(r"\\.\pipe\cavitas-app-{pid}");
        #[cfg(unix)]
        let _ = std::fs::remove_file(&socket);
        let listener = ListenerOptions::new().name(socket_name(&socket)?).create_sync()?;
        #[cfg(unix)]
        set_private(Path::new(&socket))?;
        let secret = secret()?;
        let descriptor = dir.join(format!("{host}-app-{pid}.json"));
        let record = json!({"kind": "app", "host": host, "pid": pid, "socket": socket, "secret": secret,
                            "title": title, "started": unix_seconds()});
        write_private(&descriptor, &serde_json::to_vec(&record)?)?;
        #[cfg(unix)]
        on_signal::remember(&[descriptor.as_path(), Path::new(&socket)]);
        let watchers: Arc<Mutex<Vec<mpsc::Sender<String>>>> = Arc::default();
        let shared = (Arc::new(secret), watchers.clone());
        thread::spawn(move || {
            for connection in listener.incoming().filter_map(Result::ok) {
                let (secret, watchers, handler) = (shared.0.clone(), shared.1.clone(), handler.clone());
                thread::spawn(move || {
                    let _ = serve(connection, &secret, &watchers, &handler);
                });
            }
        });
        Ok(Server { descriptor, socket, watchers })
    }

    /// Hand one event (`selection.changed`, `frame.changed`, `tab.changed`) to every client following `events`.
    pub fn emit(&self, event: &Value) {
        let line = event.to_string();
        self.watchers.lock().map(|mut all| all.retain(|tx| tx.send(line.clone()).is_ok())).ok();
    }

    pub fn socket(&self) -> &str {
        &self.socket
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        #[cfg(unix)]
        on_signal::forget(&[self.descriptor.as_path(), Path::new(&self.socket)]);
        let _ = std::fs::remove_file(&self.descriptor);
        #[cfg(unix)]
        let _ = std::fs::remove_file(&self.socket);
    }
}

fn serve(connection: Stream, secret: &str, watchers: &Mutex<Vec<mpsc::Sender<String>>>, handler: &Handler) -> io::Result<()> {
    let mut lines = BufReader::new(&connection);
    let mut send = &connection;
    let mut line = String::new();
    while lines.read_line(&mut line)? > 0 {
        let body: Value = serde_json::from_str(line.trim()).unwrap_or(Value::Null);
        line.clear();
        if body["secret"].as_str() != Some(secret) {
            writeln!(send, "{}", refusal("the request carried no secret, or the wrong one", "read it from the app's descriptor in $CAVITAS_AGENT_DIR"))?;
            continue;
        }
        let route = body["route"].as_str().unwrap_or_default().to_owned();
        if route == "events" {
            let (tx, rx) = mpsc::channel();
            watchers.lock().map_err(|_| io::Error::other("event list poisoned"))?.push(tx);
            let view = body["view"].as_str().map(str::to_owned);
            for event in rx {
                let wanted = view.as_deref().is_none_or(|v| event.contains(&format!("\"view\":\"{v}\"")));
                if wanted {
                    writeln!(send, "{event}")?;
                }
            }
            return Ok(());
        }
        let answer = handler(Request { route, body });
        writeln!(send, "{answer}")?;
    }
    Ok(())
}

/// A refusal in the hub's shape: what was missing and the call that supplies it.
pub fn refusal(missing: &str, fix: &str) -> Value {
    json!({"ok": false, "error": missing, "fix": fix})
}

fn unix_seconds() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Whether `pid` names a running process on this machine; it never signals one.
pub fn alive(pid: u64) -> bool {
    #[cfg(unix)]
    {
        let Ok(pid) = libc::pid_t::try_from(pid) else { return false };
        if pid <= 0 {
            return false;
        }
        // SAFETY: signal 0 only asks whether the process exists.
        unsafe { libc::kill(pid, 0) == 0 || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
    }
    #[cfg(not(unix))]
    {
        pid != 0
    }
}

/// Remove what apps on this machine that are no longer running left in `dir`: a descriptor whose pid is gone, with
/// its socket, and an `app-<pid>.sock` no descriptor names whose pid is gone and which no one answers on. A
/// descriptor from another machine (a home folder shared over the network) is left to that machine.
pub fn sweep(dir: &Path) {
    let host = host_name();
    let mut named = std::collections::HashSet::new();
    let entries: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
    for path in entries.iter().filter(|p| p.extension().is_some_and(|e| e == "json")) {
        let Some(record) = std::fs::read(path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
        if record["kind"] != "app" {
            continue;
        }
        let socket = record["socket"].as_str().unwrap_or_default().to_owned();
        if record["host"].as_str() == Some(&host) && !alive(record["pid"].as_u64().unwrap_or(0)) {
            let _ = std::fs::remove_file(path);
            forget_socket(dir, &socket);
        } else {
            named.insert(PathBuf::from(socket));
        }
    }
    #[cfg(unix)]
    for path in &entries {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        let Some(pid) = name.strip_prefix("app-").and_then(|n| n.strip_suffix(".sock")).and_then(|n| n.parse::<u64>().ok()) else { continue };
        if !named.contains(path) && !alive(pid) && socket_name(&path.to_string_lossy()).and_then(Stream::connect).is_err() {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Remove an app's socket file, if it is one this folder holds.
fn forget_socket(dir: &Path, socket: &str) {
    let path = Path::new(socket);
    let ours = path.parent() == Some(dir) && path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("app-") && n.ends_with(".sock"));
    if cfg!(unix) && ours {
        let _ = std::fs::remove_file(path);
    }
}

/// The paths an ending process removes on its way out, from a signal handler, which may only unlink.
#[cfg(unix)]
mod on_signal {
    use std::{
        ffi::CString,
        path::Path,
        ptr,
        sync::{
            atomic::{AtomicPtr, AtomicUsize, Ordering},
            Once,
        },
    };

    const SLOTS: usize = 16;
    const SIGNALS: [libc::c_int; 3] = [libc::SIGTERM, libc::SIGINT, libc::SIGHUP];
    static PATHS: [AtomicPtr<libc::c_char>; SLOTS] = [const { AtomicPtr::new(ptr::null_mut()) }; SLOTS];
    /// Each signal's handler before ours, and its flags, so ours hands on to it.
    static BEFORE: [AtomicUsize; 3] = [const { AtomicUsize::new(0) }; 3];
    static BEFORE_FLAGS: [AtomicUsize; 3] = [const { AtomicUsize::new(0) }; 3];
    static INSTALL: Once = Once::new();

    fn text(path: &Path) -> Option<CString> {
        CString::new(path.as_os_str().as_encoded_bytes()).ok()
    }

    pub fn remember(paths: &[&Path]) {
        INSTALL.call_once(install);
        for path in paths {
            let Some(text) = text(path) else { continue };
            let raw = text.into_raw();
            if !PATHS.iter().any(|slot| slot.compare_exchange(ptr::null_mut(), raw, Ordering::SeqCst, Ordering::SeqCst).is_ok()) {
                // SAFETY: `raw` came from `into_raw` just above and was not stored.
                drop(unsafe { CString::from_raw(raw) });
            }
        }
    }

    pub fn forget(paths: &[&Path]) {
        for path in paths {
            let Some(text) = text(path) else { continue };
            for slot in &PATHS {
                let held = slot.load(Ordering::SeqCst);
                // SAFETY: a non-null slot holds a pointer from `CString::into_raw`, freed only here once swapped out.
                if !held.is_null() && unsafe { std::ffi::CStr::from_ptr(held) } == text.as_c_str()
                    && slot.compare_exchange(held, ptr::null_mut(), Ordering::SeqCst, Ordering::SeqCst).is_ok()
                {
                    // Left allocated: a handler running now may still be reading it, and it is a few bytes.
                }
            }
        }
    }

    fn install() {
        for (i, signal) in SIGNALS.iter().enumerate() {
            // SAFETY: plain sigaction calls on a zeroed struct; the handler only unlinks and hands on.
            unsafe {
                let mut before: libc::sigaction = std::mem::zeroed();
                if libc::sigaction(*signal, ptr::null(), &mut before) != 0 || before.sa_sigaction == libc::SIG_IGN {
                    continue; // a signal ignored stays ignored
                }
                BEFORE[i].store(before.sa_sigaction, Ordering::SeqCst);
                BEFORE_FLAGS[i].store(before.sa_flags as usize, Ordering::SeqCst);
                let mut ours: libc::sigaction = std::mem::zeroed();
                ours.sa_sigaction = handler as extern "C" fn(libc::c_int, *mut libc::siginfo_t, *mut libc::c_void) as usize;
                ours.sa_flags = libc::SA_SIGINFO;
                libc::sigemptyset(&mut ours.sa_mask);
                libc::sigaction(*signal, &ours, ptr::null_mut());
            }
        }
    }

    extern "C" fn handler(signal: libc::c_int, info: *mut libc::siginfo_t, context: *mut libc::c_void) {
        for slot in &PATHS {
            let path = slot.load(Ordering::SeqCst);
            if !path.is_null() {
                // SAFETY: unlink is async-signal-safe and the path is a live C string.
                unsafe { libc::unlink(path) };
            }
        }
        let Some(i) = SIGNALS.iter().position(|s| *s == signal) else { return };
        let before = BEFORE[i].load(Ordering::SeqCst);
        // SAFETY: hands the signal on as it would have gone without us: to the earlier handler, or the default.
        unsafe {
            if before == libc::SIG_DFL {
                libc::signal(signal, libc::SIG_DFL);
                libc::raise(signal);
            } else if BEFORE_FLAGS[i].load(Ordering::SeqCst) & libc::SA_SIGINFO as usize != 0 {
                let earlier: extern "C" fn(libc::c_int, *mut libc::siginfo_t, *mut libc::c_void) = std::mem::transmute(before);
                earlier(signal, info, context);
            } else {
                let earlier: extern "C" fn(libc::c_int) = std::mem::transmute(before);
                earlier(signal);
            }
        }
    }
}

fn create_private_dir(dir: &Path) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    set_private_mode(dir, 0o700)?;
    Ok(())
}

#[cfg(unix)]
fn set_private(path: &Path) -> io::Result<()> {
    set_private_mode(path, 0o600)
}

#[cfg(unix)]
fn set_private_mode(path: &Path, mode: u32) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let partial = path.with_extension("partial");
    {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        options.open(&partial)?.write_all(bytes)?;
    }
    std::fs::rename(partial, path)
}

/// A running app's descriptor, as a client reads it.
#[derive(Clone, Debug)]
pub struct Descriptor {
    pub pid: u64,
    pub socket: String,
    pub secret: String,
    pub title: String,
    pub path: PathBuf,
}

/// Every app on this machine that answers on its socket; a descriptor whose app has gone is removed.
pub fn discover() -> Vec<Descriptor> {
    discover_in(&agent_dir())
}

/// As [`discover`], reading descriptors in `dir`.
pub fn discover_in(dir: &Path) -> Vec<Descriptor> {
    let host = host_name();
    let mut found = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        let Some(record) = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
        if record["kind"] != "app" || record["host"].as_str() != Some(&host) {
            continue;
        }
        let descriptor = Descriptor {
            pid: record["pid"].as_u64().unwrap_or(0),
            socket: record["socket"].as_str().unwrap_or_default().to_owned(),
            secret: record["secret"].as_str().unwrap_or_default().to_owned(),
            title: record["title"].as_str().unwrap_or_default().to_owned(),
            path: path.clone(),
        };
        if socket_name(&descriptor.socket).and_then(Stream::connect).is_ok() {
            found.push(descriptor);
        } else {
            let _ = std::fs::remove_file(&path);
            if !alive(descriptor.pid) {
                forget_socket(dir, &descriptor.socket);
            }
        }
    }
    found.sort_by_key(|d| d.pid);
    found
}

/// Open a connection to an app, ready for requests.
pub struct Client {
    lines: BufReader<Stream>,
    secret: String,
}

impl Client {
    pub fn connect(descriptor: &Descriptor) -> io::Result<Client> {
        let stream = Stream::connect(socket_name(&descriptor.socket)?)?;
        Ok(Client { lines: BufReader::new(stream), secret: descriptor.secret.clone() })
    }

    /// One request and its one answer line.
    pub fn request(&mut self, mut body: Value) -> io::Result<Value> {
        body["secret"] = Value::String(self.secret.clone());
        writeln!(self.lines.get_mut(), "{body}")?;
        let mut line = String::new();
        if self.lines.read_line(&mut line)? == 0 {
            return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "the app closed the connection"));
        }
        serde_json::from_str(line.trim()).map_err(io::Error::other)
    }

    /// Follow `events`, handing each to `each` until it returns false or the app hangs up.
    pub fn follow(self, view: Option<&str>, each: impl FnMut(Value) -> bool) -> io::Result<()> {
        self.follow_as(view, None, each)
    }

    /// As [`Client::follow`], saying how the app presents itself; a field left out is not sent.
    pub fn follow_as(mut self, view: Option<&str>, present: Option<&str>, mut each: impl FnMut(Value) -> bool) -> io::Result<()> {
        let mut body = json!({"secret": self.secret, "route": "events"});
        if let Some(view) = view {
            body["view"] = json!(view);
        }
        if let Some(present) = present {
            body["present"] = json!(present);
        }
        writeln!(self.lines.get_mut(), "{body}")?;
        let mut line = String::new();
        while self.lines.read_line(&mut line)? > 0 {
            let event = serde_json::from_str(line.trim()).unwrap_or(Value::Null);
            line.clear();
            if !each(event) {
                break;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
