# The axis display

Three arrows showing which way the structure's axes point. It follows the
camera. In the viewer, click an arrow to look down that axis, drag a ring to
turn about it, and drag the outer ring to roll.

```python
cavitas.View(structure)                         # a b c, bottom left
cavitas.View(structure, axes="bottom-right")    # another corner
cavitas.View(structure, axes=False)             # hidden
cavitas.save_trace(frames, "band.png", axes=True)   # stills leave it out unless asked
```

The panel: **Scene** tab, **Axes** fold.

## The long form

```python
axes={
    "at": "bottom-left",   # where it stands
    "size": 112,           # how large
    "margin": 12,          # how far from its edge
    "labels": "abc",       # which directions
    "ink": "none",         # a halo round the arrows, or none
}
```

Give only the fields you change; the rest keep their defaults.

### `at`: where it stands

| Value | Where |
|---|---|
| `"bottom-left"` (default), `"bottom-right"`, `"top-left"`, `"top-right"` | In that corner of the picture. In a **cropped** picture: diagonally past that corner of the structure, `margin` pixels left of (or right of) the outermost atom and below (or above) it, so it covers nothing. |
| `"box bottom-left"`, `"box top-right"`, ... | Beside that corner of the lattice box: outside its left or right edge, level with its top or bottom. |
| `(0, 0, 0)` or any fractional point | Centred on that point of the cell, as VESTA draws it at the origin. |

### `size`

A number is the display's square in pixels (112 by default). A string such as
`"25%"` is a share of the lattice box's diagonal on screen, so the display keeps
its proportion to the cell at any zoom.

### `margin`

Pixels between the display and the picture's edge, the box, or the structure,
depending on `at`.

### `labels`

| Value | Draws |
|---|---|
| `"abc"` (default) | the lattice vectors a, b, c, as a crystallographer labels a figure |
| `"xyz"` | the cartesian axes; clicking an arm gives the exact x, y, z views |
| `[("[110]", (1, 1, 0)), ("[001]", (0, 0, 1)), ("[1-10]", (1, -1, 0))]` | any three directions you name, in fractional coordinates |

### `ink`

`"none"` (default) draws the arrows and letters with no border. A colour such
as `"white"` draws a halo round them, for a display standing over atoms.

## One key for several figures

`cavitas.save_axes` writes the axis display alone, so each figure can be
saved without it and one key set beside them all:

```python
cavitas.save_axes(atoms, "figures/axes.png", camera_angles=(180, 0, 0),
                  axes={"at": "box bottom-left", "labels": "abc", "size": 224},
                  theme="print", size="89mm", dpi=600)
```

- The triad is the one a still with the same keywords (camera, `axes`,
  `theme`) draws: same arrows, colours and letters. `at` does not matter here.
- No atom, bond, unit cell or cavity is drawn. The picture is cut to the
  triad plus `margin` (8 px; `margin=0` for none) on a clear ground.
- `size="89mm", dpi=600` scales the key as the figure `save_frames` writes of
  the same structure with the same keywords and `axes=False`, and stores the
  dpi, so the two line up when placed at their dpi.
- The first argument can be a bare cell (a 3x3 matrix, an `ase.cell.Cell`, a
  pymatgen `Lattice`) with a size in pixels; a size in mm needs the structure.
- `axes=False` is refused.

## Axes pointing into or out of the page

An axis seen end on is drawn as the crystallographic symbol:

- ⊙ — a dot in a ring — the axis points **out of the page**, towards you;
- ⊗ — a cross in a ring — it points **into the page**.

The ring is then the origin: the other two arrows start at its edge. Its
letter stands on the side the other two leave free.

An axis counts as end on once it is within about 16° of the line of sight,
where an arrow would be shorter than its own head; the arrowheads of the other
arms shrink with them, so no arm is ever a lone arrowhead on the origin.
