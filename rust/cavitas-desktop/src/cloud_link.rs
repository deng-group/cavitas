//! The Mac's end of the cloud link (`spec/desktop/cloud-link.md`, "The link").
//!
//! Every command here that waits on ssh, the network or the disk runs off the window's thread
//! (`#[tauri::command(async)]`): a synchronous Tauri command runs on the main thread, where a round trip to the cloud
//! froze the window for as long as it took (user, 2026-11-09: "if its due to ssh sync ... it need to be async so that
//! it dont trigger lag").
//!
//! The Mac opens it: one SSH connection to the cloud's host, by the account's own SSH configuration (`ssh HOST`),
//! that forwards the cloud service's socket to a socket file here. Nothing listens on a network port on either side.
//! Over that socket the page speaks the service's routes (`app`, `link`, `file`, `job`, `sessions`), and a thread
//! follows its `events` and hands each line to the page. A tab's file is pulled into a folder named by its hash, so a
//! file already pulled is never pulled again.
use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(unix)]
use std::os::unix::net::UnixStream;

/// The most bytes asked for in one read; the service answers with no more than 4 MiB.
const PIECE: u64 = 4 * 1024 * 1024;
/// How long the forward may take to come up.
const FORWARD_WITHIN: Duration = Duration::from_secs(15);

/// One cloud the app is linked to.
struct Link {
    ssh: Child,
    local: PathBuf,
    secret: String,
    remote: Value,
    #[cfg(unix)]
    events: Option<UnixStream>,
}

impl Drop for Link {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(events) = self.events.take() {
            let _ = events.shutdown(std::net::Shutdown::Both);
        }
        let _ = self.ssh.kill();
        let _ = self.ssh.wait();
        let _ = std::fs::remove_file(&self.local);
    }
}

#[derive(Default)]
pub struct Links {
    links: Mutex<HashMap<String, Link>>,
}

/// A host as ssh takes it: a name of the account's SSH configuration (`myserver`) or `user@address`. Letters, digits,
/// dot, dash, underscore and one `@` only, never a leading dash, so it can never be read by ssh as an option.
fn host_name(host: &str) -> Result<&str, String> {
    let fine = !host.is_empty()
        && !host.starts_with('-')
        && !host.starts_with('@')
        && !host.ends_with('@')
        && host.matches('@').count() <= 1
        && host.chars().all(|c| c.is_ascii_alphanumeric() || ".-_@".contains(c));
    if fine { Ok(host) } else { Err(format!("{host:?} is not a host of the account's SSH configuration, nor user@address")) }
}

/// A cloud the person set up in the Cloud app (user, 2026-11-06: "link should not be automatic and should have gui to
/// set it up"). `name` is how the app and `cavitas link NAME` call it; with an `address` the app writes it an SSH
/// block of its own, and without one the name is a host of the account's own `~/.ssh/config`.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct Cloud {
    pub name: String,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub user: String,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub key: String,
}

fn config_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").ok_or("no HOME")?;
    Ok(PathBuf::from(home).join(".config").join("cavitas"))
}

/// The SSH configuration every ssh of the link reads: the clouds set up in the app, then the account's own.
fn clouds_ssh_config() -> Option<PathBuf> {
    config_dir().ok().map(|dir| dir.join("clouds.ssh_config")).filter(|path| path.exists())
}

/// ssh, reading the app's clouds before the account's own configuration (`Include ~/.ssh/config` closes the file).
fn ssh() -> Command {
    let mut command = Command::new("ssh");
    if let Some(config) = clouds_ssh_config() {
        command.arg("-F").arg(config);
    }
    command
}

fn plain(value: &str, extra: &str) -> bool {
    value.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

/// A cloud as it may be written into an SSH configuration: every field checked, so nothing typed becomes an option,
/// a second line or another host's block.
fn checked_cloud(cloud: &Cloud) -> Result<Cloud, String> {
    let name = cloud.name.trim();
    if name.is_empty() || name.starts_with('-') || !plain(name, ".-_") {
        return Err(format!("{name:?} cannot name a cloud: letters, digits, dot, dash and underscore only"));
    }
    let address = cloud.address.trim();
    if !address.is_empty() && (address.starts_with('-') || !plain(address, ".-:")) {
        return Err(format!("{address:?} is not a server address: a host name or an IP address"));
    }
    let user = cloud.user.trim();
    if !user.is_empty() && (user.starts_with('-') || !plain(user, ".-_")) {
        return Err(format!("{user:?} is not a user name"));
    }
    if cloud.port == Some(0) {
        return Err("a port is 1 to 65535".into());
    }
    let key = cloud.key.trim();
    if !key.is_empty() {
        if key.contains(['\n', '\r', '"']) {
            return Err("a key file's path cannot hold quotes or line breaks".into());
        }
        let expanded = match key.strip_prefix("~/") {
            Some(rest) => PathBuf::from(std::env::var_os("HOME").ok_or("no HOME")?).join(rest),
            None => PathBuf::from(key),
        };
        if !expanded.is_absolute() || !expanded.is_file() {
            return Err(format!("there is no key file at {key}"));
        }
    }
    if address.is_empty() && (!user.is_empty() || cloud.port.is_some() || !key.is_empty()) {
        return Err("a user, port or key needs the server's address".into());
    }
    Ok(Cloud { name: name.into(), address: address.into(), user: user.into(), port: cloud.port, key: key.into() })
}

/// The SSH configuration for `clouds`: one block for each with an address, then the account's own configuration.
fn ssh_config_text(clouds: &[Cloud]) -> String {
    let mut text = String::from("# Written by the cavitas app from its Cloud setup. Change the clouds there, not here.\n\n");
    for cloud in clouds.iter().filter(|cloud| !cloud.address.is_empty()) {
        text += &format!("Host {}\n  HostName {}\n", cloud.name, cloud.address);
        if !cloud.user.is_empty() {
            text += &format!("  User {}\n", cloud.user);
        }
        if let Some(port) = cloud.port {
            text += &format!("  Port {port}\n");
        }
        if !cloud.key.is_empty() {
            text += &format!("  IdentityFile \"{}\"\n  IdentitiesOnly yes\n", cloud.key);
        }
        text += "\n";
    }
    text + "Include ~/.ssh/config\n"
}

fn read_clouds() -> Vec<Cloud> {
    config_dir()
        .ok()
        .and_then(|dir| std::fs::read(dir.join("clouds.json")).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_clouds(clouds: &[Cloud]) -> Result<(), String> {
    let dir = config_dir()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_vec_pretty(clouds).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("clouds.json"), json).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("clouds.ssh_config"), ssh_config_text(clouds)).map_err(|e| e.to_string())
}

/// The clouds set up in the Cloud app, in the order they were added.
#[tauri::command]
pub fn cloud_list() -> Vec<Cloud> {
    read_clouds()
}

/// Add `cloud`, or change the one called `previous` (renaming it); answers the list as it now stands.
#[tauri::command(async)]
pub fn cloud_save(cloud: Cloud, previous: Option<String>) -> Result<Vec<Cloud>, String> {
    let cloud = checked_cloud(&cloud)?;
    let mut clouds = read_clouds();
    let was = previous.as_deref().unwrap_or(&cloud.name).to_owned();
    if cloud.name != was && clouds.iter().any(|other| other.name == cloud.name) {
        return Err(format!("a cloud called {} is already set up", cloud.name));
    }
    match clouds.iter_mut().find(|other| other.name == was) {
        Some(slot) => *slot = cloud,
        None => clouds.push(cloud),
    }
    write_clouds(&clouds)?;
    Ok(clouds)
}

/// Forget the cloud called `name`; answers the list as it now stands.
#[tauri::command(async)]
pub fn cloud_remove(name: String) -> Result<Vec<Cloud>, String> {
    let mut clouds = read_clouds();
    clouds.retain(|cloud| cloud.name != name);
    write_clouds(&clouds)?;
    Ok(clouds)
}

/// The cloud's own settings file on `host`, as cloud cavitas reads it when it starts.
const CLOUD_SETTINGS: &str = r#"${CAVITAS_CLOUD_CONFIG:-$HOME/.config/cavitas/cloud.json}"#;

/// Run `script` on `host` with `input` on its standard input; its standard output, or ssh's complaint in a sentence.
fn on_host(host: &str, script: &str, input: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let mut child = ssh()
        .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, script])
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("ssh did not start: {e}"))?;
    if let (Some(bytes), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(bytes).map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let said = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if said.is_empty() { format!("{host} refused it") } else { format!("ssh {host}: {said}") });
    }
    Ok(out.stdout)
}

/// The cloud's settings (`~/.config/cavitas/cloud.json` on `host`: the job runner and its options), `{}` when unset
/// (user, 2026-11-06: "also it should enable user to perform cloud setting via gui as well").
#[tauri::command]
pub async fn cloud_settings(host: String) -> Result<Value, String> {
    let host = host_name(host.trim())?.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let out = on_host(&host, &format!(r#"f="{CLOUD_SETTINGS}"; [ -f "$f" ] && cat "$f" || echo '{{}}'"#), None)?;
        let value: Value = serde_json::from_slice(&out).map_err(|e| format!("{host}'s cloud.json is not JSON: {e}"))?;
        if value.is_object() { Ok(value) } else { Err(format!("{host}'s cloud.json is not an object")) }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Write the cloud's settings on `host`, whole, through a file beside it so a dropped link never leaves half of one.
#[tauri::command]
pub async fn cloud_settings_save(host: String, settings: Value) -> Result<Value, String> {
    let host = host_name(host.trim())?.to_owned();
    if !settings.is_object() {
        return Err("the cloud's settings are an object".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let text = serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?;
        let script = format!(r#"f="{CLOUD_SETTINGS}"; mkdir -p "$(dirname "$f")" && cat > "$f.new" && mv "$f.new" "$f""#);
        on_host(&host, &script, Some(&text))?;
        Ok(settings)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Restart cloud cavitas on `host` so it reads its settings again: stop the process its descriptor names and start it
/// from the same checkout with its own `cloud-up.sh`. A linked window drops and links again by itself.
#[tauri::command]
pub async fn cloud_restart(host: String) -> Result<Value, String> {
    let host = host_name(host.trim())?.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let script = r#"d="${CAVITAS_AGENT_DIR:-$HOME/.cache/cavitas/agent}"; f=$(ls -t "$d"/*-cloud.json 2>/dev/null | head -1)
[ -n "$f" ] || { echo "no cloud cavitas is running here" >&2; exit 3; }
p=$(sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$f"); m=$(tr '\0' '\n' < /proc/$p/cmdline 2>/dev/null | grep 'cavitas-cloud.mjs$' | head -1)
[ -n "$m" ] || { echo "cloud cavitas (pid $p) is not running" >&2; exit 3; }
up="$(dirname "$(dirname "$m")")/scripts/cloud-up.sh"; kill "$p"; for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$p" 2>/dev/null || break; sleep 0.5; done
"$up" && echo restarted"#;
        on_host(&host, script, None)?;
        Ok(json!({"host": host, "restarted": true}))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What `host` says about cloud cavitas there, read without its secret: `up`, `stale` (a descriptor whose process is
/// gone) or `none`.
const SERVICE_STATE: &str = r#"d="${CAVITAS_AGENT_DIR:-$HOME/.cache/cavitas/agent}"; f=$(ls -t "$d"/*-cloud.json 2>/dev/null | head -1); if [ -z "$f" ]; then echo none; else p=$(sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$f"); if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then echo up; else echo stale; fi; fi"#;

/// Whether this Mac can link to `host` (`spec/desktop/cloud-link.md`, "The Cloud app"): does `ssh host` reach it with
/// no password, and is cloud cavitas running there. One SSH call, which reads no secret and changes nothing.
/// `{reached, said, service}`: `said` is ssh's own complaint when it did not reach, for the page to put in words.
#[tauri::command]
pub async fn link_check(host: String) -> Result<Value, String> {
    let host = host_name(host.trim())?.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let out = ssh()
            .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", &host, SERVICE_STATE])
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("ssh did not start: {e}"))?;
        let said = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        // ssh exits 255 for its own failures; anything else is the remote shell, which answered.
        if out.status.code() == Some(255) {
            return Ok(json!({"host": host, "reached": false, "said": said}));
        }
        let state = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        let service = if ["up", "stale", "none"].contains(&state.as_str()) { state } else { "none".into() };
        Ok(json!({"host": host, "reached": true, "service": service}))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn link_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").ok_or("no HOME")?;
    let dir = PathBuf::from(home).join(".cache").join("cavitas").join("link");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

/// The cloud service's descriptor on `host`: its socket, secret and peer.
fn remote_descriptor(host: &str) -> Result<Value, String> {
    let out = ssh()
        .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host])
        .arg(r#"f=$(ls -t "${CAVITAS_AGENT_DIR:-$HOME/.cache/cavitas/agent}"/*-cloud.json 2>/dev/null | head -1); [ -n "$f" ] && cat "$f""#)
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("ssh did not start: {e}"))?;
    if !out.status.success() {
        let said = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if said.is_empty() { format!("{host} runs no cloud cavitas: its descriptor is not there") } else { format!("ssh {host}: {said}") });
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("{host}'s cloud descriptor did not read: {e}"))
}

#[cfg(unix)]
fn ask(local: &Path, secret: &str, mut body: Value) -> Result<Value, String> {
    body["secret"] = json!(secret);
    let mut stream = UnixStream::connect(local).map_err(|e| format!("the link's socket did not answer: {e}"))?;
    stream.set_read_timeout(Some(Duration::from_secs(120))).ok();
    writeln!(stream, "{body}").map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(&stream).read_line(&mut line).map_err(|e| e.to_string())?;
    serde_json::from_str(line.trim()).map_err(|e| format!("the cloud answered with no JSON: {e}"))
}

#[cfg(not(unix))]
fn ask(_local: &Path, _secret: &str, _body: Value) -> Result<Value, String> {
    Err("the cloud link needs a Unix socket; the Windows app does not link yet".into())
}

/// Link to `host`'s cloud cavitas: forward its socket here and follow its events. Linking again to a host already
/// linked answers with that link.
#[tauri::command(async)]
pub fn link_connect(app: AppHandle, links: State<'_, Links>, host: String, peer: String) -> Result<Value, String> {
    let host = host_name(&host)?.to_owned();
    if let Some(link) = links.links.lock().map_err(|e| e.to_string())?.get(&host) {
        return Ok(json!({"host": host, "remote": link.remote, "already": true}));
    }
    let remote = remote_descriptor(&host)?;
    let remote_socket = remote["socket"].as_str().ok_or("the cloud descriptor names no socket")?.to_owned();
    let secret = remote["secret"].as_str().ok_or("the cloud descriptor carries no secret")?.to_owned();
    let local = link_dir()?.join(format!("{host}.sock"));
    let _ = std::fs::remove_file(&local);
    let ssh = ssh()
        .args(["-N", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-o", "StreamLocalBindUnlink=yes", "-o", "ServerAliveInterval=30"])
        .arg("-L")
        .arg(format!("{}:{remote_socket}", local.display()))
        .arg(&host)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("ssh did not start: {e}"))?;
    let mut link = Link {
        ssh, local: local.clone(), secret: secret.clone(), remote: remote.clone(),
        #[cfg(unix)]
        events: None,
    };
    let started = Instant::now();
    loop {
        if ask(&local, &secret, json!({"route": "sessions"})).is_ok() {
            break;
        }
        if let Ok(Some(status)) = link.ssh.try_wait() {
            return Err(format!("the forward to {host} ended ({status})"));
        }
        if started.elapsed() > FORWARD_WITHIN {
            return Err(format!("the forward to {host} did not come up within {}s", FORWARD_WITHIN.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    #[cfg(unix)]
    {
        let mut stream = UnixStream::connect(&local).map_err(|e| e.to_string())?;
        writeln!(stream, "{}", json!({"route": "events", "peer": peer, "secret": secret})).map_err(|e| e.to_string())?;
        link.events = Some(stream.try_clone().map_err(|e| e.to_string())?);
        let (emitter, named) = (app.clone(), host.clone());
        std::thread::spawn(move || {
            for line in BufReader::new(stream).lines() {
                let Ok(line) = line else { break };
                if let Ok(event) = serde_json::from_str::<Value>(&line) {
                    let _ = emitter.emit("cloud-link-event", json!({"host": named, "event": event}));
                }
            }
            let _ = emitter.emit("cloud-link-event", json!({"host": named, "event": {"event": "down"}}));
        });
    }
    let answer = json!({"host": host, "remote": remote});
    links.links.lock().map_err(|e| e.to_string())?.insert(host, link);
    Ok(answer)
}

/// This app's name among the peers of a link: the machine and the process, so two apps on one Mac are two peers.
#[tauri::command(async)]
pub fn link_peer() -> String {
    let machine = Command::new("hostname").arg("-s").output().ok()
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "mac".into());
    format!("{machine}:{}", std::process::id())
}

/// One request to a linked cloud: `{route, method?, params?, ...}`, answered as the service answers it.
#[tauri::command(async)]
pub fn link_call(links: State<'_, Links>, host: String, body: Value) -> Result<Value, String> {
    let (local, secret) = {
        let held = links.links.lock().map_err(|e| e.to_string())?;
        let link = held.get(&host).ok_or_else(|| format!("the app is not linked to {host}"))?;
        (link.local.clone(), link.secret.clone())
    };
    ask(&local, &secret, body)
}

/// Pull a cloud tab's file into the cache, named by its hash, and say where it is. A file already there is not pulled.
#[tauri::command(async)]
pub fn link_pull(app: AppHandle, links: State<'_, Links>, host: String, path: String, hash: Option<String>) -> Result<String, String> {
    let (local, secret) = {
        let held = links.links.lock().map_err(|e| e.to_string())?;
        let link = held.get(&host).ok_or_else(|| format!("the app is not linked to {host}"))?;
        (link.local.clone(), link.secret.clone())
    };
    let stat = ask(&local, &secret, json!({"route": "file", "method": "stat", "path": path}))?;
    if stat["ok"] == false {
        return Err(stat["error"].as_str().unwrap_or("the cloud refused the file").to_owned());
    }
    let hash = hash.or_else(|| stat["hash"].as_str().map(str::to_owned)).ok_or("the cloud gave no hash")?;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("the cloud gave a hash that is not one".into());
    }
    let size = stat["size"].as_u64().ok_or("the cloud gave no size")?;
    let name = Path::new(&path).file_name().and_then(|n| n.to_str()).unwrap_or("file").replace(['/', '\\'], "_");
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("pulled").join(&hash);
    let target = dir.join(&name);
    if std::fs::metadata(&target).map(|m| m.len() == size).unwrap_or(false) {
        return Ok(target.to_string_lossy().into_owned());
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let partial = dir.join(format!(".{name}.partial"));
    let mut file = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
    let mut digest = Sha256::new();
    let mut offset = 0u64;
    while offset < size {
        let piece = ask(&local, &secret, json!({"route": "file", "method": "read", "path": path, "offset": offset, "length": PIECE}))?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(piece["data"].as_str().ok_or("a piece came with no data")?)
            .map_err(|e| e.to_string())?;
        if bytes.is_empty() {
            return Err(format!("the file ended at {offset} of {size} bytes"));
        }
        digest.update(&bytes);
        file.write_all(&bytes).map_err(|e| e.to_string())?;
        offset += bytes.len() as u64;
    }
    let got = format!("{:x}", digest.finalize());
    if got != hash {
        let _ = std::fs::remove_file(&partial);
        return Err(format!("the pulled file's hash {got} is not the cloud's {hash}"));
    }
    std::fs::rename(&partial, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

/// Send a file of this Mac to a linked cloud that asked for it (`tab.pull`): hashed first, then in pieces the cloud
/// writes in order and checks against the hash before it keeps the file. Answers the hash.
#[tauri::command(async)]
pub fn link_push(links: State<'_, Links>, host: String, path: String, ws: String, tab: String, peer: String) -> Result<String, String> {
    let (local, secret) = {
        let held = links.links.lock().map_err(|e| e.to_string())?;
        let link = held.get(&host).ok_or_else(|| format!("the app is not linked to {host}"))?;
        (link.local.clone(), link.secret.clone())
    };
    let size = std::fs::metadata(&path).map_err(|e| format!("{path}: {e}"))?.len();
    let hash = file_hash(Path::new(&path))?;
    let name = Path::new(&path).file_name().and_then(|n| n.to_str()).unwrap_or("file").to_owned();
    let mut file = std::fs::File::open(&path).map_err(|e| format!("{path}: {e}"))?;
    let mut piece = vec![0u8; PIECE as usize];
    let mut offset = 0u64;
    loop {
        let read = std::io::Read::read(&mut file, &mut piece).map_err(|e| e.to_string())?;
        let data = base64::engine::general_purpose::STANDARD.encode(&piece[..read]);
        let answer = ask(&local, &secret, json!({"route": "file", "method": "put", "ws": ws, "tab": tab, "peer": peer,
            "name": name, "hash": hash, "size": size, "offset": offset, "data": data}))?;
        if answer["ok"] == false {
            return Err(answer["error"].as_str().unwrap_or("the cloud refused a piece").to_owned());
        }
        offset += read as u64;
        if read == 0 || offset >= size {
            return Ok(hash);
        }
    }
}

/// A file's SHA-256, read in pieces.
fn file_hash(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", digest.finalize()))
}

/// Close every link: the app is quitting, and no forward of its own may outlive it.
pub fn close_all(app: &AppHandle) {
    if let Ok(mut held) = app.state::<Links>().links.lock() {
        held.clear();
    }
}

#[tauri::command(async)]
pub fn link_disconnect(links: State<'_, Links>, host: String) -> Result<Value, String> {
    let gone = links.links.lock().map_err(|e| e.to_string())?.remove(&host).is_some();
    Ok(json!({"host": host, "disconnected": gone}))
}

/// The clouds the app is linked to, and whether each forward is still up.
#[tauri::command(async)]
pub fn link_list(links: State<'_, Links>) -> Result<Value, String> {
    let mut held = links.links.lock().map_err(|e| e.to_string())?;
    let mut list = Vec::new();
    held.retain(|host, link| {
        let up = matches!(link.ssh.try_wait(), Ok(None));
        if up {
            list.push(json!({"host": host, "remote": link.remote}));
        }
        up
    });
    Ok(json!(list))
}

#[cfg(test)]
mod tests {
    use super::{checked_cloud, file_hash, host_name, ssh_config_text, Cloud};

    fn cloud(name: &str, address: &str, user: &str) -> Cloud {
        Cloud { name: name.into(), address: address.into(), user: user.into(), port: None, key: String::new() }
    }

    #[test]
    fn a_cloud_set_up_in_the_app_is_written_as_one_ssh_block_before_the_accounts_own() {
        let mut cluster = cloud("cluster", "192.0.2.10", "me");
        cluster.port = Some(2222);
        let text = ssh_config_text(&[cluster, cloud("vanda", "", "")]);
        assert!(text.contains("Host cluster\n  HostName 192.0.2.10\n  User me\n  Port 2222\n"));
        assert!(!text.contains("Host vanda"), "a cloud without an address is the account's own host");
        assert!(text.trim_end().ends_with("Include ~/.ssh/config"));
    }

    #[test]
    fn nothing_typed_into_the_setup_becomes_an_ssh_option_or_a_second_line() {
        assert!(checked_cloud(&cloud("cluster", "192.0.2.10", "me")).is_ok());
        assert!(checked_cloud(&cloud("vanda", "", "")).is_ok());
        for bad in [cloud("-x", "a", ""), cloud("a b", "a", ""), cloud("a", "-oProxyCommand=x", ""), cloud("a", "h\nHost x", ""),
            cloud("a", "h", "u;rm"), cloud("a", "", "user")] {
            assert!(checked_cloud(&bad).is_err(), "{bad:?}");
        }
        let mut keyed = cloud("a", "h", "");
        keyed.key = "/no/such/key".into();
        assert!(checked_cloud(&keyed).is_err());
    }

    #[test]
    fn a_file_is_known_by_its_sha256() {
        let path = std::env::temp_dir().join(format!("cavitas-hash-{}", std::process::id()));
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(file_hash(&path).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn a_host_is_a_name_of_the_ssh_configuration_never_an_option() {
        assert!(host_name("cluster").is_ok());
        assert!(host_name("gpu-node-07.local").is_ok());
        assert!(host_name("me@192.0.2.10").is_ok());
        for bad in ["", "-oProxyCommand=x", "a b", "a;b", "@host", "user@", "a@b@c"] {
            assert!(host_name(bad).is_err(), "{bad}");
        }
    }
}
