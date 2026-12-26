# Rendering: the density as nested translucent surfaces

## Demand

- **Transparency.** *(user, 2026-10-29: "I want transparency")* Translucent isosurfaces at fractions of the peak are
  what VESTA, VMD, OVITO, Mol* and ChimeraX draw, and what the MOF literature shows a guest's sites with (Burner et
  al. 2025, Fig. 1: the isosurface at 10 % of the global maximum; Peksa et al. 2015, Fig. 2).

## Behaviour

- **Levels are fractions of the global peak**, `levels=(0.1, 0.5)` by default: a surface where the density equals
  `fraction × max(grid)` (the six-tetrahedron interpolant's maximum is at a grid point). The panel labels them "10% of
  peak", "50% of peak", never as populations.
- **Enclosed probability** is a readout beside each level: the integral of the density over the region where it is
  at least the level. Each voxel is split into the same six conforming tetrahedra as regions; clipping each
  linear simplex at the level gives its volume and integral exactly, including equal-valued corners.
- **Prepared precision**: display and surface export use the same float32 samples and absolute thresholds carried
  to the GPU. The enclosed readout integrates precisely that prepared field; a threshold rounded onto a plateau
  includes that plateau, and no internal sheet is invented inside an entirely superlevel tetrahedron. The original
  density grid, full-precision point/integral queries and grid sampling retain their input precision.
- **Drawing**: WebGPU marches the periodic six-tetrahedron field through the shared surface engine. It visits
  every simplex interval and deposits every front and far-side crossing into weighted blended OIT. There are no
  cell-face or cut-plane caps. Grid samples retain `origin + index / shape`; the engine half-grid convention is
  translated by the adapter. Python export uses the CPU reference `cavitas/field_surface.py`, with flat gradient
  normals carried into Cartesian space. WebGL uses these prepared reference triangles, including on devices
  without WebGPU. Older documents containing only triangles remain drawable on WebGL.
- **Drawn** in one hue whose lightness is the level *(user, 2026-10-29: "its a bit ugly and worth better
  design")*: the outermost level is the hue mixed 40 % of the way to white at 0.7 of the opacity, the innermost the
  hue itself at the full opacity, levels between in step. A sheet seen edge-on gains alpha up to 1.6 times, as glass
  does, so a shell reads as a shell. Light from the viewer's upper left, half Lambert and half flat, with a small
  white highlight; both faces; no fog. Through `volume-transparency.md`, so crossing order changes nothing.
- The surfaces are drawn in every drawn cell from one scalar grid uploaded once a record. The ray is clipped to each drawn window and cut plane; camera,
  window and cut motion never extract geometry. Conservative voxel and brick scalar ranges skip empty intervals;
  unchanged camera, field and opaque-depth inputs reuse their existing overlay exactly. Unknown mutable or GPU-only
  moving inputs disable that reuse. With density hidden no density resources or GPU passes run.
- A reused surface overlay is composited at the end of the final scene pass when no separated region pass
  follows it. That pass performs the existing multisample resolve once; a held overlay does not require a second
  full-canvas colour store/load. Fresh traversal retains the opaque-depth snapshot and established overlay order.
- Scalar traversal wraps the tetrahedron's base index once, then wraps its three nonnegative corner offsets
  by conditional subtraction. The periodic grid indices and all root/shading arithmetic remain identical.

## Never

- Wrapping vertices one by one; closing caps where the grid ends; a level given as "10 % of mass".


## Checks

`tests/test_volume.py`: every vertex on its level (six-tetrahedron evaluation, relative error under 10⁻⁶); the enclosed
probability against independent clipped-simplex integration and a periodic Gaussian; no vertex outside `[0, 1]³` (fractional) and a
straddling blob's area equal to the unstraddled one's; normals in a sheared cell perpendicular to their faces.
`web/scripts/density-pictures.check.mjs`: every pixel against a saved bundle, and the first picture of a page against the
same pose later; `density-capture.check.mjs`: tiles against the whole picture; `density-rest.check.mjs` (`full-view.md`).
`web/scripts/volume.test.ts`: the window's shifts and span, every triangle kept, levels ranked.
`web/scripts/check-density-integral.py`: independently clip and integrate every level of the browser fixtures,
using their actual float32 scalar payloads and thresholds; readout error at most 2e-12 absolute probability.

## Status

WebGPU surfaces use the all-crossing scalar march and weighted OIT, cropped to conservative projected reference bounds. The readout and export use the same linear
simplices. Independent integration of the prepared display field agrees with the readout to 2e-12 absolute
probability; away from plateaus the original scientific field agrees to 2e-6. The independent CPU triangle
oracle checks every front and far-side depth to 1e-3 Å, allowing float32 camera conditioning at grazing angles,
with zero missing or extra crossings and zero background holes in the closed fixtures.

## Where it lives

`cavitas/volume.py`, `cavitas/volume_tetra.py`, `cavitas/field_surface.py`, `cavitas/studio/volume_layer.py`,
`web/src/viewer/gpu/density.ts`, `shader-density.ts`, `surface-engine.ts`, `shader-surface.ts`;
`web/scripts/density-march.check.mjs`, `density-oracle.ts`, `check-density-integral.py`,
`tests/test_density_tetra.py`, `tests/density_oracle.py`.
Performance diagnostics: `web/scripts/density-profile.bench.mjs`, `density-paired.bench.mjs` and
`density-bench-browser.mjs`. Shared-device comparisons use fixed warm-up, at least fifteen balanced alternating
blocks, per-block GPU utilization and an independent A/A control; retain paired differences and their spread.
Interleave control and comparison blocks, swap the baseline contexts and share their camera. Report the central
80% spread; accept a median paired difference at or below zero or within the control's upper endpoint.
