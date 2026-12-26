# What covers a target

A guest and its contact lines are often half hidden behind the framework atoms nearer the camera. `covering` lists
those atoms, sticks and shapes: everything that stands in front of a target where it overlaps it on the canvas. It
only reports. What to do with each one (fade it, hide it, outline the target) is yours, with `parts=`.

## In a still, without a browser

```python
import cavitas

view = cavitas.View("sample_data/Al_0co2-1.cif", cavities=[], camera_angles=(30, 20, 0), camera_zoom=1.6)
result = cavitas.covering(view, [0, 1], size=(1200, 900))
print(result["target"]["pixels"], result["sites"])
for entry in result["covering"][:3]:
    print(entry)
```

```
14767 [81, 57]
{'kind': 'atom', 'site': 81, 'image': [0, 0, 0], 'element': 'O', 'part': None, 'copy': 'box', 'opacity': 1.0, 'pixels': 1513, 'fraction': 0.1025, 'front_pixels': 1513, 'in_front': 2.0922}
{'kind': 'atom', 'site': 57, 'image': [0, 0, 0], 'element': 'O', 'part': None, 'copy': 'box', 'opacity': 1.0, 'pixels': 1508, 'fraction': 0.1021, 'front_pixels': 1508, 'in_front': 2.1}
{'kind': 'bond', 'sites': [1, 57], 'images': [[0, 0, 0], [0, 0, 0]], 'elements': ['Al', 'O'], 'attached': True, 'opacity': 1.0, 'pixels': 790, 'fraction': 0.0535, 'front_pixels': 146, 'in_front': 1.7336}
```

`cavitas.covering(source, target, ...)` takes a `View`, or anything `View` takes with its keywords. The camera is the
frame card's `camera_angles`, `camera_offset` and `camera_zoom` (each the view's own when left out), measured as a
still of `size` CSS pixels frames the scene with nothing beside the canvas. The drawn scene is worked out by the
page's own rules: the lattice box window with its tolerance and whole guests, the repeat, the atoms periodic context
adds, the radii, sticks and shapes, orthographic or perspective. It refuses, by name, a sequence, a cut plane, cavity
markers (give `cavities=[]` or `show_cavities=False`), a protein's ribbon, layers that draw shapes or resize atoms, and
`camera_view`; ask the page for those.

## From the page

```python
view.serve()                         # the human opens it, turns it, and asks
view.covering([0, 1], margin=2)      # the same result, for the camera the page holds now
```

```bash
cavitas covering --target '[0, 1]' --margin 2
```

```javascript
window.cavitas.covering([0, 1], { margin: 2 })   // in the page; throws, naming it, on a bad target
```

A `cavitas.stills` page answers too: `page.covering([0, 1])`. The page measures what it draws: cavity markers, cut
planes, a protein's ribbon and the shapes of layers included. From inside a running notebook cell, `view.covering` is refused as `view.agent.state()` is: the
widget answers only after the cell ends; use `cavitas covering` from a shell or `cavitas.covering`.

## The target

| Form | Names |
|---|---|
| `12` or `{"site": 12}` | atom 12's copy in the lattice box |
| `{"site": 12, "image": [0, 0, 1]}` | that copy of atom 12 |
| `{"sites": [12, 13]}` | each one's copy in the box |
| `{"part": "guest"}` | the part's atoms |
| `{"shape": 3}`, `{"shape": "contact"}`, `{"shape": "all"}` | a shape by its place in `shapes=`, every shape with that `label`, or all of them |
| `{"cavity": "A"}` | that cavity's markers (the page only) |
| a list of any of these | all of them together |

A bond with both ends in the target is part of it. `margin` (CSS px) and `margin_angstrom` (Å) grow the target's
outline, so something just clear of it but in front of it counts; something beside it at its own depth does not.

## The result

| Key | What it holds |
|---|---|
| `covering` | one record a covering object, most pixels first |
| `sites` | every covering atom's site, once, in that order |
| `target` | `pixels`, the target's footprint on the canvas (grown by the margin), and `objects`, what it is made of |
| `camera`, `size`, `projection`, `margin_px` | what it was measured against |

Each record says what the object is and how much of the target it covers:

| Key | Meaning |
|---|---|
| `kind` | `"atom"`, `"bond"`, `"shape"`, `"cavity"`, or `"piece"` for one a layer draws |
| `site`, `image`, `element`, `part`, `copy` | an atom: its site, the lattice image of the copy, and whether the copy is the lattice box's own (`"box"`), added by periodic context (`"context"`) or a repeated cell (`"repeat"`) |
| `sites`, `images`, `elements`, `attached` | a bond: its two atoms, and whether one of them is in the target |
| `shape`, `label`, `text` | a shape |
| `label` | a cavity marker |
| `layer`, `shape`, `number`, `site`, `image` | a piece: its layer, the shape in it, its number there, and the atom it stands on (`None` for a fixed place) |
| `opacity` | as drawn |
| `pixels`, `fraction` | the target's footprint pixels it stands in front of, and that over the footprint |
| `front_pixels` | of those, where it is the nearest surface; 0 means another coverer hides it there |
| `in_front` | the most, in Å, by which it stands nearer than the target where they overlap |

## Answering it

Hiding or fading is not built in yet. The result is shaped for `parts=`:

```python
result = cavitas.covering(view, [0, 1], size=(1200, 900))
faded = cavitas.View("sample_data/Al_0co2-1.cif", cavities=[], camera_angles=(30, 20, 0), camera_zoom=1.6,
                     parts={"in front": {"sites": result["sites"], "opacity": 0.25}})
```
