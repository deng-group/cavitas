//! A problem reported on GitHub (`spec/desktop/app.md`, "Report an issue"). The page shows the person every word first; what they submit is sent by GitHub's own command line, signed in as them, or opened in their browser.
use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

const REPOSITORY: &str = "github.com/deng-group/cavitas";
#[cfg(feature = "window")]
const GITHUB_CLI: &str = if cfg!(windows) { "gh.exe" } else { "gh" };

/// An app opened from the Dock is given a short PATH, so the usual folders are looked in after it.
#[cfg(feature = "window")]
fn github_cli() -> Option<std::path::PathBuf> {
    let mut folders: Vec<_> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(home) = std::env::var_os("HOME") {
        folders.push(Path::new(&home).join(".local/bin"));
    }
    for usual in ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "C:\\Program Files\\GitHub CLI"] {
        folders.push(usual.into());
    }
    folders.into_iter().map(|folder| folder.join(GITHUB_CLI)).find(|path| path.is_file())
}

fn quiet(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    command.current_dir(std::env::temp_dir());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // CREATE_NO_WINDOW
    command
}

fn answer(command: &mut Command, input: &str) -> Result<String, String> {
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    // A program that ends without reading its input says why itself.
    let _ = child.stdin.take().ok_or("no input")?.write_all(input.as_bytes());
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    let said = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim().to_owned();
    if output.status.success() { Ok(said(&output.stdout)) } else { Err(said(&output.stderr)) }
}

fn github(cli: &Path, arguments: &[&str], input: &str) -> Result<String, String> {
    answer(quiet(cli).args(arguments).env("GH_PROMPT_DISABLED", "1").env("GH_NO_UPDATE_NOTIFIER", "1"), input)
}

/// The GitHub account this computer's command line is signed in to.
pub fn login(cli: &Path) -> Option<String> {
    github(cli, &["api", "--hostname", "github.com", "user", "--jq", ".login"], "").ok().filter(|name| !name.is_empty())
}

/// Make the issue, and answer its address.
pub fn submit(cli: &Path, title: &str, text: &str) -> Result<String, String> {
    let said = github(cli, &["issue", "create", "--repo", REPOSITORY, "--title", title, "--body-file", "-"], text)?;
    said.lines().rev().find(|line| line.starts_with("https://")).map(str::to_owned).ok_or(said)
}

#[cfg(feature = "window")]
fn system() -> String {
    let asked = if cfg!(target_os = "macos") {
        answer(quiet("sw_vers").arg("-productVersion"), "").map(|version| format!("macOS {version}"))
    } else if cfg!(windows) {
        answer(quiet("cmd").args(["/C", "ver"]), "")
    } else {
        Err(String::new())
    };
    asked.unwrap_or_else(|_| std::env::consts::OS.to_owned())
}

/// Whether `url` is an issue of the project, or its page for a new one: the only addresses the page may open.
#[cfg(any(feature = "window", test))]
fn is_issue(url: &str) -> bool {
    url.starts_with(&format!("https://{REPOSITORY}/issues/"))
}

#[cfg(feature = "window")]
mod commands {
    use super::*;
    use serde_json::{json, Value};

    /// What a report says of this computer, and what must be taken out of it: the home folder and the user's name.
    #[tauri::command(async)]
    pub fn issue_setting(app: tauri::AppHandle) -> Value {
        let named = |unix: &str, windows: &str| std::env::var(if cfg!(windows) { windows } else { unix }).unwrap_or_default();
        json!({
            "version": app.package_info().version.to_string(),
            "system": system(),
            "home": named("HOME", "USERPROFILE"),
            "user": named("USER", "USERNAME"),
        })
    }

    #[tauri::command(async)]
    pub fn issue_login() -> Option<String> {
        login(&github_cli()?)
    }

    #[tauri::command(async)]
    pub fn issue_submit(title: String, text: String) -> Result<String, String> {
        submit(&github_cli().ok_or("GitHub's command line, gh, is not on this computer")?, &title, &text)
    }

    #[tauri::command(async)]
    pub fn issue_page(url: String) -> Result<(), String> {
        if !is_issue(&url) {
            return Err(format!("{url} is not an issue of cavitas"));
        }
        let mut command = quiet(if cfg!(target_os = "macos") { "open" } else if cfg!(windows) { "rundll32" } else { "xdg-open" });
        if cfg!(windows) {
            command.arg("url.dll,FileProtocolHandler");
        }
        answer(command.arg(url), "").map(|_| ())
    }
}
#[cfg(feature = "window")]
pub use commands::*;

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::os::unix::fs::PermissionsExt;

    /// A stand-in for `gh` that keeps what it was given and sends nothing.
    fn stand_in(script: &str) -> (PathBuf, PathBuf) {
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let number = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let folder = std::env::temp_dir().join(format!("cavitas-issue-{}-{number}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let cli = folder.join("gh");
        std::fs::write(&cli, format!("#!/bin/sh\ncd '{}'\n{script}\n", folder.display())).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        (cli, folder)
    }

    #[test]
    fn the_words_shown_are_the_words_sent() {
        let (cli, folder) = stand_in("printf '%s\\n' \"$@\" > given; cat > text; echo 'Creating issue'; echo https://github.com/deng-group/cavitas/issues/7");
        let text = "\"quotes\", `ticks`, $HOME\nand a second line";
        assert_eq!(submit(&cli, "--web; a title", text).unwrap(), "https://github.com/deng-group/cavitas/issues/7");
        assert_eq!(std::fs::read_to_string(folder.join("text")).unwrap(), text);
        let given = std::fs::read_to_string(folder.join("given")).unwrap();
        assert_eq!(given, "issue\ncreate\n--repo\ngithub.com/deng-group/cavitas\n--title\n--web; a title\n--body-file\n-\n");
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_refusal_and_a_missing_sign_in_are_said() {
        let (cli, folder) = stand_in("echo 'not signed in' >&2; exit 4");
        assert_eq!(login(&cli), None);
        assert_eq!(submit(&cli, "title", "text").unwrap_err(), "not signed in");
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_the_projects_issues_open() {
        assert!(is_issue("https://github.com/deng-group/cavitas/issues/new?title=a"));
        for other in ["https://github.com/other/cavitas/issues/1", "file:///etc/hosts", "https://github.com.example/deng-group/cavitas/issues/1"] {
            assert!(!is_issue(other));
        }
    }
}
