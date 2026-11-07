# Text on cavities

Words, a number or math at the centre of each chosen cavity marker, in the
look of [atom-text.md](atom-text.md):

```python
import cavitas
from ase.io import read
from pymatgen.io.ase import AseAtomsAdaptor

band = cavitas.Trajectory.read("band.extxyz")
cavities = cavitas.find_cavities(AseAtomsAdaptor.get_structure(read(band.source, index=0)), top_k=None)
cavitas.save_frames(band, "figure", frames=[0], cavities=cavities, cavity_text={"A": "LC", "B": "SC"})
```

Every character is near-black inside a white border, so it reads on the
translucent marker and whatever stands behind it. It is apart from the
cavity's badge (`label_cavities`), which names the marker in the cavity's
colour on the live canvas.

## Choosing cavities and text

A family is a label with its number dropped: `A` is A1, A2 and every other A.

```python
cavity_text=True                              # every cavity drawn, its own label
cavity_text="A"                               # a family, or one label such as "A1": their labels
cavity_text=["A1", "B"]                       # those, their labels
cavity_text={"A1": "LC", "B3": "SC"}          # those cavities, that text
cavity_text={"A": "large", "B": "small"}      # every member of a family, the same text
cavity_text={"B": "SC", "B2": "2.35 $\AA$"}   # a label beside its family keeps its own text
cavity_text={"cavities": "A", "size": 10, "periodic": True}
cavity_text=[{"cavities": "A"}, {"cavities": {"B1": "SC"}, "size": 9}]   # one spec each
```

Text may be letters, numbers, or `$...$` math as in [labels.md](labels.md). A
label or family that names no cavity is refused, listing the cavities there
are; so is `cavity_text` on a scene that carries no cavities.

## Options

| Key | Default | What it does |
|---|---|---|
| `cavities` | `True` | which cavities: a label, a family, a list, or `{label or family: text}` |
| `size` | `None` | type size in CSS pixels; `None` is the largest that fits every chosen marker, 7 to 12 px |
| `color` | `None` | the ink; `None` is near-black, inside its white border |
| `periodic` | `False` | also on the copies of the marker drawn across faces and in the surrounding cells |
| `leader` | `False` | move a text whose centre a nearer cavity's text holds out on a line, rather than leave it out |
| `halo` | `"#ffffff"` | the border's colour; `None` for no border |
| `halo_width` | `0.16` em | how far the border reaches beyond the glyphs, CSS pixels |

A `\n` sets the text in lines, each centred, the block centred on the marker: `{"A1": "LC\n2.50"}`.

Text stands at the centre of the cavity's own marker in the central cell. A
cavity the panel's filters leave undrawn (the size floor, the largest-few
count, cavities hidden) gets none, and `save_frames` warns naming it.

Looking down an axis, cavities often stand one behind another and share a
centre. The cavity nearer the camera keeps it, and each one behind is left
out with a warning naming the one in front. With `leader=True` its text is
moved out instead, clear of the other texts, of arrows and of `text=` labels,
on a line to its own marker's rim, placed as [labels.md](labels.md) places a
label on a leader; a moved text that finds no clear place is warned of.

A motion arrow (or dot or cross) always keeps its place. A text whose box,
white border included, an arrow's painted shape covers moves instead, whether
or not `leader` is given: to the nearest place inside its own marker clear of
the arrow and the other texts, or, when the marker has no room, out on a line
to its rim as above. Every other text stays at its centre.

```python
cavity_text={"cavities": {"A": "LC", "B": "SC"}, "leader": True}   # down c on ALF: four centred, four on lines
```

`window.cavitas.cavityText("painted")` gives each text the last saved picture
printed: label, text, centre, size and place (`centre`; `nudged` when moved
inside its marker off an arrow; `away` when moved out, with its box and leader) in the page's CSS pixels, and the cavities left
out with why. The text is drawn on the live canvas too, at each marker's centre
(`window.cavitas.shownText()`); there a text whose centre a nearer cavity's holds
is left out, since leaders and nudges are the picture's. `save_trace` refuses it.
