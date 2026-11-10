# Figure: shapes placed by hand, with a text label

## Demand

- **An indicator at a point.** *(user, 2026-10-29: "see if cavitas allows manual insertion of small sphere as
  indicatory thing ... adding shape, with text label")* For the 55i method figures: the density peaks I–IV marked with
  a small sphere and a label in a still.
- **General, not spheres.** *(user, 2026-10-29: "can u make it general, instead of 'sphere' make it shape")*
- **Every shape takes a label.** *(user, 2026-10-29: "remember to have text label support to all shapes")*
- **Coloured lines for interactions, as geometry insertion.** *(user, 2026-11-04: "can cavitas plot specialized
  lines, ie, colored lines, and then with color label to represent these interactions? if it cannot, treat them as
  part of the geometry insertion")* The interactions are guest–host contacts ProLIF finds in a MOF (a C–H···O
  hydrogen bond between a CO2 oxygen and a linker H, a C···F contact between the CO2 carbon and a pillar F): a
  segment between two atom positions, a colour per interaction type, and a legend mapping colour to label
  (`figure/legend.md`). Solid and dashed, the dashed for non-covalent contacts, and the key names `from`, `to`,
  `width`, `style`, `dash`, `gap`, `label` are inferred, not the user's words.
- **A translucent mesh is whole from every side.** *(user, 2026-11-04, on a translucent IGM isosurface in front of a
  CO2: "fix that looking behind the green thing it got transparent")* Seen from behind, or where the sheet folds over
  itself, parts of it vanished to the background.
- **Smooth, and coloured smoothly.** *(user, 2026-11-04, same surface: "u can see the zigzag, while fixting the
  transparency problem, also add smoothing so that it can look good")* The zigzag was the faceted shading of a fine
  marching-cubes mesh, and the jagged borders between the colour groups the caller had split the faces into to colour
  the surface by sign(λ2)ρ. The keys `shading` and `vertex_colors`, and how a coloured mesh shows in the legend, are
  inferred, not the user's words.

## Behaviour

- `shapes=` on `View` (so `save_frames` and `stills`): one dict or a list. `at` is cartesian Å, where the atoms stand.
  `shape` is `sphere` (default), `cube`, `octahedron`, `tetrahedron` or `mesh` (`vertices` Å from `at`, `faces`
  three corner indices each); `size` the circumradius in Å (0.3); `color` (`#3b3b3b`); `opacity` (1).
- Python builds each solid's triangles: a sphere as an icosahedron split twice (320 triangles, normals radial), the
  others flat, each face wound anticlockwise seen from outside and its normal turned away from the middle.
- Drawn once where it is put, whatever box, repeat or cut the scene shows, in the polyhedra's layer: lit and fogged
  as the polyhedra are, in every renderer and in pictures. A solid and a line show their front faces only (closed and
  convex, one layer a pixel).
- **A mesh is drawn on both sides**, in the winding the caller gave: an isosurface is a sheet that folds over itself
  and stops at its edges, so it has no outside to cull by. A face seen from behind is lit by its normal turned to
  the eye. Python no longer turns a mesh's faces away from its middle, which on a folded sheet flipped faces at
  random and, with only front faces drawn, cut streaks out of it.
- **A translucent mesh is drawn back to front.** It writes no depth (so the atoms and the folds behind it show
  through, and two layers lay down twice the colour of one), and its triangles are put in order of the depth of their
  middles, farthest first, before every draw whose view has turned (`gl/back-to-front.ts`). Chosen over the
  alternatives because it is exact for the layered sheets an isosurface makes and cheap: a counting sort, linear in
  the triangles, and only when the view turns. A depth
  pre-pass would show only the nearest layer, so a fold would not darken and nothing behind the front fold would show;
  weighted blended order-independent transparency needs float render targets and a second composite pass in both
  renderers and is only approximate. Where two triangles cross or meet edge on, their middles can order them wrongly
  along that line: on the test fold, 10 pixels of 3,925. An opaque mesh writes depth as before and needs no order.
- **Smooth by default**: `shading` is `"smooth"` (each corner's normal the area-weighted mean of the faces that share
  its vertex, so a fine isosurface reads as one curved sheet) or `"flat"` (each face its own normal). A mesh whose
  faces share no vertices is flat either way. Solids and lines keep the shading they had: the sphere and a line's
  side are smooth, the other solids and a line's ends flat.
- **`vertex_colors`** on a mesh: one colour a vertex, N × 3 RGB in 0–1 or N `#rgb` / `#rrggbb` strings, blended
  across each triangle and drawn in place of `color`. A count that is not the number of vertices, a fourth (alpha)
  column, values outside 0–1 or another string is refused by name. A coloured mesh that carries `label` must give
  `color` too: that is its legend swatch, a disc as for a solid. `shading` and `vertex_colors` on a solid or a line are
  refused by name. The depth cue's range includes each shape as a sphere of its circumradius; the opening framing
  (`Fit All`) does not, since it frames the drawn cells alone (`spec/figure/picture.md`).
- **Text**: `text`, `text_size` (12), `text_color` (the picture's ink), `text_halo` (the border's colour: the
  picture's ground, white on the default ground; `None` for none), `text_halo_width` (its reach in CSS px; 0.16 em,
  twice a `text=` label's, so it reads over a dashed line and the atoms), `leader` (True), on every shape. In a
  picture set by the `text=` label placement (`figure/labels.md`) with the shape as its group: beside it or on a
  leader, clear of arrows and other labels, `$...$` math; with `leader=False` centred on the shape (a line's on its
  middle). Drawn live too, centred on the shape (`figure/live-text.md`), and `\n` starts a new line there and in
  pictures. Other labels keep clear of shapes. *(The border was the ground at 0.08 em before 2026-11-04, and
  `leader=False` kept the text beside the shape touching it.)*
- Unknown keys, an unknown shape, a missing `at`, a mesh face naming a missing corner or with no area, a size or
  opacity out of range: refused by name.
- **Line**: `shape="line"`, `from` and `to` cartesian Å, drawn exactly as given: a line whose atoms stand across a
  periodic boundary is the caller's to unwrap, and cavitas draws no image of it. `width` the diameter in Å (0.1),
  `style` `"solid"` (default) or `"dashed"`, `dash` and `gap` in Å (0.2, 0.15), stretched alike so the line starts
  and ends on a dash. Python builds each dash (or the whole solid line) as a closed round rod of 12 sides with
  flat ends, radial normals on the side, so a line is drawn, lit, fogged, framed and labelled exactly as the other
  shapes are: the framing and the labels take it as the ball round its middle, half its length plus half its width.
  `at`, `size`, `vertices` or `faces` on a line, and `from`, `to`, `width`, `style`, `dash` or `gap` on a solid, are
  refused by name; so are a missing end, two ends at one point, a width, dash or gap not above 0, another style.
- **Legend label**: every shape takes `label`, the words `legend={"shapes": ...}` sets beside its colour
  (`figure/legend.md`). Checked as `$...$` math when the shape is given, so bad math is refused at `shapes=`.

## Status

- A line's label ball is as large as half the line, so a long line keeps other labels further off than its rod needs.
- No panel control: Python only, as for the other shapes.

## Checks

`tests/test_shapes.py`: each solid within its size of `at`, normals outward, refusals; a line's rods between its
ends, within half its width of the segment, windings outward, the dashes' count and equal gaps, every line refusal; a
mesh in the caller's winding, two-sided, one normal a vertex when smooth and one a face when flat, vertex colours
from RGB and hex, every mesh-key refusal.
`tests/test_shape_meshes_drawn.py` (pictures, pixels counted): a translucent folded sheet over an opaque ball from
the front and from behind has no background pixel inside its silhouette (2,186 of 6,724 before the change, from the
front), its two-layer part more saturated than its one-layer part (green excess 75 against 50 from the front, 32
against 22 from behind; before, 50 against 0 and 23 against 22), and the ball changes the pixels under both layers;
reversing the order the faces are given changes under 1 % of the sheet's pixels; a smooth sphere's largest
neighbour-to-neighbour step inside it is under half a flat one's (6 against 21); vertex colours run blue to red
across a square with no step above 5 %.
`web/scripts/back-to-front.test.ts`: the depth order, every triangle kept once, the attributes rewritten when the
view turns and left alone when it does not, a mesh's sides and colours carried to the layer.
`web/scripts/placed-shapes.test.ts`: the triangles decoded where Python put them; one label per shape with text, its
group the shape. `web/scripts/shape-lines.test.ts`: three lines' rod counts (8, 1 and 5), every corner within the
segment's reach, the ball and label at the middle.
