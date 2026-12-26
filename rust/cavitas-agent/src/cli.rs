//! The `cavitas` command, the app's own client: the verbs of `spec/desktop/cloud-link.md` ("One command: `cavitas`"),
//! sent as the very requests the Python package's `cavitas` sends for them (`cavitas/agent/cli.py`,
//! `cavitas/agent/app_cli.py`), so either one answers a verb alike; `tests/test_one_command.py` runs both. It reaches
//! the apps on this machine through their descriptors and sockets; a notebook's views need Python.
//!
//! It replaces `cavitas-app`, which is gone (user, 2026-11-04: "we can depreciate cavitas-app fully no back
//! compactibility needed").
use crate::{discover, write_skill, Client, Descriptor, MANUAL};
use base64::Engine;
use serde_json::{json, Map, Value};
use std::{
    io::{self, Write},
    path::{Path, PathBuf},
    process::ExitCode,
    sync::mpsc,
    time::Duration,
};

const USAGE: &str = "usage: cavitas [--view V] [--app PID] [--present pop|quiet|hidden] VERB ...

Views (a pane of the app; --pane is --view):
  viewing [--json] | state | watch [--once] [--timeout S] | keywords [--json] | selection
  set [--frame N] [--camera-angles X Y Z] [--camera-offset X Y Z] [--camera-zoom Z] [--settings JSON] [--option K=V] [K=V ...]
  select [--mode highlight|frame] SITE[@FRAME][+i,j,k] ... | annotate [--arrows J] [--text J] [--atom-text J]
  covering --target J [--margin PX] [--margin-angstrom A] | shot [--size WxH] [--window] (-o OUT.png | OUT.png)
  check [--names N ...] | signoff --decision D [--note N] [--out PATH] | call METHOD [JSON]
  layers set ID DESCRIPTION.json | layers update ID PATCH.json | layers remove ID
The app:
  launch | apps | present MODE | open PATH [--split right|down] [--group G] [--topology PATH]
  close P | focus P | window P | windows | split P right|down
  group [--frames leading|normalize] [rotation=on pan=on zoom=on playhead=on]
  issue [--title T] [--text X] | graphics | measure [--frames N] [--density D] [--gesture rotate|pan] | measure --gesture open PATH | manual | skill install [--claude|--agents|--dir DIR]
Features, the app's and a notebook's alike:
  install FEATURE.zip | feature list [--json] | feature on|off|remove ID
The cloud link (the Mac app): link HOST | link --off [HOST] | link | sessions
The Python package's own (pip install cavitas): cavitas PATH ..., show, batch, export, describe, tolerance, trace,
  static, device, check PATH, feature new|dev|pack";

/// The verbs on a view, the app's, the cloud link's reserved two, and the aliases, as Python lists them.
pub const VIEW_VERBS: &[&str] =
    &["viewing", "watch", "set", "keywords", "select", "selection", "annotate", "covering", "shot", "check", "signoff", "call", "layers"];
pub const APP_VERBS: &[&str] = &[
    "launch", "apps", "present", "open", "close", "focus", "window", "windows", "split", "group", "graphics", "measure",
    "issue", "manual", "skill",
];
pub const RESERVED: &[&str] = &["sessions", "link"];
pub const ALIASES: &[&str] = &["state"];
/// What only the Python package does.
pub const PYTHON_ONLY: &[&str] = &["show", "batch", "export", "describe", "tolerance", "trace", "static", "device"];

const OPEN_ONE: &str = "cavitas show PATH  # or view.show() in a notebook";
const LINKS: &[&str] = &["rotation", "pan", "zoom", "playhead"];
const VIEW_MESSAGES: &[&str] = &["view.", "selection.", "checks.", "signoff."];
const REFUSED: u8 = 2;
const TIMED_OUT: u8 = 4;

/// What was missing, and the command that supplies it.
struct Refused(String, String);

fn refused<T>(missing: impl Into<String>, fix: impl Into<String>) -> Result<T, Refused> {
    Err(Refused(missing.into(), fix.into()))
}

type Answer = Result<Option<Value>, Refused>;

struct Args {
    words: Vec<String>,
    flags: Map<String, Value>,
}

/// Words, and flags wherever they stand: `--flag value`, `--flag=value`; a few take none, three or many.
fn parse(raw: Vec<String>) -> Args {
    let (mut words, mut flags) = (Vec::new(), Map::new());
    let mut items = raw.into_iter().peekable();
    while let Some(item) = items.next() {
        let named = if item == "-o" { Some(("output".to_owned(), None)) } else {
            item.strip_prefix("--").filter(|n| !n.is_empty()).map(|n| match n.split_once('=') {
                Some((name, value)) => (name.to_owned(), Some(value.to_owned())),
                None => (n.to_owned(), None),
            })
        };
        let Some((mut name, inline)) = named else {
            words.push(item);
            continue;
        };
        if name == "pane" {
            name = "view".into();
        }
        match name.as_str() {
            "window" | "claude" | "agents" | "json" | "once" | "help" | "task-probe" => {
                flags.insert(name, Value::Bool(true));
            }
            "camera-angles" | "camera-offset" => {
                let three: Vec<Value> = (0..3).filter_map(|_| items.next()).map(Value::String).collect();
                flags.insert(name, Value::Array(three));
            }
            "names" => {
                let mut many = Vec::new();
                while let Some(next) = items.next_if(|next| !next.starts_with("--")) {
                    many.push(Value::String(next));
                }
                flags.insert(name, Value::Array(many));
            }
            "option" => {
                let value = Value::String(inline.or_else(|| items.next()).unwrap_or_default());
                if let Some(all) = flags.entry(name).or_insert_with(|| Value::Array(Vec::new())).as_array_mut() {
                    all.push(value);
                }
            }
            _ => {
                flags.insert(name, Value::String(inline.or_else(|| items.next()).unwrap_or_default()));
            }
        }
    }
    Args { words, flags }
}

impl Args {
    fn flag(&self, name: &str) -> Option<&str> {
        self.flags.get(name).and_then(Value::as_str)
    }
    fn on(&self, name: &str) -> bool {
        self.flags.contains_key(name)
    }
    fn rest(&self) -> &[String] {
        &self.words[1.min(self.words.len())..]
    }
    fn arg(&self, i: usize) -> Result<String, Refused> {
        self.rest().get(i).cloned().ok_or_else(|| Refused(format!("{} needs more arguments", self.words[0]), format!("cavitas {} --help", self.words[0])))
    }
    fn json(&self, name: &str) -> Result<Option<Value>, Refused> {
        self.flag(name)
            .map(|text| serde_json::from_str(text).map_err(|e| Refused(format!("--{name} is not JSON: {e}"), format!("cavitas {} --help", self.words[0]))))
            .transpose()
    }
    fn number<T: std::str::FromStr>(&self, name: &str, kind: &str) -> Result<Option<T>, Refused> {
        self.flag(name)
            .map(|text| text.parse::<T>().map_err(|_| Refused(format!("--{name} takes {kind}, not {text}"), format!("cavitas {} --help", self.words[0]))))
            .transpose()
    }
}

/// Where requests go and how the app presents itself while it answers them.
struct Reach {
    app: Option<u64>,
    present: Option<String>,
}

impl Reach {
    /// One request on a connection of its own, as Python sends it: the present mode on every one.
    fn ask(&self, app: &Descriptor, mut body: Value) -> Result<Value, Refused> {
        if let Some(mode) = &self.present {
            body["present"] = json!(mode);
        }
        let gone = |e: io::Error| Refused(format!("the cavitas app (pid {}) did not answer on its socket: {e}", app.pid), "cavitas viewing  # lists the sessions that do".into());
        Client::connect(app).map_err(gone)?.request(body).map_err(gone)
    }

    /// The apps running here, or only the one `--app` names.
    fn apps(&self) -> Result<Vec<Descriptor>, Refused> {
        let found = discover();
        match self.app {
            None => Ok(found),
            Some(pid) => {
                let chosen: Vec<_> = found.into_iter().filter(|a| a.pid == pid).collect();
                if chosen.is_empty() { refused(format!("no cavitas app with pid {pid} is running"), "cavitas apps  # the apps that are") } else { Ok(chosen) }
            }
        }
    }

    fn one_app(&self) -> Result<Descriptor, Refused> {
        let mut running = self.apps()?;
        match running.len() {
            1 => Ok(running.remove(0)),
            0 => refused("no cavitas app is running on this machine", "cavitas launch"),
            n => refused(format!("{n} cavitas apps are running and none was named"), "cavitas apps  # then pass --app PID"),
        }
    }

    fn views(&self) -> Result<Vec<(Descriptor, Value)>, Refused> {
        let mut every = Vec::new();
        for app in self.apps()? {
            let answer = self.ask(&app, json!({"route": "views"}))?;
            for view in answer["views"].as_array().cloned().unwrap_or_default() {
                every.push((app.clone(), view));
            }
        }
        Ok(every)
    }

    fn find(&self, name: &str) -> Result<(Descriptor, Value), Refused> {
        let every = self.views()?;
        if every.is_empty() {
            return refused("no view is open on this machine", OPEN_ONE);
        }
        let id = |v: &Value| v["view"].as_str().unwrap_or_default().to_owned();
        let mut matched: Vec<_> = every.iter().filter(|(_, v)| id(v) == name).cloned().collect();
        if matched.is_empty() {
            matched = every.iter().filter(|(_, v)| id(v).starts_with(name) || v["title"].as_str() == Some(name)).cloned().collect();
        }
        if matched.len() != 1 {
            return refused(format!("'{name}' names {} of the open views", matched.len()), "cavitas viewing  # then pass --view ID");
        }
        Ok(matched.remove(0))
    }

    /// The view named; else the only one; else, the views all being one app's, the pane it shows (`None`).
    fn target(&self, name: Option<&str>) -> Result<(Descriptor, Option<String>), Refused> {
        if let Some(name) = name {
            let (app, view) = self.find(name)?;
            return Ok((app, view["view"].as_str().map(str::to_owned)));
        }
        let mut every = self.views()?;
        if every.len() == 1 {
            let (app, view) = every.remove(0);
            return Ok((app, view["view"].as_str().map(str::to_owned)));
        }
        if let Some((first, _)) = every.first() {
            if every.iter().all(|(app, _)| app.pid == first.pid) {
                return Ok((first.clone(), None));
            }
            return refused(format!("{} views are open and none was named", every.len()), "cavitas viewing  # then pass --view ID");
        }
        let mut running = self.apps()?;
        match running.len() {
            1 => Ok((running.remove(0), None)),
            0 => refused("no view is open on this machine", OPEN_ONE),
            n => refused(format!("{n} cavitas apps are running and none was named"), "cavitas apps  # then pass --app PID"),
        }
    }

    fn ask_view(&self, app: &Descriptor, view: Option<&str>, method: &str, params: Value) -> Result<Value, Refused> {
        let answer = self.ask(app, json!({"route": "call", "view": view, "method": method, "params": params}))?;
        settled(answer, "the session refused")
    }

    fn call(&self, args: &Args, method: &str, params: Value) -> Result<Value, Refused> {
        let (app, view) = self.target(args.flag("view"))?;
        self.ask_view(&app, view.as_deref(), method, params)
    }

    fn ask_app(&self, app: &Descriptor, method: &str, params: Value) -> Result<Value, Refused> {
        let answer = self.ask(app, json!({"route": "app", "method": method, "params": params}))?;
        settled(answer, "the app refused")
    }
}

/// An answer's result, or its refusal.
fn settled(answer: Value, otherwise: &str) -> Result<Value, Refused> {
    if answer["ok"].as_bool() != Some(true) {
        let text = |key: &str, default: &str| answer[key].as_str().unwrap_or(default).to_owned();
        return refused(text("error", otherwise), text("fix", "cavitas viewing"));
    }
    Ok(answer.get("result").cloned().unwrap_or(Value::Null))
}

/// `KEYWORD=VALUE`, the value as JSON where it is JSON and as a string where it is not.
fn keyword_options(pairs: &[String]) -> Result<Map<String, Value>, Refused> {
    let mut found = Map::new();
    for pair in pairs {
        match pair.split_once('=') {
            Some((name, text)) if !name.is_empty() => {
                found.insert(name.into(), serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.into())));
            }
            _ => return refused(format!("\"{pair}\" is not KEYWORD=VALUE, such as stick_radius=0.2"), "cavitas keywords  # every KEYWORD"),
        }
    }
    Ok(found)
}

/// `SITE[@FRAME][+i,j,k]` as the page takes a pick.
fn atom(text: &str) -> Result<Value, Refused> {
    let bad = || Refused(format!("\"{text}\" is not SITE[@FRAME][+i,j,k], such as 12, 12@3 or 12@3+1,0,0"), "cavitas select --help".into());
    let whole = |t: &str| if !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()) { t.parse::<u64>().map_err(|_| bad()) } else { Err(bad()) };
    let (head, image) = text.split_once('+').map(|(h, i)| (h, Some(i))).unwrap_or((text, None));
    let (site, frame) = head.split_once('@').map(|(s, f)| (s, Some(f))).unwrap_or((head, None));
    let cell: Vec<i64> = match image {
        Some(i) => i.split(',').map(|v| v.trim().parse().map_err(|_| bad())).collect::<Result<_, _>>()?,
        None => vec![0, 0, 0],
    };
    let mut pick = json!({"site": whole(site)?, "image": cell});
    if let Some(frame) = frame {
        pick["frame"] = json!(whole(frame)?);
    }
    if cell.len() != 3 {
        return Err(bad());
    }
    Ok(pick)
}

fn show_params(atoms: &[String], mode: &str) -> Result<Value, Refused> {
    if !matches!(mode, "highlight" | "frame" | "isolate") {
        return refused(format!("view.show takes mode highlight, frame, isolate; not '{mode}'"), "cavitas select --help");
    }
    if mode == "isolate" {
        return refused("isolate needs the page to hide every atom outside a selection, which it cannot yet", "cavitas select SITE ... --mode highlight  # or --mode frame");
    }
    let picks = atoms.iter().map(|t| atom(t)).collect::<Result<Vec<_>, _>>()?;
    let mut frames: Vec<u64> = picks.iter().filter_map(|p| p["frame"].as_u64()).collect();
    frames.sort_unstable();
    frames.dedup();
    if frames.len() > 1 {
        let listed = frames.iter().map(u64::to_string).collect::<Vec<_>>().join(", ");
        return refused(format!("the page picks atoms on one frame at a time; these name frames [{listed}]"), "cavitas select SITE@FRAME ...  # one frame a call");
    }
    let picked: Vec<Value> = picks.iter().map(|p| json!({"site": p["site"], "image": p["image"]})).collect();
    let mut params = json!({"picked": picked, "mode": mode});
    if mode == "frame" {
        if let Some(frame) = frames.first() {
            params["frame"] = json!(frame);
        }
    }
    Ok(params)
}

/// The params of an app message, its absent fields left out, as Python leaves them.
fn present_only(fields: Value) -> Value {
    Value::Object(fields.as_object().cloned().unwrap_or_default().into_iter().filter(|(_, v)| !v.is_null()).collect())
}

fn absolute(path: &str) -> String {
    if Path::new(path).is_absolute() {
        return path.into();
    }
    std::env::current_dir().map(|d| d.join(path).to_string_lossy().into_owned()).unwrap_or_else(|_| path.into())
}

/// The path as Python's `Path.resolve()` gives it: symlinks resolved as far as the path exists.
fn resolved(path: &Path) -> PathBuf {
    if let Ok(real) = std::fs::canonicalize(path) {
        return real;
    }
    let whole = PathBuf::from(absolute(&path.to_string_lossy()));
    match (whole.parent().and_then(|p| std::fs::canonicalize(p).ok()), whole.file_name()) {
        (Some(parent), Some(name)) => parent.join(name),
        _ => whole,
    }
}

fn printed(value: &Value) -> Answer {
    Ok(Some(value.clone()))
}

fn quoted(text: &str) -> String {
    format!("'{text}'")
}

/// A value as Python's `print` writes it inside a line of text.
fn plain(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "None".into(),
        Value::Bool(true) => "True".into(),
        Value::Bool(false) => "False".into(),
        other => other.to_string(),
    }
}

// ------------------------------------------------------------------ the verbs on a view ---

fn viewing(args: &Args, reach: &Reach) -> Answer {
    let listed = match args.flag("view") { Some(name) => vec![reach.find(name)?], None => reach.views()? };
    let mut shown = Vec::new();
    for (app, view) in listed {
        let answer = reach.ask(&app, json!({"route": "call", "view": view["view"], "method": "view.state", "params": {}}))?;
        let mut record = view.as_object().cloned().unwrap_or_default();
        if answer["ok"].as_bool() == Some(true) {
            record.extend(answer["result"].as_object().cloned().unwrap_or_default());
        } else {
            record.insert("error".into(), answer["error"].clone());
            record.insert("fix".into(), answer["fix"].clone());
        }
        shown.push(Value::Object(record));
    }
    let mut running = Vec::new();
    if args.flag("view").is_none() {
        for app in reach.apps()? {
            let state = reach.ask_app(&app, "app.state", json!({}))?;
            running.push(json!({"pid": app.pid, "title": app.title, "state": state}));
        }
    }
    if args.on("json") {
        return printed(&json!({"views": shown, "apps": running}));
    }
    let mut out = io::stdout().lock();
    if shown.is_empty() && running.is_empty() {
        let _ = writeln!(out, "no view is open: no cavitas session on this machine has one; open one with cavitas show PATH, view.show() in a notebook, or cavitas open PATH in the app");
    }
    for view in &shown {
        let run: String = view["run"].as_str().unwrap_or_default().chars().take(12).collect();
        let frames = if view.get("frames").is_some() { plain(&view["frames"]) } else { "0".into() };
        let sites = if view.get("sites").is_some() { plain(&view["sites"]) } else { "0".into() };
        let title = if view.get("title").is_some() { plain(&view["title"]) } else { String::new() };
        let _ = writeln!(out, "view {}  {}  run {run}  {frames} frames, {sites} sites", plain(&view["view"]), quoted(&title));
        if view.get("error").is_some() {
            let _ = writeln!(out, "  {} (fix: {})", plain(&view["error"]), plain(&view["fix"]));
        } else {
            let card = if view.get("card").is_some() { plain(&view["card"]) } else { String::new() };
            let _ = writeln!(out, "{}", card.lines().map(|line| format!("  {line}")).collect::<Vec<_>>().join("\n"));
        }
    }
    for one in &running {
        let tabs = one["state"]["tabs"].as_array().map_or(0, Vec::len);
        let focused = one["state"]["focused"].as_str().filter(|f| !f.is_empty()).unwrap_or("none");
        let _ = writeln!(out, "app {}  {}  {tabs} tabs, showing {focused}", one["pid"], quoted(one["title"].as_str().unwrap_or_default()));
    }
    Ok(None)
}

fn watch(args: &Args, reach: &Reach) -> Result<u8, Refused> {
    let targets: Vec<(Descriptor, Option<String>)> = match args.flag("view") {
        Some(name) => {
            let (app, view) = reach.find(name)?;
            vec![(app, view["view"].as_str().map(str::to_owned))]
        }
        None => reach.apps()?.into_iter().map(|app| (app, None)).collect(),
    };
    if targets.is_empty() {
        return refused("no view is open on this machine to watch", OPEN_ONE);
    }
    let timeout = args.number::<f64>("timeout", "seconds")?;
    let (tx, rx) = mpsc::channel::<Result<Value, Refused>>();
    for (app, view) in targets {
        let (tx, present) = (tx.clone(), reach.present.clone());
        std::thread::spawn(move || {
            let gone = |e: io::Error| Refused(format!("the cavitas app (pid {}) did not answer on its socket: {e}", app.pid), "cavitas viewing  # lists the sessions that do".into());
            let followed = Client::connect(&app).map_err(gone).and_then(|client| {
                client.follow_as(view.as_deref(), present.as_deref(), |event| tx.send(Ok(event)).is_ok()).map_err(gone)
            });
            let _ = tx.send(followed.and_then(|_| refused(format!("the cavitas app (pid {}) closed the connection", app.pid), "cavitas viewing")));
        });
    }
    drop(tx);
    let mut out = io::stdout();
    loop {
        let next = match timeout {
            Some(seconds) => rx.recv_timeout(Duration::from_secs_f64(seconds.max(0.0))).map_err(|e| matches!(e, mpsc::RecvTimeoutError::Timeout)),
            None => rx.recv().map_err(|_| false),
        };
        match next {
            Err(true) => {
                eprintln!("cavitas watch: --timeout reached with no event");
                return Ok(TIMED_OUT);
            }
            Err(false) => return Ok(0),
            Ok(Err(refusal)) => return Err(refusal),
            Ok(Ok(event)) => {
                let _ = writeln!(out, "{event}").and_then(|_| out.flush());
                if args.on("once") {
                    return Ok(0);
                }
            }
        }
    }
}

fn set(args: &Args, reach: &Reach) -> Answer {
    let three = |name: &str| -> Result<Option<Value>, Refused> {
        let Some(values) = args.flags.get(name).and_then(Value::as_array) else { return Ok(None) };
        let numbers = values.iter().map(|v| v.as_str().and_then(|t| t.parse::<f64>().ok()).map(Value::from)).collect::<Option<Vec<_>>>();
        match numbers {
            Some(numbers) if numbers.len() == 3 => Ok(Some(Value::Array(numbers))),
            _ => refused(format!("--{name} takes three numbers X Y Z"), "cavitas set --help"),
        }
    };
    let mut camera = Map::new();
    for (key, value) in [("angles", three("camera-angles")?), ("offset", three("camera-offset")?), ("zoom", args.number::<f64>("camera-zoom", "a number")?.map(Value::from))] {
        if let Some(value) = value {
            camera.insert(key.into(), value);
        }
    }
    let mut pairs: Vec<String> = args.flags.get("option").and_then(Value::as_array).into_iter().flatten().filter_map(|v| v.as_str().map(str::to_owned)).collect();
    pairs.extend(args.rest().iter().cloned());
    let options = keyword_options(&pairs)?;
    let mut params = Map::new();
    if let Some(frame) = args.number::<u64>("frame", "a whole number")? {
        params.insert("frame".into(), json!(frame));
    }
    if !camera.is_empty() {
        params.insert("camera".into(), Value::Object(camera));
    }
    if let Some(settings) = args.json("settings")? {
        params.insert("settings".into(), settings);
    }
    if !options.is_empty() {
        params.insert("options".into(), Value::Object(options));
    }
    printed(&reach.call(args, "view.set", Value::Object(params))?)
}

fn keywords(args: &Args, reach: &Reach) -> Answer {
    let listed = reach.call(args, "view.keywords", json!({}))?.get("keywords").cloned().unwrap_or(json!([]));
    if args.on("json") {
        return printed(&listed);
    }
    let mut out = io::stdout().lock();
    for keyword in listed.as_array().into_iter().flatten() {
        let or = |key: &str, default: &str| if keyword.get(key).is_some() { plain(&keyword[key]) } else { default.into() };
        let _ = writeln!(out, "{}: {}  ({}) {}", plain(&keyword["python"]), or("annotation", "Any"), plain(&keyword["kind"]), or("help", ""));
    }
    Ok(None)
}

fn select(args: &Args, reach: &Reach) -> Answer {
    let (app, view) = reach.target(args.flag("view"))?;
    let params = show_params(args.rest(), args.flag("mode").unwrap_or("highlight"))?;
    printed(&reach.ask_view(&app, view.as_deref(), "view.show", params)?)
}

fn annotate(args: &Args, reach: &Reach) -> Answer {
    let mut marks = Map::new();
    for (flag, key) in [("arrows", "arrows"), ("text", "text"), ("atom-text", "atom_text")] {
        if let Some(value) = args.json(flag)? {
            marks.insert(key.into(), value);
        }
    }
    if marks.is_empty() {
        return refused("annotate was given nothing to draw", "cavitas annotate --help");
    }
    let (app, view) = reach.target(args.flag("view"))?;
    printed(&reach.ask_view(&app, view.as_deref(), "view.annotate", json!({"marks": marks}))?)
}

fn covering(args: &Args, reach: &Reach) -> Answer {
    let Some(target) = args.json("target")? else { return refused("covering needs --target", "cavitas covering --help") };
    let margin = |name: &str| -> Result<Value, Refused> { Ok(args.number::<f64>(name, "a number")?.map_or(json!(0), Value::from)) };
    let params = json!({"target": target, "margin": margin("margin")?, "margin_angstrom": margin("margin-angstrom")?});
    printed(&reach.call(args, "view.covering", params)?)
}

/// An engine layer set, updated or removed on a view, from the same JSON file Python's `cavitas layers` reads.
fn layers(args: &Args, reach: &Reach) -> Answer {
    let shape = "cavitas layers set ID DESCRIPTION.json";
    let rest = args.rest();
    let (Some(operation), Some(id)) = (rest.first(), rest.get(1)) else { return refused("layers needs an operation and a layer id", shape) };
    if !["set", "update", "remove"].contains(&operation.as_str()) {
        return refused(format!("the operation is set, update or remove, not {operation}"), shape);
    }
    let mut params = json!({"operation": operation, "id": id});
    if operation != "remove" {
        let Some(path) = rest.get(2) else { return refused("a description or patch JSON file is required", shape) };
        let text = std::fs::read_to_string(path).or_else(|e| refused(e.to_string(), "supply a readable JSON file"))?;
        let payload: Value = serde_json::from_str(&text).or_else(|e| refused(e.to_string(), "supply a readable JSON file"))?;
        params[if operation == "set" { "description" } else { "patch" }] = payload;
    }
    printed(&reach.call(args, "view.layers", params)?)
}

fn shot(args: &Args, reach: &Reach) -> Answer {
    let Some(out) = args.flag("output").map(str::to_owned).or_else(|| args.rest().first().cloned()) else {
        return refused("shot needs the PNG to write", "cavitas shot -o OUT.png");
    };
    let answer = if args.on("window") {
        reach.ask_app(&reach.one_app()?, "app.capture", json!({}))?
    } else {
        let (app, view) = reach.target(args.flag("view"))?;
        let params = args.flag("size").map_or(json!({}), |size| json!({"size": size}));
        reach.ask_view(&app, view.as_deref(), "view.capture", params)?
    };
    let png = base64::engine::general_purpose::STANDARD
        .decode(answer["png"].as_str().unwrap_or_default())
        .or_else(|e| refused(format!("the picture was not PNG: {e}"), "cavitas shot again"))?;
    std::fs::write(&out, &png).or_else(|e| refused(e.to_string(), "choose a folder you can write"))?;
    printed(&json!({"path": resolved(Path::new(&out)), "bytes": png.len()}))
}

fn check(args: &Args, reach: &Reach) -> Answer {
    if !args.rest().is_empty() {
        return python_only("check PATH");
    }
    let names = args.flags.get("names").cloned().unwrap_or(Value::Null);
    printed(&reach.call(args, "checks.run", json!({"names": names}))?)
}

fn signoff(args: &Args, reach: &Reach) -> Answer {
    let Some(decision) = args.flag("decision") else { return refused("signoff needs --decision", "cavitas signoff --help") };
    let out = args.flag("out").map(|p| resolved(Path::new(p)).to_string_lossy().into_owned());
    let answer = reach.call(args, "signoff.record", json!({"decision": decision, "note": args.flag("note").unwrap_or(""), "out": out}))?;
    println!("{}", plain(&answer["path"]));
    Ok(None)
}

fn call(args: &Args, reach: &Reach) -> Answer {
    let method = args.arg(0)?;
    let params: Value = match args.rest().get(1) {
        Some(text) => serde_json::from_str(text).or_else(|e| refused(format!("the JSON is not valid: {e}"), "cavitas call METHOD '{\"key\": value}'"))?,
        None => json!({}),
    };
    if !params.is_object() {
        return refused("the params are a JSON object", "cavitas call METHOD '{\"key\": value}'");
    }
    if VIEW_MESSAGES.iter().any(|prefix| method.starts_with(prefix)) {
        printed(&reach.call(args, &method, params)?)
    } else {
        printed(&reach.ask_app(&reach.one_app()?, &method, params)?)
    }
}

// ------------------------------------------------------------------------- the app's ---

fn app_message(reach: &Reach, method: &str, params: Value) -> Answer {
    printed(&reach.ask_app(&reach.one_app()?, method, present_only(params))?)
}

/// Start the app as `--present` says, `quiet` unless told otherwise: on a Mac through `open -g`, which never brings
/// it forward; elsewhere the app beside this command. An app already running is only told how to present itself.
fn launch(reach: &Reach) -> Answer {
    let mode = reach.present.clone().unwrap_or_else(|| "quiet".into());
    if let Some(running) = reach.apps()?.into_iter().next() {
        let answer = reach.ask_app(&running, "app.present", json!({"mode": mode}))?;
        return printed(&json!({"pid": running.pid, "already": true, "present": answer.get("present").cloned().unwrap_or(Value::Null)}));
    }
    let exe = std::env::current_exe().or_else(|e| refused(e.to_string(), "cavitas launch"))?;
    let beside = exe.parent().map(Path::to_path_buf).unwrap_or_default();
    #[cfg(target_os = "macos")]
    let started = {
        let Some(bundle) = beside.parent().and_then(|contents| contents.parent()) else {
            return refused("this cavitas is not inside cavitas.app", "open the cavitas app");
        };
        let mut command = std::process::Command::new("open");
        if mode != "pop" {
            command.arg("-g");
        }
        command.arg("-a").arg(bundle).arg("--args").arg("--present").arg(&mode).status().map(|_| ())
    };
    #[cfg(not(target_os = "macos"))]
    let started = std::process::Command::new(beside.join(if cfg!(windows) { "cavitas-desktop.exe" } else { "cavitas-desktop" }))
        .arg("--present")
        .arg(&mode)
        .spawn()
        .map(|_| ());
    started.or_else(|e| refused(format!("the app did not start: {e}"), "install the cavitas app"))?;
    for _ in 0..80 {
        if let Some(app) = discover().into_iter().next() {
            // Answered only once the page listens, so the next command never meets a page still loading.
            reach.ask_app(&app, "app.state", json!({}))?;
            return printed(&json!({"pid": app.pid, "present": mode}));
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    refused("the app started but did not answer within 20 s", "cavitas apps")
}

fn group(reach: &Reach, frames: Option<&str>, words: &[String]) -> Answer {
    let mut link = Map::new();
    for word in words {
        let (key, value) = word.split_once('=').unwrap_or((word, ""));
        if !matches!(value, "on" | "off" | "true" | "false") {
            return refused(format!("\"{word}\" is not KEY=on|off, such as rotation=on"), "cavitas group --help");
        }
        if !LINKS.contains(&key) {
            return refused(format!("group links rotation, pan, zoom and playhead; not \"{key}\""), "cavitas group --help");
        }
        link.insert(key.into(), Value::Bool(matches!(value, "on" | "true")));
    }
    if frames.is_none() && link.is_empty() {
        return refused("group was given nothing to change", "cavitas group --frames normalize  # or rotation=on pan=off zoom=on playhead=on");
    }
    if let Some(mode) = frames.filter(|m| !matches!(*m, "leading" | "normalize")) {
        return refused(format!("--frames is leading or normalize, not {mode}"), "cavitas group --help");
    }
    let link = if link.is_empty() { Value::Null } else { Value::Object(link) };
    app_message(reach, "group.set", json!({"distribution": frames, "link": link}))
}

fn install_skill(args: &Args) -> Answer {
    if args.rest().first().map(String::as_str) != Some("install") {
        return refused("skill takes install", "cavitas skill install [--claude | --agents | --dir DIR]");
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default();
    let base = match (args.flag("dir"), args.on("agents")) {
        (Some(dir), _) => PathBuf::from(dir),
        (None, true) => home.join(".agents").join("skills"),
        (None, false) => home.join(".claude").join("skills"),
    };
    match write_skill(&base.join("cavitas")) {
        Ok(manual) => printed(&json!({"installed": manual})),
        Err(e) => refused(e.to_string(), "choose a folder you can write: --dir DIR"),
    }
}

fn python_only(verb: &str) -> Answer {
    refused(format!("{verb} needs the cavitas Python package; this cavitas is the app's own client"), "pip install cavitas  # or: cavitas open PATH, to open a file in the app")
}

/// The cloud link (spec/desktop/cloud-link.md): `link HOST` joins the app's Workspace to HOST's cloud cavitas,
/// `link --off [HOST]` ends it (every link without a host), and `link` alone says what the app is linked to.
fn link(args: &Args, reach: &Reach) -> Answer {
    let off = args.on("off");
    let host = args.flag("off").filter(|value| !value.is_empty() && *value != "true").map(str::to_owned).or_else(|| args.rest().first().cloned());
    match (off, host) {
        (true, host) => app_message(reach, "link.disconnect", json!({"host": host})),
        (false, Some(host)) => app_message(reach, "link.connect", json!({"host": host})),
        (false, None) => app_message(reach, "link.state", json!({})),
    }
}

fn verb(args: &Args, reach: &Reach) -> Result<u8, Refused> {
    let word = args.words[0].as_str();
    let answer = match word {
        "viewing" => viewing(args, reach),
        "state" => {
            let mut json = Args { words: args.words.clone(), flags: args.flags.clone() };
            json.flags.insert("json".into(), Value::Bool(true));
            viewing(&json, reach)
        }
        "watch" => return watch(args, reach),
        "set" => set(args, reach),
        "keywords" => keywords(args, reach),
        "select" => select(args, reach),
        "selection" => printed(&reach.call(args, "selection.get", json!({}))?),
        "annotate" => annotate(args, reach),
        "covering" => covering(args, reach),
        "layers" => layers(args, reach),
        "shot" => shot(args, reach),
        "check" => check(args, reach),
        "signoff" => signoff(args, reach),
        "call" => call(args, reach),
        "launch" => launch(reach),
        "apps" => printed(&Value::Array(reach.apps()?.iter().map(|a| json!({"pid": a.pid, "title": a.title})).collect())),
        "present" => app_message(reach, "app.present", json!({"mode": args.arg(0)?})),
        "open" => app_message(reach, "tab.open", json!({"path": absolute(&args.arg(0)?), "split": args.flag("split"),
                                                       "group": args.flag("group"), "topology": args.flag("topology").map(absolute)})),
        "close" => app_message(reach, "tab.close", json!({"pane": args.arg(0)?})),
        "focus" => app_message(reach, "tab.focus", json!({"pane": args.arg(0)?})),
        "window" => app_message(reach, "tab.window", json!({"pane": args.arg(0)?})),
        "windows" => app_message(reach, "app.windows", json!({})),
        "split" => app_message(reach, "group.split", json!({"pane": args.arg(0)?, "direction": args.arg(1)?})),
        "group" => group(reach, args.flag("frames"), args.rest()),
        "graphics" => app_message(reach, "app.graphics", json!({})),
        "issue" => app_message(reach, "app.issue", json!({"title": args.flag("title"), "text": args.flag("text")})),
        "measure" => app_message(reach, "app.measure", json!({"pane": args.flag("view"), "frames": args.number::<u64>("frames", "a whole number")?,
                                                             "density": args.number::<f64>("density", "a number")?, "gesture": args.flag("gesture"),
                                                             "cancel_after_ms":args.number::<f64>("cancel-after", "milliseconds")?,
                                                             "task_probe":args.on("task-probe"),
                                                             "path": args.rest().first().map(|path| absolute(path))})),
        "manual" => {
            print!("{MANUAL}");
            Ok(None)
        }
        "skill" => install_skill(args),
        "sessions" => app_message(reach, "link.state", json!({})),
        "link" => link(args, reach),
        other if PYTHON_ONLY.contains(&other) => python_only(other),
        other if Path::new(other).exists() => python_only("cavitas PATH ..."),
        other => refused(format!("no verb is called {other}"), "cavitas help  # every verb"),
    }?;
    if let Some(value) = answer {
        println!("{value}");
    }
    Ok(0)
}

/// Run `cavitas` with the arguments after it.
pub fn main(raw: Vec<String>) -> ExitCode {
    if let Some(code) = cavitas_features::cli::run(&raw) {
        return code;
    }
    let args = parse(raw);
    let first = args.words.first().map(String::as_str);
    if first.is_none() || first == Some("help") || args.on("help") {
        if first.is_none() && !args.on("help") {
            eprintln!("{USAGE}");
            return ExitCode::from(REFUSED);
        }
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    let present = args.flag("present").map(str::to_owned);
    if let Some(mode) = present.as_deref().filter(|m| !matches!(*m, "pop" | "quiet" | "hidden")) {
        eprintln!("cavitas {}: --present is pop, quiet or hidden, not {mode}\n  fix: cavitas --present quiet {}", args.words[0], args.words[0]);
        return ExitCode::from(REFUSED);
    }
    let app = match args.flag("app").map(|pid| pid.parse::<u64>()) {
        Some(Err(_)) => {
            eprintln!("cavitas {}: --app takes a pid\n  fix: cavitas apps  # the pids", args.words[0]);
            return ExitCode::from(REFUSED);
        }
        Some(Ok(pid)) => Some(pid),
        None => None,
    };
    match verb(&args, &Reach { app, present }) {
        Ok(code) => ExitCode::from(code),
        Err(Refused(missing, fix)) => {
            eprintln!("cavitas {}: {missing}\n  fix: {fix}", args.words[0]);
            ExitCode::from(REFUSED)
        }
    }
}
