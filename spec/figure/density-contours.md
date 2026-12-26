# Figure: density contour lines, each level's outline from the camera

## Demand

- **Contour lines.** *(user, 2026-10-29: "contour line support")* VESTA draws contour lines on a lattice plane, in
  its 2-D display and since 3.5.0 in the 3-D view; Burner et al. 2025 show a 2-D contour slice through the global
  maximum.
- **They follow the view.** *(user, 2026-10-29: "the countour line is fucking 2D? ... like based on angle the contour
  line updates so that its 3D relevant?")* Lines on a fixed lattice plane through the peak read as a flat drawing and
  shrank to a squiggle edge-on while the surfaces showed a large blob; they were replaced the same day.

## Behaviour

- **What a line is**: the outline of one surface level as the camera sees it, the curve where that level's surface
  turns from facing the camera to facing away. One line set per level of `levels`; a level whose surface is a closed
  blob draws a closed loop around it from every side, and a fold in the surface draws where it folds.
- **On WebGPU**: the density march writes each level's nearest hit and depth once. The surface outline consumer
  finds silhouette boundaries in that hit map, in the level's hue and lightness. A window or cut clips the ray;
  neither generates an artificial cap. Nothing is extracted on camera motion.
- **On WebGL**: every edge two reference triangles share is a quad uploaded once, carrying both flat gradient
  normals. The vertex shader keeps it where the normals face opposite sides of the camera, as a bar 0.08 Å wide.
- **Across cell faces**: corners are welded by their fractional place wrapped into the cell, so a surface the cell
  faces cut is one closed surface and its outline does not break at a face. Edges no second triangle shares are not
  outlined.
- **Look**: unlit, in the layer's hue with the surfaces' lightness by level (outermost lightest), depth-tested and
  opaque, clipped to the window and the cut plane on the card, at every drawn cell's lattice shifts.
- A line thinner than a pixel is drawn one pixel wide, on the surface's side of its edge, so contours show at every zoom and
  canvas size.
- A hit pixel searches only the square containing its existing outline disk. Background pixels retain the full
  search, since their radius comes from a neighbouring hit. This removes only offsets the disk test rejects;
  neighbour order and the selected outline distance stay unchanged. Region outline programs retain their search.
- `volume_style` has no `plane`; giving one is refused with this rule.

## Never

- **A 2-D figure of the section** (`Density.save_section`, a matplotlib colour map with contour lines). *(user,
  2026-10-29: "cavitas should be focusing on naything that is molecular rendering related and I dont think adding 2D
  matlibplot kind of stuff is appropriate")* It was built and removed the same day; a 2-D plot belongs to the
  experiment that asks for it.

## Checks

`web/scripts/volume-outline.test.ts`, a Gaussian (σ 0.8 Å) on the corner of a triclinic cell, its levels cut into
eight pieces by the faces: every edge welds to two triangles; seen along three axes, each level's kept quads lie within
0.04 Å of the radius σ·sqrt(−2 ln f) and 0.2 Å of the plane through the centre square to the view; the outline for
one view fails that test for another (negative control).
## Status

WebGPU uses the marched hit outline in the opaque scene, with depth writes at full cell opacity, so nearer translucent objects retain their established appearance over a contour. Tiles retain neighbouring hit pixels. WebGL retains the camera-facing reference-triangle contour bars.

## Where it lives

`web/src/viewer/gpu/shader-density.ts`, `density.ts`; `web/src/viewer/gl/volume-layer.ts`,
`web/src/viewer/volume.ts`; `web/scripts/density-march.check.mjs`.
