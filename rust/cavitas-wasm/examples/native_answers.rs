//! What a native build answers for a file, written out to be held against the browser's answers
//! (`web/scripts/io-native.check.mjs`): `native_answers OUT FILE [TOPOLOGY]` writes the summary, every resource and, for
//! a run whose cell changes, every frame's scene as read and damped.
use std::path::Path;

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let out = Path::new(&arguments[0]);
    let bytes = |path: &String| std::fs::read(path).expect("a readable file");
    let topology = arguments.get(2).map(|path| (bytes(path), path.as_str()));
    let opened = cavitas_wasm::read(bytes(&arguments[1]), &arguments[1], topology).unwrap_or_else(|refusal| {
        eprint!("{refusal}");
        std::process::exit(1)
    });
    let write = |path: String, bytes: Vec<u8>| {
        let target = out.join(path);
        std::fs::create_dir_all(target.parent().expect("a folder")).expect("the folder");
        std::fs::write(target, bytes).expect("a file");
    };
    write("summary.json".into(), cavitas_wasm::summary(&opened).expect("a summary"));
    let frames = cavitas_core::FrameSource::frames(opened.input.as_ref());
    let mut paths: Vec<String> = opened.pages.resources.keys().cloned().collect();
    if let Some(stream) = &opened.stream {
        for group in 0..stream.layout.groups.len() {
            paths.extend((0..frames.div_ceil(stream.layout.chunk)).map(|chunk| format!("chunk/{chunk}/{group}")));
            paths.extend((0..frames).map(|frame| format!("frame/{frame}/{group}")));
        }
        paths.extend((0..frames).map(|frame| format!("whole/{frame}/0")));
        paths.extend((0..frames.div_ceil(64)).flat_map(|block| ["gaps", "boxes"].map(|kind| format!("{kind}/{block}/0"))));
        paths.extend((0..frames.div_ceil(64)).map(|block| format!("shifts/0/{block}")));
    }
    for path in paths {
        write(format!("resources/{path}"), opened.resource(&path).expect("a resource"));
    }
    if opened.variable_cell {
        for frame in 0..frames {
            for damping in [1, 40] {
                let document = opened.frame_document(frame, damping).expect("a frame's scene");
                write(format!("frames/{frame}/{damping}.json"), serde_json::to_vec(&document).expect("a document"));
            }
        }
    }
}
