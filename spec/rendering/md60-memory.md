# Rendering: memory of the MD60 run

## Demand

- Memory matters alongside speed; no hard number yet. The demand in full is in `md60.md`. *(user, 2026-11-29)*

## Behaviour

- *(2026-11-29)* Memory (the second implementation log): without `cavitas_native` the build cuts its neighbour list as it is made, 262,144
  centres a search, to pairs within 1.25 times their own cutoff, two extra centres at the sites' extent corners keeping
  pymatgen's cell-list[^17] grid and row order whole's (`site_arrays.neighbour_list`); hulls are joined 4,096 at a time
  (Qhull[^18]); a large scene's periodic context holds arrays. A packed frame's texture reserves no float mirror (made when
  first read, then kept; not written while WebGPU draws), and bond row texels are made when first read
  (`gl/instances.ts` `lazyRowTexture`). Served bytes and pictures unchanged.
- *(2026-11-29)* The page lets go of a group's rows once the card holds them as they stand, in a mirror or in the shared
  row store, prepared texels included (`gpu/drawer-handle.ts` `letGo`, `gl/instances.ts` `letGoRows`). A reader on the
  page has them back from the card bit for bit (`gpu/rows-restore.ts`, `gpu/row-store-restore.ts`): WebGL drawing a
  fallback or an export, a layer that owns atom style, or a group reading the rows through a mirror (WebGL draws that
  frame while they come back). The store keeps the encoding of rows let go while they are alive. M2: 51 MB let go far,
  189 MB close.
- *(2026-11-29)* The WebGL planner's drawn-row lists and row bits are made the first time a plan writes a list
  (`gl/detail-geometry.ts` `listsOf`); a scene WebGPU draws never makes them.
- *(2026-11-29)* The hidden WebGL canvas is not multisampled where WebGPU draws (`gpu/backend-choice.ts` `webGlMultisampled`,
  `full-view.md`): about 85 MB less in the GPU process. WebGPU's own frame keeps its samples.
- *(2026-11-29)* The stream's hold ceiling is a sixteenth of the device's memory, between 256 MiB and 1 GiB
  (`state/stream-limits.ts`, `trajectories.md`): M2 stays held whole on this 16 GB laptop.

## Never

- Do not cap the stream's hold at a fixed 256 MB: M2's close view stood still for 319 of 384 presents while the frame
  store was read again (2026-11-29).
- Do not take a V8 heap snapshot of the M2 page with a few GB free (free RAM fell to 17 MB), nor chunk pymatgen's search
  by centres alone (rows follow a grid laid from the centres' extent), nor shrink the hold below a looped run: a lap then
  rereads the run less the hold (Belady's bound[^19]), and 256 MB stood M2 still (2026-11-29).

## Status

- Measured memory after each step is in `md60-status.md`.

## Where it lives

- Memory: `site_arrays.py`, `declined.py` `within_envelope`, `polyhedra.py` `_solid_block`, `periodic_context.py`;
  `gl/positions.ts` `shaped`, `gl/renderer.ts`, `gpu/drawer-resources.ts`, `gl/instances.ts` `lazyRowTexture`.

## Checks

- `test_site_arrays.py`, `test_viewer_polyhedra.py`, `position-memory`, `lazy-bond-rows` tests; M2 bytes vs old server (2026-11-29).

## References

[^17]: Allen, Michael P., and Dominic J. Tildesley. Computer Simulation of Liquids. 2nd ed., Oxford University Press,
    2017, section 5.3 "Neighbour Lists". https://doi.org/10.1093/oso/9780198803195.001.0001
[^18]: Barber, C. Bradford, David P. Dobkin, and Hannu Huhdanpaa. "The Quickhull Algorithm for Convex Hulls." ACM
    Transactions on Mathematical Software, vol. 22, no. 4, 1996, pp. 469-483. https://doi.org/10.1145/235815.235821
[^19]: Belady, L. A. "A Study of Replacement Algorithms for a Virtual-Storage Computer." IBM Systems Journal, vol. 5, no.
    2, 1966, pp. 78-101. https://doi.org/10.1147/sj.52.0078
