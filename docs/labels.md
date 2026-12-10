# Text labels

Words set beside a group of atoms on a picture:

```python
import cavitas

band = cavitas.Trajectory.read("band.extxyz")
cavitas.save_frames(band, "figure", frames=[12], camera_projection="orthographic",
                    text={"HCOO$^*$": [44, 20, 80, 83]})
```

Each label goes in the emptiest place right beside its atoms, its near edge
facing them: on their right it starts at its left edge, centred on them.
Where nothing beside them is free, it moves up to 6 em out into open space and
a thin line joins it to the nearest of its atoms. It never covers its own
atoms, an arrow, or another label, and of two equally clear places it takes
the one that keeps the picture smaller.

The keyword is `text=` because `labels=` is a sequence's frame captions.

## Naming the atoms

The atoms are what `arrows=` takes: site indices, an element, or a part name.

```python
text={"HCOO$^*$": [44, 20, 80, 83]}                     # text: atoms
text={"CO$_2$": {"sites": "guest", "leader": False}}     # text: atoms and options
text=[{"text": "A", "sites": [0, 1]}, {"text": "A", "sites": [9]}]   # the same text twice
text=True                                                # every part, by its own name
```

The atoms are labelled where they stand together: a molecule wrapped across a
face of the cell is labelled where it is drawn whole.

## Options

| Key | Default | What it does |
|---|---|---|
| `sites` | | which atoms: indices, an element, or a part name |
| `color` | `None` | any CSS colour; `None` is the picture's ink |
| `size` | `12` | type size, CSS pixels |
| `halo` | the picture's ground | the colour of the border round the glyphs; `None` for none |
| `halo_width` | `0.08` em | how far the border reaches beyond the glyphs, CSS pixels |
| `margin` | `4` | pixels of air between the atoms and the label |
| `leader` | `True` | the label may move into open space on a line; `False` keeps it touching its atoms |
| `at` | `None` | `[right, up]` angstrom in the camera's plane from the atoms' centre: where the label's centre stands, no search |

`leader=True` lets a label leave; it leaves only when beside is taken. A line is
drawn only when the gap is wider than 8 px.

## Math

Text is plain as typed; `$...$` is math, as LaTeX sets it:

| Write | Get |
|---|---|
| `CO$_2$` | CO₂, the 2 lowered and smaller |
| `HCOO$^*$` | HCOO*, an adsorbate's star |
| `$E_\mathrm{ads}$` | italic E, upright "ads" below |
| `kJ mol$^{-1}$` | a true minus, raised |
| `5 $\AA$`, `90$^\circ$` | Å, ° |
| `$\alpha$-Al`, `$\Delta E$` | Greek: small letters italic, capitals upright |

Letters in math are italic, digits and signs upright, spaces ignored (use
`\text{...}` or `\,` for space). Also drawn: `\mathrm{}`, `\mathit{}`,
`\mathbf{}`, `\cdot`, `\times`, `\pm`, `\to`, `\rightleftharpoons`, `\ddagger`,
`\approx`, `\leq`, `\geq` and a few more; anything else is refused by name, so
a typo never prints as a backslash. `\$` is a dollar sign.

## Arrows and labels together

```python
cavitas.save_frames(band, "figure", frames=[12], arrows="H",
                    text={f"HCOO$^*$ {n}": formate for n, formate in enumerate(formates, 1)})
```

Arrows are placed first, on their atoms; the labels then keep clear of them,
and a label whose atoms carry an arrow prefers the arrow's tail side. Both
count how far they would widen a cropped picture, once for all of them.

## When a label cannot be placed

`save_frames` warns, naming the label:

- `no label 'CO$_2$': none of its atoms is drawn in front of the camera`;
- `label 'A' found no clear place and stands over an arrow, another label or
  the canvas edge`: give it `at=`, a smaller `size`, or a larger picture.

`window.cavitas.text("painted")` on the page gives each label the last saved
picture inked: its box and baseline in the page's CSS pixels on the uncropped
picture, its leader, and whether it was crowded.

## In lines

A `\n` starts a new line; each line is centred on the widest, live and in pictures:

```python
text={"CO$_2$\nguest": {"sites": [3, 4, 5], "halo": "#ffffff"}}   # two lines, white border
```

Math closes on the line it opened on: `"$E\n_a$"` is refused.

## Callouts

A callout is a label that always stands out on a line pointing at what it names, and keeps finding the clearest place for itself as the view turns, zooms, pans and plays:

```python
import cavitas

view = cavitas.View(
    "sample_data/Al_0co2-1.cif",
    text={
        "Al": {"sites": [0], "callout": True},                 # atoms, out on a line
        "site": {"point": (4.1, 7.3, 2.0)},                    # a point, x y z in angstrom
        "centre": {"fractional": (0.5, 0.5, 0.5)},             # a point, in fractions of the cell
    },
)
```

- **What it names.** `sites` as for any label, or `point=` (cartesian $\mathrm{\AA}$), `fractional=` (fractions of the cell), or `cavity=` (a cavity marker by its label, e.g. `cavity="A1"`). A label naming a point or a cavity is always a callout. Give exactly one of the four.
- **The line.** Straight, no head, from the middle of the label's edge facing the target to 2 px off the target's rim. A bare point is marked by a dot at its end.
- **Where the label goes.** The same search as a picture's labels (sixteen directions round the target, 1, 2, 4 and 6 em out), without the place touching the target. A callout's line never crosses another callout's: two that would cross trade places.
- **Live.** Between searches the label is held at a fixed offset on screen from its target, so it follows the target exactly and its line is redrawn every frame. The search runs again at most every 150 ms while the view moves and once when it comes to rest. A label keeps its place unless another is clearly better, and when it moves it glides there over about 90 ms rather than jumping.
- Every option of a label applies (`color`, `size`, `halo`, `halo_width`, `margin`, `at`). With `at`, the label stands there and the line is always drawn.

A callout whose target is behind the camera, or whose cavity marker is not drawn (`show_cavities=True` draws it), is left out, and `save_frames` says why.

## Live

In the viewer every label is drawn too, centred on the middle of its atoms (or
where `at` puts it), screen-facing at its own size, following them as the view
turns, zooms and plays. The search for an empty place and the leaders are the
picture's alone, except for callouts, which are placed live as above. `window.cavitas.shownText()` lists what the canvas shows now.
The same holds for [text on atoms](atom-text.md), [on cavities](cavity-text.md)
and [on shapes](shapes.md).

Pictures (`save_frames`, and the panel's Save PNG) ink labels with their own
placement above. `save_trace` refuses `text=`, since a trace renumbers the atoms it draws.
