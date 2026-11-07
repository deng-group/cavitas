//! Compiles Qhull (`qhull_r/`, the copy scipy 1.18.0 vendors) and the hull reader beside it (`csrc/hull.c`).

fn main() {
    println!("cargo:rerun-if-changed=qhull_r");
    println!("cargo:rerun-if-changed=csrc/hull.c");
    let sources = std::fs::read_dir("qhull_r")
        .expect("qhull_r holds Qhull's sources")
        .map(|entry| entry.expect("a readable entry").path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "c"));
    cc::Build::new()
        .files(sources)
        .file("csrc/hull.c")
        .include("qhull_r")
        .flag_if_supported("-Wno-unused-but-set-variable")
        .warnings(false)
        .compile("cavitas_qhull");
}
