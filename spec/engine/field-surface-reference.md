# Engine: reference field-surface extraction

## Demand

A plain TypeScript and numpy CPU extractor fixes the six-tetrahedron geometry
for model exports and scientific checks. The existing march continues drawing;
GPU field extraction is removed. *(user, 2026-11-08)*

## Behaviour

`extractSurface` in TypeScript and `extract_surface` in Python take a flat
C-order scalar array `values`, `shape`, a row-vector lattice `cell`, and `level`.
Optional `labels` and normalized `strengths` describe the prepared categorical
field. The feature adapter, rather than the extractor, owns filtering, time
curves and visibility. For a field made from region numbers alone the caller
supplies occupancy as `values`; label numbers are never scalar magnitudes.
Hidden corners must have their scalar and label zeroed before extraction.
Omitted strengths are one. Label zero does not vote. Other labels are
nonnegative integers; scalar-only triangles carry region zero.

Samples are at `(index + 0.5) / shape`. Enumerate cube origins in C order,
then axis permutations `012, 021, 102, 120, 201, 210`. A tetrahedron follows
`base, base+e[a], base+e[a]+e[b], base+1`. Sample indices wrap; geometry does
not. The extracted period runs from half a grid step to one plus half a grid
step on each axis. It can be instanced at any integer lattice shift.

Inside means `value >= level`. Intersect tetrahedron edges with the level
plane. Skip zero-area intersections and tetrahedra entirely on the level.
Equality is not a perturbation of the field. Singular levels (point/edge
contacts or sheets with no solid thickness) cannot promise a manifold;
regular prepared-field levels must have every periodic edge shared twice.

A label's score is the sum of its corners' barycentric weights times
`max(strength, 1/255)`. Sum repeated labels. The strict `>` winner scan in the
march gives exact ties to the label encountered first in tetrahedron corner
order, including a nonzero label with zero score. Partition the level polygon
by all winner-versus-competitor score half-planes. Coincident positive-area
partitions belong only to the first label. Boundary vertices may belong to
both adjacent labels, but triangle interiors have one winning label.

Return triangle soup: `fractional`, `positions` (Cartesian Angstrom), `normals`
(each shaped triangles by 3 by 3) and `regions` (one per triangle).
Normals are unit vectors towards decreasing scalar, constant within each
tetrahedron. Winding follows that normal, even for a negative cell determinant.
No normal averaging changes the piecewise-planar field.

Canonical ordering uses fractional coordinates rounded to 12 decimal places
for comparisons only; coordinates themselves retain double precision. Orient
each convex polygon outwards, rotate it to its least vertex, then remove the
first admissible nondegenerate ear, starting at vertex 1 in cyclic order,
retaining collinear boundary vertices and rejecting diagonals through them.
Rotate each emitted triangle to its least vertex. Sort triangles by flattened
fractional coordinates, then region. Compare components with absolute tolerance
`2e-10` and zero relative tolerance; topology keys use `1e-9` fractional units.
Float32 march evaluation uses absolute scalar tolerance `2e-6`.

`tests/data/field-surface-vectors.json` records expected meshes independently:
a rational half-space intersection oracle solves simultaneous affine constraints
in barycentric space, rather than marching edges or clipping polygons. Its
source is kept with the tests. It covers every binary tetrahedron sign pattern,
equality, weighted/repeated/zero labels and ties, all periodic faces, edges and
corners, and acute and left-handed triclinic cells.

## Never

- Import feature code into the extractor or run it from the drawing path.
- Move samples, wrap output vertices individually or add caps to cell joins.
- Generate expected results from either implementation under test.

## Status

Both CPU implementations match the independent shared vectors. Existing
prepared region fixtures are checked for scalar-level agreement, categorical
patch ownership and periodic oriented edge incidence. The march keeps drawing;
the CPU references remain outside its runtime dependency graph.

## Where it lives

- `web/src/engine/field-surface/reference.ts`: public CPU reference.
- `cavitas/field_surface.py`: numpy geometry reference for future export use.
- `tests/data/field-surface-vectors.json`: shared expected answers and provenance.
- `tests/field_surface_vectors.py`: independent rational construction.
- `web/scripts/field-surface.test.ts`, `tests/test_field_surface.py`: shared checks.
- `web/scripts/field-surface-fixtures.test.ts`, `field-surface-topology.ts` in
  that directory: prepared-field, vote and oriented periodic topology checks.
- `web/scripts/check-field-surface.sh`: complete reproducible reference gate,
  using the existing region preparation recipes before both test runners.

## Checks

Both implementations must reproduce every shared mesh and categorical tie.
The TypeScript checks also prepare the existing region fixtures with the march's
own field builder, evaluate vertices with its `tetrahedron` function, and check
periodic oriented edge incidence. Both component boundary checks remain clean.

Run `bash web/scripts/check-field-surface.sh` on the assigned test host. It
prepares the existing searched, moving (all four frames), disordered, sparse,
periodic-tube and acute-cell documents. TypeScript passes their prepared fields
and meshes to Python in ignored test output; Python compares every coordinate,
normal and region in canonical order at the shared tolerance, and independently
checks edge incidence. Normal unit suites need no generated scientific inputs;
the complete gate enables every optional prepared-document check explicitly.
The independent rational construction is regenerated in the Python gate too.
