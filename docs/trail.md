# A trail on a single frame

`trail=` draws where a molecule has been into the picture of one frame: copies of the moving molecule at other
frames of the band, each outlined thinly and numbered, under the molecule the frame shows. It is one more keyword of
the ordinary picture, so everything else (`parts=`, `arrows=`, `atom_text=`, cavities, `cut=`, the camera, the theme)
works as it does without it.

```python
import ase.io
import cavitas

band = ase.io.read("band.extxyz", index=":")
cavitas.save_frames(band, "stills", frames=[23], trail="auto", camera_angles=(0, -90, 0), show_cavities=True,
                    rendering="matte", theme="light")
```

That writes `stills/frame-00000.png`: frame 23 of a band in which a CO2 turns about its C in one cavity and then
slides into the next, looking down x, with the cavities of frame 23 and the CO2 also drawn at frames 0, 7, 13 and 30,
which `"auto"` chose: a fan for the turn, then the slide. Each copy is numbered on its leading O, and a newer frame
covers an older one.

## Choosing the frames

```python
trail="auto"                                   # chosen, see below
trail=[0, 8, 12, 16, 30]                       # these frames
trail={"path": [0, 0.25, 0.5, 0.75, 1]}        # points along the band, on a spline, labelled 0.25 ...
trail={"frames": "auto", "frame": 24, "sites": [104], "label_clear": 0.7}
```

| Key | Default | What it does |
|---|---|---|
| `frames` | `"auto"` | frame numbers, or `"auto"` |
| `path` | none | s/s_end values from 0 to 1 instead of frames: each atom of the molecule on a cubic spline of its coordinates through every frame, s the cumulative path length over every atom |
| `frame` | the frame `save_frames` writes when it writes one | the frame shown; it is not copied, and its molecule is labelled with its own number |
| `sites` | the free molecule that travels furthest | any atom of the molecule to trail |
| `labels` | `True` | `False` places the labels (`view.document["trail"]["labels"]`) without printing them |
| `label_size` | atom text's own | type size in CSS pixels |
| `label_clear` | `0.9` | the width of a two-character label, angstrom; a label whose box would overlap one already placed is dropped |

`"auto"` starts from the shown frame and walks out to each end: each next copy is the furthest frame that still
touches the one before, so the copies meet without piling up, and the end frame takes the place of a last pick it
would touch. A copy that stands where another already stands (each atom on an atom of the same element, a 180 degree
flip included) is left out. Touching is judged in space whatever the camera, with an atom the molecule turns about
not counted, so a turn in place fans out even where the camera sees it edge-on. A scene holds at most seven outlined
groups, and auto stays within them. The camera still decides whether a turn can be seen: a CO2 turning in the yz plane
is a fan looking down x and a line looking down z.

## What is drawn

- The band is drawn as one sequence from its one continuous path, also when you hand it a cavity list or a band
  whose frames are each wrapped into the cell, so no bond crosses the cell.
- Each copy is the molecule as the scene draws that frame, appended after the structure's atoms: every index you
  give still names the same atom.
- A copy is bonded only inside itself, never to another copy, to the shown molecule or to the framework, however
  close they stand.
- Copies are opaque and unfogged, outlined 0.06 A in black, and each is drawn once, whole, with no periodic repeat; a
  CO2 on a cell face reaches past the face. Every pose, the shown one included, is painted in band order: a later
  frame covers an earlier one wherever they overlap, from any camera. The shown molecule keeps the copies' look unless
  a part of yours already holds it, which then keeps its own.
- `show_cavities=True` with no `cavities=` draws the cavities of the shown frame, searched before any copy is added.
- Every number sits on the same atom of the molecule in every copy: the end atom (one bond inside the molecule)
  that leads the travel over all the copies, or for a turn in place the end atom furthest from the centre; any
  molecule works, a CO2's numbers all stand on one O. It is printed as `atom_text`, so it shows through whatever
  covers it. A number whose box would overlap one already placed is dropped with a warning, never moved to another
  atom.
- Every pose is drawn in the one image the shown pose takes, so a band through a cell face stays one piece.
  `box={"guests": ...}` ([cell-and-repeat.md](cell-and-repeat.md)) moves the whole trail with the shown pose:
  `box={"guests": (1, 0, 0)}` draws it one cell on along a.
- `view.document["trail"]` records the frames drawn, the shown frame, the molecule's sites, each copy, the labels and
  any label dropped.

## When it refuses

- `trail= draws other frames of a sequence`: give the band as a list of structures (`ase.io.read(path, index=":")`).
- `trail frame 31: the sequence has 31 frames, 0 to 30`.
- `trail sites=[...]: atom ... is part of the framework`: name an atom of a free molecule.
- `trail= draws 7 copies and the scene has room for 6 more outlined groups`: give fewer frames or fewer outlined parts.
