# Motion arrows

Arrows on a picture show which way each atom moves at the frame shown:

```python
import cavitas

cavitas.save_frames(cavitas.Trajectory.read("band.extxyz"), "figure",
                    frames=[12], arrows=True, camera_projection="orthographic")
```

`arrows=True` puts an arrow on every atom moving at least half as far as the
fastest one at that frame. The direction is the tangent there: from frame 11 to
frame 13.

- **Motion in the page** is an arrow, foreshortened as the camera sees it and
  wider at whichever end is nearer you.
- **Motion more than 60° out of the page** is a ring on the atom, with a dot
  for motion towards you (⊙) and a cross for motion away (⊗).

Each arrow keeps its direction and goes wherever the picture is emptiest next
to its atom. It starts from the rim ahead, from the rim 45° to either side, or
lies beside the atom, whichever covers the fewest atoms, bonds and other
arrows with its whole painted shape, and widens a cropped picture least. The
atom's own bonds, and a neighbour touching it, don't count where the arrow
leaves the atom. Text labels (`labels.md`) are placed after the arrows and keep
clear of them.

## Choosing atoms

```python
arrows=True                          # the moving atoms
arrows="H"                           # an element, or the name of a part
arrows=[20, 21, 22]                  # site indices
arrows={"sites": "H", "color": "#d1495b", "size": 1.4}
arrows=[{"sites": [20, 21]}, {"sites": [44], "style": "line"}]   # one spec each
```

`arrows=[]`, like `False`, is no arrows. Sites and numbers may be numpy's.

## Options

| Key | Default | What it does |
|---|---|---|
| `sites` | `True` | which atoms: `True`, an element, a part name, or indices |
| `style` | `"solid"` | `"solid"`, `"dart"` (slimmer, notched head) or `"line"` (open head) |
| `color` | `None` | any CSS colour; `None` is the picture's ink, or the part's border colour |
| `size` | `1.0` | multiplies stroke, head and halo |
| `length` | `1.1` | arrow length in Å before foreshortening |
| `margin` | `3` | pixels of air between the atom and its arrow or ring |
| `orientation` | `"forward"` | `"forward"` points where the atom goes; `"backward"` where it came from |
| `place` | `"auto"` | `"ahead"` or `"beside"` instead of choosing |
| `overlap` | `True` | allow arrows over atoms where nothing clearer is free; `False` keeps clear of atoms in front (see below) |
| `merge` | `12` | pixels within which two alike marks are drawn once; `False` draws every one |
| `direction` | `None` | a world vector drawn instead of the tangent; the scene then needs no neighbouring frames |
| `foreshorten` | `True` | `False` draws an in-page arrow flat: its screen direction, the full `length`, no taper (dot or cross still past 60°) |
| `tail` | `None` | `[right, up]` angstrom in the camera's plane from the atom's centre: where the arrow starts, or where a dot or cross stands, no placement search |
| `ring` | `None` | a dot or cross's ring radius in CSS pixels, the same on every atom; with `ring` or `tail` the symbol draws its own ring instead of borrowing the part's border |

Every arrow has the same length on purpose: NEB images are spaced evenly, so
the gap between frames is not a speed.

## A plan made elsewhere

A caller that decides its own marks gives them outright, one spec per site:

```python
arrows=[{"sites": [28], "direction": [0, -1, 0], "foreshorten": False, "tail": [0.0, -0.9], "length": 1.2, "merge": 0}]
```

cavitas then paints: no tangent, no placement search, and every arrow is `length` long on the page. A picture's own
marks are read back with `window.cavitas.arrows("painted")`: the marks the last saved picture inked, recorded only once
they are on it, in the page's CSS pixels (y down) on the uncropped picture. Multiply by the picture's width over the
page's width to reach picture pixels; an enlarged capture (`scale=2`) reports the same numbers as `scale=1`.
`window.cavitas.arrows()` with no argument is the plan for the canvas as it stands.

A scene with one frame draws only the specs that give `direction`; the rest are listed as omitted.

A dot or cross planned the same way stands beside its formate rather than on the atom, one size on every slide:

```python
arrows=[{"sites": [28], "direction": [0, 0, 1], "tail": [0.9, 0.0], "ring": 9, "merge": 0}]
```

Its ring is drawn in the mark's colour even when the atom wears a border; `arrows("painted")` gives its centre as
`tail` and its radius as `ring`, in the page's CSS pixels. Without `ring` and `tail`, a dot or cross sits on its atom
and an outlined atom's border serves as its ring, as before.

## A legend

`arrow_legend=True` sets what the marks mean on the picture, beside the structure:

```python
cavitas.save_frames(band, "out", frames=[12], arrows="H", arrow_legend=True)
cavitas.save_frames(band, "out", frames=[12], arrows="H",
                    arrow_legend={"corner": "bottom-left", "place": "inside", "labels": {"arrow": "formate turns"}})
```

| Key | Default | What it does |
|---|---|---|
| `corner` | `"top-right"` | `"top-left"`, `"top-right"`, `"bottom-left"` or `"bottom-right"` of the drawn structure |
| `place` | `"outside"` | `"outside"`: beside the structure, `gap` off its left or right edge, level with its top or bottom; `"inside"`: within its box at that corner; `"alone"`: the saved picture is the legend by itself, just its size, nothing else drawn, to set on a page apart from the structure (its glyphs still take the picture's marks, so plan the same arrows) |
| `gap` | `8` | CSS pixels between the legend and the structure's box |
| `size` | `12` | type size, CSS pixels |
| `labels` | arrow: "motion in the page", toward: "out of the page (towards you)", away: "into the page (away from you)" | any of `arrow`, `toward`, `away` to reword |
| `layout` | `"column"` | `"column"` stacks the rows; `"row"` sets them side by side on one line, as a figure's shared legend |
| `kinds` | `"inked"` | the rows: `"inked"` lists each kind the picture inks; a list such as `["arrow", "toward", "away"]` lists those whatever it inks, a kind it does not ink drawn in its first mark's colour, style and size |

To put the arrow key in one picture with the cavity colours, the atoms or your own text, use `legend={"arrows": {...}, ...}`
([legend.md](legend.md)); it takes `labels`, `kinds`, `layout` and `size` from this table.

It lists only the kinds the picture inks, each glyph drawn like the picture's first mark of that kind, unless `kinds` names others. `False` or
`None` is no legend (the default); `View(..., arrow_legend=...)` carries it in the scene, and `save_frames(...,
arrow_legend=False)` turns a scene's legend off for that call. A cropped picture grows to keep the legend, and so does every still of
`save_frames` unless `crop=False`; an uncropped one holds it inside the canvas. `window.cavitas.arrows("painted")["legend"]` gives where it stood
(`left`, `top`, `width`, `height` in the page's CSS pixels on the uncropped picture) and which `kinds` it lists.
An `outside` legend and the axis display at the same corner can meet; give them different corners.

## Two atoms, one arrow

Two atoms standing within `merge` pixels of each other on screen and moving the
same way get one arrow: the same kind of mark, within 20° on screen and 30° out
of it. The arrow goes on the one more in view, in their mean direction, and
`window.cavitas.arrows()` lists both sites under it. A ⊙ beside a ⊗ is never
merged, since that pair is two opposite motions. `merge=False` draws every
arrow; `merge=20` widens the reach.

## Keeping arrows clear of atoms

With `arrows={"overlap": False}` an arrow moves beside its atom when the way
ahead is hidden, a stretch behind atoms in front is drawn as an outline, and an
atom at least 90% hidden gets no arrow. `save_frames` then warns, for example
`frame-00000.png: no arrow for site 21: hidden behind atoms in front (100%); give it a part with edge_through`.
To show it, give it a border drawn through what is in front:

```python
view = cavitas.View(card, parts={"moving H": {"sites": list(range(20, 32)), "edge_color": "#1f6feb"}})
cavitas.save_frames(view, "figure", frames=[20], arrows={"overlap": False})
```

The atom then shows as its outline, its arrow takes the border's colour, and
the arrow is an outline where it passes behind something and solid where it
comes clear. For end-on motion the border is the ring, and only the dot or
cross is added. Atoms drawn faint, such as periodic copies at half opacity,
never hide an arrow.

## Where arrows appear

In pictures: `save_frames`, and the panel's Save PNG when the view was built
with `View(..., arrows=...)`. The live canvas does not draw them. `save_trace`
refuses `arrows=`, because a trace has no frame either side to take a tangent
from.

`window.cavitas.arrows()` on the page lists every mark (site, kind, place,
elevation, hidden stretches) and every atom left out, with the reason.
