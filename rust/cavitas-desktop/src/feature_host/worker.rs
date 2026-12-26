//! One worker process: it is started on a thread of its own, its output is read as it comes, and what it says goes to
//! the request it belongs to.
use super::messages::{self, Heard, Refusal, PROTOCOL};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

/// What a request hears while it waits.
#[derive(Debug, Clone)]
pub enum Event {
    Ready,
    Progress(f64, f64),
    Answered(Result<Value, Refusal>),
    /// The process never came to take requests: no Python, or a module that cannot be imported.
    NotStarted(String),
    /// The process ended; the last line it wrote to its error stream.
    Stopped(String),
    Cancelled,
}

pub type Launch = dyn Fn() -> Result<Command, String> + Send + Sync;

/// The id `initialize` takes; requests count from one.
const INITIALIZE: u64 = 0;
/// How long the error stream is still read once the output has ended, for the line that says why.
const LAST_WORDS: Duration = Duration::from_millis(300);

enum Phase {
    Starting,
    Ready,
    Ended(Event),
}

struct Held {
    phase: Phase,
    waiting: Vec<Sender<Event>>,
    pending: HashMap<u64, Sender<Event>>,
    child: Option<Child>,
    input: Option<ChildStdin>,
    /// No request is given to it any more, and it is ended once it owes no answer.
    retired: bool,
}

pub struct Worker {
    held: Mutex<Held>,
}

impl Worker {
    pub fn start(launch: Arc<Launch>) -> Arc<Worker> {
        let held = Held { phase: Phase::Starting, waiting: Vec::new(), pending: HashMap::new(), child: None, input: None, retired: false };
        let worker = Arc::new(Worker { held: Mutex::new(held) });
        let running = worker.clone();
        std::thread::spawn(move || {
            let last = match running.run(&*launch) {
                Ok(last) => last,
                Err(why) => Event::NotStarted(why),
            };
            running.end(last);
        });
        worker
    }

    fn held(&self) -> MutexGuard<'_, Held> {
        self.held.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The process from its start to its end, and what those still waiting are told.
    fn run(&self, launch: &Launch) -> Result<Event, String> {
        let mut command = launch()?;
        let named = command.get_program().to_string_lossy().into_owned();
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("{named} did not start: {error}"))?;
        let (input, output, errors) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
        let (Some(mut input), Some(output), Some(errors)) = (input, output, errors) else {
            return Err(format!("{named} did not start: its streams were not opened"));
        };
        let last_words = Arc::new(Mutex::new(String::new()));
        let (closed, closing) = std::sync::mpsc::channel::<()>();
        {
            let last_words = last_words.clone();
            std::thread::spawn(move || {
                let _closed = closed;
                each_line(errors, |line| {
                    eprintln!("{line}");
                    if !line.trim().is_empty() {
                        *last_words.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = line.trim().to_owned();
                    }
                });
            });
        }
        let greeting = json!({"protocol": PROTOCOL, "cavitas": env!("CARGO_PKG_VERSION")});
        let _ = writeln!(input, "{}", messages::request(INITIALIZE, "initialize", &greeting));
        {
            let mut held = self.held();
            held.child = Some(child);
            held.input = Some(input);
            if held.retired {
                held.stop();
            }
        }
        let mut refused = None;
        each_line(output, |line| match messages::heard(line) {
            Some(Heard::Answer { id: INITIALIZE, outcome }) => refused = self.greeted(outcome),
            Some(Heard::Answer { id, outcome }) => self.tell(id, Event::Answered(outcome), true),
            Some(Heard::Progress { id, done, total }) => self.tell(id, Event::Progress(done, total), false),
            None => eprintln!("cavitas: a feature's Python wrote a line that is no message: {line}"),
        });
        let _ = closing.recv_timeout(LAST_WORDS);
        let child = self.held().child.take();
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(why) = refused {
            return Err(why);
        }
        let last = last_words.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone();
        Ok(Event::Stopped(if last.is_empty() { "it printed nothing".into() } else { last }))
    }

    /// The answer to `initialize`; why it cannot be used, if it cannot.
    fn greeted(&self, outcome: Result<Value, Refusal>) -> Option<String> {
        let mut held = self.held();
        let why = match outcome {
            Ok(answer) if answer["protocol"] == PROTOCOL => {
                held.phase = Phase::Ready;
                for request in held.waiting.drain(..) {
                    let _ = request.send(Event::Ready);
                }
                return None;
            }
            Ok(answer) => format!("the feature's Python speaks protocol {}, and the app speaks {PROTOCOL}; install the same cavitas for both", answer["protocol"]),
            Err(refusal) => refusal.message,
        };
        held.stop();
        Some(why)
    }

    fn tell(&self, id: u64, event: Event, last: bool) {
        let mut held = self.held();
        if let Some(request) = held.pending.get(&id) {
            let _ = request.send(event);
        }
        if last {
            held.settle(id);
        }
    }

    fn end(&self, last: Event) {
        let mut held = self.held();
        let requests: Vec<_> = held.waiting.drain(..).collect();
        let pending: Vec<_> = held.pending.drain().map(|(_, request)| request).collect();
        for request in requests.into_iter().chain(pending) {
            let _ = request.send(last.clone());
        }
        held.phase = Phase::Ended(last);
        held.input = None;
    }

    /// Whether another request may be given to it.
    pub fn takes_requests(&self) -> bool {
        let held = self.held();
        !held.retired && !matches!(held.phase, Phase::Ended(_))
    }

    /// Say to `request` when the worker is ready, or that it never will be.
    pub fn when_ready(&self, request: &Sender<Event>) {
        let mut held = self.held();
        let _ = match &held.phase {
            Phase::Starting => {
                held.waiting.push(request.clone());
                return;
            }
            Phase::Ready => request.send(Event::Ready),
            Phase::Ended(last) => request.send(last.clone()),
        };
    }

    pub fn ask(&self, id: u64, params: &Value, request: &Sender<Event>) {
        let mut held = self.held();
        if let Phase::Ended(last) = &held.phase {
            let _ = request.send(last.clone());
            return;
        }
        held.pending.insert(id, request.clone());
        // A worker that is gone says so by the end of its output, which fails the request.
        held.write(&messages::request(id, "run", params));
    }

    pub fn cancel(&self, id: u64) {
        let mut held = self.held();
        if held.pending.contains_key(&id) {
            held.write(&messages::cancel(id));
        }
    }

    /// End the process now, whatever it owes.
    pub fn close(&self) {
        let mut held = self.held();
        held.retired = true;
        held.stop();
    }

    /// Give up the answer to `id`, and the process with it as soon as nobody else waits for one.
    pub fn retire(&self, id: u64) {
        let mut held = self.held();
        held.retired = true;
        held.settle(id);
    }
}

impl Held {
    fn write(&mut self, line: &str) {
        if let Some(input) = &mut self.input {
            let _ = writeln!(input, "{line}").and_then(|()| input.flush());
        }
    }

    fn settle(&mut self, id: u64) {
        self.pending.remove(&id);
        if self.retired && self.pending.is_empty() {
            self.stop();
        }
    }

    fn stop(&mut self) {
        self.input = None;
        if let Some(child) = &mut self.child {
            let _ = child.kill();
        }
    }
}

/// Every line of a stream until it ends, whatever bytes it holds.
fn each_line(stream: impl std::io::Read, mut take: impl FnMut(&str)) {
    let mut stream = BufReader::new(stream);
    let mut line = Vec::new();
    while matches!(stream.read_until(b'\n', &mut line), Ok(1..)) {
        take(String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']));
        line.clear();
    }
}
