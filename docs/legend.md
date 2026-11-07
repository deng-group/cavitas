# A legend picture

`legend=` makes the saved picture a key with nothing else in it. It is a
transparent canvas exactly the key's size, at the picture's density, so you can
place it on a slide next to the structure:

```python
import cavitas

band = cavitas.Trajectory.read("band.extxyz")
cavitas.save_frames(band, "key", frames=[0], cavity_color_by="size", cavity_size_range=(1.94, 2.35),
                    legend="cavities")
```

That call writes `key/frame-00000.png`: the bar that cavity colours are read
from, labelled "Free radius (Å)", with 1.94 and 2.35 marked at its ends. The
scene itself is never drawn. A key can contain any of six entries, stacked in
the order you give them:

```python
legend="atoms"                                       # one entry, its defaults
legend=["atoms", "cavities"]                         # atoms, then the cavity colours, one under the other
legend={"cavities": {"quantity": "volume"}, "atoms": {"elements": ["Al", "O", "C", "H"]},
        "text": ["CI-NEB, frame 7", r"$E_\mathrm{a}$ = 0.41 eV"], "layout": "row", "box": True}
```

| Entry | What it shows |
|---|---|
| `cavities` | Under `cavity_color_by="size"`: the colour bar for free radius or volume. It uses the markers' own colours and colour window, the ends pinned by `cavity_size_range`, and tick spacing that follows `cavity_size_spacing`. Under `"group"`: one disc per family with its radius, e.g. "A  2.41 Å". |
| `atoms` | A disc and its symbol for each element, in the structure's colours. By default each disc is as wide as the scene draws that element, scaled so the largest is 1.2 times the type size. |
| `parts` | A ring in each outlined part's border colour, with the part's name. |
| `arrows` | What the arrow, dot and cross mean, as `arrow_legend` lists them. Give `arrows=` in the same call. |
| `text` | Your own lines. `$...$` math works as in [labels.md](labels.md). |
| `shapes` | One swatch for each `label` the [shapes](shapes.md) carry: a short line in the line's colour, solid or dashed as it is drawn, or a disc for a solid; then the label. |

All entries take `size` (the type size, in CSS pixels; the default is the
stack's `size`, 12) and `box`. The table above names each entry; its options
follow.

## The cavity colours

```python
legend={"cavities": {"quantity": "volume", "ticks": [31, 40, 50]}}   # horizontal, the default
legend={"cavities": {"layout": "column", "length": 120}}             # vertical
```

| Key | Default | Meaning |
|---|---|---|
| `quantity` | `"radius"` | `"radius"`: free radius in Å, labelled with 2 decimals. `"volume"`: $\frac{4}{3}\pi r^3$ of the free radius, in Å³, labelled with no decimals. Labels gain decimals only when two of them would otherwise read the same |
| `layout` | `"row"` | `"row"`: horizontal bar, small values on the left, labels below. `"column"`: vertical bar, small values at the bottom, labels on the right. `"auto"`: either one, chosen when the whole key's `layout` is `"auto"` |
| `length`, `thickness` | `160`, `10` | the bar's size, in CSS pixels |
| `ticks` | `None` | values to mark, in the quantity's unit. `None` marks the scale's two ends. A value outside the scale is left out, and `save_frames` warns about it |
| `title` | `None` | `None` gives "Free radius (Å)" or "Cavity volume (Å³)". `""` gives no title |
| `opacity` | `None` | the bar's opacity. `None` uses the markers' own `cavity_opacity`, so the bar matches the markers on the same background. Pass `1` for solid colour |

The scene needs cavities, or a scale pinned with `cavity_size_range`. A band
with neither is refused, and the message tells you which to pass.

## Atoms and parts

```python
legend={"atoms": {"elements": ["Al", "O", "C", "H"], "labels": {"Al": "Al (framework)"}, "sizes": "equal"}}
legend={"parts": {"parts": ["formate"], "title": "Outlined"}}
```

| Key | Default | Meaning |
|---|---|---|
| `elements` | `None` | the elements to list, in this order. `None` lists the structure's own elements in Hill order. Elements absent from this structure are allowed, so several pictures can share one key |
| `sizes` | `"drawn"` | `"drawn"`: each disc in proportion to the radius the scene draws that element with (`atom_radii`, `atom_scale`). `"equal"`: every disc the same size |
| `parts` | `None` | the parts to list, by name. `None` lists every part with an outline |
| `labels` | `{}` | different words for an element or a part |
| `layout` | `"row"` | `"row"`, `"column"`, `"wrap"` (needs `width`), or `"auto"` (see Layouts) |
| `width` | `None` | where `"wrap"` breaks the line, in CSS pixels |
| `title` | `None` | a line above the entry. `None` gives no title |

## Shapes: coloured lines and what they mean

```python
contacts = [
    {"shape": "line", "from": xyz[64], "to": xyz[8], "style": "dashed", "color": "#d1495b", "label": "C–H···O hydrogen bond"},
    {"shape": "line", "from": xyz[59], "to": xyz[18], "style": "dashed", "color": "#2e86ab", "label": r"C$\cdot\cdot\cdot$F contact"},
]
cavitas.save_frames([structure], "contacts-key", cavities=[], shapes=contacts, legend={"shapes": {"title": "Contacts"}})
```

`xyz` and `structure` are as in [shapes.md](shapes.md). The key holds one row for each distinct `label`, in the order
the labels first appear: a line two type sizes long in that colour, dashed if the line is dashed, and the label,
`$...$` math as in [labels.md](labels.md). Ten lines labelled "C–H···O hydrogen bond" give one row. A labelled solid
gets a disc in its colour.

| Key | Default | Meaning |
|---|---|---|
| `layout` | `"column"` | `"column"`, `"row"`, `"wrap"` (needs `width`), or `"auto"` |
| `width` | `None` | where `"wrap"` breaks the line, in CSS pixels |
| `title` | `None` | a line above the entry. `None` gives no title |

A scene with no labelled shape is refused, and so is one label given to shapes of different colour, style or
opacity, naming both shapes: one label is one swatch.

## Text

```python
legend={"text": ["CI-NEB, frame 7", r"$E_\mathrm{a}$ = 0.41 eV"]}
legend={"text": {"lines": ["one line"], "align": "center", "size": 9, "box": True}}
legend={"text": {"lines": ["CI-NEB", "frame 7"], "layout": "row"}}   # side by side, one type size apart
```

The lines stack by default (`layout="column"`). They can also stand in a row,
wrap at `width`, or be `"auto"`.

## Layouts

Every entry is horizontal or vertical: `layout="row"` or `"column"`. The arrow
key and the text default to a column; the others default to a row. Atoms,
parts and text also take `"wrap"` with `width=`. The whole key arranges its
entries the same way, and has one layout more:

```python
legend={..., "layout": "column"}                    # entries one under another (the default)
legend={..., "layout": "row"}                       # side by side
legend={..., "layout": "wrap", "width": 520}        # side by side, a new line before 520 px
legend={..., "layout": "auto", "fit": (220, 420)}   # whatever fits a 220 x 420 px box
```

`"auto"` tries the key as a column, a row, and every possible wrap. It turns
every entry left at its default (or set to `"auto"`) to rows, then to columns.
Of the arrangements that fit `fit` at the size you asked for, it keeps the one
whose shape is nearest the box's. So a tall box gets a vertical bar with
everything stacked, and a wide one gets everything in one or two lines. It
never scales the type. If nothing fits, `save_frames` refuses before writing.
The refusal gives the size the nearest arrangement needs, so you can give a
larger `fit`, a smaller `size`, or fewer entries. An entry with its own
`layout` keeps it.

## Boxes and the stack

`box=True` puts a panel behind an entry, or behind the whole key when it is
given at the top level. The panel is filled with the picture's background and
outlined in the text colour. Pass a dict to change any of these:

| Key | Default | Meaning |
|---|---|---|
| `fill` | `"ground"` | a CSS colour, `"ground"` for the picture's background, or `None` for no fill |
| `border` | `"ink"` | a CSS colour, `"ink"` for the text colour, or `None` for no border |
| `width` | `0.75` | the border's width, in CSS pixels |
| `padding` | `6` | the space inside the border, in CSS pixels |
| `radius` | `3` | the corner radius, in CSS pixels |

The top level also takes `layout` and `width` or `fit` (see Layouts), `gap`
(the space between entries and between wrapped lines; it defaults to the type
size), `align` (`"start"`, `"center"` or `"end"`, across a column or along
a line) and `size` (the type size every entry inherits, 12).

## Sizes for a slide

Every length is in CSS pixels of the page, and the picture has `scale` picture
pixels per CSS pixel. To give type in points, divide by the points per CSS
pixel your slide uses, as for `arrow_legend`.

## Checking what was drawn

`window.cavitas.legend("painted")` returns the key the last saved picture
drew. It gives the key's width and height, and where each entry, swatch, bar
and tick stands, in CSS pixels. It also lists what was left out and why, and under `"auto"` the box, the
size chosen, whether it fits, and the arrangement that was chosen.
`save_frames` turns each omission into a warning.

`legend=` and `arrow_legend={"place": "alone"}` both make the picture a key,
so a call with both is refused. Put the arrows into `legend` as
`{"arrows": {...}}` instead.
