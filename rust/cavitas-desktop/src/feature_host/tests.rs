use super::messages::{self, Heard, Refusal};
use super::*;
use crate::run_files::{Frames, Moved};
use crate::session::Session;
use std::path::PathBuf;
use std::process::Command;
use std::sync::mpsc;

const FEATURE: &str = "org.example.msd";

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Scratch {
        let path = std::env::temp_dir().join(format!("cavitas-host-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        Scratch(path)
    }
    /// How many request folders stand in the folder of the one process here.
    fn folders(&self) -> usize {
        let root = std::fs::read_dir(&self.0).unwrap().flatten().find(|entry| entry.file_name().to_string_lossy().starts_with("cavitas-features-"));
        std::fs::read_dir(root.unwrap().path()).unwrap().flatten().filter(|entry| entry.path().is_dir()).count()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn scripted(argument: &'static str) -> Arc<Launch> {
    Arc::new(move || {
        let mut command = Command::new(if cfg!(windows) { "python" } else { "python3" });
        command.args([concat!(env!("CARGO_MANIFEST_DIR"), "/src/feature_host/scripted_worker.py"), argument]);
        Ok(command)
    })
}

fn hosts(scratch: &Scratch, argument: &'static str) -> Hosts {
    let hosts = Hosts::new(&scratch.0).unwrap();
    hosts.add(FEATURE, scripted(argument));
    hosts
}

fn ask(work: &str, command: &str, parameters: Value) -> Ask {
    Ask {
        work: work.into(),
        viewer: "pane".into(),
        snapshot: 1,
        feature: FEATURE.into(),
        command: command.into(),
        label: format!("\"{command}\""),
        parameters,
    }
}

fn water(folder: &Path, _stopped: &dyn Fn() -> bool) -> Result<Coordinates, String> {
    std::fs::write(folder.join(POSITIONS), b"\x93NUMPY positions").unwrap();
    std::fs::write(folder.join(CELLS), b"cells").unwrap();
    std::fs::write(folder.join(SPECIES), b"species").unwrap();
    Ok(Coordinates { run: "run".into(), first: 0, last: 1, symbols: vec!["O".into(), "H".into()] })
}

fn silent(_done: f64, _total: f64) {}

fn signal(started: Sender<()>) -> impl Fn(f64, f64) {
    move |_, _| {
        let _ = started.send(());
    }
}

/// A block's text, and the bytes of the arrays it names.
fn unpacked(block: &[u8]) -> (Value, HashMap<String, Vec<u8>>) {
    let length = u32::from_le_bytes(block[..4].try_into().unwrap()) as usize;
    let text: Value = serde_json::from_slice(&block[4..4 + length]).unwrap();
    let base = (4 + length).next_multiple_of(64);
    let mut arrays = HashMap::new();
    for (name, place) in text["arrays"].as_object().unwrap() {
        let start = base + place[0].as_u64().unwrap() as usize;
        arrays.insert(name.clone(), block[start..start + place[1].as_u64().unwrap() as usize].to_vec());
    }
    (text, arrays)
}

#[test]
fn both_sides_read_the_same_messages() {
    let fixture: Value = serde_json::from_str(include_str!("../../../../tests/data/feature-protocol.json")).unwrap();
    let mut heard = 0;
    for exchange in fixture["exchanges"].as_array().unwrap() {
        for sent in exchange["host"].as_array().unwrap().iter().filter(|sent| sent["written"] == true) {
            let (line, message) = (&sent["line"], &sent["line"]["params"]);
            let written = match line["method"].as_str().unwrap() {
                "cancel" => messages::cancel(message["id"].as_u64().unwrap()),
                method => messages::request(line["id"].as_u64().unwrap(), method, message),
            };
            assert_eq!(&serde_json::from_str::<Value>(&written).unwrap(), line);
            assert!(!written.contains('\n'));
        }
        for answer in exchange["worker"].as_array().unwrap() {
            let id = |of: &Value| of["id"].as_u64();
            let expected = match (&answer["method"], &answer["error"]) {
                (Value::String(_), _) => {
                    let told = &answer["params"];
                    id(told).map(|id| Heard::Progress { id, done: told["done"].as_f64().unwrap(), total: told["total"].as_f64().unwrap() })
                }
                (_, Value::Object(error)) => id(answer).map(|id| Heard::Answer {
                    id,
                    outcome: Err(Refusal { code: error["code"].as_i64().unwrap(), message: error["message"].as_str().unwrap().into() }),
                }),
                _ => id(answer).map(|id| Heard::Answer { id, outcome: Ok(answer["result"].clone()) }),
            };
            assert_eq!(messages::heard(&answer.to_string()), expected, "{answer}");
            heard += 1;
        }
    }
    assert!(heard > 10);
}

#[test]
fn three_requests_are_answered_in_the_other_order_each_with_its_own_progress() {
    let scratch = Scratch::new("order");
    let hosts = hosts(&scratch, "");
    let (ended, ends) = mpsc::channel();
    std::thread::scope(|scope| {
        for name in ["a", "bb", "ccc"] {
            let (hosts, ended) = (&hosts, ended.clone());
            scope.spawn(move || {
                let told = Mutex::new(Vec::new());
                let block = hosts.compute(ask(name, "together", json!({"name": name})), "water", water, |done, _| lock(&told).push(done)).unwrap();
                assert_eq!(unpacked(&block).0["values"]["name"], name);
                assert_eq!(*lock(&told), [name.len() as f64]);
                ended.send(()).unwrap();
            });
        }
    });
    assert_eq!(ends.try_iter().count(), 3);
    assert_eq!(scratch.folders(), 1, "only the last coordinates are kept");
}

#[test]
fn a_line_that_is_no_message_is_passed_over() {
    let scratch = Scratch::new("noise");
    let block = hosts(&scratch, "").compute(ask("w", "noise", json!({})), "water", water, silent).unwrap();
    assert_eq!(unpacked(&block).0["values"]["heard"], true);
}

#[test]
fn arrays_come_back_as_the_files_bytes_and_only_from_the_requests_own_folder() {
    let scratch = Scratch::new("arrays");
    let hosts = hosts(&scratch, "");
    let block = hosts.compute(ask("w", "array", json!({})), "water", water, silent).unwrap();
    assert_eq!(unpacked(&block).1["positions"], b"\x93NUMPY positions");
    let elsewhere = hosts.compute(ask("w", "array", json!({"file": "../../secret"})), "water", water, silent).unwrap_err();
    assert!(elsewhere.to_string().contains("no file of its own folder"), "{elsewhere}");
}

#[test]
fn a_cancelled_request_ends_and_the_next_is_answered_by_the_same_process() {
    let scratch = Scratch::new("cancel");
    let hosts = hosts(&scratch, "");
    std::thread::scope(|scope| {
        let (started, starts) = mpsc::channel();
        let slow = scope.spawn(|| hosts.compute(ask("slow", "slow", json!({})), "water", water, signal(started)));
        starts.recv().unwrap();
        let worker = lock(&lock(&hosts.hosts)[FEATURE].current).clone().unwrap();
        let began = Instant::now();
        hosts.cancel("slow");
        assert_eq!(slow.join().unwrap().unwrap_err(), Failure::Cancelled);
        assert!(began.elapsed() < GRACE);
        assert!(hosts.compute(ask("next", "echo", json!({})), "water", water, silent).is_ok());
        assert!(worker.takes_requests());
    });
}

#[test]
fn a_function_that_does_not_stop_is_given_up_with_its_process_once_nobody_else_waits_on_it() {
    let scratch = Scratch::new("stuck");
    let hosts = hosts(&scratch, "");
    std::thread::scope(|scope| {
        let (started, starts) = mpsc::channel();
        let also = started.clone();
        let stuck = scope.spawn(|| hosts.compute(ask("stuck", "stuck", json!({})), "water", water, signal(started)));
        let other = scope.spawn(|| hosts.compute(ask("other", "slow", json!({})), "water", water, signal(also)));
        starts.recv().unwrap();
        starts.recv().unwrap();
        let began = Instant::now();
        hosts.cancel("stuck");
        assert_eq!(stuck.join().unwrap().unwrap_err(), Failure::Cancelled);
        assert!(began.elapsed() < Duration::from_secs(1));
        assert!(hosts.compute(ask("next", "echo", json!({})), "water", water, silent).is_ok(), "a new process answers");
        assert!(!other.is_finished(), "another request on the old process goes on");
        hosts.cancel("other");
        assert_eq!(other.join().unwrap().unwrap_err(), Failure::Cancelled);
    });
}

#[test]
fn a_process_that_dies_fails_its_requests_by_name_and_the_next_starts_another() {
    let scratch = Scratch::new("dies");
    let hosts = hosts(&scratch, "");
    hosts.add("org.example.other", scripted(""));
    std::thread::scope(|scope| {
        let (started, starts) = mpsc::channel();
        let also = started.clone();
        let beside = scope.spawn(|| hosts.compute(ask("beside", "slow", json!({})), "water", water, signal(started)));
        let elsewhere = Ask { feature: "org.example.other".into(), ..ask("elsewhere", "slow", json!({})) };
        let elsewhere = scope.spawn(|| hosts.compute(elsewhere, "water", water, signal(also)));
        starts.recv().unwrap();
        starts.recv().unwrap();
        let died = hosts.compute(ask("dies", "die", json!({})), "water", water, silent).unwrap_err();
        assert_eq!(died, Failure::Failed("\"die\" stopped: last words".into()));
        assert_eq!(beside.join().unwrap().unwrap_err(), Failure::Failed("\"slow\" stopped: last words".into()));
        assert!(hosts.compute(ask("next", "echo", json!({})), "water", water, silent).is_ok());
        assert!(!elsewhere.is_finished(), "another feature's process goes on");
        hosts.cancel("elsewhere");
    });
}

#[test]
fn a_process_that_never_took_requests_says_why() {
    let scratch = Scratch::new("refuses");
    let why = |argument| hosts(&scratch, argument).compute(ask("w", "echo", json!({})), "water", water, silent).unwrap_err().to_string();
    assert_eq!(why("refuses"), "msd could not be imported");
    assert!(why("newer").contains("speaks protocol 2, and the app speaks 1"));
    let none = Hosts::new(&scratch.0).unwrap();
    none.add(FEATURE, Arc::new(|| Err("No Python with cavitas was found".into())));
    assert_eq!(none.compute(ask("w", "echo", json!({})), "water", water, silent).unwrap_err().to_string(), "No Python with cavitas was found");
    let unknown = Ask { feature: "org.example.none".into(), ..ask("w", "echo", json!({})) };
    assert!(none.compute(unknown, "water", water, silent).unwrap_err().to_string().contains("no Python for org.example.none"));
}

#[test]
fn a_cancel_that_overtakes_its_request_still_stops_it() {
    let scratch = Scratch::new("early");
    let hosts = hosts(&scratch, "");
    hosts.cancel("w");
    assert_eq!(hosts.compute(ask("w", "echo", json!({})), "water", water, silent).unwrap_err(), Failure::Cancelled);
    assert!(hosts.compute(ask("w", "echo", json!({})), "water", water, silent).is_ok());
}

#[test]
fn newer_coordinates_retire_a_viewers_older_requests_and_no_others() {
    let scratch = Scratch::new("stale");
    let hosts = hosts(&scratch, "");
    std::thread::scope(|scope| {
        let (started, starts) = mpsc::channel();
        let also = started.clone();
        let old = scope.spawn(|| hosts.compute(ask("old", "slow", json!({})), "water", water, signal(started)));
        let another = Ask { viewer: "another pane".into(), ..ask("another", "slow", json!({})) };
        let another = scope.spawn(|| hosts.compute(another, "water", water, signal(also)));
        starts.recv().unwrap();
        starts.recv().unwrap();
        let newer = Ask { snapshot: 2, ..ask("new", "echo", json!({})) };
        assert!(hosts.compute(newer, "moved", water, silent).is_ok());
        assert_eq!(old.join().unwrap().unwrap_err(), Failure::Cancelled);
        assert_eq!(hosts.compute(ask("late", "echo", json!({})), "water", water, silent).unwrap_err(), Failure::Stale);
        assert!(!another.is_finished());
        hosts.forget(|viewer| viewer == "another pane", |_| true);
        assert_eq!(another.join().unwrap().unwrap_err(), Failure::Cancelled);
    });
    assert_eq!(scratch.folders(), 0, "every request's folder is gone, and the kept coordinates were let go");
}

#[test]
fn the_same_coordinates_are_written_once_under_one_number() {
    let scratch = Scratch::new("kept");
    let hosts = hosts(&scratch, "");
    let numbered = |key: &str, writes: bool| {
        let write = |folder: &Path, stopped: &dyn Fn() -> bool| {
            assert!(writes, "written again");
            water(folder, stopped)
        };
        unpacked(&hosts.compute(ask("w", "echo", json!({})), key, write, silent).unwrap()).0["values"]["snapshot"].clone()
    };
    let first = numbered("water", true);
    assert_eq!(numbered("water", false), first);
    assert_ne!(numbered("ice", true), first);
}

#[test]
fn folders_a_crash_left_are_removed_and_those_in_use_are_not() {
    let scratch = Scratch::new("sweep");
    let left = scratch.0.join("cavitas-features-1-0");
    std::fs::create_dir_all(left.join("7")).unwrap();
    std::fs::write(left.join("in-use"), b"1").unwrap();
    let living = Folders::new(&scratch.0).unwrap();
    assert!(!left.exists());
    let request = living.folder().unwrap();
    let _another = Folders::new(&scratch.0).unwrap();
    assert!(request.path.exists());
    let path = request.path.clone();
    drop(request);
    assert!(!path.exists());
}

fn sample() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../sample_data/Al_0co2-1.cif")
}

/// A `.npy` file of `<f8`: its header and its numbers.
fn numbers(path: &Path) -> (String, Vec<f64>) {
    let bytes = std::fs::read(path).unwrap();
    assert_eq!(&bytes[..8], b"\x93NUMPY\x01\x00");
    let start = 10 + u16::from_le_bytes([bytes[8], bytes[9]]) as usize;
    assert_eq!(start % 64, 0);
    (String::from_utf8(bytes[10..start].to_vec()).unwrap(), bytes[start..].chunks_exact(8).map(|b| f64::from_le_bytes(b.try_into().unwrap())).collect())
}

#[test]
fn a_run_is_written_as_drawn_or_as_read_with_what_the_page_moved() {
    let scratch = Scratch::new("run");
    let session = Session::open(&sample(), &scratch.0.join("store")).unwrap();
    let write = |frames: &Frames| session.write_run(&scratch.0, frames, &|| false).unwrap();
    let moved = Moved { frame: 0, sites: vec![2], positions: vec![1.0, 2.0, 3.0] };
    let coordinates = write(&Frames { moved: vec![moved], ..Frames::default() });
    let (header, positions) = numbers(&scratch.0.join(POSITIONS));
    let sites = session.input.first.sites.len();
    assert!(header.contains(&format!("'shape': (1,{sites},3,)")), "{header}");
    assert_eq!(positions[6..9], [1.0, 2.0, 3.0]);
    let drawn = cavitas_scene::build(&session.input.first, "").unwrap().reference;
    assert_eq!((&positions[..6], &positions[9..]), (&drawn[..6], &drawn[9..]));
    assert_eq!(numbers(&scratch.0.join(CELLS)).1, session.input.first.cell.lattice.concat());
    assert_eq!(coordinates.symbols, session.input.first.sites.symbols);
    write(&Frames { as_read: true, ..Frames::default() });
    assert_eq!(numbers(&scratch.0.join(POSITIONS)).1, session.input.first.sites.cartesian);
    let beyond = session.write_run(&scratch.0, &Frames { last: 1, ..Frames::default() }, &|| false);
    assert!(beyond.unwrap_err().to_string().contains("frames 0 to 1 are not in this run (0 to 0)"));
    assert!(session.write_run(&scratch.0, &Frames::default(), &|| true).is_err());
}

/// `cargo test -p cavitas-desktop -- --ignored`, with `CAVITAS_PYTHON` naming a Python that has this cavitas.
#[test]
#[ignore = "needs CAVITAS_PYTHON"]
fn the_cavity_search_answers_and_stops_within_a_second_wherever_it_is_cancelled() {
    use crate::compute::{compute, hosts, Request, CAVITY};
    let scratch = Scratch::new("search");
    let hosts = hosts(&scratch.0).unwrap();
    let request = |work: &str, damping: usize| Request {
        work: work.into(),
        viewer: "pane".into(),
        snapshot: 1,
        feature: CAVITY.into(),
        command: "search".into(),
        parameters: json!({"accuracy": "low"}),
        // Another damping is another set of coordinates to the host, so no search is answered by one before it.
        frames: Frames { as_read: true, cell_damping: damping, ..Frames::default() },
    };
    let small = Session::open(&sample(), &scratch.0.join("store")).unwrap();
    let cavities = |block: Vec<u8>| unpacked(&block).0["values"]["fields"]["cavities"].as_array().unwrap().len();
    assert_eq!(cavities(compute(&hosts, &small, request("first", 1), silent).unwrap()), 8);
    let large = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../desktop/fixtures/alf-3x3x3.vasp");
    let large = Session::open(&large, &scratch.0.join("store")).unwrap();
    for (at, wait) in [200, 1500, 3000, 6000].into_iter().enumerate() {
        std::thread::scope(|scope| {
            let searching = scope.spawn(|| compute(&hosts, &large, request("large", at), silent));
            std::thread::sleep(Duration::from_millis(wait));
            let began = Instant::now();
            hosts.cancel("large");
            let ended = searching.join().unwrap();
            assert!(began.elapsed() < Duration::from_secs(1), "cancelled after {wait} ms, ended after {:?}", began.elapsed());
            assert!(ended.is_ok() || ended == Err("cancelled".into()), "{ended:?}");
        });
        lock(&hosts.works).early.clear();
        assert_eq!(cavities(compute(&hosts, &small, request("next", 10 + at), silent).unwrap()), 8);
    }
}
