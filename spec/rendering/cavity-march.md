# Rendering: how regions and channels are marched and shaded

## Demand

- A framework's channels, a few cells across, are drawn in at most half the time. *(user, 2026-12-23: "check cavitas, when render ZIF-8.cif with channel type cavity on a 2x2x2 unit cell it is slow [...] go do research on graphics optimization and then optimize it so that its 50% faster")*
- Speed comes before a picture equal to the pixel; what is approximated must still look right. *(user, 2026-12-23: "small change of visual is fine since its not considered as a super accurate representation. performance is important"; "approximation in acceptable range is allowed")*
- A run gains it as a still structure does, paused and playing. *(user, 2026-12-23: "multiframe (e.g. a playable md or neb frame list), need to have such improvement as well")*
- Every way of showing cavities gains it, by one general mechanism. *(user, 2026-12-23: "the improvement should be made generalized, ie, not only with the filling cavity mode gains it. invesitgate whats the blocker, then evaluate if the solution can be made general")*

## Behaviour

A march through a field is a chain of reads each waiting on the last, and lighting the wall it finds was a hundred more. Both are answered from what is worked out ahead of the picture. *(mechanisms from design, 2026-12-23)*

- **One read a cube** (`web/src/viewer/field-cubes.ts`, `gpu/shader-cubes.ts`). One texel of eight bytes a grid cube. A cube the surface may pass through holds its eight samples, from which the march works the interpolant out itself; any other holds, for each of the eight ways a ray may be heading, how many cubes along every axis that way lie on its side, and the ray leaves them all at once. Measured the way the ray is heading, a wall it has passed or runs beside does not shorten its leaps. The loop is flat, a cube a turn, so neighbouring rays wait for one another only as long as the longest of them looks.
- **One read a wall** (`web/src/viewer/field-walls.ts`). Four bytes a sample: which way the field rises there, half the difference of the neighbours either side smoothed across the other two axes, and how enclosed a wall there is in the endless crystal. The light, the rim and the shadow of a wall are one filtered read. What stands past the block's end or the cut is taken off its enclosure by how far the normal runs before it leaves them (`heldEnclosure`, `surface-shading.ts`).
- **The crease line is looked for before it is read.** How the held slopes turn from one side of a point to the other is the wall's curvature: four reads, and most walls are seen to be too flat for a line and stop. Only near a crease is the smooth field read, at five points across it.
- **A step as long as what shows** (`strideOver`, `web/src/viewer/region-detail.ts`). The march looks once a grid spacing while a spacing is small on the screen, and oftener with the root of the zoom from there, down to half a spacing, so a body's edge is drawn short of itself by under half a pixel. Where the step is shorter than a spacing it is halved again close by a wall, so a pocket thinner than a step is not drawn ragged. The last look is at the block's end or the cut, so a body cut thin there has an even outline.
- **One field to march** (`web/src/viewer/gpu/region-bake.ts`, `gpu/shader-bake.ts`). What stood in the way of all this in a run was that a cube and a wall can only be worked out for one field, that each picture of a run is a new one (a step's four frames on their curve, two fields mixed, walls the moving framework carries), and that the page takes longer over it than a played frame lasts. On WebGPU the card makes whatever a picture draws one field first, with its cubes and its walls, in compute passes of the same frame, and only when it changed: a turning camera makes nothing. How far each cube is from the walls is found once a step, for wherever they may stand during it (the curve's overshoot past the two frames it lies between included), or once for a frame whose walls are carried, standing off by as far as any of them moved. Still frames, runs, regions, channels and hidden cells all take this one path.
- **On WebGL**, which has no compute passes, a still frame has its cubes and its walls from the page, made once. Everything else is marched as it is, by the same economies where they need nothing worked out: one filtered read a sample; the same steps, and two at once where the field is as far from its level as it goes, which is no nearer a wall than its samples are smoothed over; eight filtered reads for the slope; seven to tell where a crease can be.
- **Spheres** are no field. They gain by what every scene gains: hidden atoms are looked for only where that pays (`webgpu.md`, "Culled or whole").

## Never

- A distance to the nearest wall every way, read a step at a time beside the field: two reads waiting on each other a step, where one tells both.
- The slopes' own differences drawn as the crease line: they are straight pieces between samples, and the line came out ragged.
- A march as fine as the field's steepest rise leaves safe: near a wall, where most steps are, it is finer than one that shows.
- Early returns and short circuits in a function the marched blocks share: a driver answered for whole groups of threads at once, and specks of wall lost their shadow in other places every frame.

## Status

- On WebGL a played run gains less than on WebGPU.
- Density surfaces have their own march (`volume-surfaces.md`).

## References

- D. Cohen and Z. Sheffer, "Proximity clouds: an acceleration technique for 3D grid traversal", *The Visual Computer* 11(1):27-38 (1994).
- L. J. Deakin and M. A. Knackstedt, "Efficient ray casting of volumetric images using distance maps for empty space skipping", *Computational Visual Media* 6(1):53-63 (2020), [doi:10.1007/s41095-019-0155-y](https://doi.org/10.1007/s41095-019-0155-y): Chebyshev distance maps, made in passes along each axis on the card.
- M. Hadwiger, C. Sigg, H. Scharsach, K. Bühler and M. Gross, "Real-time ray-casting and advanced shading of discrete isosurfaces", *Computer Graphics Forum* 24(3):303-312 (2005), [doi:10.1111/j.1467-8659.2005.00855.x](https://doi.org/10.1111/j.1467-8659.2005.00855.x): curvature read off the field's derivatives at the hit alone.
- M. Levoy, "Display of surfaces from volume data", *IEEE Computer Graphics and Applications* 8(3):29-37 (1988): slopes worked out ahead.
- S. W. Zucker and R. A. Hummel, "A three-dimensional edge operator", *IEEE Transactions on Pattern Analysis and Machine Intelligence* 3(3):324-331 (1981), [doi:10.1109/TPAMI.1981.4767105](https://doi.org/10.1109/TPAMI.1981.4767105): the smoothed difference.

## Where it lives

- Both renderers: `web/src/viewer/field-cubes.ts`, `field-walls.ts`, `region-detail.ts`, `surface-shading.ts`.
- WebGPU: `web/src/viewer/gpu/region-bake.ts`, `shader-bake.ts`, `shader-cubes.ts`, `shader-region.ts`, `shader-region-field.ts`, `regions.ts`.
- WebGL: `web/src/viewer/gl/region-sampling.ts`, `region-material.ts`, `region-detail.ts`.

## Checks

- `web/scripts/field-cubes.test.ts`: each cube's samples, and that no block reaches a wall, against a search of every cube. `web/scripts/field-walls.test.ts`: the slope at every sample, and the enclosure against the five reads along the normal.
- `web/scripts/region-bake.check.mjs`: the card's field, cubes and walls against the page's; a played step at nine places and carried walls, no clear block with a wall in it; the same picture twice makes nothing.
- `web/scripts/region-webgpu.check.mjs`: WebGL against WebGPU, and with `ORACLE=1` both against a reference solved on the page.
