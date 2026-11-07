# Coordination polyhedra

`show_polyhedra=True` draws each framework node as the solid its bonded neighbours enclose, an AlO6 octahedron
for each aluminium of `sample_data/Al_0co2-1.cif`. The atoms stay drawn inside it.

```python
import cavitas

view = cavitas.View("sample_data/Al_0co2-1.cif", show_polyhedra=True, cavities=())
print(view.document["style"]["showPolyhedra"])                  # True
```

| Keyword | Value | Default |
|---|---|---|
| `show_polyhedra` | `True` or `False` | `False` |
| `polyhedra_opacity` | how solid a polyhedron in the cell under study is drawn, 0 to 1 | `0.85` |
| `polyhedra_color` | `"#rrggbb"`: every polyhedron in that one colour; any other string is refused | unset: each in its centre atom's colour |

A part (see [parts.md](parts.md)) takes two more keys for the polyhedra centred on its atoms:

| Part key | Value | Default |
|---|---|---|
| `polyhedra_color` | `"#rgb"` or `"#rrggbb"`: those polyhedra in that colour; anything else is refused by name | the scene's colour |
| `polyhedra` | `True` or `False`: `False` leaves those polyhedra out | `True` |

## One colour for every polyhedron

By default a polyhedron takes the colour of the atom at its centre, so an aluminium node is Al's `#bfa6a6`. Beside
atoms drawn one grey with a part's `color` (see [parts.md](parts.md)) that is hard to tell apart; `polyhedra_color`
draws them all in one colour of your choosing, as given, whatever `saturation` is:

```python
grey = "#a0a0a0"
view = cavitas.View("sample_data/Al_0co2-1.cif", show_polyhedra=True, polyhedra_color="#4f9dde",
                    parts={"framework": {"sites": "all", "color": grey, "edge": False}}, cavities=())
print(view.document["style"]["polyhedraColor"])                 # #4f9dde
```

## A colour for each set of polyhedra

Give the nodes you care about a part each, with its own `polyhedra_color`, and the rest of the framework a part
with `polyhedra=False` (or a neutral `polyhedra_color`). A part's colour comes first, then the scene's
`polyhedra_color`, then the centre atom's element colour, and every periodic copy of a polyhedron follows its
centre's part:

```python
view = cavitas.View("sample_data/Al_0co2-1.cif", show_polyhedra=True, cavities=(), parts={
    "nearest": {"sites": [0, 1], "polyhedra_color": "#d62728", "edge": False},
    "next": {"sites": [2, 3], "polyhedra_color": "#1f77b4", "edge": False},
    "rest": {"sites": [4, 5, 6, 7], "polyhedra": False, "edge": False},
})
print([(part["name"], part["style"]) for part in view.document["parts"]])
# [('nearest', {'polyhedraColor': '#d62728'}), ('next', {'polyhedraColor': '#1f77b4'}), ('rest', {'polyhedra': False})]
```

Sites 0 to 7 are the eight aluminium nodes. The panel has no control for these keys; "Copy this view as Python"
writes them back.

In the panel: Structure tab, Polyhedra. "One colour" switches it on, starting at the node's element colour, and the
square beside "Colour" picks the colour. "Copy this view as Python" writes it as `polyhedra_color=`.
