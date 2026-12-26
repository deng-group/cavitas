# Rendering: the density as a cloud of dots

## Demand

- **Semi-transparent dots whose number per volume follows the density, as an electron cloud is drawn.** *(user,
  2026-10-29: "draw it in a way that is like how people draw electron cloud, ie, semi transparent dots distributed in
  a way to reflect actual density")* This is Orbital Viewer's point-density plot, Hanson's pointillist orbitals in
  Jmol (J. Chem. Educ. 2013, 90, 129) and Perez-Jorda's "clouds of points" (Eur. J. Phys. 1989): the dots are a
  sample of the density, not dots on a grid (NGL and Mol* "dot" put one per grid cell above a threshold).

- **Many more, smaller dots, efficient to show and draw.** *(user, 2026-10-29, after the first pictures, with an
  orbital point-density picture: "consider increase the number density, and make the dots smaller. but design it in a
  way to make it efficient to show and plot")* An MD run's raw samples are a few thousand (1,890 in 55i), too few
  for that look, so a grid's cloud is drawn from the smoothed density by default.
- **Python sets the cloud's density and whether dots follow the density linearly or on a log scale.** *(user,
  2026-10-29: "The density cloud should have python options of density and scale linearly or log"; chose `density`
  as the total dot count, and left the log floor to me)*
- **The look is part of the demand, and so is the speed.** *(user, 2026-10-29: "its a bit ugly and worth better
  design"; "performance is part of the consideration as well")*

## Behaviour

- **With a grid, 100,000 dots from the smoothed density by default**, labelled so. **With samples alone, or
  `source="samples"`, the raw samples**: every one, unchanged except for its wrap into the cell, never every k-th.
  `density=k` with `k < N` takes `k` samples uniformly without replacement, by numpy's `default_rng(seed)`. `k > N`
  is refused: raw mode does not up-sample.
- **`density`** is the total number of dots in the cell (per drawn cell; the dots of one cell repeat in every copy).
  `count`, its first spelling, is refused with the name to use.
- **`scale`**: `"linear"` (the default) puts dots per volume in proportion to the density; `"log"` in proportion to
  `max(0, log₁₀(ρ / peak) + 3) / 3`, so the peak is 1, a thousandth of the peak 0 and nothing below it gets a dot:
  three decades, so a site a hundred times rarer than the main one still shows as a cloud, and the flat tail does not
  fill the cell. The weight is taken on the grid and sampled as the density is, from its six-tetrahedron interpolant. Raw
  samples take `"linear"` only: a sample is an observation, not a weight, and `"log"` with them is refused. The panel
  names the source "samples from smoothed density, log scale".
- **Samples from the smoothed density** (`source="grid"`, the default with a grid): `density` points, 100,000 by
  default, drawn from the six-tetrahedron interpolant, so the cloud and the surfaces describe the same field:
  1. a grid cell (the voxel between eight grid points) is chosen with probability proportional to its six-tetrahedron
     mass, the mean of the six tetrahedron corner means (all voxels have one volume);
  2. a point is proposed uniformly inside it;
  3. it is kept with probability `ρ(point) / max(corners)`, otherwise another is proposed in the same voxel.
  Float64 throughout; `seed` (0) decides everything. The panel names this source "samples from smoothed density".
- **Every dot is the same**: one screen size (`dot`, 1.5 CSS pixels across, and in a picture as many
  times that as the picture has pixels to a CSS pixel of the page: `figure/picture.md`), one
  alpha (a third of the layer's opacity, 0.12 by default, soft at its rim), one colour, unlit, no fog, no saturation
  filter, no lighting. Dots per volume is the only thing that changes, so the eye reads density
  from it. Overlapping dots accumulate coverage (`1 − (1 − α)ⁿ`) through the volume layer's order-independent
  blending (`volume-transparency.md`); a projection's darkness is not a number, and the panel says so.
- **Efficient**: a dot travels as its fractional coordinates in sixteen bits each (6 bytes; 0.0005 Å on a 30 Å edge;
  100,000 dots are 0.6 MB) and is drawn as one point of one buffer uploaded once a record. The lattice window (a
  `fract` on the card), each drawn cell's offset and the cut plane are uniforms, so a drag uploads nothing.
- The cloud is the cloud in every drawn cell (`volume-data.md`); the cut plane hides the dots past it.

## Never

- Dot size or alpha that follows density: it double-counts what the dot count already says.
- Uniform jitter in a voxel alone: that samples a piecewise-constant field, not the six-tetrahedron one drawn as surfaces.
- Minimum separation between dots (blue noise): it stops the count following density.

## Checks

`tests/test_volume.py`: raw mode keeps every sample exactly once, coordinates wrapped and unchanged otherwise;
`density` below the sample count without replacement; `count` refused by name; on a log scale, dots per voxel
against the six-tetrahedron weight `max(0, log₁₀(ρ/peak) + 3)/3` and none where the grid is under a thousandth of the peak; the grid cloud's dots per voxel against the voxel's probability (a pooled chi-squared
test), and no dot in a zero-density voxel; each voxel's eight octants against the exact six-tetrahedron integral on a conforming factor-two refinement, which uniform jitter fails; the record's dots are `u16`. `web/scripts/volume.test.ts`: the steps decoded.
`web/scripts/picture-sizes.check.mjs`: a dot as large against the structure in an enlarged picture as on the page.

## Status

Raw observations and dot drawing are unchanged. Grid-generated dots sample the shared six-tetrahedron field.

## Where it lives

`cavitas/volume.py`, `cavitas/volume_tetra.py`, `web/src/viewer/gl/volume-layer.ts`.
