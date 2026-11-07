# Figure: naming atoms, and a border round them

## Demand

- Select any atom and give it a border. *(user, 2026-10-01: "check if we can
  select any atom to give it border")*
- The C, the H and the bond between them can be chosen together. *(user,
  2026-10-01: "C and H and their bond between can be chosen. I think the code
  logic are there already")*
- Chosen in Python, naming the carbon and adding the H bonded to it. *(user,
  2026-10-01)*

## Behaviour

- `parts={name: {"sites": ..., ...}}` names atoms; `sites` is `"guest"`,
  `"framework"`, `"all"` or a list of indices *(from code)*. An atom belongs to
  at most one part; two parts claiming one are refused *(from code)*.
- `with_bonded` adds the neighbours of those sites along the scene's own bonds:
  an element, a list of elements, or `True` for every neighbour. One that adds
  nothing is refused by name.
- A part is outlined by default: one stencil silhouette round the union of its
  atoms and the sticks both of whose ends it holds, so `{"sites": [44],
  "with_bonded": "H"}` outlines C44, its H and the C–H bond *(from code)*.
  `edge_color`, `edge_width` (Å), `edge_opacity`, `edge_through`, `edge_group`,
  `edge=False` *(from code)*. The outline is drawn on the part's periodic and
  completion copies and in stills *(from code)*.
- **A border never removes a bond** *(user, 2026-10-01: "mother fucker the
  bond is gone. now u should reflect this back from first principle")*. Every
  bond the rule perceived is drawn, whatever parts its ends are in. A bond from
  a part to the rest is drawn by the rest (its opacity and radius), so the
  outline keeps to the part's own atoms and sticks; between two parts, by the
  first end. Only a guest against a wall is still undrawn, because that pair
  is a contact, not a perceived bond.

- `edge_through="parts"`: the border shows through every atom that is in no edged part, as `True` does, and is
  hidden where an edged part nearer the camera stands: that part's atoms and border cover it. Each part keeps its
  own outline; `edge_group` behaves as before. *(user, 2026-10-05: two formates one in front of the other down the
  view, "the front molecule's atoms and the front molecule's border must cover the back molecule's border wherever
  they overlap on screen", while the framework still hides neither border)*. Nearer is decided per pixel: the
  border is hidden exactly where an atom or stick of another edged part, or that part's border, is nearer the
  camera than the border at that pixel; where two borders cross, the nearer one is drawn *(user, 2026-10-05: two
  nearly coplanar formates interpenetrating on screen had the farther one's border drawn over the nearer one's
  atoms under the earlier per-centre ranking; asked for per-pixel occlusion)*. Mechanism *(from code)*: before
  the scene is drawn, every drawn unstacked edged part's silhouette, widened by its own border width, is drawn into
  a depth texture of its own that holds no framework, and a `"parts"` border fragment behind that depth is dropped
  (`gl/parts-depth.ts`); the stencil still keeps a border off its own part. The depth is sized from the window the
  frame is drawn in once the pass hands the canvas back, which three floors, not from the current viewport, which
  it rounds: at a density leaving a fraction of a pixel (1200 CSS px at 3.149) the two differed by a pixel and half
  of each border was dropped *(from code, 2026-10-08; `tests/test_still_page.py`)*. A border's depth is the front surface
  of its widened atom, so a border that lies within the border width of another part's atom surface is hidden by
  it *(from code)*. A stacked part keeps its `stack` order and takes no part *(from code)*. Any other value of
  `edge_through` is refused by name *(from code)*. `True` and `False` draw exactly as before.

- `edge_copies="one"` outlines one whole drawn copy of each molecule of the
  part (a molecule: the part's sites joined by the scene's bonds; whole: every
  site once), preferring the copy with the most atoms of the central window,
  then the fewest completion atoms, then the first drawn; the part's other
  drawn atoms keep its fill and lose the edge. Motion marks on its atoms stand
  on that copy. A molecule with no whole copy drawn keeps the edge on every
  piece, and `save_frames` warns. Default `"all"`. *(user, 2026-10-03: on three
  slides "a copy at the opposite face is drawn half (only its O and C) and
  outlined, beside nothing"; opt-in, chosen the same day)*

- `color` (`'#rgb'` or `'#rrggbb'`): every atom of the part is drawn in that one colour instead of its element's,
  and so is each stick's half at one of its atoms, whichever group draws the stick; anything else is refused by
  name. *(user, 2026-10-22, on a framework picture outlined by formate: "each atom should have color option, just
  re-color all atom to same color", "when I say gray I dont even care elements thus jsut make them one color
  gray")*. All atoms one colour is a part for each outlined molecule and one for the rest, all given the same
  `color` *(from code: an atom belongs to at most one part)*. The colour is carried in the atom and stick rows, so
  the WebGL, WebGPU, splat and sub-pixel coverage paths draw it alike *(from code)*; a mixed-occupancy site in a
  coloured part loses its sectors to the one colour *(from code)*.

- `polyhedra_color` and `polyhedra`: the colour of, and whether to draw, the coordination polyhedra centred on the
  part's atoms *(user, 2026-10-22: "I asked for octahedral color u did not change ... all octahedral are yellow
  now")*. What they do and their precedence is in `polyhedra.md`.

## Never

- Dropping the stick between two atoms because they fall in different drawing
  groups. It generalised the guest-against-wall rule "for every way two atoms
  can differ", so naming C44 to give it a border took away both its C–O bonds
  and left the formate hanging off the framework. Which bonds exist is
  chemistry, decided in Python; a part is appearance and changes no bond.

- Selecting by a label a project gave an atom (C44). Labels are the project's
  vocabulary and differ between files of one framework; an index names the
  atom of the file it was read from, checked by fingerprint.

## Status

- Parts are named in Python. The Selection tab (`spec/panel/selection-tab.md`)
  picks and finds atoms to measure them; it makes no part and draws no border.

## Where it lives

- `web/src/viewer/periodic-context.ts` (`soleCopies`, `edge_copies="one"`).
- `cavitas/studio/parts.py` (what a part is), `cavitas/studio/part_select.py`
  (selectors, `with_bonded`), `cavitas/studio/document.py` (resolved after the
  bonds), `cavitas/studio/part_edge.py` (the `edge*` keys),
  `web/src/viewer/rows.ts` (`color`: the atom and stick row colours), `web/src/viewer/gl/scene.ts` (the stencil outline),
  `web/src/viewer/gl/edge-depth.ts` (which borders and parts take part in `edge_through="parts"`),
  `web/src/viewer/gl/parts-depth.ts` (the parts-only depth pass and the border test that reads it).

## Checks

- `tests/test_viewer_parts.py`; `web/scripts/edge-depth.test.ts` (which borders and parts take part, the read window, the shader edit); `web/scripts/parts.test.ts` (a part splitting an
  atom off keeps the stick, drawn by the group outside the part).
- `tests/test_viewer_parts.py::test_part_color*`; `web/scripts/parts.test.ts` (a coloured part's atoms and its
  sticks' halves, a stick from the rest into the part).
- `web/scripts/edge-copies.test.ts` (a formate cut by a face: the whole copy
  outlined, the half at the opposite face not; every piece outlined when no
  whole copy is drawn); `tests/test_arrows.py` (a mark on the outlined copy,
  and the warning).
