# The cavity search: exact, and fast on one structure and on many frames

## Demand

- Make cavity search parallel and faster, using Rust where profiling shows it pays (user, 2026-11-06).
- Make it efficient and correct, against the programs and measurements the field uses (user, 2026-12-29).
- "ideally the component is in typescript so that the webversion can have the cavity check by itself" (user, 2026-12-29).
- The Mac's Find cavities operation reaches the same engine through `scene_search.search_cavities` and
  `analyze_cavities`.

## Behaviour

### The network of the empty space

- Clearance is the distance to the nearest atom surface, whatever the mixture of radii: one search per radius, the
  least of the nearest centres less their radii. No fixed number of neighbours decides it.
- The map is the network of empty spheres (the Voronoi S-network, or Apollonius diagram): every empty sphere touching
  four atoms, and the paths between them that touch three. Every widest point is a vertex and every window the
  narrowest place of an edge, so nothing is sampled and nothing walks uphill.
- An edge is followed in closed form. The centres of spheres touching three atoms lie on one conic; the first atom to
  touch the sphere moving along it is the far end. Near atoms give a first guess, and an atom found inside a guessed
  sphere is met earlier and replaces it.
- **No atom beside a path is missed.** Once the end is empty, every atom that could touch a sphere on the way is tried.
  Along an open conic through the plane of its atoms, the radius is convex in the height and the centre strays from the
  chord by less than the radius falls below its own, so each sphere lies in the ball interpolated between the two ends:
  an atom matters only if it reaches into such a ball. On the other conics a ball round the middle of the way holds
  them all. *(from design, 2026-12-29: checking the end alone missed 26 paths of 70,291 in crowded cells)*
- The network starts from any point by an exact rise: the sphere there grows until it touches a second atom, a third and
  a fourth. A start no sphere found so far covers begins another part. *(from design, 2026-12-29: starts taken from the
  nearest dozen atoms found nothing in a slab under vacuum, where they lie in one plane)*
- Two spheres can touch the same four atoms. They are told apart by where they are.
- Ties are settled by shaking the atoms, and the cell's corners, by 1e-6 A; the copies of one atom move together, so
  the atoms alone would leave a one-atom cell tied. Widest points are then solved again on the unshaken atoms. An edge
  that rounding makes impossible to follow is counted (`Map.edges_given_up`) and another shake is tried.
- Copies are kept only as far out as the widest sphere needs, which the starts bound.

### The grid

- Clearance and ownership are filled block by block. In a block of radius R an atom can set the clearance only if its
  surface is at most 2 R farther from the middle than the nearest; the matching bound on the power of a point picks the
  spheres. Each block meets a short list, and no grid point is stored.
- A grid point belongs to the empty sphere it lies deepest in.
- The grid is what is compiled (`python_cavity_fields.rs`); the Python one gives the same answer.
  `CAVITAS_CAVITY_BACKEND=python` leaves the extension out. A graphics card does not pay here: by brute force
  it was no faster on 456 atoms and slower on 2,720 *(from design, 2026-12-29)*.

### Many frames

- Frames share processes, not threads: a frame is many short numpy steps, which hold Python's lock between them.
  `cavity.batch` keeps input order and returns a failed frame's exception in its place. The viewer and the app search a
  run's frames the same way (`cavitas/studio/frame_workers.py`; `frame_pool.py` for a plain script).
- `workers` is the thread budget within a map and `processes` the number of frames at once; both default to the
  available CPUs, capped at 16. A frame worker uses one thread.
- A search can be stopped between its pieces (`engine/stopping.py`): its caller gives a check, which the search calls
  and which raises. Frames in the workers are stopped by a flag their chunk shares with the session's process.

### On the page

- `web/src/features/cavity/engine/` is the same network and cutting in TypeScript, with no dependency: `crystal.ts` the
  atoms and nearest surface, `network.ts` the network, `cavities.ts` the cutting, `grid.ts` the grid. Given the same
  structure and radii it gives the cavities, windows and kinds the Python engine gives. It names no symmetry families,
  and the page does not call it yet: Find cavities still asks Python.

### Symmetry

- An optional P1 certificate rejects all non-identity lattice rotations and anchor-image translations using
  same-species distance bounds of twice symprec: aligning the anchor exactly can move a true translation by at most
  symprec. Any survivor falls back to spglib. Witness limits affect only speed; they cannot accept a symmetry or change
  the tolerance. P1 basis and origin still come from spglib on an asymmetric subset of the same cell.
- Numerically exact repeats may be classified on the conventional zero-origin motif. Every motif site must occur once
  in every subcell, with species and coordinates identical up to roundoff. Failed certification uses the full calculation.
- The analysis wrapper may shortlist nearest-site candidates from the map's own copies; a candidate farther than the
  copies reach falls back to the full-site search.

### Changing the engine

- `engine/map.py` `VERSION` is raised whenever the same structure and settings give a different map. It is part of the
  key of every stored record (`cavitas/cache.py`), so nothing found by an older engine is read as this one's.
- What a person upgrading meets is listed in `docs/cavity-component.md`, "Coming from 0.4.3 or before".

## Never

- Lower accuracy to gain speed, or let a sampling step decide a radius or a window.
- Allocate a full machine's thread pool in every parallel frame worker.
- Require the optional extension to import or use the cavity engine.
- Change a rule of the cutting in Python or in TypeScript alone.

## Where it lives

`cavitas/cavity/engine/`; `rust/cavitas-geometry/src/python_cavity*.rs`; `web/src/features/cavity/engine/`.

## Checks

- `tests/test_cavity_known_pores.py`: eight frameworks against a direct search, Zeo++ and PLATON, with the extension and
  without; the origin of the cell; crowded cells whose empty spheres are counted alike by both engines; a crystal with no
  space, a slab, a layer, a molecule in a box, one atom in a cell.
- `web/scripts/cavity-engine.test.ts`: the same frameworks and values on the page's engine.
- `tests/test_native_cavity.py`: the compiled grid against Python's, one thread against several, ordered batches.
- `tests/test_frame_workers.py`: order, a failed frame, a cancelled chunk, a running one that stops.

## References

- N. N. Medvedev, V. P. Voloshin, V. A. Luchnikov and M. L. Gavrilova, "An algorithm for three-dimensional Voronoi
  S-network", *J. Comput. Chem.* 27, 1676 (2006), doi:10.1002/jcc.20484.
- T. F. Willems et al., "Algorithms and tools for high-throughput geometry-based analysis of crystalline porous
  materials", *Microporous Mesoporous Mater.* 149, 134 (2012), doi:10.1016/j.micromeso.2011.08.020 (Zeo++).
- A. L. Spek, "Structure validation in chemical crystallography", *Acta Cryst.* D65, 148 (2009),
  doi:10.1107/S090744490804362X (PLATON).
