# Rendering: the density as nested translucent surfaces

## Demand

- **Transparency.** *(user, 2026-10-29: "I want transparency")* Translucent isosurfaces at fractions of the peak are
  what VESTA, VMD, OVITO, Mol* and ChimeraX draw, and what the MOF literature shows a guest's sites with (Burner et
  al. 2025, Fig. 1: the isosurface at 10 % of the global maximum; Peksa et al. 2015, Fig. 2).

## Behaviour

- **Levels are fractions of the global peak**, `levels=(0.1, 0.5)` by default: a surface where the density equals
  `fraction × max(grid)` (the trilinear interpolant's maximum is at a grid point). The panel labels them "10% of
  peak", "50% of peak", never as populations.
- **Enclosed probability** is a readout beside each level: the integral of the density over the region where it is
  at least the level, by midpoint quadrature of the trilinear interpolant on each voxel cut 4 × 4 × 4. It is the
  number to quote for "how much of the time the guest is inside"; the level is not.
- **Extraction**: marching cubes (scikit-image, Lewiner, topology-resolving) on the grid padded periodically by one
  plane on each axis, in grid-index space; vertices lie on grid edges, where the trilinear interpolant is the linear
  one, so each vertex lies on its level. Vertices go to the cell by `x = (origin_frac + idx / n) · M`; the mesh is
  clipped at the cell's faces with pieces translated back (`volume-data.md`). Normals are the field's gradient
  carried by the inverse transpose of that map, so they stay perpendicular to the sheet in a triclinic cell.
- **Drawn** in one hue whose lightness is the level *(user, 2026-10-29: "its a bit ugly and worth better
  design")*: the outermost level is the hue mixed 40 % of the way to white at 0.7 of the opacity, the innermost the
  hue itself at the full opacity, levels between in step. A sheet seen edge-on gains alpha up to 1.6 times, as glass
  does, so a shell reads as a shell. Light from the viewer's upper left, half Lambert and half flat, with a small
  white highlight; both faces; no fog. Through `volume-transparency.md`, so triangle order changes nothing.
- The surfaces are drawn in every drawn cell from one buffer uploaded once a record, at the lattice shifts the window
  needs (at most eight); fragments outside the window or past the cut plane are dropped on the card, so the clip is
  exact to the pixel and a drag uploads nothing.

## Never

- Wrapping vertices one by one; closing caps where the grid ends; a level given as "10 % of mass".

## Checks

`tests/test_volume.py`: every vertex on its level (trilinear evaluation, relative error under 10⁻⁶); the enclosed
probability of a periodic Gaussian against its analytic value; no vertex outside `[0, 1]³` (fractional) and a
straddling blob's area equal to the unstraddled one's; normals in a sheared cell perpendicular to their faces.
`web/scripts/volume.test.ts`: the window's shifts and span, every triangle kept, levels ranked.
