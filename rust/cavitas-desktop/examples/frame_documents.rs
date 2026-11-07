//! Every frame's scene document of a run, as the app's session builds them, one JSON file a frame:
//! `cargo run -p cavitas-desktop --example frame_documents -- RUN OUT_DIR [DAMPING]`. For checking, across a whole run at once,
//! what the page draws at each frame (`web/scripts/run-frames.ts`).
use cavitas_desktop::session::Session;
use std::path::PathBuf;

fn main() {
    let mut args = std::env::args().skip(1);
    let run = PathBuf::from(args.next().expect("a run to read"));
    let out = PathBuf::from(args.next().expect("a folder to write the documents in"));
    // The cell's damping the app asks for, in frames (`smooth_frames.rs`); 1, or left out, is each frame as read.
    let damping: usize = args.next().map(|w| w.parse().expect("a damping in frames")).unwrap_or(1);
    std::fs::create_dir_all(&out).expect("the output folder");
    let cache = std::env::temp_dir().join("cavitas-frame-documents");
    let session = Session::open(&run, &cache).expect("the run opens");
    let frames = cavitas_core::FrameSource::frames(session.input.as_ref());
    let began = std::time::Instant::now();
    for frame in 0..frames {
        let document = session.frame_document(frame, damping).expect("the frame's scene");
        std::fs::write(out.join(format!("{frame:04}.json")), serde_json::to_vec(&document).unwrap()).unwrap();
    }
    let each = began.elapsed().as_secs_f64() * 1e3 / frames.max(1) as f64;
    println!("{frames} frames written to {} ({each:.1} ms a frame, documents written included)", out.display());
}
