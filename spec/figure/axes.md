# Figure: the axis display

## Demand

- An option for the 3-axis display with size and position adjustment: margin
  to the lattice box, size relative to the lattice box, top/bottom/left/right,
  or at a coordinate. *(user, 2026-09-30)*
- Literature axes (crystal a b c) by default, flexible for a custom viewpoint.
  *(user, 2026-09-30: "Use traditional literature axis if thats crystal abc and
  sometimes we use a custome viewpoint thus make it flexble")*
- The on-screen display is a bit too big: its size is a share of the view rather than a fixed number of pixels,
  and it disappears when there is too little room. *(user, 2026-11-20: "the current 3 axis size is a bit too big and
  should adopt a dynamic size (ie take ratio instead of absolute dimention, and disappear when the psace is too small,
  for example)")*
- A picture of the axis display alone, for a given cell and camera, with no
  atoms, bonds, unit cell or cavities, so one shared axes key can sit beside
  several figures on a slide whose own stills leave the display out. *(user,
  2026-10-30, for figures made with `save_frames([atoms], folder,
  camera_angles=(180, 0, 0), axes={"at": "box bottom-left", "labels": "abc",
  "size": 224}, theme="print", size="89mm", dpi=600)`: "remove the axes from
  each figure and export them once as their own picture")*

## Behaviour

- One setting, `axes` (`web/src/state/schema.ts`), and one Python keyword:
  `axes="top-right"`, `axes=False`, or
  `axes={"at": ..., "size": ..., "margin": ..., "labels": ...}`
  (`cavitas/studio/figure.py axes_setting`). Fields not named are defaults.
  Bottom left is the default placement. *(user, 2026-09-30)*
- `at`: a picture corner (`"bottom-left"`), a box corner (`"box top-right"`:
  outside the box's left or right edge, level with its top or bottom), or
  three fractional coordinates (the square is centred on that point).
- `size`: by default (`"auto"`, `unit: "view"`) 12 % of the scene's shorter
  side, held between 72 and 96 px, and not drawn at all on a scene shorter than
  320 px, where it would cover the structure it explains; `"20vmin"` for another
  share; a number of pixels; or `"25%"` of the lattice box's diagonal on screen.
  The 72 px floor keeps the rings' grab band wide enough to take, and the axis
  letters stay 12 CSS px at every size. A saved picture draws a share of the view
  at 112 px, as every still drew it before, so a figure made again comes out as
  it did whatever window it was made from; pixels and a share of the box are
  drawn as given. A device that remembered the old default, 112 px, reads it as
  today's default. `margin`: pixels from the square to the picture's edge or to
  the box.
- `labels`: `"abc"` (default, the lattice vectors), `"xyz"`, or three
  `(label, (u, v, w))` fractional directions. The triad always follows the
  camera; clicking an arm looks down it (`lookAlongDirection`), and `xyz`
  keeps the exact cartesian views.
- `axesPlacement` (`web/src/viewer/axes-layout.ts`) places the square on screen
  and in a picture. On screen a picture corner stays the stylesheet's, so the
  bottom-left square still steps past the rail and the list; a picture has
  neither. The picture draws the live triad's SVG (`axes-picture.ts`).
- An axis seen end on is drawn as the crystallographic symbol: ⊙ coming out
  of the page, ⊗ going into it, at full strength, with its letter on the side
  the other two arms leave free. The ring is the origin: the other two arms
  start at its edge and no other origin mark is drawn *(user, 2026-09-30)*.
- An axis within about 16° of the line of sight is drawn end on, not as an
  arrow: an arm shorter than `SHORTEST_ARM` (8 of the 29 units an arm reaches)
  is ⊙ or ⊗, and an arrowhead never takes more than `HEAD_SHARE` (35 %) of its
  arm, so no arm is a lone arrowhead on the origin *(user, 2026-10-01: "the
  arrow can look ugly at extreme angle", with a picture of b drawn so)*.
- Nothing is filled: the ring's middle and the arrowheads are outlines only
  *(user, 2026-09-30: "the dot and arrow filling should be transparent")*. *(user, 2026-09-30: "make it clear if c goes
  inside or outside the page")*
- No halo by default (`ink: "none"`); `axes={"ink": "white"}` draws one.
  *(user, 2026-09-30: "make white border of the 3 axis default off")*
- In a cropped picture, a corner placement stands diagonally past that corner
  of what the scene drew: its painted part `margin` pixels left of the leftmost
  atom and below the lowest (for bottom-left), measured from the pixels the
  triad paints, not its square. *(user, 2026-09-30: "the axis should be to the
  left of the most left atom and bottom of the most bottom atom with some
  margin")* Beside the lattice box stays available as `at="box ..."`.
- `center_box=True` (the `centerBox` setting, Export tab) widens a cropped
  picture so the lattice box has equal blank space left and right. *(user,
  2026-09-30)*
- Stills (`save_trace`, `save_frames`) leave it out unless `axes=` is given.
- `cavitas.save_axes(target, "axes.png", **figure keywords)` writes the
  display alone: the triad a still with the same camera, `axes`, `theme` and
  `size` draws (same arrows, colours, glyphs, pixel for pixel at the capture
  density), the scene never drawn, cut to its painted pixels plus `margin`, on
  a clear ground. `target` is what `save_frames` takes, or a bare cell (a 3x3
  matrix, an `ase.cell.Cell`, a pymatgen `Lattice`). `axes` defaults to shown
  and `axes=False` is refused; `at` does not matter, since the picture is the
  display alone.
- A size in millimetres puts the key at the print scale of the figure
  `save_frames` writes of the same target with the same keywords and no axis
  display: that figure is drawn once (not written), trimmed as `save_frames`
  trims it, and the key is resampled by the same factor and stamped with the
  same dpi, so laid out at their dpi the key and the figure agree. A bare cell
  has no figure to measure, so a millimetre size with one is refused by name.
- A bare cell's key agrees with its structure's to a pixel, not exactly: the
  display keeps the sub-pixel place it has in the still, and that follows the
  framing of what is drawn. *(from code, 2026-10-30)*
- The panel's Scene tab has an Axes fold: Show, Labels, Place, Corner or Point,
  Size in % of view, px or % of box, Margin.

## Status

- The on-screen default changed from x y z to a b c.

## Where it lives

`web/src/viewer/axes-layout.ts`, `Axes.tsx`, `GizmoFace.tsx` (`names`),
`gizmo.ts` (`armsFor`), `camera.ts` (`lookAlongDirection`), `axes-picture.ts`,
`panels/AxesFold.tsx`, `lib/snippet.ts` (`pythonAxes`), `state/defaults.ts`;
`cavitas/studio/movie.py` (`save_axes`).

## Checks

`web/scripts/figure.test.ts`, `tests/test_figure.py`, `tests/test_save_axes.py`.
