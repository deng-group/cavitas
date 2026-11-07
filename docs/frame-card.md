# The frame card: naming a frame to someone who cannot see it

```python
view = cavitas.View(cavitas.Trajectory.read("runs/band/ci-neb/band.extxyz"), title="face a CI-NEB")
```

On the panel's home, the copy button in the bottom-right corner puts a
**frame card** on the clipboard. Paste it to an agent, a colleague, or a
notebook on the same machine; none of them needs to know which notebook it
came from:

```
cavitas frame v1
from     notebook server:/home/ana/project/display/formate-turns-in-step.ipynb
cell     split(['4c64f247'], ['face a', 'face b', 'face c'])
file     server:/home/ana/project/runs/band/ci-neb/band.extxyz
sha256   1e0c44aea1fc969d9e43898c136f1714ce432e188553ef60cd642178bc0fd243
frame    30 of 61
title    face a CI-NEB
energy   -709.289920 eV, +1.019 eV relative to frame 0
fmax     0.034 eV/Å
select   #44 C, #20 H, #80 O (cell 0 0 1)
measure  angle #44–#20–#80: 30.13°
view     camera_zoom=1.4, cut={"hkl": (1, 1, 0), "distance": 2}
```

| Line | Says |
|---|---|
| `from` | how cavitas was launched: `notebook` and its file (VS Code, JupyterLab), `kernel` and its directory when the notebook cannot be named, `ipython`, `script` and the line, or `python` and its directory |
| `cell`, `line` | the cell that built the view, whole up to three lines, else its last line and its length; or the script's line |
| `file` | the machine and the file, the path as you gave it (symlinks kept) |
| `sha256` | the digest of the file's raw bytes: this, with `frame`, is the frame's identity |
| `frame` | the frame on screen, counted from 0, and how many the file holds |
| `title`, `label` | the scene's title, and the frame's caption when it is more than its number (`00` is not) |
| `energy`, `fmax` | what the frame carried, in eV and eV/Å |
| `select`, `measure` | the atoms picked in the Selection tab, `#` the 0-based site index, and what two to four of them measure |
| `view` | camera (to 0.1°, 0.1 Å and 0.01 of zoom), projection, lattice box, repeat and cut, where they differ from the default, in the keywords `View` takes |

A line with nothing to say is left out. The figure's style (colours, radii,
light) is not in the card; Export's **Copy this view as Python** carries that.

## Opening a card

```python
cavitas.View(card)        # card is the pasted text
```

opens the file on the card's frame, with its atoms picked and its view
applied. A file whose bytes no longer hash to the card's `sha256` is refused,
with both digests, because the frame the card named is no longer in it. A file
not on this machine is refused with the machine it was copied on.

## Where the file comes from

A card names a file only when the scene was read from one:

- `cavitas.Trajectory.read(path)` and `cavitas.View(path)` carry it.
- Frames read into memory first (`ase.io.read(path, index=":")`) do not. The
  card then has no `file` and no `sha256`; `from` and `cell` say where the
  code that built it is, and it cannot be opened with `View(card)`.
- Frames you moved yourself, a whole band shifted rigidly say, keep their file
  when you say so: `cavitas.Trajectory(structure, coordinates, source=path)`.
  A file whose frame or atom count differs from the coordinates is refused.
