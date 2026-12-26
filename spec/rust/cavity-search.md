# Parallel cavity search

## Demand

- Make cavity search parallel and faster, using Rust where profiling shows it pays (user, 2026-11-06).
- The Mac's Find cavities operation reaches the same engine through `scene_search.search_cavities` and
  `analyze_cavities`; installed native kernels are used automatically, with Python as the fallback and oracle.

## Behaviour

- Scientific policy, probe, depth, spacing, refinement and tie decisions stay the same.
- Bulk geometry kernels live in `cavitas-geometry`, exposed through `cavitas-py`. The independent cavity engine
  may load that external extension; it imports no other cavitas component.
- Within a frame, independent geometry rows run on a bounded pool. Across frames, `cavity.batch` preserves
  input order and returns a failed frame's exception in its place. Frame workers use one geometry thread each.
- `workers` continues to select the within-frame thread budget; `-1` selects available CPUs capped at 16.
  Batch `processes=None` uses the same cap. Explicit positive counts are respected.
- `CAVITAS_CAVITY_BACKEND=python` selects the original Python kernels for oracle comparisons.
- Native and Python searches must give identical cavity counts, names, window connectivity and grid labels.
  Widest radii and fractional centres agree to 1e-8 before the existing four-decimal public rounding.
  The gradient kernel agrees to 1e-10, including degenerate and tied convex hulls.
- Gradient preparation may be fused with projection in f64 Rust. The same six neighbours are selected
  by scipy/NumPy; the tangent-sphere and window solves stay in NumPy to preserve symmetry ties.
- Clearance and gradient queries use bounded chunks, preserving each point's answer. Identical walker
  coordinates may be contracted before connected components, with components renumbered by their first
  original walker. This preserves the original graph and tie order while bounding duplicate-edge storage.
  Walker images farther than the grouping radius outside a cell face may be omitted: they cannot touch
  a home-cell point. Original Cartesian coordinates are retained, with a conservative roundoff guard.
- A rejected ascent step may reuse the same point's selected neighbours. A move invalidates that cache;
  the trial steps, acceptance threshold, tie radii and stopping rules remain the Python oracle's.
- Symmetry reuses the resolved Hall setting for standardized operations. An optional P1 certificate rejects
  all non-identity lattice rotations/anchor-image translations using same-species distance bounds of
  twice symprec: aligning the anchor exactly can move a true translation by at most symprec. Any survivor
  falls back to spglib. Witness limits affect only performance; they cannot accept a symmetry or change
  the tolerance. P1 basis/origin still come from spglib on an asymmetric subset of the same cell.
  When a witness has only one possible target within twice symprec, intersect Cartesian correction bounds
  from that target too; empty intersections reject a candidate, never accept one.
- Numerically exact homothetic repetitions may classify the conventional zero-origin motif with spglib.
  Every motif site must occur once in every subcell, with species and coordinates identical up to floating
  roundoff. Cavity geometry itself stays on the original cell. Failed certification uses the full calculation.
- Snapping a walker to the highest touching sphere may use an augmented range-maximum tree: the same
  radius membership and greatest sphere height, with ties going to the first original sphere index.
  This avoids returning every duplicate sphere to Python. The snap threshold remains unchanged.
- The analysis wrapper may shortlist nearest-site candidates using the same periodic index. It still
  computes the original minimum-image distances and lowest-index tie on those sites. A candidate farther
  than the image margin falls back to the original full-site search.
- A portable GPU implementation is requested too (user, 2026-11-06 follow-up). The optional `cavity-gpu`
  native feature uses wgpu (Metal on Mac, Vulkan elsewhere) for integer graph intersections when enumerating
  neighbouring atom triangles. Triangle area checks, clearances and scientific decisions stay in f64 on CPU;
  no f32 approximation may change the map. Missing adapters, unsupported buffer sizes or dispatch failures
  fall back to the parallel Rust implementation. `CAVITAS_CAVITY_BACKEND=cpu` forces that path;
  `gpu` requests the GPU even for small meshes, and `python` keeps the oracle.
  The normal automatic path uses a hardware adapter only when the mesh is large enough to amortize transfers.

- A search can be stopped between its pieces (`engine/stopping.py`): its caller gives a check, which the queries,
  walks, merges and groupings call, and which raises. A search given none answers the same bits. Frames in the frame
  workers are stopped by a flag their chunk shares with the session's process.

## Never

- Change the physical algorithm or lower accuracy to obtain a timing gain.
- Allocate a full machine's thread pool in every parallel frame worker.
- Require the optional extension to import or use the cavity engine.

## Where it lives

`cavitas/cavity/engine/`; `rust/cavitas-geometry/src/cavity*`.

## Checks

Native kernels against their Python oracle, full small-MOF/triclinic/disordered maps and region labels,
single-thread versus parallel results, ordered frame batches, a stopped chunk (`tests/test_frame_cohorts.py`), and the
`scene_search` entry point.
Per-stage profiles use the same settings on small, 75,816-site and 963,144-site structures.
