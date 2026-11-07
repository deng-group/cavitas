# Parts: naming atoms, and a border round them

```python
cavitas.View(structure, parts={"c44": {"sites": [44], "with_bonded": "H", "edge_color": "#ff3b30"}})
```

A part is a name and the atoms it holds. By default it is drawn with a border:
one line traced round the whole part, atoms and the sticks between them, in
the part's own colour. It is drawn on the part's periodic copies too, and in
every still picture.

## Which atoms

| `sites` | Holds |
|---|---|
| `"guest"`, `"framework"`, `"all"` | every guest atom, every other atom, or everything |
| `[44, 20]` | those site indices, in the order the structure was read |

`with_bonded` adds the neighbours of those sites along the bonds the scene
draws: an element (`"H"`), a list of elements (`["H", "O"]`), or `True` for
every neighbour. A stick whose two ends are both in the part belongs to it, so
`{"sites": [44], "with_bonded": "H"}` outlines the carbon, its hydrogen and
the C–H bond. A `with_bonded` that finds no such neighbour is refused.

An index is only true of the file it was read from: another CIF of the same
framework can order its atoms differently. An atom belongs to at most one part;
two parts claiming one atom are refused.

## The border

| Key | Default | What it does |
|---|---|---|
| `edge` | `True` | `False` draws the part with no border |
| `edge_color` | `"#ffffff"` | the border's colour |
| `edge_width` | `0.06` | its width, in angstroms |
| `edge_opacity` | `1` | how solid it is |
| `edge_through` | `True` | `True`: the border shows through every atom in front of the part; `False`: those atoms hide it; `"parts"`: it shows through every atom except the edged parts in front of it |
| `edge_group` | none | parts sharing a group share one outline |
| `edge_copies` | `"all"` | `"one"` outlines one whole drawn copy of each molecule of the part, not every copy |

`edge_through="parts"` is for several outlined molecules seen one behind another. Each border still shows through the
framework, but where a nearer edged part stands on screen, that part's atoms and border cover the farther one's border:

```python
parts = {f"formate {c}": {"sites": [c], "with_bonded": ["H", "O"], "edge_color": "#000000",
                          "edge_width": 0.12, "edge_through": "parts"} for c in (44, 45, 46, 47)}
cavitas.save_frames(band, "stills/", frames=[46], parts=parts, camera_angles=(0, -90, 0))
```

Which part is nearer is decided at each pixel: a border is hidden exactly where an atom, stick or border of
another edged part is nearer the camera than the border there, so two parts that pass through each other are
ordered correctly over the whole overlap, and where two borders cross the nearer one is drawn. Atoms that belong
to no edged part (the framework) never hide it, and its own part's atoms never cut into it. Each part keeps its own
outline; `edge_group` still joins parts into one. A part with a `stack` ignores this and keeps its stated order.

With periodic context on, a part cut by a cell face is drawn several times: whole, where the bonds across the face
complete it, and in pieces at the opposite face. `edge_copies="one"` outlines the whole copy (the one holding the
most atoms of the central window) and draws the pieces without a border, so a formate is marked once:

```python
cavitas.View(structure, parts={"formate": {"sites": [44], "with_bonded": True, "edge_copies": "one"}},
             show_periodic_context=True, complete_bonds_across_faces=True)
```

Motion marks (`arrows=`) on its atoms stand on that copy. When no whole copy is drawn -- periodic context off, or no
bond across the face completed -- every piece keeps its border and `save_frames` warns, naming the sites;
`window.cavitas.outlineFragments()` lists the same.

A part may also change how its atoms are drawn: `opacity`, `periodic_opacity`,
`fog`, `atom_radii`, `atom_scale`, `stick_radius`, `color`, and the colour of the coordination polyhedra
centred on its atoms, `polyhedra_color`, or `polyhedra=False` to leave them out (see [polyhedra.md](polyhedra.md)).
Anything not named is drawn as the rest of the scene.

## One colour for a part

`color` (`"#rgb"` or `"#rrggbb"`) draws every atom of the part in that colour instead of its element's, and the
half of each stick at those atoms too. Since an atom belongs to one part, a picture with every atom one grey and
some molecules outlined gives each outlined molecule a part and the rest one more, all with the same `color`;
here the guest is outlined and the framework is the rest:

```python
grey = "#a0a0a0"
cavitas.View(structure, parts={"framework": {"sites": "framework", "color": grey, "edge": False},
                               "guest": {"sites": "guest", "color": grey, "edge_color": "#000000"}})
```
