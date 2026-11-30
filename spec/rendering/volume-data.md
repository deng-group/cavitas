# Rendering: a probability density as data (`cavitas.Density`, `volume=`)

## Demand

- **Where a guest lands, seen in the scene from a viewpoint.** *(user, 2026-10-29, on one guest
  molecule in a pillared framework at 298 K: "ideally u can plot guest center of mass distribution with cavitas on a
  view point so that we can actually see where it lands")*
- **Transparency, contour lines, and dots like an electron cloud; as other products do it.** *(user, 2026-10-29: "I
  want transparency, contour line support, and maybe draw it in a way that is like how people draw electron cloud,
  ie, semi transparent dots distributed in a way to reflect actual density. check how other products are doing")*
- **Visible in 3-D while a run plays, spline frames included.** *(user, 2026-10-29: "ideally the thing is visible in
  animation in 3D, which means, should fit with the spline animation as well")*
- The design was approved by the user 2026-10-29: one `volume=` layer, three modes (cloud,
  surface, contours), levels as fractions of the global peak, raw samples by default, meshes and lines computed in
  Python and sent prepared, weighted blended transparency inside the layer.

## Behaviour

- `cavitas.Density(grid, cell=cell, origin=origin, samples=samples)` or `cavitas.Density(samples=samples,
  cell=cell)` is the one record. `cell` is the 3 × 3 lattice (rows **a**, **b**, **c**, Å) or anything with a
  `.matrix` (pymatgen `Lattice`, ase `Cell`). `grid` is a 3-D array of values on the periodic grid: `grid[i, j, k]`
  is the density at the cartesian point `origin + (i/nₐ) a + (j/n_b) b + (k/n_c) c`. `origin` (Å, default the cell's
  corner) is where a bin-centred histogram says its half-bin shift. `samples` are `(N, 3)` cartesian points, Å, one
  per observation (for 55i the guest's centre of mass, from a molecule made whole first), all with equal weight.
- **Normalised to integral one.** The density between grid points is the periodic six-tetrahedron interpolant of `grid`;
  its integral over the cell is `mean(grid) × V`. The record keeps `integral` (what was given) and stores
  `grid / integral`, in Å⁻³. No smoothing is ever applied by cavitas: a grid is drawn as given.
- **Refused by name**, with what is wrong: a grid that is not 3-D, has a side shorter than 2, holds a non-finite or
  negative value, or sums to zero; a cell that is not 3 × 3, is not finite or has a volume under 10⁻⁶ Å³; samples
  that are not `(N, 3)` or not finite; neither a grid nor samples; an `origin` not of 3 finite numbers.
- **Periodic geometry.** Everything the layer draws lies in the half-open fundamental cell, fractional `[0, 1)³`, as
  the atoms of the central cell do. Samples are wrapped into it (fractional coordinate mod 1). Surfaces and contours
  are extracted across the periodic boundary (the grid padded by its own first plane on each axis) and clipped at the
  cell's faces, every piece beyond a face translated back by one lattice vector: a density straddling a face (site I
  at a ≈ 0 in 55i) is whole, with no wall where the cell ends and no doubled sheet.
- **Repeats.** Every cell the viewer draws carries a copy, translated by that cell's offset and faded with it, the
  arithmetic every repeated atom goes through. A copy is the same probability per cell, not more observations.
- **A repeat is marched as one block** on WebGPU (`gpu/density-blocks.ts`): when the drawn cells fill a box and every
  cell but the one under study is drawn at one share, each level is one march through the whole box, the field sampled
  periodically, each crossing taking the share of the cell it lies in; otherwise each cell is its own block. A 21 x 21
  x 21 repeat is three marches rather than one per cell and level. Contours then trace each level as the camera sees
  it through the block, the nearest surface, rather than every cell's surface over one another, and need one hit layer
  a level rather than one a cell, which a large repeat could not hold. A surface ray stops once 99 % of its pixel is
  covered. While a moving frame is drawn smaller (`gl/governor.ts`), a repeat is marched through the cell under study
  and its neighbours alone; at rest every cell again. *(user, 2026-11-20: "the goal is to have all features enabled at
  million object level to have a near 60 fps")*
- **WebGL draws a repeat instanced** (`gl/volume-layer.ts`): the drawn cells by the opacity they are drawn at, each
  group one instanced copy of the dots, the surface or the contour bars a window shift, its cells' offsets an attribute
  of the instance; a large repeat is a few meshes rather than one a cell, which every frame walked.
- **The lattice window.** A slid window (`spec/rendering/lattice-window.md`) re-tiles the layer on the card: dots are
  wrapped into it, triangles and contour bars are drawn at the lattice shifts that cover it and cut at its faces per
  fragment, so the window shows one whole period of the density as it shows one whole period of atoms. Density does not follow the guest's keep-whole rule.
- **Playback.** The density is of the whole run, so it stands still while frames play: it is drawn on every played
  frame, interpolated (spline) frames included, under the moving atoms. Nothing in it is rebuilt while a run plays.
- `View(structure, volume=field, volume_style={...})`; `save_frames` and `stills` take the same two keywords when
  they build their view. `volume_style` keys: `mode` (`"cloud"`, `"surface"`, `"contours"`; default `"surface"` with
  a grid, `"cloud"` with samples alone), `opacity` (0.35), `color` (`"#c2255c"`), `levels` (fractions of the peak,
  `(0.1, 0.5)`), `source`
  (`"grid"` by default with a grid, or `"samples"`), `density` (the dot count), `scale` (`"linear"` or `"log"`), `seed` (0), `dot` (a dot's diameter, CSS pixels, 1.5). An unknown key is refused by name.
  `mode`, `opacity` and `color` become the view's settings (`volumeMode`, `volumeOpacity`, `volumeColor`); the rest
  decide what is prepared.
- **What travels.** The document carries `volume`: the cell, the peak, the integral, the grid's shape and spacing,
  the cloud's points, the normalized scalar grid and sample origin, and each level's value and enclosed probability, as
  packed blocks. Display/export samples and absolute levels have float32 precision; their readouts integrate those
  same prepared values without a second normalization. Reference triangles remain available for WebGL. All three representations that the data allows are prepared, so
  the panel switches mode without Python.
- `plane` is refused with what replaced it: contours follow the view (`figure/density-contours.md`).
- A mode the data cannot give is refused at the call: `mode="surface"` or `"contours"` without a grid.
- Display and surface export need no scikit-image. The older optional `Density.section` marching-squares helper
  still uses the `[volume]` extra.

## Never

- **The interim cavity-marker workaround**: each sample drawn as a 0.12 Å `Cavity` of family "P". It shows where a
  guest went but is not a density, and floods the labels.
- **`density=` as the keyword**: `Stills.still(density=...)` already means output pixel density.
- **Wrapping mesh vertices one by one**: a triangle across a face would stretch over the whole cell.

## Status

- A cube-file reader (`Density.read`) is not built.
- WebGPU can draw scalar density surfaces and contours beside a points scene. Density dots retain the WebGL path.
- At a 21 x 21 x 21 repeat, WebGL's instanced surface takes longer on the card than the one-mesh-a-cell copies it
  replaced (the pictures are identical), while the dots take less; WebGPU, which marches the surface itself, walks a
  third of the scene it did each frame.
- At a 21 x 21 x 21 repeat, a surface still marches every cell along each ray (most rays never reach 99 % covered),
  far from a moving frame's budget; contours stop at the first crossing and are drawn in a fraction of it.
- The negative control "a cavity mask erases density" is not built: it needs a page whose depth pass takes every
  depth writer, which the bundle offers no switch for. The positive check (the coverage with a marker in front,
  `tests/test_volume_picture.py`) stands.

## Where it lives

`cavitas/volume.py` (`Density`, preparation), `cavitas/studio/volume_layer.py` (the document record and the
keywords), `web/src/viewer/volume.ts` (the record as arrays; the window's shifts and span), `web/src/viewer/gl/volume-layer.ts`
(WebGL fallback draws and clip), `web/src/viewer/gpu/density.ts` (scalar march adapter and OIT), `web/src/viewer/viewport-volume.ts`, `web/src/panels/tabs/VolumeSettings.tsx`.

## Checks

`tests/test_volume.py`: normalisation, refusals, wrapping, periodic straddle, the triclinic transform.
`tests/test_volume_controls.py`: the negative controls, each breaking one rule of `cavitas/volume.py` (named as a
function there) so that its check must fail: missing periodic reference faces (the straddling surface is not whole), transposed
axes (vertices leave their level), normals left in fractional space (no longer perpendicular to the sheared sheet), uniform jitter in
a voxel (the octant test inside voxels fails), nearest-point voxel mass (the per-voxel test fails).
`web/scripts/volume.test.ts`: the window's shifts and span, counted. `tests/test_volume_picture.py`: the drawn layer.
