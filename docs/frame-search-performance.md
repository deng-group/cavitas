# Exact multi-frame cavity search on Apple M1

Measured on 2026-11-07: Apple M1, eight cores, 16 GB, Python 3.12. The reference is
`4525f1b2`; the first implementation is `78374e4a`. This report describes the follow-up
changes and the complete implementation. Raw timings, samples and counts are in
[`benchmarks/results/frame-search-m1.json`](../benchmarks/results/frame-search-m1.json).
No GPU was used in the search timings below. The extension was built with GPU support
so the separate Metal comparison could run.

## Implementation and data flow

`rust/cavitas-geometry/src/cavity_clearance.rs` indexes each frame's exact periodic
copies in 3 Å cells. Queries retain the six/24-neighbour rule and f64 arithmetic.
Walkers and contiguous line samples reuse 64 candidate atoms only while a
triangle-inequality certificate proves that excluded atoms cannot enter the requested
neighbours. Sparse copied boxes retain the scipy path.

`python_cavity_frames.rs` exposes `CavityKernels.frames()` and its shared `CavityFrames`
collection: `add`, `remove`, `query`, `clearance`, `ascend`, `partition6`, and now
`clearance_runs` and `ascend_seeded`. Calls accept frame IDs and points, release the
GIL, and execute on the collection's bounded Rayon pool. Every frame keeps its own
atoms and radii; Python supplies copies made with that frame's own cell.

The entire per-walker ascent loop runs in Rust with the original steps, acceptance
comparison, adaptation and stopping rules. Rejected steps reuse the unchanged
surface cache and unit vectors. The initial scipy-selected neighbours can now be
supplied once through `ascend_seeded`; this does **not** move seeds or reuse a
previous frame's result. Ambiguous walkers restart through the original cached
ascent. Highly symmetric seed sets use scipy directly for those retries, avoiding
repeated native queries followed by scipy refinement.

`cavitas/cavity/engine/geometry.py` connects single-frame clearance, queries and
ascent to this API. `map.py` uses it for grid and overlap clearance. The follow-up
line API reuses certified candidates along the **unchanged** 0.02 Å samples, then
uses segmented reductions instead of a global sort and Python overwrite loop.
It preserves the last equal minimum selected by the original stable sort.

`native.FrameThreads` pipelines several Python Maps through the same collection and
Rayon pool. `engine/batch.py` uses this executor. `studio/frame_cohorts.py` supplies
the resident app with two processes, each with four native threads and two Python
pipelines. Explicit chunks contain up to eight frames, with per-frame futures and
cancellation. `cavity_track.frame_searchers`/`search_frames` and `app_search.Run.start`
use this path; `_spheres`, `frame_task`, `frame_spheres`, and `track_document` consume
the same results as before. A single process is also supported and measured below.

An absent extension, an older extension, or `CAVITAS_CAVITY_BACKEND=python` retains
the oracle. Optional methods are detected individually. For honest benchmarks,
`CAVITAS_CAVITY_BACKEND=legacy` disables the frame API and frame cohorts while
retaining the older native gradients and triangles. `frame_app` translates its
legacy switch into this inherited environment setting and reports each worker's
actual backend and thread count.

## Timings

The paired benchmark alternates old/new order by frame, in one process with one
thread, on all 61 changing-cell frames of `md_N10.traj`. Both use probe 0.25 Å and
grid spacing 0.5 Å. Input reading is outside these timings. Stages are exclusive;
the JSON's additional `nearest query total` diagnostic is nested and must not be
added to the table. On the new path it measures only remaining scipy calls.

| Stage, seconds for all 61 frames | Original path | Final path |
|---|---:|---:|
| Delaunay | 2.127 | 2.124 |
| Tangent spheres | 4.066 | 3.476 |
| Triangles | 0.227 | 0.226 |
| Windows | 1.630 | 1.632 |
| Ascent | 37.479 | 12.433 |
| Widest points | 2.531 | 1.985 |
| Overlap lines | 7.257 | 1.421 |
| Grid clearance | 4.330 | 2.021 |
| Grid owners | 1.498 | 1.494 |
| View/cavities | 0.636 | 0.629 |
| Other Map/grid work | 1.725 | 1.403 |
| **Total wall** | **63.511** | **28.849** |

The complete serial search is 2.20× faster. Overlap work is 5.11× faster. The more
conservative tie handling costs some ascent retries; exact ordering takes precedence
over the earlier, less conservative path's timing.

| End-to-end operation | Original path | Final path | CPU allocation |
|---|---:|---:|---|
| 61 Maps/cavities, one process | 63.511 s | 28.849 s | 1 thread |
| 61 Maps/cavities, one process, pipelined | — | 8.940 s | 8 native threads, 4 Python pipelines |
| App follow, repetition 1 | 13.367 s | 9.251 s | old 8×1; new 2×4 |
| App follow, repetition 2 | 13.359 s | 9.238 s | old 8×1; new 2×4 |
| App track linking, repetition 1 | 0.606 s | 0.595 s | parent, 1 thread |
| Find, md_N10 frame 0, median of 9 pairs | 0.479 s | 0.304 s | 8 threads |
| Find, Al_0co2-1.cif, median of 9 pairs | 0.286 s | 0.258 s | 8 threads |

App follow starts when Find answers and ends with the complete track. Its worker
pool is warmed before timing, as in a resident session. The first pair spends
12.760/8.656 s in run construction and frame searches, then 0.606/0.595 s linking.
All eight legacy workers reported `frame_api=false, native_threads=1`; both current
workers reported `frame_api=true, native_threads=4`. The single-process pipelined
measurement includes the benchmark's main-thread profiler, but no per-stage hooks.

The user's independent measurement in the actual `4525f1b2` checkout was
18.4/22.1 s app follow; `78374e4a` was 11.05/11.34 s. Their paired serial measurement
was 72.8/30.9 s. These remain valid historical observations, but machine load differs
from this run; they should not be mixed into a speedup attributed to the follow-up.
The previously reported **33.8 s legacy app result is invalid**: its monkeypatch
affected only the parent and spawned workers imported new code. It is superseded
by the explicitly verified inherited-backend measurements above.

The old CIF result of 0.68 → 0.86 s was not reproducible in repeated, warmed,
alternating measurements. The final nine old samples span 0.2848–0.2884 s; the new
samples span 0.2569–0.2587 s. Median search-only time is 270.6 → 242.2 ms, with
about 13 ms scene construction in both. This establishes no remaining regression;
the earlier two timings alone cannot identify its original cause.

## Correctness and the two reported discrepancies

All 61 frames contain 587 cavities, 17,404 internal nodes and 2,231,849 grid voxels
in aggregate. Labels, counts, centres and every voxel owner agree. The final
single-process eight-thread execution passes the same oracle comparison.

| Comparison | Max centre Δ, Å | Max radius Δ, Å | Max node Δ, Å | Max height Δ, Å | Different voxels |
|---|---:|---:|---:|---:|---:|
| 61 frames, original native path vs final | 0 | 8.89e-16 | 0 | 8.89e-16 | 0 |
| 61 frames, full Python oracle vs final | 0 | 2.56e-13 | 0 | 1.81e-12 | 0 |
| CIF, original native path vs final | 0 | 0 | 0 | 0 | 0 |
| CIF, full Python oracle vs final | 0 | 0 | 0 | 0 | 0 |

The CIF has eight cavities, 20 nodes and 12,167 grid voxels. Complete legacy/current
app track documents also compare exactly: all 4,382 numeric values have difference
zero, and all other values, including encoded regions, match.

**The 7.6 Å node discrepancy predates this work.** `benchmarks/frame_oracle.py`
loads the actual engine sources from git `4525f1b2` into an isolated temporary
package. It uses that engine's unchanged older native API, then disables its native
kernels for its Python oracle. Both the original and current default path differ
from the oracle by 7.6135735704 Å when raw node rows are compared. Original versus
current node rows differ by zero. Python set-enumerated triangles and native sorted
triangles number internal nodes differently. A bijective geometric match gives
zero node displacement; public cavity labels and voxel owners are still compared
in their original order. The comparison does not permit missing/duplicate nodes
or any relabelled cavity or voxel.

**The 185/600,000 neighbour-index mismatches were a kernel bug.** The script already
used public `Clearance.query`, including ambiguity refinement. Some squared
distances differ by a few floating-point ULPs between Rust and scipy; the original
flag caught only bitwise-equal distances. The kernel now conservatively flags
near-equal distances, including the k-neighbour boundary, for scipy ordering.
A regression test uses an actual failing md_N10 point. The benchmark additionally
checks all unflagged native rows and every refined public row; it does not ignore
failed rows. There are now zero index mismatches for 100,000 k=6 and 100,000 k=24
queries, at both one and eight threads. Ambiguous rows are 7,820 and 11,349,
respectively. Distance checks also pass at absolute tolerance 1e-12 Å.

Final checks: 51 targeted pytest tests passed (`test_native_frames`,
`test_native_cavity`, `test_cavity_tracking`, `test_frame_cohorts`,
`test_app_search_serve`); `cargo test -p cavitas-geometry` passed all 29 tests.
The full Linux suite is left to the server as requested.

## Cost model and GPU decision

The original algorithm's logical work, measured across all 61 frames:

| Quantity | Total | Mean per frame |
|---|---:|---:|
| Walkers | 314,817 | 5,161 |
| Walker rounds | 8,188,046 | 134,230 |
| Fresh neighbour-surface rows | 4,567,898 | 74,884 |
| Ascent trial-clearance points | 4,306,368 | 70,596 |
| k=6 nearest queries | 10,423,507 | 170,877 |
| k=24 nearest queries | 13,214,014 | 216,623 |
| Overlap line samples | 2,399,389 | 39,334 |
| Grid points | 2,231,849 | 36,588 |

That is 26.01 rounds per walker, or 85.51 vectorized outer iterations per frame
(cap 300). There are 29,610 sampled lines, about 81 samples per line. Frame 0 has
270 sites and 3,073 periodic copies. Candidate caching reduces repeated spatial
searches; it does not remove seeds, rounds or sample points. New Python counters
alone omit the native loops and should not be interpreted as a reduction in the
scientific work.

Recorded real query batches, median of five repeats; ns/query includes public
refinement of ambiguous native rows:

| Query | scipy, 1 thread | Native, 1 thread | scipy, 8 threads | Native, 8 threads |
|---|---:|---:|---:|---:|
| k=6 | 1,156 | 805 | 293 | 213 |
| k=24 | 3,119 | 1,914 | 635 | 613 |

The larger gain comes from keeping each walk and its candidate cache in Rust,
not just replacing a single vector query. Including sample construction and minimum
selection, overlap work falls from 3,024 to 592 ns/sample. Grid clearance falls
from 1,940 to 905 ns/point.

The separate exact integer triangle test produces identical 47,714 triangles:
eight-thread CPU 2.77 ms versus Metal 4.29 ms warmed. First invocation in this
repeat is 3.37 versus 23.86 ms; an earlier colder Metal invocation was 332 ms.
Thus GPU triangles are not selected for this workload. No new GPU ascent or
clearance stage is enabled: WGSL f32 cannot supply final answers, ascent is
branchy, and grid clearance is now only 2.02 s serial for the entire run. Even
eliminating that CPU stage entirely would save only about 0.25 s under ideal
eight-way division, before GPU transfers and required f64 confirmation. This is
a cost ceiling, not a measured GPU-clearance speedup; no such kernel is claimed.

An optimistic reference bound is 28.85/8 + 0.60 ≈ **4.21 s** for follow. It assumes
eight equally fast cores, perfect scaling and no additional overhead; the M1 has
heterogeneous cores. Current follow is 9.24 s. Ascent remains 43% of serial time;
the remaining Python graph/region work, memory traffic, tie retries, and unequal
cores prevent ideal scaling. A **6–8 s** follow is a plausible next engineering
target, not a demonstrated bound. No approximation or scientific change is
needed for the implemented gains. There are no measured science-changing
proposals requiring approval.

## Reproduction

Run from this worktree, with the isolated local extension. Do not install into the
shared venv. Example shell setup:

```sh
export PYTHONPATH="$PWD/rust/cavitas-py/python:$PWD"
PY=/Applications/Research/cavitas/.venv/bin/python
export CARGO_TARGET_DIR="$PWD/rust/target"
PYO3_PYTHON="$PY" ~/.cargo/bin/cargo rustc --manifest-path rust/Cargo.toml \
  --release -p cavitas-py --features cavity-gpu -- \
  -C link-arg=-undefined -C link-arg=dynamic_lookup
cp rust/target/release/lib_native.dylib rust/cavitas-py/python/cavitas_native/_native.new.so
mv -f rust/cavitas-py/python/cavitas_native/_native.new.so \
  rust/cavitas-py/python/cavitas_native/_native.abi3.so
"$PY" -c 'import cavitas, cavitas_native; print(cavitas.__file__, cavitas_native.__file__)'
```

The atomic rename avoids reusing the existing loaded library's inode. The binary
is ignored by git. Then:

```sh
TRAJ=path/to/md_N10.traj
CAVITAS_CAVITY_BACKEND=python "$PY" -m benchmarks.frame_search "$TRAJ" \
  --threads 1 --metrics --out /tmp/cavitas-oracle
NCPUS=1 "$PY" -m benchmarks.frame_paired "$TRAJ" \
  --oracle /tmp/cavitas-oracle.pickle --out /tmp/cavitas-paired.json
"$PY" -m benchmarks.frame_search "$TRAJ" --threads 8 --pipelines 4 \
  --out /tmp/cavitas-parallel --compare /tmp/cavitas-oracle
"$PY" -m benchmarks.frame_paired sample_data/Al_0co2-1.cif --out /tmp/cavitas-cif.json
"$PY" -m benchmarks.frame_oracle
"$PY" -m benchmarks.frame_queries
"$PY" -m benchmarks.frame_find --repeats 9 --out /tmp/cavitas-find.json
CAVITAS_BENCH_LEGACY=1 "$PY" -m benchmarks.frame_app --out /tmp/cavitas-old-track.pickle
"$PY" -m benchmarks.frame_app --out /tmp/cavitas-new-track.pickle
"$PY" -m benchmarks.frame_gpu
```

Run performance measurements sequentially, without builds/tests competing for
cores. `frame_compare` compares saved frame-search snapshots, including full Python
snapshots of the CIF. Profiling and test artifacts need not be committed.
