# Rendering: what a primitive costs

## Demand

- A large structure turns smoothly on a machine with no usable GPU, where
  Chrome draws with SwiftShader. *(user, 2026-09-24)*
- The picture is the same as before any speed change (see `full-view.md`).
  *(user, 2026-09-26)*

## Behaviour

- **Nothing in `web/src/viewer/gl/` is instanced.** A mesh is a plain
  `drawArrays` of a fixed number of vertices per row, and each vertex reads its
  row from a texture by `gl_VertexID` (`gl/instances.ts`).
- **On a GPU an atom's quad shares its corners through an index** *(2026-11-04,
  under the user's delegation: "u shall make all decision")*. Still no instancing:
  the index names the six vertex ids the plain draw would, slot 3 as slot 2 and
  slot 5 as slot 0, so four corners are worked rather than six and the triangles
  and fragments are the same. One index is shared by every atom mesh. Pictures
  are byte-identical. SwiftShader keeps the plain `drawArrays`.
- **A bond is one screen-plane quad**, not a box. A box was 7.7 quads. The
  stretch of a stick buried inside its own end atoms is left out of its quad.
- **Without a GPU a primitive costs about the same whatever its size.** So under
  an orthographic camera an atom is drawn as one point, and a stick under three
  device pixels of radius as one triangle over its quad instead of two
  (`gl/primitives.ts`). Each stand-in covers the same samples as the quad it
  replaces.
- Under `"auto"`, an orthographic GPU view draws sticks whose drawn radius is
  strictly below 1 device pixel (`GPU_TRIANGLE_PIXELS`) as thin triangles;
  larger sticks and GPU atoms use quads. Software rendering retains its
  orthographic atom points and stick triangles below 3 device pixels of radius.
  Perspective always uses quads. *(confirmed on the user's behalf,
  2026-10-20)*
- The boot-only `__CAVITAS_BOND_PRIMITIVE__` override accepts `"auto"`,
  `"quad"` or `"thin-triangle"` and changes only bonds. `"quad"` forces bond
  quads; `"thin-triangle"` permits orthographic stick triangles below
  `TRIANGLE_PIXELS` (3 device pixels of drawn radius) on either renderer. It
  never enables GPU atom points. `window.cavitas.primitives()` reports the last
  frame's choices.
- The override is neither remembered nor a panel control. Every draw uses the
  same selection policy, including motion, exact draws and refinement.
  Full-view and multisampling requirements remain unchanged. Vertex changes remain subject
  to the picture checks below.
- A point's ray is cast from `gl_FragCoord`, never `gl_PointCoord`. SwiftShader
  takes `gl_PointCoord` elsewhere in a pixel that the square's edge cuts, which
  brightened a pixel at each tangent point.
- Under perspective, an atom's quad takes the exact bound of its silhouette
  where its square falls short (`gl/sphere-quad.ts`). Close to the camera the
  square cut a flat side off the sphere.
- An atom under the size rule costs one point of the coverage pass
  (`full-view.md`), as a drawn point does; the
  pass reads its rows through a list sorted by radius, so a frame spends no
  vertex on an atom drawn as an atom.
- A group of atoms at no opacity is not drawn, on either renderer: a sphere nobody sees cost
  what a seen one does, and its depth bit holes in the cavity markers, hulls and other
  see-through things behind it.
- `gl_FragDepth` makes a stick buried inside an atom draw as nothing, and is
  pixel-stable across redraws, turns, resizes and zooms.
- A stick's ray–cylinder intersection is solved from beside the stick's middle,
  along the same ray, not from the camera's plane: in single precision the
  quadratic solved from a hundred ångströms away lit pixels about 1 % of a
  radius past a nearly end-on stick's edge. *(2026-10-20; picture-diff on a dense
  block: 1,866 such pixels went back to background against 306 the other way,
  the rest rounding both ways)*
- An atom's ray–sphere intersection is solved at the point on the ray nearest the
  atom's centre, not from the camera's plane (orthographic) or the camera itself
  (perspective): the same cancellation lit pixels past small atoms' edges.
  Orthographic, that point's distance is the pixel's distance in the view plane.
  *(2026-10-20; against the WebGPU backend, which solves it the same way, the pixels
  WebGL drew where WebGPU drew background fell from 770 to 19 on a dense block's
  fitted view; perspective pictures are identical)* *(perspective too, 2026-10-20: orthographic pictures
  unchanged to the bit; against WebGPU under perspective the differing pixels fell by 22–40 % on a trajectory case)*

- Choosing a drag pivot walks the same drawn points, in the same order and
  with the same quaternion arithmetic, without allocating a point or camera
  vector per atom. Column-backed positions are read directly; procedural
  positions retain their `at()` path. The chosen point is numerically identical.

- When the measured cost model disables burial, planning does only the
  conservative frustum test and row selection. It does not project brick
  rectangles, sort bricks by depth, reset a burial grid or visit atom rows for
  coverage. Burial-enabled plans retain their existing proof and order. Lists
  retain the whole scene’s row order; exact captures still draw every row.

- Depth extrema are cached by exact view direction, position generations and
  interpolation weights within each registered geometry's lifetime. A pan or
  repeated draw reuses the same extrema; changed positions, interpolation or
  direction are measured again. Fog and perspective coverage each keep their
  direction. The brick-span and position scratch arrays are reused.

## Never

- **An `InstancedBufferGeometry` anywhere.** It brings the per-instance price back.
- Indexed quads (4 vertices, 6 indices).
- Expecting `picture-diff` to report "identical" after a change to an imposter
  quad's vertices. The ray is interpolated across the quad, so any vertex change
  moves some pixels. Judge it against a harmless-enlargement noise floor, check
  that the moved pixels split evenly between more and less covered, and prove
  the bound numerically.

## Thin sticks on a GPU (2026-10-20)

- Pictures: triangles move as many pixels as widening every
  stick quad's spare margin from 1 to 1.5 px, which cannot change coverage
  (22,464 sites close: 34,073 against 35,535 of 388,800), split evenly between
  brighter and darker.

## Where it lives

- `web/src/viewer/gl/instances.ts`, `primitives.ts`, `imposters.ts`,
  `stick-quad.ts`, `sphere-quad.ts`.

## Checks

- `web/scripts/raster.bench.mjs` and `web/scripts/picture-diff.mjs`.

- `web/scripts/motion.bench.mjs` sends rotate and pan pointer events through
  the real handlers at fitted, 3× and 8× zoom in both projections. It keeps
  press, move, CPU draw and blocking GPU completion separate. Probe traces
  record chronological phase intervals and plan reuse checks per forced frame;
  these are work measurements, not display presentation times. `GPU_MODEL=1`
  adds isolated atom timer queries and geometric footprint estimates; row-prefix
  and draw-partition calibration is diagnostic only. `UPLOAD_TRACE=1` wraps GL
  upload calls separately, since instrumentation can affect adaptive budgets.

## Close-view diagnostics

- `cavitas measure --gesture rotate|pan` reports per-frame CPU phases and work
  counts (depth bricks/sites, projected/sorted bricks and written list rows),
  plan reuse, and GL upload call time/count. Collection is scoped to the command;
  normal drawing retains no diagnostic data. Enclosing phase intervals overlap.
  Upload call time is CPU submission, not isolated GPU execution time.
