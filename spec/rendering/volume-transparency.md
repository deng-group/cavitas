# Rendering: how the volume layer is blended

## Demand

- Nested translucent surfaces and an overlapping cloud must look the same whatever order their primitives are drawn
  in. The renderer sorts translucent meshes by the depth of each mesh's bounding-sphere centre
  (`gpu/backend.ts` `ordered()`, three's painter sort), which is wrong for shells inside shells.

## Behaviour

- **Weighted blended order-independent transparency** (McGuire and Bavoil, JCGT 2013) inside the volume layer.
  Each fragment of colour `c`, alpha `α` adds `c·α·w` and `α·w` to an accumulation target and multiplies a
  revealage by `1 − α`; `w = clamp(α · 0.03 / (1e-5 + (z/200)⁴), 1e-2, 3e3)` with `z` the fragment's distance from
  the camera, Å. Both are commutative sums, so the result does not depend on primitive order. The layer is then laid
  over the picture as `accum.rgb / accum.a` at coverage `1 − revealage`.
- **Against the opaque structure on WebGL.** Before accumulating, the opaque things of the scene (material opaque, colour and
  depth written) are drawn again into the layer's own depth, colour locked off. A volume fragment behind an atom is
  not drawn. Nothing translucent writes that depth: a cavity marker's depth mask never erases density.
- **Where in the picture.** The layer is laid over the finished opaque and translucent scene; translucent things
  (polyhedra, cavity markers, badges) lie under it, seen through it at `1 − coverage`. This is an overlay convention,
  not an exact interleave with every translucent object.
- **WebGL hook, every caller.** As `gl/parts-depth.ts`: one mesh at the end of the scene's transparent list draws the
  passes in `onBeforeRender` and then itself as the full-screen composite. So a lone canvas, a pane of a shared
  canvas, a tiled still and every played frame (spline frames included) all draw it, at the pane's offset.
- **The view of the draw it is in.** The passes and the composite take the camera, the pane and the frame of that very
  draw, so one draw is enough after a camera set from code, a jump of frames, a new surface or a picture. three sends a
  mesh's vertices and makes its `modelViewMatrix` outside `onBeforeRender`: the rectangle composited is a uniform, and
  the hook works the matrix out from the camera it is given.
- **A cell that changes** keeps the passes' programs and targets; only another number of displayed cells makes them anew.
  The textures of the frames drawn are kept up to 256 MB, those drawn longest ago let go first.
- **Only the layer's box on screen.** The layer's span in the cell, moved into the window, is projected each frame;
  the depth draw, the accumulation and the composite touch only those pixels (two pixels of margin), the whole
  screen only where a corner stands behind the camera.
- **WebGL cost**: a second draw of the opaque scene inside that box and two half-float targets the pane's size, only while
  the layer is shown.
- Contour lines are not in it: they are opaque lines in the scene (`figure/density-contours.md`).
- **WebGPU surfaces**: the scalar march accumulates all front and far-side crossings into two half-float targets.
  Opaque depth is snapshotted before any translucent depth writer; accumulation rejects crossings behind it and
  composites over the finished scene. Translucent cavity masks cannot erase density. The selected WebGPU renderer
  stays WebGPU with density surfaces or contours shown. Dots retain their existing WebGL path.
- Needs WebGL2 with `EXT_color_buffer_float` (half-float targets); without it the layer is drawn with ordinary
  blending in mesh order, and `volumeBlend` (`gl/volume-layer.ts`) names why.

## Never

- Sorting triangles on the CPU each frame; additive brightness (it saturates and is not alpha).


## Checks

`tests/test_volume_picture.py` (headless Chromium): the coverage at the centre of two nested shells, measured over a
white and a black ground, equals the exact over-composite `1 − Π(1 − αᵢ)` that depth peeling gives (0.76 within
0.02); the same picture within two levels with the triangles shuffled; the same coverage with a cavity marker in
front; volume off gives the picture a scene without a density gives.

## Status

Both surface backends use weighted OIT with the established far-side and overlay convention. Density contours
remain opaque camera-facing outlines. WebGL without float colour targets retains ordinary blending.

## Where it lives

`web/src/viewer/gpu/density.ts`, `shader-density.ts`, `surface-engine.ts`, `drawer-encode.ts`;
`web/src/viewer/gl/volume-layer.ts`, `volume-composite.ts`. Checks: `density-march.check.mjs`,
`kept-images.check.mjs` (`figure/picture.md`) and `tests/test_volume_picture.py`.
