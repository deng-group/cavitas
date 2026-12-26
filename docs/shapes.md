# Shapes

A small solid at a point you choose, with a label beside it if you give one: a density peak, a site, a probe.

```python
import cavitas
from pymatgen.core import Lattice, Structure

host = Structure(Lattice.cubic(10), ["Zr", "O"], [[0.5, 0.5, 0.5], [0.5, 0.5, 0.7]])
peaks = {"I": (2, 2, 8), "II": (8, 2, 8), "III": (2, 8, 8), "IV": (8, 8, 8)}
cavitas.save_frames([host], "figure", cavities=[],
                    shapes=[{"at": at, "text": name} for name, at in peaks.items()])
```

`at` is cartesian Å, in the same frame as the atoms. Each shape is drawn once, where you put it, lit and fogged as the
scene's surfaces are, in the viewer and in every picture; the opening view is fitted to include it.

For many shapes, paths, arrows, or shapes that follow a run, make a layer with `cavitas.shapes`:

```python
view = cavitas.View(host, cavities=[])
view.layers.set("path", cavitas.shapes.tube([(2, 2, 8), (5, 3, 8), (8, 2, 8)], radius=0.2, values=[0, 1, 2], map="plasma", label="Time", unit="ps"))
```

## The shape

```python
shapes={"at": (4, 5, 6)}                                               # a sphere, 0.3 Å
shapes={"at": (4, 5, 6), "shape": "cube", "size": 0.5, "color": "#d1495b", "opacity": 0.6}
shapes={"at": (4, 5, 6), "shape": "mesh", "vertices": corners, "faces": triangles}
```

| Key | Default | What it does |
|---|---|---|
| `at` | | the centre, cartesian Å |
| `shape` | `"sphere"` | `"sphere"`, `"cube"`, `"octahedron"`, `"tetrahedron"`, or `"mesh"` |
| `size` | `0.3` | the solid's circumradius, Å (not read for a mesh) |
| `vertices`, `faces` | | a mesh's corners (Å, from `at`) and its triangles (three corner indices each) |
| `color` | `"#3b3b3b"` | any CSS colour |
| `opacity` | `1` | above 0, at most 1 |
| `shading` | `"smooth"` | a mesh's shading: `"smooth"` averages the normals of the faces that share each vertex, `"flat"` gives each face its own |
| `vertex_colors` | none | a mesh's colour at each vertex, blended across each triangle in place of `color`: N × 3 RGB in 0–1, or N `"#rrggbb"` |

## A mesh: an isosurface

A mesh is drawn on both sides, so an open or folded sheet such as an isosurface is whole from any angle. A
translucent one is drawn back to front, so where it folds over itself the two layers lay down twice the colour of one
and the atoms behind show through both. It is smooth-shaded unless you pass `shading="flat"`.

To colour it by a second quantity, give each vertex its colour. Here an isosurface of one field is coloured by
another field sampled at its vertices, through a blue–green–red map:

```python
import matplotlib as mpl
import numpy as np
from ase import Atoms
from scipy.ndimage import map_coordinates
from skimage.measure import marching_cubes
import cavitas

spacing = 0.1
grid = np.mgrid[-2:2:spacing, -2:2:spacing, -2:2:spacing]
shell = np.exp(-np.sum(grid ** 2, axis=0))                 # the field the surface is drawn from
signed = grid[0] / 2                                       # the field that colours it
corners, triangles, _, _ = marching_cubes(shell, level=0.3)
values = map_coordinates(signed, corners.T, order=1)       # the second field at each vertex
bgr = mpl.colors.LinearSegmentedColormap.from_list("bgr", ["blue", "green", "red"])
rgb = bgr(mpl.colors.Normalize(-0.5, 0.5, clip=True)(values))[:, :3]

host = Atoms("C", positions=[[5, 5, 5]], cell=np.eye(3) * 10, pbc=False)
surface = {"shape": "mesh", "at": (5, 5, 5), "vertices": corners * spacing - 2, "faces": triangles,
           "vertex_colors": rgb, "opacity": 0.6}
cavitas.save_frames([host], "isosurface", cavities=[], shapes=surface)
```

This writes `isosurface/frame-00000.png`: a translucent ball round the carbon atom, blue on the left through green
to red on the right. For a Multiwfn cube, `corners` are grid indices as `marching_cubes` gives them, so the vertices are
`origin + corners * step` in Å and `map_coordinates` reads the second cube (sign(λ2)ρ for IGM or NCI) at the same
indices.

A mesh with `vertex_colors` and a `label` needs `color` as well: that is the colour of its swatch in the
[legend](legend.md). A wrong count of colours, an alpha column (pass `cmap(...)[:, :3]`), values outside 0–1, or
`shading` / `vertex_colors` on a solid or a line are refused by name.

## The label

Every shape takes `text`. In the viewer it stands centred on the shape (a line's on its middle), facing you at its own
size, and follows the shape as the view turns, zooms and pans. In a saved picture (`save_frames`, `stills`) it is set
beside the shape as [`text=`](labels.md) sets a label beside its atoms: in the emptiest place next to it, or out on a
leader line, clear of arrows and other labels; with `leader=False`, centred on it as in the viewer. `$...$` math
works in both, and `\n` starts a new line, each line centred on the widest.

| Key | Default | What it does |
|---|---|---|
| `text` | none | words, a number or `$...$` math; `\n` for a new line |
| `text_size` | `12` | type size, CSS pixels |
| `text_color` | the picture's ink | any CSS colour; near-black on the default white ground |
| `text_halo` | the picture's ground | the border round the glyphs; white on the default ground; `None` for none |
| `text_halo_width` | `0.16` em | how far the border reaches beyond the glyphs, CSS pixels (2 px at 12 px) |
| `leader` | `True` | in a picture, whether the label may move out on a line; `False` centres it on the shape |

A key that is not one of these, a shape that is not one of these, or a mesh face naming a corner that does not exist
is refused by name.

## Lines between two points

A guest–host contact, a hydrogen bond, any interaction: a line from one point to another, in its own colour, solid
or dashed, with a `label` that a [legend](legend.md) key maps to its colour.

```python
import cavitas
from pymatgen.core import Structure

structure = Structure.from_file("sample_data/Al_0co2-1.cif")
xyz = structure.cart_coords
contacts = [
    {"shape": "line", "from": xyz[64], "to": xyz[8], "style": "dashed", "color": "#d1495b", "label": "C–H···O hydrogen bond"},
    {"shape": "line", "from": xyz[59], "to": xyz[18], "style": "dashed", "color": "#2e86ab", "label": r"C$\cdot\cdot\cdot$F contact"},
    {"shape": "line", "from": xyz[57], "to": xyz[24], "style": "dashed", "color": "#edae49", "label": r"$\pi$ stacking"},
]
cavitas.save_frames([structure], "contacts", cavities=[], shapes=contacts)                                # the picture
cavitas.save_frames([structure], "contacts-key", cavities=[], shapes=contacts, legend={"shapes": {"title": "Contacts"}})  # its key
```

The three pairs are O···H pairs of the formate framework, 2.74 to 2.78 Å apart, labelled as a ProLIF run would
label its contacts. The first call writes `contacts/frame-00000.png` with the three dashed lines among the atoms; the second writes
`contacts-key/frame-00000.png`, the key alone: a short dashed line in each colour and its label.

| Key | Default | What it does |
|---|---|---|
| `from`, `to` | | the two ends, cartesian Å |
| `width` | `0.1` | the line's diameter, Å |
| `style` | `"solid"` | `"solid"` or `"dashed"` |
| `dash`, `gap` | `0.2`, `0.15` | a dash's length and the gap after it, Å; both are stretched alike so the line starts and ends on a dash |
| `color`, `opacity` | `"#3b3b3b"`, `1` | as for the solids |
| `label` | none | the words `legend={"shapes": ...}` sets beside the line's colour; lines with the same label share one entry |

A line is a round rod (each dash its own), lit, fogged and framed as the solids are, in the viewer and in every
picture. `text` works on a line as on a solid. To name each contact and give its length, in two lines on the line's
middle, black in a white border, live and in the picture alike:

```python
named = []
for first, second, colour in ((64, 8, "#d1495b"), (59, 18, "#2e86ab")):
    named.append({"shape": "line", "from": xyz[first], "to": xyz[second], "style": "dashed", "color": colour,
                  "text": f"O···H–C\n{structure.get_distance(first, second):.3f} Å", "leader": False})
view = cavitas.View(structure, cavities=[], shapes=named)      # the last value of a notebook cell draws it
cavitas.save_frames([structure], "named", cavities=[], shapes=named)
```

In the viewer each line carries "O···H–C" over "2.744 Å", centred on its middle and following it as the view turns;
`named/frame-00000.png` has the same text on the same middles.

The ends are drawn exactly as given. A contact whose two atoms stand on either side of a periodic boundary needs
the end that is across it moved by a lattice vector first, for example with pymatgen's
`structure[i].coords + structure.lattice.get_cartesian_coords(image)`, where `image` is the `(i, j, k)` that
`structure[j].distance_and_image(structure[i])` returns; cavitas draws no periodic image of a line.

A line takes no `at`, `size`, `vertices` or `faces`, and a solid takes none of the line's keys. Two ends at one
point, a `width`, `dash` or `gap` not above 0, another `style`, and `label` math that `text=` cannot draw are refused
by name.

Any shape, a solid too, takes `label`; in the key a labelled solid is a disc in its colour.
