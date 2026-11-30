# Figure: coordination polyhedra and their colour

## Demand

- Draw coordination polyhedra (e.g. AlO6 octahedra) in a chosen colour instead
  of their central atom's element colour. *(user, 2026-10-22: "ask a subagent
  to add octahedron with color", about a picture where every atom is drawn one
  grey with a part's `color`, and Al's #bfa6a6 octahedra barely stand out from
  the #a0a0a0 atoms)*
- `show_polyhedra=True` draws a solid on each framework node, built from the
  atoms bonded to it; `polyhedra_opacity` is how solid it is drawn *(from code)*.
- Different polyhedra in one scene in different colours, and some not drawn.
  *(user, 2026-10-22, on a scene of AlO6 octahedra around one formate, after
  the scene-wide `polyhedra_color` landed: "I asked for octahedral color u did
  not change, maybe this is because it does not support yet? all octahedral are
  yellow now"; wanted the 2 octahedra next to a reference formate in one colour,
  the next 10 in another, the next shell in a third, and the rest of the
  framework's octahedra in a neutral colour or not drawn)*

## Behaviour

- `polyhedra_color="#4f9dde"` (browser `polyhedraColor`) draws every
  polyhedron in that one colour. Unset (`null`, the default) keeps each
  polyhedron in the colour of the atom at its centre.
- The value is `#rrggbb`; anything else is refused in Python by name
  (`polyhedra_color must match ^#[0-9a-fA-F]{6}$ or be None`). It is drawn as given: the palette filter
  (`saturation`) changes element colours only, as with a part's own `color`.
- A part may carry `polyhedra_color` (`'#rgb'` or `'#rrggbb'`, normalised to
  `#rrggbb` like the part's `color`; browser `style.polyhedraColor`): every
  polyhedron whose centre atom is in that part is filled in that colour.
  Precedence: the part's `polyhedra_color`, then the scene's `polyhedra_color`,
  then the centre atom's element colour.
- A part may carry `polyhedra` (`True` or `False`, default `True`; browser
  `style.polyhedra`): `False` leaves out the polyhedra centred on the part's
  atoms, so the framework's atoms can be shown with only the octahedra that
  matter. Anything but a bool is refused by name.
- Both keys go by the centre's site, so every periodic copy of a polyhedron
  answers to its part as the part's other style keys do *(from code)*. A part's
  atoms may be in no polyhedron's centre (a guest), and then the keys draw
  nothing *(from code)*. The panel has no control for them; "Copy this view as
  Python" writes them back *(from code)*.
- Structure tab, Polyhedra fold: a "One colour" toggle (on starts at the first
  node's element colour, so turning it on changes nothing until a colour is
  picked) and a colour square beside "Colour" while it is on.
- The WebGL and WebGPU paths draw the same meshes (`hullMeshes`), so both take
  the colour. *(2026-11-29)* WebGPU sends a hull that follows the played frame as its triangles' sites and offset
  places, 16 bytes a triangle (`gpu/hull-corners.ts`, `rendering/md60.md`): on M2, 11 MB on the card where it was 156. The 3D model export (`export.py`, `panel_export.py`) draws no
  polyhedra.

## Where it lives

`web/src/state/schema.ts` (`polyhedraColor`), `web/src/viewer/shapes.ts`
(`hullMeshes`, the part's keys too), `cavitas/studio/parts.py` (the part's
keys), `web/src/viewer/Viewport.tsx` (`polyhedraKey`),
`web/src/panels/tabs/StructureTab.tsx`, `cavitas/studio/web.py` (`_refusal`).

## Checks

`web/scripts/polyhedra-color.test.ts` (scene and part colours, precedence,
`polyhedra: false`, periodic copies), `tests/test_viewer_parts.py`
(`test_part_polyhedra_keys_are_stored_in_the_browser_s_spelling`, refusals),
`tests/test_viewer_polyhedra.py`
(`test_one_polyhedron_colour_reaches_the_view_s_settings`), and
`cavitas/studio/web.py` `_refusal` for a value that misses the schema's pattern.
