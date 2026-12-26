# Rendering: the shared screen resolve of marched surfaces

## Demand

- The cavity rendering reaches 60 fps on an ordinary computer. *(user, 2026-11-20: "ur goal is to make it 60 fps on a random pc")*
- WebGPU first, by mathematics that reduce the work, by approximation, and by the newest WebGPU means. *(user, 2026-11-20: "focus on webgpu optimization, focus on finding math method to reduce compute. focus on approximation. focus on using the latest web gpu tech")*
- At least half the time and half the memory. *(user, 2026-11-20: "I expect at least 50% of speed and memory improvement")*
- It still looks good: the approximation is balanced against the picture. *(user, 2026-11-20: "it should still look good,thus u should balance how u do the approximation")*
- Every kind of object is made fast the same way, through one shared engine. *(user, 2026-11-20: "i wish other objexts are optimized in the same way, better with a unified shared engine")*

## Behaviour

- On screen a marched surface (regions, channels) is marched and shaded into a hit layer at half the frame's resolution along each axis: colour, distance and two surface keys a layer pixel. The rest of this list is that layer's.
- **A picture is marched at full resolution**, whole or in tiles, saved or taken for a check (`progressive` false): it is as sharp as the surface allows, the same whatever the tile size, and never waits on a list sized from an earlier frame. Its layer is given back when the screen draws again.
- A compute pass lists every 2 x 2 block of the picture whose four nearest layer pixels disagree: one meets a surface and another does not, a cut face beside a wall, different surface keys, a depth jump of more than sixteen pixel widths, or a line inked on the wall (the crease's core). A smaller jump is a wall seen so nearly edge on that a break in it cannot be told from its slope, and no outline is drawn at one. An indirect dispatch marches those blocks' pixels at full resolution, packed side by side so no thread waits on a neighbour's march. The fill blends every other pixel from the layer.
- The outline is found at full resolution from the marched blocks and the layer; a 16 x 16 tile with no marched block within reach writes nothing, told from flags a quarter of a tile fine. A tile holds a word a pixel, all the line compares, and a pair of pixels either side of one is compared once however many rings round to it. Its ownership is sixteen bits a pixel, two pixels a word.
- A marched pixel is two words: its colour, and its distance in fifteen bits across the view depths the surface's box spans with the cut-face flag and the two surface keys.
- The march list's storage starts at a thirty-second of the layer's pixels and grows to what the card reports a frame listed, plus a quarter. A frame that listed more than three quarters of the surface's own blocks is followed by sixty frames drawn at full resolution, after which halving is tried again; a picture taken between counts for nothing here.
- A marched program supplies its trace (`traceSurfaceFrom`), its shading (`surfaceSample`) and `resolveView()`; the engine owns the rest (`gpu/surface-resolve.ts`, `gpu/surface-resolve-wgsl.ts`).
- The walk to the far wall is the march in turned around (`cavity-march.md`), and places the wall by a chord through its last two samples; up to there a region's number is looked at in strides of three march steps, and where it changes one halving places the change.
- A frame is drawn whole, with no culling passes, wherever leaving buried rows out would cost more than it saves (`webgpu.md`, "Culled or whole").
- A cavity marker's see-through fill, border and mask stand at their centre plane's depth and write none of their own, so hidden pixels are rejected before they are shaded; an opaque fill keeps its sphere's depth.
- In a mesh of 4096 atoms or more, an atom's contour (the far wall of its widened sphere, drawn after the solids) stands at its centre plane's depth too: its ring lies beside the silhouette, where that wall meets the centre plane, and over the atom's own disc it is hidden, so those pixels are rejected before they are shaded. *(user, 2026-11-20: "the goal is to have all features enabled at million object level to have a near 60 fps")*

## Never

- A one-read trilinear march in place of the six-tetrahedron interpolant on WebGPU: it reads no less there, a cube's texel holding the interpolant's eight samples. *(On WebGL it is what a run is marched by since approximation was allowed: user, 2026-12-23, `cavity-march.md`.)*
- Outline tiles half as wide, to pass by more of the picture: each waits on its own lanes, which cost more than it saved.
- Resolving the halved layer by marching inside the fill: a few marching pixels scattered along every line kept their neighbours waiting, and the fill ran slower than the full-resolution layer.
- Culling see-through markers against the opaque atoms' depth pyramid: a framework's atoms leave far depths in nearly every tile, so the test cost more than it saved.
- Strides of three march steps, half a grid spacing each, through the channels' solid: the thin sheets between tunnels were lost and a band of wall was shaded wrongly.
- Integers carried through float bit patterns: a driver may flush them to zero.

## Status

- Density surfaces still march at full resolution; they move onto this engine next.
- A camera inside a cell a few pixels across puts an edge in nearly every block, where the full-resolution fallback takes over.

## References

- C. Sigg and M. Hadwiger, "Fast third-order texture filtering", GPU Gems 2, chapter 20 (2005): the cubic B-spline read in filtered reads.
- I. Quilez, "Intersectors", https://iquilezles.org/articles/intersectors/: the capped cylinder and cone the arrows ray-cast.

## Where it lives

`web/src/viewer/gpu/surface-resolve.ts`, `web/src/viewer/gpu/surface-resolve-wgsl.ts`, `web/src/viewer/gpu/regions.ts`, `web/src/viewer/gpu/shader-region.ts`, `web/src/viewer/gpu/shader-region-edge.ts`, `web/src/viewer/gpu/drawer-encode.ts`.

## Checks

`web/scripts/region-play.bench.mjs` (GPU pass times with `TIMESTAMPS=1`, held bytes, pictures), `web/scripts/load-profile.mjs`; `web/scripts/tiled-pictures.check.mjs` (regions and channels whole against tiled, with each renderer); vitest `scripts/surface-*.test.ts`, `scripts/cavity-*.test.ts`.
