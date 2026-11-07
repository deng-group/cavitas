//! Stage timings, printed to standard error when `CAVITAS_STAGES` is set: what a slow open is spent on, measured
//! where it happens rather than guessed from a profile.
use std::time::Instant;

pub struct Stages {
    label: &'static str,
    last: Option<Instant>,
}

impl Stages {
    pub fn start(label: &'static str) -> Stages {
        Stages { label, last: std::env::var_os("CAVITAS_STAGES").map(|_| Instant::now()) }
    }

    /// The time since the last mark, under `name`; nothing unless `CAVITAS_STAGES` is set.
    pub fn mark(&mut self, name: &str) {
        if let Some(last) = self.last {
            eprintln!("cavitas stage {}: {name} {:.1} ms", self.label, last.elapsed().as_secs_f64() * 1e3);
            self.last = Some(Instant::now());
        }
    }
}
