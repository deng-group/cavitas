//! `cavitas`: the app's own client, answering the verbs the Python package's `cavitas` answers
//! (spec/desktop/cloud-link.md, "One command: `cavitas`"; skill/SKILL.md).
fn main() -> std::process::ExitCode {
    cavitas_agent::cli::main(std::env::args().skip(1).collect())
}
