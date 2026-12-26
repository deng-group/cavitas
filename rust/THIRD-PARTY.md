# Third-party code in `rust/`

Code copied into a crate keeps its licence notice and names the revision it came from. Each crate
keeps its own section, so two crates never edit one table.

## cavitas-io

Copied or adapted, with the notice kept in `cavitas-io/LICENSE-megane`:

| Source | Revision | Licence | Used in | What |
| --- | --- | --- | --- | --- |
| megane, `crates/megane-core/src/xyz.rs` (https://github.com/megane-labs/megane) | `1f83ecd0516d6682d38ec667ef270cd504c10377` | MIT, (c) 2025 hodakamori | `src/extxyz_comment.rs` | `Lattice=` and `Properties=` parsing, widened to f64 and to every `name:kind:width` triple |
| megane, `crates/megane-core/src/lammpstrj.rs` | same | MIT | `src/lammps_dump.rs` | ATOMS column layout, box bounds, image-flag shift; widened to f64, triclinic origin per LAMMPS |
| megane, `crates/megane-core/src/lammps_data.rs` | same | MIT | `src/lammps_data.rs` | atom styles, `Atoms # style` hint, Masses to elements |
| megane, `crates/megane-core/src/atomic.rs` | same | MIT | `src/elements.rs` | element symbols and the mass table, as f64 |

Dependencies, not copied:

| Crate | Version | Licence | Used for |
| --- | --- | --- | --- |
| molly | 0.7 | MIT | XTC decompression |
| fast-float2 | 0.2 | MIT OR Apache-2.0 | correctly rounded number parsing |
| memchr | 2.7 | Unlicense OR MIT | line search |
| memmap2 | 0.9 | MIT OR Apache-2.0 | memory-mapped files (native builds) |
| rayon | 1.10 | MIT OR Apache-2.0 | parallel scans and parses (native builds) |
| sha2 | 0.10 | MIT OR Apache-2.0 | run identity |

## cavitas-geometry and cavitas/checks

Copied or ported, with the notice kept in the file named:

| Source | Revision | Licence | Used in | What |
| --- | --- | --- | --- | --- |
| pymatgen-core, `src/pymatgen/optimization/neighbors.pyx` (https://github.com/materialsproject/pymatgen-core) | `v2026.8.13` | MIT, (c) 2011-2012 MIT & The Regents of the University of California, through Lawrence Berkeley National Laboratory | `cavitas-geometry/src/lattice.rs` (notice in its header) | the arithmetic of `find_points_in_spheres`: cofactor inverse, fractional fold, in-cell position, image translation and squared distance, each summed in the same order |
| MOFChecker, `src/mofchecker/checks/` and `src/mofchecker/definitions.py` (https://github.com/lamalab-org/mofchecker) | `077aa888f78eec374426baefac88378c23503082` | MIT, (c) 2021 Kevin Jablonka | `cavitas/checks/mofchecker_data.py` (notice), `cavitas/checks/structure.py`, `cavitas/checks/policy.py` | `COVALENT_RADII`, `METALS`, `NO_TERMINAL_OXO`; the atomic-overlap, over- and undercoordinated carbon, nitrogen and hydrogen, undercoordinated alkali, alkaline-earth and rare-earth, and false-oxo rules |

Copied unmodified, a whole library, with its notice in `cavitas-geometry/qhull_r/COPYING.txt`:

| Source | Revision | Licence | Used in | What |
| --- | --- | --- | --- | --- |
| Qhull, `libqhull_r` (http://www.qhull.org), as scipy 1.18.0 vendors it in `subprojects/qhull_r/libqhull_r` | Qhull 2020.2 (8.0.2), with scipy's `poly2rc.patch` (a trace message's arguments only) | Qhull licence, (c) 1993-2020 C.B. Barber and The Geometry Center | `cavitas-geometry/qhull_r/`, called by `csrc/hull.c` | the convex hull of a polyhedron's corners. It is scipy's own copy so that a hull is the one `scipy.spatial.ConvexHull` returns, facet for facet; `csrc/hull.c` runs it with scipy's options (`qhull i Qt`) and reads the facets as scipy's `_qhull.pyx` reads them. These files are Qhull's and keep its length; the 500-line rule is for this repository's own code |

Dependencies, not copied:

| Crate | Version | Licence | Used for |
| --- | --- | --- | --- |
| rayon | 1.12 | MIT OR Apache-2.0 | the parallel cell list and bond search |
| cc (build only) | 1.2 | MIT OR Apache-2.0 | compiling Qhull and `csrc/hull.c` |

## Notebook transport, outside `rust/` (`cavitas/studio/comm_pieces.py`, `cavitas/studio/transport.py`, `web/src/lib/comm-fetch.ts`)

| Source | Revision | Licence | What was taken |
| --- | --- | --- | --- |
| nglview, `nglview/widget_base.py` and `js/src/widget_ngl.ts` (https://github.com/nglviewer/nglview) | `6abd900ec447b6deddad92f97f814b615440a74f` | MIT, Copyright (c) 2015 Alexander S. Rose | The `binary_single` message shape: one content dict naming each binary buffer by position, the buffers sent beside it with `widget.send(content, buffers=...)`, and read on the page from the custom message's buffer list |

nglview's licence notice, as the MIT licence requires:

```
The MIT License

Copyright (c) 2015 Alexander S. Rose

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Desktop readers

`cavitas-io/src/desktop/{cif,cif_lex,cif_tokens,cell,vasp,pdb,atomic}.rs`
copy parser routines from megane's same-named `crates/megane-core/src/` files
at **864a9b1e2a89b89063bcc5a7ad7cff733e0f719a**, MIT, Copyright (c) 2025
hodakamori. `symmetry.rs` ports the signed-term symmetry-operation evaluation
from `src/pipeline/executors/symmetry.ts` at that revision. Full notice:
`cavitas-io/LICENSE-megane`; each copied file retains attribution.
Numbers are widened to f64; connectivity is delegated to cavitas-geometry,
lexical code is split without algorithm changes, and desktop adapters index
frames instead of collecting a run. Cell orientation follows the Python oracle.

Desktop dependencies, not copied: Tauri 2.12.5 and dialog plugin (MIT OR
Apache-2.0), serde/serde_json,
base64, sha2, flate2 and libz-sys (their Cargo.lock versions; MIT/Apache-2.0
or zlib licences as declared by each crate). No xdrfile dependency is used.

`cavitas-io/src/desktop/space-groups.json` freezes pymatgen's symmetry
operations (pymatgen-core 2026.8.13, MIT, Copyright (c) 2011-2012 MIT & The
Regents of the University of California, through Lawrence Berkeley National
Laboratory). `desktop/scripts/oracles.py` records the producing package version.
The same project's CIF cell-orientation arithmetic is attributed in cell.rs.

The full pymatgen MIT notice is in `LICENSE-pymatgen` and bundled with the app.

## cavitas-features

Dependencies, not copied:

| Crate | Version | Licence | Used for |
| --- | --- | --- | --- |
| flate2 | 1 | MIT OR Apache-2.0 | unpacking a feature's zip |
| regex | 1 | MIT OR Apache-2.0 | reading a manifest and a script |
| getrandom | 0.3 | MIT OR Apache-2.0 | names of folders being filled |
