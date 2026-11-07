use super::*;

fn private_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("cv-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[test]
fn a_client_finds_the_app_asks_it_and_follows_its_events() {
    let dir = private_dir("agent");
    let handler: Handler = Arc::new(|request: Request| {
        json!({"ok": true, "route": request.route, "method": request.body["method"], "secret": request.body.get("secret").is_some()})
    });
    let server = Server::start_in(&dir, "test app", handler).expect("the app listens");
    let found = discover_in(&dir);
    assert_eq!(found.len(), 1, "one app on this machine");
    assert_eq!(found[0].title, "test app");

    let mut client = Client::connect(&found[0]).unwrap();
    let answer = client.request(json!({"route": "app", "method": "app.state"})).unwrap();
    assert_eq!(answer["route"], "app");
    assert_eq!(answer["method"], "app.state");

    let mut stranger = Client::connect(&Descriptor { secret: "wrong".into(), ..found[0].clone() }).unwrap();
    let refused = stranger.request(json!({"route": "views"})).unwrap();
    assert_eq!(refused["ok"], false, "a wrong secret is refused");

    let follower = Client::connect(&found[0]).unwrap();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = follower.follow(Some("p1"), |event| tx.send(event).is_ok());
    });
    std::thread::sleep(std::time::Duration::from_millis(100));
    server.emit(&json!({"event": "frame.changed", "view": "p2"}));
    server.emit(&json!({"event": "selection.changed", "view": "p1"}));
    let heard = rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
    assert_eq!(heard["view"], "p1", "a follower of one view hears only that view");

    let descriptor = found[0].path.clone();
    drop(server);
    assert!(!descriptor.exists(), "the descriptor goes with the app");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_round_trip_is_fast() {
    let dir = private_dir("fast");
    let server = Server::start_in(&dir, "fast", Arc::new(|_| json!({"ok": true}))).unwrap();
    let mut client = Client::connect(&discover_in(&dir)[0]).unwrap();
    let start = std::time::Instant::now();
    for _ in 0..200 {
        client.request(json!({"route": "views"})).unwrap();
    }
    let each = start.elapsed() / 200;
    assert!(each < std::time::Duration::from_millis(5), "a round trip took {each:?}");
    drop(server);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_manual_names_every_message() {
    for method in METHODS {
        assert!(MANUAL.contains(&format!("`{method}")), "the manual leaves out {method}");
    }
}

/// A pid no process has: a child that has already ended.
#[cfg(unix)]
fn a_gone_pid() -> u32 {
    let mut child = std::process::Command::new("true").spawn().expect("true runs");
    let pid = child.id();
    child.wait().unwrap();
    pid
}

#[cfg(unix)]
#[test]
fn an_app_starting_removes_what_apps_that_are_gone_left_behind() {
    let dir = private_dir("sweep");
    std::fs::create_dir_all(&dir).unwrap();
    let (gone, orphan) = (a_gone_pid(), a_gone_pid());
    // A socket file whose listener is gone, as a killed app leaves it: bound, then dropped without unlinking.
    let left = dir.join(format!("app-{gone}.sock"));
    drop(std::os::unix::net::UnixListener::bind(&left).unwrap());
    let stray = dir.join(format!("app-{orphan}.sock"));
    drop(std::os::unix::net::UnixListener::bind(&stray).unwrap());
    let descriptor = dir.join(format!("{}-app-{gone}.json", host_name()));
    std::fs::write(&descriptor, json!({"kind": "app", "host": host_name(), "pid": gone, "socket": left, "secret": "s"}).to_string()).unwrap();
    // A running app's descriptor stays, and so does one written on another machine sharing the folder.
    let living = dir.join(format!("{}-app-1.json", host_name()));
    std::fs::write(&living, json!({"kind": "app", "host": host_name(), "pid": std::os::unix::process::parent_id(), "socket": dir.join("app-1.sock"), "secret": "s"}).to_string()).unwrap();
    let elsewhere = dir.join(format!("another-host-app-{gone}.json"));
    std::fs::write(&elsewhere, json!({"kind": "app", "host": "another-host", "pid": gone, "socket": "/elsewhere.sock", "secret": "s"}).to_string()).unwrap();

    let server = Server::start_in(&dir, "sweeper", Arc::new(|_| json!({"ok": true}))).unwrap();
    assert!(!left.exists() && !descriptor.exists(), "a gone app's socket and descriptor are removed");
    assert!(!stray.exists(), "a socket no descriptor names, whose pid is gone, is removed");
    assert!(living.exists() && elsewhere.exists(), "a running app's descriptor, and another machine's, stay");
    assert!(Path::new(server.socket()).exists(), "the new app's own socket is there");
    drop(server);
    let _ = std::fs::remove_dir_all(&dir);
}

/// The child of `a_signal_takes_the_socket_and_descriptor_with_it`: an app that listens until it is ended.
#[cfg(unix)]
#[test]
fn signal_child() {
    let Some(dir) = std::env::var_os("CAVITAS_SIGNAL_CHILD") else { return };
    let _server = Server::start_in(Path::new(&dir), "child", Arc::new(|_| json!({"ok": true}))).unwrap();
    loop {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

#[cfg(unix)]
#[test]
fn a_signal_takes_the_socket_and_descriptor_with_it() {
    for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        let dir = private_dir(&format!("signal{signal}"));
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "tests::signal_child", "--test-threads=1", "--nocapture"])
            .env("CAVITAS_SIGNAL_CHILD", &dir)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let listed = || std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect::<Vec<_>>();
        let started = std::time::Instant::now();
        while !(listed().iter().any(|n| n.ends_with(".sock")) && listed().iter().any(|n| n.ends_with(".json"))) {
            assert!(started.elapsed() < std::time::Duration::from_secs(20), "the child app never listened");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        // SAFETY: the child is ours and still running.
        unsafe { libc::kill(child.id() as libc::pid_t, signal) };
        let status = child.wait().unwrap();
        assert!(!status.success(), "the signal still ends the app");
        assert_eq!(listed(), Vec::<String>::new(), "signal {signal} left these behind");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[test]
fn the_command_names_each_verb_once() {
    let mut all: Vec<&str> = [cli::VIEW_VERBS, cli::APP_VERBS, cli::RESERVED, cli::ALIASES, cli::PYTHON_ONLY].concat();
    let count = all.len();
    all.sort_unstable();
    all.dedup();
    assert_eq!(all.len(), count, "a verb is named twice");
}
