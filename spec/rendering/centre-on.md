# Rendering: which point the cell is drawn around

**Retired 2026-10-01 by `lattice-window.md`** (the box as a sliding window, drawn
as `ase.build.cut`; the user chose the pure window over whole pieces). Kept for
the demands and the designs tried, so they are not built again.

## Demand

- A mode that uses the lattice border as the centre: the corner where the
  periodic boundary cuts the structure is drawn in the middle of the picture,
  and the structure is shown whole around it. *(user, 2026-09-30: "check if
  cavitas can have a mode, that uses the lattice border as the center, and use
  the lattice border to the center"; then "design about it and add it")*
- Redraw the lattice by shifting it, so a middle layer can be seen: e.g. the
  formate C44 and its H by the edge, "I want to see C44 by the ac plane,
  basically the center formate C atom". *(user, 2026-10-01)* Chosen the same
  day: a fractional point, plus a site form that names the point by a face.
- "Proper structure after the cut": a linker cut by a face is drawn whole,
  stopping at the metal nodes; no atom floats without its bonds. *(user,
  2026-10-01: "the fuck, bonds are missing … I want proper structure after the
  cut"; chose "whole linkers")*
- No copies, nothing stray: *(user, 2026-10-01, on pictures where C44 was drawn
  twice and bare Al stood outside the box: "the cut is not clean. Cut is so that
  viewpoint have no obstacle and now we have extra atom outside of lattice")*
- The box moves, the structure does not: *(user, 2026-10-01, on a clean slice
  that cut formates in two at the faces: "只是lattice box position change not
  cropping atoms … u should attach the rest of the structure at the end of the
  lattice. Make sure u check with ase or pymatgen")*. Each piece once, whole;
  the part of a linker past a face stays attached to it.
- A clean cut: *(user, 2026-10-01, on half sticks left at the faces: "A cut is a
  clean cut, means no bond for a unit cell edge")*. No bond is drawn from a
  piece to one drawn apart from it.
- It holds for a repeated structure too. *(user, 2026-10-01: "We also have plot
  repeating struxture hope ur code survive on that")*
- The slice is to be driven live from the UI later *(user, 2026-10-01)*, so it is
  computed in the page, not in Python.

## Behaviour

- One setting, `centerOn`: `"cell"` (the default), `"corner"`, or a fractional
  point `[u, v, w]`, the point drawn at the middle of the cell under study,
  which spans that point ± ½ (`"cell"` is `[½, ½, ½]`, `"corner"` `[0, 0, 0]`).
  Python spells it `center_on=`; the panel has a Cell / Corner / Point switch
  in the Repeat fold, and Point shows the three numbers.
- Python also takes `center_on={"sites": [...], "face": "ac"}`
  (`cavitas/studio/cell_origin.py`): the sites, each with the rest of its linker
  (bonded atoms once every bond to a metal or metalloid is set aside), whole by
  minimum image from the first, stand inside that face (`bc`, `ac`, `ab`: the
  face crossed by a, b, c) on the vector's + side, the face in front when
  looking down it; `"side": "low"` uses the − face. The face goes where pymatgen
  puts a slab termination, half way across a gap between atoms along its
  normal: the first gap past the linker's outermost atom that leaves 0.3 Å
  (`FACE_GAP_A`) clear on both sides, or the widest. The other two coordinates
  stay ½. On ALF, C44 and its H at the ac face give `(0.5, 0.361947, 0.5)`, the
  formate 0.81 Å inside the face and every atom 0.47 Å from it.
  It is resolved to a point before the setting is validated, and refused by
  name for an unknown face or side, no sites, or a site the structure lacks.
  A trace takes a point only: its sites are the stacked layers'. It is a figure setting, like `repeat`: it comes from the call or the
  default on every run and is not remembered on the device.
- **Cell** is the picture cavitas has always drawn: the cell under study spans
  fractional 0 to 1 on every axis.
- **Corner** moves the cell under study to fractional −½ to ½ on every axis, so
  its centre is a lattice corner. Nothing about the structure changes; only
  which periodic image of each thing is drawn:
  - the structure is cut into pieces (`bondedPieces`, `viewer/origin.ts`): each
    guest; each linker, the atoms still bonded once every bond to a metal or
    metalloid (`metalSites`) is set aside, assembled whole along the bonds'
    images; each metal alone. A piece that reaches one of its atoms at two
    images (an organic net with no metal) runs on through the lattice and is
    split into single atoms;
  - every piece is drawn once, whole, in the image that puts its centroid
    inside the moved cell; a centroid on a face (to 1e-6) goes to the cell whose
    low face it is. So every site is drawn exactly once, as an image of itself,
    and the part of a linker a face passes through is drawn attached to it
    past the face, at most a piece's reach from its centroid (1.1 Å for a
    formate). In a repeat every cell of the block is drawn this way, so the
    pieces meet across the inner faces;
  - in a sequence an atom keeps one image for the whole run, chosen from the
    middle of where it travels, so nothing jumps a cell during playback;
  - nothing is added to finish a bond, and a bond between two pieces drawn
    apart (a metal–ligand bond at an outer face of the block) is not drawn:
    the cut is clean. Every bond whose two atoms are drawn is drawn, whatever
    "Complete bonds across faces" says;
  - periodic context stays the fill layer: on "auto" a single structure adds
    nothing, moved or not; a sequence keeps its copies so a moving body stays
    continuous; "manual" adds the `boundary_padding` shell;
  - the cell edges, the repeated cells, the cavity markers (and their copies
    across the new faces), the polyhedra and the declined-contact dashes all
    move with it;
  - the camera fits, turns about and holds the moved cell, so a step between
    two members stays registered.
- Corner mode draws through periodic context (`viewer/periodic-context.ts`),
  whatever `periodicContext` says, because that path already places each atom
  in an image of its own.
- A cavity copy across a new face uses reach = the cavity's radius + 0.3 Å,
  which is `boundary_cavity_tolerance`'s default in `cavitas/studio/document.py`;
  the document does not carry the tolerance a call may have changed.

## Never

- Translating the whole picture by half a cell. That moves the camera, not the
  boundary, and the atoms cut by the face stay cut.
- Completing only the far atom of a cut bond. At a moved face that leaves a
  formate as a lone C or H with one stick, and an atom on a face whose copy
  lands across the new face with no bond at all (H9 of `AlH3(CO2)3.cif`).
- Placing atoms one by one and growing linkers from the completion atoms
  (`bdf42d2`): a formate the face tore was completed on both sides, so C44 was
  drawn twice, and each completed Al–O bond brought a bare Al outside the box
  (204 atoms drawn for 104 sites on the ac cut).
- Clipping at the faces, as `ase.build.cut` does: every atom inside, but
  formates cut in two. Half sticks at the faces: "traces of broken bonds".
- Rewriting the document's coordinates. Positions stream per frame onto the GPU
  unchanged (`gl/positions.ts`); the image is a constant per drawn row, which
  is what `Entry.offset` already is.

## Status

- The plain `"cell"` view does not draw through periodic context, so it keeps
  the one-bond completion; the whole-piece rule applies to every moved cell.
- Why not ASE or pymatgen (checked 2026-10-01, ase 3.29.0): `ase.build.cut`
  wraps each atom into the new cell on its own (no pieces, and `origo` picks
  the face an on-face atom lands on by its last digit); pymatgen's
  `SlabGenerator.gen_possible_terminations` finds a cut between planes of atoms
  but builds an N x N distance matrix, and
  both are Python, which a live slice in the page cannot call. The page does
  it in O(sites + bonds), cached per document and origin. Both are the check
  instead (`cut.test.ts`).

- A followed cavity band keeps comparing its copies with the ones Python
  wrote for the unmoved cell (`CavityLayer.sameCopies`), so in corner mode a
  cavity that drifts across a new face may keep a stale copy until a rebuild.
- `export_scene` (a model written from Python with no browser) ignores
  `center_on`; a model saved from the panel follows it.
- In a list of members, completion atoms are recomputed from the drawn
  member's own bonds, not from the union over the list that Python writes
  into `periodicContext.required`.

## Where it lives

- `web/src/viewer/origin.ts`: the moved cell's origin and each site's image.
- `web/src/viewer/origin.ts` `bondedPieces`, `siteHomes`: the pieces and
  where each is drawn.
- `web/src/viewer/periodic-context.ts`: the entries and the sticks.
- `cavitas/studio/cell_origin.py`: the site form; `cavitas/studio/document.py`
  writes `metalSites`.
- `web/src/viewer/shapes.ts`: cell edges, markers, polyhedra, dashes.
- `web/src/viewer/frame.ts` (`latticeBlockCentre`), `web/src/viewer/Viewport.tsx`.
- `web/src/panels/tabs/StructureTab.tsx`: the switch.

## Checks

- `web/scripts/centre-on.test.ts` (corner, a point, the per-origin cache, a
  linker cut by a moved face), `tests/test_cell_origin.py`.
- `web/scripts/cut.test.ts` on the empty ALF cell (`cut.fixture.json`, written
  by `tests/test_viewer_cut_fixture.py`), cut at the ac, ab and bc faces: 104
  atoms for 104 sites, none added; each an image of its own site in pymatgen's
  cell and, modulo the cell, in `ase.build.cut`; 24 formates and 8 Al whole,
  centroids inside, every metal inside, overhang under 1.2 Å; every stick
  between two drawn atoms at the bond's own length, none to an atom not
  drawn; the named formate whole inside. Repeated 2 x 2 x 2: 832 atoms once
  each, and the only bonds left out are those whose far piece lies outside
  the block.
