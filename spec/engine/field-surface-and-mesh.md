# Engine: field surfaces

## Demand

- Keep the WebGPU march for every field surface and remove extracted field
  meshes. Density surfaces and camera-facing contours use that march too. The public layer
  primitive remains `field-surface`. *(user, 2026-11-08)*
- Keep the TypeScript and Python CPU reference extractors and their shared
  vectors for model export, so exported geometry describes the same periodic
  six-tetrahedron field as drawing. *(user, 2026-11-08)*
- Nothing may cost frame time on the million-atom path.
  *(user, 2026-11-08)*

Sources: [Doi & Koide 1991](https://global.ieice.org/en_transactions/information/10.1587/e74-d_1_214/_p)
for marching tetrahedra. Sample placement, categorical voting, temporal
preparation and styling are project contracts defined by the existing march
and [Reference extraction](field-surface-reference.md).

## Behaviour

### One periodic field

`field-surface` accepts a scalar or labelled periodic field from
[layers](layers.md). The field is piecewise linear on the conforming
six-tetrahedron split of each grid cube. Samples retain their half-grid
placement (`fract(f) * shape - 0.5`); grid reads wrap modulo the shape.
CPU extraction keeps seam positions unwrapped and splits level polygons at
spatial winning-score boundaries. It must not replace those boundaries with
one label per triangle before subdivision.

The CPU references define geometry for export and scientific checks. They run
outside the drawing loop, use the shared independent vectors, and retain the
canonical order and tolerances in [Reference extraction](field-surface-reference.md).
They do not allocate retained rendering triangles.

### Drawing and playback

The WebGPU march draws region and Channels surfaces directly from the field.
The WebGL march remains the fallback. Both retain the existing region
interpolant and categorical vote; Channels reverses the solid side of the
same boundary. Periodic faces have no internal caps. The outer displayed
block and the cut plane retain their section styling, including the Channels
section border.

Keep the existing field filters, masks, median-guarded temporal preparation,
four-frame curve and isolated appearance/disappearance fades. At a displayed
time the march evaluates that field directly; there is no extraction worker
or mesh-readiness dependency on the playback clock. Seeking, linked splits,
captures and offline pages keep their existing timing contracts.

Retain per-region colours and hiding, two endpoint outline labels, wall/section
kind, nearest-surface ownership, silhouette and fold edges, far-side appearance,
fades, fog, crop and cut behaviour. Shared material and outline consumers stay
where the march uses them. Camera, box and cut motion do not extract geometry.
The resource ledger continues to report field, hit-target and uniform storage.

### Density and triangle layers

Density grid evaluation, grid sampling and probability integration use the
same periodic six-tetrahedron field. Raw observations remain unchanged.
Density sample positions retain their supplied origin: the adapter translates
the engine's half-grid convention without moving the scientific grid.
WebGPU draws every crossing (front and far side) into weighted blended OIT,
against opaque depth, and composites over the finished translucent scene.
Contours use the surface hit outline pass. No density shown means no density
resources, traversal or passes. WebGL retains prepared reference triangles
and their camera-facing contour bars, including older documents.
Python surface export uses `cavitas/field_surface.py`; display needs no
scikit-image. Enclosed probability integrates the clipped linear simplices
exactly, including repeated corner values. Display and export use float32
samples and thresholds. Readout agreement with independent integration of
that prepared field is checked to 2e-12 absolute probability; agreement with
the original scientific field away from plateaus is checked to 2e-6.

The independent `mesh` layer primitive remains valid for triangle payloads
such as hulls and coordination polyhedra. It is not used to draw field surfaces.
Public density levels and raw samples retain their meaning.

### Subpixel field preparation

Interactive marches may ignore field detail smaller than one device pixel.
Each immutable prepared field owns a periodic pyramid. Its level shapes follow
from the finest shape alone, so choosing a level builds nothing; a level's
samples are built the first time a pane selects it and are kept with the field
from then on (with every level before it), so camera motion back and forth
builds and uploads nothing again, and a played step's field, drawn at level
zero at most zooms, never pays for coarser levels. Level zero borrows the
exact bytes of the spatial and temporal preparation. Each following dimension is `max(1, ceil(n / 2))`. Output cell `i`
averages the two source cells `2i` and `(2i + 1) mod n`; a singleton axis
contributes once. Thus an odd axis wraps its final pair across the seam,
without padding a nonperiodic boundary. Samples keep the half-grid convention.

Scalar channels use the box average (byte channels round to the nearest
integer, halves upward). Region-number channels use the majority of the same
box, counting zero as a label; the larger number wins a tie, matching existing
large-grid preparation. Other prepared region channels and all four temporal
curve channels use box averages. No filtering or smoothing is repeated.
Density retains its supplied finest sample origin. Each halving advances that
origin by half the previous grid spacing on nonsingleton axes, keeping the
first averaged sample at the centre of its source box. Coarse scalar crossing
bounds reuse the level's corner ranges; they do not extract another surface.

Every retained level, its acceleration ranges and its texture storage belong
in the resource ledger. A pyramid that cannot fit the supported texture or
memory capacity is refused explicitly; it is never silently truncated.
Captures, movies and model exports always use level zero.

Each pane retains level zero when its conservative projected voxel diameter
is at least one device pixel. Otherwise it halves until the first level whose
bound reaches a pixel (or the terminal singleton). The bound sums projected
edge lengths bounded by the projective derivative over the entire displayed
block, including offscreen corners and perspective depth changes. A block
reaching the eye under perspective uses level zero. Orthographic projection uses the same bound
with a constant denominator. No field displayed means no selection work.

## Never

- Run either CPU reference from the drawing loop or shift the field's samples.
- Replace spatial categorical votes with a flat triangle approximation.
- Add extraction, triangle reservations or mesh-readiness waits to a present.
- Change styling, filtering or density semantics while removing field drawing.
- Add native `title` tooltips; controls use `aria-label`.

## Status

The region and Channels marches remain the implemented drawing paths. The
TypeScript and numpy CPU references and their independent vectors remain the
export geometry contract. GPU field extraction, its retained triangle drawer,
diagnostic boot switch and presentation resources are removed. Automatic
WebGPU selection is unchanged; density surface eligibility is supported.

Prepared periodic pyramids and per-pane conservative level selection are
implemented for both region marches and the WebGPU density march. Texture
levels remain resident across camera motion; renderer `fieldDetails()` reports
the selected levels and retained field bytes on demand. Saved pictures force
the exact prepared field. WebGL density still uses its reference triangles.
Per-level reports distinguish shared CPU samples from GPU reservations:
WebGL counts its slot textures, and WebGPU includes the acceleration textures.

## Where it lives

- CPU reference: `web/src/engine/field-surface/reference.ts`, `geometry.ts`
  in that directory, and `cavitas/field_surface.py`.
- Independent vectors: `tests/data/field-surface-vectors.json`;
  [Reference extraction](field-surface-reference.md) fixes their contract.
- Shared interpolant: `web/src/viewer/periodic-tetra.ts`.
- Periodic reduction, projected bounds and capture scope:
  `web/src/viewer/field-pyramid.ts`, `field-projection.ts`, `field-detail.ts`;
  region adapter: `web/src/viewer/region-detail.ts`, `gl/region-detail.ts`,
  `gl/region-pyramid.ts`; GPU residency: `gpu/surface-pyramid.ts`;
  scalar preparation and selection: `gpu/density-pyramid.ts`, `gpu/density-detail.ts`.
- WebGL preparation, drawing and style: `web/src/viewer/gl/region-fields.ts`,
  `region-curves.ts`, `region-sampling.ts`, `region-domain.ts`,
  `region-textures.ts`, `region-layer.ts`, `region-material.ts`,
  `region-outline.ts` and `region-types.ts` in that directory;
  `web/src/viewer/region-stage.ts`.
- WebGPU field residency and traversal: `web/src/viewer/gpu/surface-engine.ts`,
  `region-bake.ts`, `shader-surface.ts`, `shader-cubes.ts`; density scalar ranges and exact overlay dependencies:
  `density-ranges.ts`, `density-rect.ts`, `density-state.ts`; adapter and consumers: `regions.ts`,
  `shader-region.ts`, `shader-region-field.ts`, `shader-region-edge.ts`.
- Density: `cavitas/volume.py`, `cavitas/studio/volume_layer.py`,
  `web/src/viewer/volume.ts`, `web/src/viewer/gl/volume-layer.ts`.
- Triangle layer vocabulary: [Layers](layers.md).

## Checks

- Run `bash web/scripts/check-field-surface.sh`: both CPU references reproduce
  the independent vectors and agree on prepared moving, periodic, acute,
  triclinic and disordered fixtures, including categorical patches and seams.
- `web/scripts/field-pyramid.test.ts` fixes odd wrapping, deterministic ties,
  scalar sample origins, levels built only as far as asked and conservative projection.
  `field-cubes.test.ts` and `region-bake.check.mjs` require that no block of
  clear cubes reaches one the surface passes through
  ([how regions and channels are marched](../rendering/cavity-march.md)).
  `field-detail.check.mjs` finds the first subpixel transition, compares two
  smaller distances, and requires exact zoomed-in and saved pixels against
  frozen finest bundles, on both projections and marches.
  `field-storage.test.ts` checks shared sample accounting, separate WebGL
  slots and stable reservations across camera changes.
- Compare every pixel against the default march on the base revision: spheres,
  regions and Channels, all fill/outline modes, cuts, hidden labels, moving
  fields, triclinic and disordered structures, split panes, captures and
  offline pages. Keep the differing-pixel counts.
- `web/scripts/march-pictures.check.mjs` counts all RGBA pixel differences
  against saved base bundles and retains both images. It runs five rounds of
  five poses per case. `prepare-field-pages.py` freezes the existing prepared
  documents for offline checks; split panes keep their existing WebGL backend.
- `web/scripts/march-frame.bench.mjs` compares warmed march frame times in
  paired A/B/B/A order for regions, Channels and density at both canvas sizes
  and zoom ranges. Run an A/A control with `CONTROL=1`. It keeps fenced
  completion samples, timestamps for each GPU pass, device load and clocks,
  and compares arm differences with observed within-arm drift. Both arms
  disable atom coverage equally so tiny atoms cannot switch the scene to the
  fallback renderer; every sample checks the actual backend. Density uses
  matched camera micro-pans to invalidate its retained overlay. A noisy run
  is an estimate, not a speed claim.
- Engine boundary checks, unit and quick Python suites, frontend and library
  builds pass. Rebuild the shipped HTML and settings schema.
- `web/scripts/field-surface-webgl.check.mjs`: a layer's field surface raises no WebGL error, leaves nothing of the frame
  before, and is WebGPU's picture at every pose, across the cell's faces too.
- Existing region checks: `web/scripts/region-webgpu.check.mjs`,
  `surface-engine.check.mjs`, `periodic-surface.test.ts`, `region-curve.test.ts`,
  `tests/test_region_periodic.py`. Retain the CPU reference check scripts.
