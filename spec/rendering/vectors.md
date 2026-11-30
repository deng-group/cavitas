# Rendering: an arrow at every atom

## Demand

- Arrows are an object of their own, ready for a million: one an atom, for a quantity each atom carries. *(user, 2026-11-20: "add arrow as an object as well. Prepare for million arrow (for per atom for e")*
- Any quantity, not force alone, and arrows need not stand on atoms: they may stand at points the caller gives. *(user, 2026-11-20: "I mentioned force but it can also be stress or any customed type. Arrow dont need to be on the atom iether as with cutomed position")*

## Behaviour

- `View(..., vectors=values)` with `values` shaped `(sites, 3)`, or `(frames, sites, 3)` for one set a frame; a mapping adds `label`, `unit`, `scale` (ångström of arrow per unit of vector), `radius` (the shaft's, in ångström), `color` and `head` (the share of an arrow's length its head takes). A wrong shape, a value that is not finite or an unknown key is refused by name.
- With `origins` (`(n, 3)`, Cartesian ångström in the cell's frame) the arrows stand at those points, `values` shaped `(n, 3)` or `(frames, n, 3)`; they are drawn once, apart from any atom group, and a count that does not match the origins is refused naming both. A free arrow is three texels: where it stands with the shaft's radius, the vector with the head's share, the colour.
- `label` and `unit` are the caller's words for whatever the vectors are; a tensor such as a stress is drawn through the vectors the caller derives from it (a principal axis scaled by its value).
- Left out, the scale draws the 95th percentile of the lengths 1.5 Å long, the radius is 0.07 Å, the head is three tenths of the arrow and the colour amber, which no element is drawn in.
- Every drawn atom carries its site's arrow, periodic copies included. The arrow leaves the atom's surface along the vector; an arrow under half a pixel long, or at an atom the frame does not hold, is not drawn.
- An arrow is one quad, turned to face the camera and grown for perspective by how much nearer its near end stands, ray-cast to a capped cylinder for the shaft and a capped cone for the head, lit and fogged as the atoms are, writing its own depth.
- An atom group's arrows reuse its rows, its geometry and its list of rows drawn, so an arrow costs no buffer of its own; the vectors are two texels a site.
- WebGL (`gl/arrows.ts`) and WebGPU (`gpu/shader-arrow.ts`) draw the same arrows.

## Never

- An arrow built of triangles on the CPU, as the layers' `arrows` primitive is: tens of triangles an arrow cannot reach a million.

## Status

- A played run shows the first frame's vectors throughout; vectors that change with the frame are read but not yet swapped in.
- Arrows are not culled with their atoms.
- A tensor is not drawn as a glyph of its own; one arrow a vector.
- Free arrows are not repeated with the lattice.
- No panel control yet: the look is set from Python.

## References

- I. Quilez, "Intersectors", https://iquilezles.org/articles/intersectors/ (capped cylinder, capped cone).

## Where it lives

`cavitas/studio/vectors.py`, `web/src/viewer/vectors.ts` (`vectorTexture`, `freeArrowTexture`), `web/src/viewer/gl/arrows.ts` (`arrowMesh`, `freeArrowMesh`), `web/src/viewer/gpu/shader-arrow.ts`, `web/src/viewer/gl/scene.ts`, `web/src/viewer/gpu/scene-items.ts`, `web/src/viewer/gpu/drawer-setup.ts`, `web/src/viewer/gpu/drawer-encode.ts`.

## Checks

`web/scripts/region-play.bench.mjs` on a scene document with `vectors`; `web/scripts/probe-arrows.mjs` lists the WebGL arrow meshes.
