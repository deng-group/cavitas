# The compiled layer: `rust/`

## Demand

- "I am thinking having a new folder to rebuild cavitas from rust" *(user, 2026-10-21)*; "start rust now" *(user,
  2026-10-21)*.
- "my supervisor wants at least 1e7 atoms display" *(user, 2026-10-21)*. A 10⁷-site run must open, play and be checked
  from a notebook on a laptop, with the cluster preparing the data and the laptop's own GPU drawing.
- "we have to beat megane as well" *(user, 2026-10-21)*. megane is MIT and its readers may be copied with its notice
  kept.
- The layered plan *(user, 2026-10-21)*: Rust takes storage, readers and geometry kernels. The UI, the shaders, the
  notebook plumbing and the agent channel's orchestration stay in TypeScript and Python.

## Behaviour

- `rust/` is one Cargo workspace. Each crate has one job, and its owner is named here:

  | crate | job | exchanges |
  | --- | --- | --- |
  | `cavitas-core` | the columns (`columns.md`) and identity types | values only: no paths, no Python |
  | `cavitas-io` | indexed trajectory and structure readers | files → `Sites`, `Cell`, a `FrameSource` |
  | `cavitas-geometry` | neighbours, bonds and orders, clearance and pose kernels, named checks | columns → columns |
  | `cavitas-store` | native desktop's kernel-compatible resources and atomic store; Python keeps its existing encoder (`store.md`) | indexed frames → resource bytes |
  | `cavitas-scene` | v10 scene construction and packing, and an input opened as a scene (`Opened`), for the app and the browser | structure columns → document and pages |
  | `cavitas-desktop` | sessions, protocol, export and optional Tauri window (`../desktop/app.md`) | files → viewer Source; commands over IPC |
  | `cavitas-wasm` | the readers and the scene builder in a web page (`../library/io.md`) | a file's bytes → document, pages and stream pieces |
  | `cavitas-py` | the Python extension `cavitas_native` | thin: bulk arrays in and out, no per-atom calls |

- Each crate's Python face is its own `python` module behind the `python` feature: `register(module)` adds
  functions to `cavitas_native.<crate>`. `cavitas-py` only gathers them, so two crates never edit one file.
- The Python package `cavitas` uses `cavitas_native` when it is installed (`pip install 'cavitas[native]'`, built by
  maturin from `rust/cavitas-py`). Without it, the Python path runs as today. A feature that exists only natively
  refuses by name and gives the install command.
- The Python implementation stays as the oracle. A native function replaces a Python one only after it gives
  identical answers on the reference corpus: bit-identical for codec bytes, and identical for science results, with
  any tolerance written in that function's spec.
- `cavitas-core`, `-io`, `-geometry`, `-store` and `-scene` also build for `wasm32-unknown-unknown`, on one thread and
  with no C in them: work is shared through each crate's `parallel` module, a resource's bytes are handed over as they
  are instead of gzipped (`wire::sent`), and Qhull is left out, so polyhedra stay unbuilt there.
- Rust files are at most 500 lines, as everywhere in this repository.

## Never

- Rewriting the UI, the shaders or the notebook plumbing in Rust.
- Per-atom calls across the Python boundary.
- Machine paths or one project's vocabulary in a crate.
- A second implementation of a feature that the first still serves, kept on after the switch,
  except the user's explicitly requested Python-free desktop codecs and scene builder
  (2026-10-23), admitted with kernel oracles under `../desktop/`.

## Status

- 2026-10-21: the skeleton exists, with `cavitas-core` holding the column and identity types. The other crates are
  empty.
- 2026-10-22: `cavitas-geometry` builds a large scene's bonds, near misses, components, drawn rows, bond strains and
  coordination polyhedra (`spec/rendering/scene-document.md`). Its polyhedra run Qhull: the copy scipy 1.18.0
  vendors, compiled in by `build.rs` from `cavitas-geometry/qhull_r/` and read by `csrc/hull.c` as scipy's
  `ConvexHull` reads it, so a hull is scipy's facet for facet. Qhull's files are its own and keep their length; the
  500-line rule is for this repository's code (`THIRD-PARTY.md`).

- 2026-10-23: desktop readers, scene construction, store and protocol are implemented
  and tested without a window. Tauri's window is optional so those tests need no
  GTK or Python runtime.

## Where it lives

`rust/Cargo.toml`; `rust/cavitas-*/`; `cavitas/native.py`, the one place Python imports `cavitas_native`.

## Checks

- `cargo test` in `rust/`.
- `pytest tests/test_native_*.py`: native against the Python oracle on the reference corpus.
- `maturin build` gives an abi3 wheel that imports.

## Wheels: the fast path on every platform (2026-11-04)

- *(user, 2026-11-04: "python should have relevant rust design for mac, linux or windows for max speed. for million
  atom opening, speed is also important, consider multiple worker with rust to speed up")*
- `cavitas-native` is built with maturin as one abi3-py311 wheel per platform, as polars, tokenizers and
  cryptography ship theirs (`.github/workflows/native-wheels.yml`). The platforms are:
  - Linux x86_64 and aarch64, as manylinux_2_28 and musllinux_1_2;
  - macOS arm64 and x86_64, as two wheels rather than universal2;
  - Windows x64.
- The release profile is fat LTO with one codegen unit, stripped. Panics unwind, so a fault is a Python exception.
  Baseline CPU features only: never `target-cpu=native`. Every long native call releases the GIL (`py.detach`),
  and rayon's workers honour `RAYON_NUM_THREADS`.
- Until it is published, `cavitas-native` stays the `native` extra, and the Python path stays the oracle.
  - A scene of 10,000 sites or more built without it warns once with the install command
    (`cavitas/native.py`, `without_native`).
  - An installed extension too old to hold the cavity kernels warns once with the command that builds it again: its
    searches fall back to Python and are several times slower, with nothing else to show for it
    (`cavitas/cavity/engine/native.py`, `_say_outdated`). *(from design, 2026-12-23)*
  - Once wheels exist for these platforms, `cavitas` depends on it exactly pinned, with a platform marker, as
    pydantic does on pydantic-core and polars on its runtime. The Python path remains the fallback elsewhere.
- Python takes the arrays route wherever it can (`cavitas/studio/trajectory.py` `_plain_atoms`,
  `cavitas/files.py` `_read_structure`): a plain `ase.Atoms`, or a file the native readers take, becomes an
  array-held structure with no pymatgen site per atom.
- The desktop's own open runs on several workers. XYZ rows are parsed in parallel chunks, every page is gzipped on
  its own worker, and the RunId is hashed beside the build.
