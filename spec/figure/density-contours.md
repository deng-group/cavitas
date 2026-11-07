# Figure: density contour lines, each level's outline from the camera

## Demand

- **Contour lines.** *(user, 2026-10-29: "contour line support")* VESTA draws contour lines on a lattice plane, in
  its 2-D display and since 3.5.0 in the 3-D view; Burner et al. 2025 show a 2-D contour slice through the global
  maximum besid- **They follow the view.** *(user, 2026-10-29: "the countour line is fucking 2D? ... like based on angle the contour
  line updates so that its 3D relevant?")* Lines on a fixed lattice plane through the peak read as a flat drawing and
  shrank to a squiggle edge-on while the surfaces showed a large blob; they were replaced the same day.

## Behaviour

- **What a line is**: the outline of one surface level as the camera sees it, the curve where that level's surface
  turns from facing the camera to facing away. One line set per level of `levels`; a level whose surface is a closed
  blob draws a closed loop around it from every side, and a fold in the surface draws where it folds.
- **On the card, nothing per frame on the CPU**: every edge two triangles of one level share is a quad uploaded once,
  carrying both triangles' normals (each the sum of its corners' normals). The vertex shader keeps it where one normal
  faces the camera and the other faces away (orthographic: the view axis; perspective: towards the eye), as a bar
  0.08 Å wide facing the camera; elsewhere it folds the quad to nothing.
- **Across cell faces**: corners are welded by their fractional place wrapped into the cell, so a surface the cell
  faces cut is one closed surface and its outline does not break at a face. Edges no second triangle shares are not
  outlined.
- **Look**: unlit, in the layer's hue with the surfaces' lightness by level (outermost lightest), depth-tested and
  opaque, clipped to the window and the cut plane on the card, at every drawn cell's lattice shifts.
- `volume_style` has no `plane`; giving one is refused with this rule.

ration as well")*.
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