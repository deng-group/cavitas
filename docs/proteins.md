# Proteins and nucleic acids

A PDB or mmCIF file with chains opens as a ribbon: helices coiled, strands as arrows, coils as a thin tube, and a nucleic
acid as a cord with its bases. Ligands and ions are drawn as atoms, waters not until you ask.

```python
import cavitas

view = cavitas.View("tests/data/bio/2ptn.pdb")
print(view.document["residues"]["count"], view.document["residues"]["chains"])     # 306 ['A']
```

The choice is **Bio**, beside Covalent, Whole, Ball and Stick under Structure, Atoms and bonds, with its settings under it.
It is there only while the structure on screen has chains. Choosing one of the others draws every atom.

| Setting | Values | Default |
|---|---|---|
| `ribbon` | `True` or `False` | `True` |
| `color` | `"chain"`, `"structure"`, `"residue"`, `"position"`, `"b-factor"` where the file has them | `"chain"` |
| `width` | Å, of helices and strands, 0.5 to 6 | `2.6` |
| `thickness` | Å, 0.1 to 2 | `0.5` |
| `ligands` | `True` or `False` | `True` |
| `waters` | `True` or `False` | `False` |

From Python they go in as the feature's settings, and to a view that is open by their own keywords:

```python
view = cavitas.View("tests/data/bio/2ptn.pdb", feature_settings={"cavitas.bio": {"color": "structure", "waters": True}})
print(view.document["featureSettings"])     # {'cavitas.bio': {'color': 'structure', 'waters': True}}
```

```bash
cavitas set cavitas_bio_color=position
```

Helices and strands are the file's own `HELIX` and `SHEET` records, or, where it has none, worked out from the backbone's
hydrogen bonds as DSSP does. The chain is broken where residues are missing. The residue under the pointer is named beside
it: `Leu 45 · A`.

## A run

The models of an entry play as a run, and an XTC or a DCD takes its chains from a PDB or mmCIF topology. The ribbon moves
with its atoms at every frame.

```python
run = cavitas.View(cavitas.Trajectory.read("tests/data/bio/1l2y.pdb"))
print(run.summary)     # 3 frames of 304 sites at 12 fps
```

## The crystal

A chain seldom lies in the cell it was solved in, so every atom stands where the file has it, the view is framed about the
atoms, and the cell, its copies and the search for cavities wait to be asked for: `show_unit_cell=True`,
`show_periodic_context=True`, `cavities=True`.

## A ribbon of your own

`cavitas.shapes.ribbon` draws a band along any points, each stretch's wide side towards a guide
([shapes.md](shapes.md)):

```python
import numpy as np

turn = np.linspace(0, 4 * np.pi, 40)
points = np.stack([8 + 3 * np.cos(turn), 8 + 3 * np.sin(turn), 0.8 * turn], axis=1)
view.layers.set("spiral", cavitas.shapes.ribbon(points, points + [0, 0, 1], width=1.5, color="#44aa99"))
```
