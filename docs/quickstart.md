# Quickstart

Each task below is the shortest code that does it. Run from the repository root; every block was run on
`sample_data/Al_0co2-1.cif` by `docs/run_examples.py`.

## Install

```bash
pip install "cavitas[viewer,widget]"          # from a checkout: pip install -e ".[viewer,widget]"
```

## Open a CIF

```python
import cavitas

view = cavitas.View("sample_data/Al_0co2-1.cif")
view
```

In a notebook the last line draws the viewer. In a script, `view.show()` opens it in a browser, or serves it when
there is no display. POSCAR and the other files pymatgen reads open the same way. Labelled cavities are found when
the file is read; `cavities=()` leaves them out.

## Play an MD run from an extended XYZ file

No run at hand? This writes a 20-frame one from the sample:

```python
import ase.io
import numpy as np

atoms = ase.io.read("sample_data/Al_0co2-1.cif")
rng = np.random.default_rng(0)
frames = []
for _ in range(20):
    frame = atoms.copy()
    frame.positions += rng.normal(0.0, 0.05, frame.positions.shape)
    frames.append(frame)
ase.io.write("run.extxyz", frames)
```

Then:

```python
run = cavitas.View(cavitas.Trajectory.read("run.extxyz"), fps=12)
run
```

The file is scanned once for where its frames start, and a frame is parsed when the playhead reaches it. A fixed-cell
VASP `XDATCAR` and ASE's `.traj` are read the same way. Space plays and stops; the rail on the left scrubs.

## Split two structures

```python
empty = cavitas.View("sample_data/Al_0co2-1.cif", title="as read", cavities=())
shaken = cavitas.View(cavitas.Trajectory.read("run.extxyz"), title="MD")
split = cavitas.Split(empty, shaken)
split
```

The panes share one playhead and a linked camera: a turn in one turns the other. `grid=(2, 2)` lays out four;
`link=("rotation",)` links rotation only. `split[1]` is the second pane's `View`.

A shorter run holds its last frame past its end, and its badge says "Ended" (`distribute="leading"`, the default).
To have every run end together, spread each over the whole playhead:

```python
spread = cavitas.Split(empty, shaken, distribute="normalize")
print(spread)                                   # Split(2 panes: as read, MD, link=rotation+pan+zoom, distribute=normalize)
```

## Cards that move together

Each structure can be its own page, as cards on a board, and still turn and play together. Name a link group:

```python
from pathlib import Path

Path("cards/player").mkdir(parents=True, exist_ok=True)
for name, path in (("empty", "sample_data/Al_0co2-1.cif"), ("md", "run.extxyz")):
    target = cavitas.Trajectory.read(path) if path.endswith(".extxyz") else path
    cavitas.View(target, cavities=(), link_group="formate").export(f"cards/{name}", player="cards/player")
cavitas.Controls("formate").export("cards/controls", player="cards/player")
```

Serve `cards` over HTTP and open the pages in iframes of one page, or in tabs: a turn, pan or zoom in one moves the
others, and play in any of them, or on the control page, plays all. The control page also moves the frame and the
rate, turns every card home or down a, b or c, and bonds or frees each of rotation, pan, zoom and the playhead.
`link=("rotation", "playhead")` shares only those. A shorter run holds its last frame. Two boards on one server keep
apart with `link_scope="board-7"`, or with `?link_scope=board-7` added to each card's address. A view's
buttons stay out of sight until the pointer is over it, fading in and out; `chrome_on_hover=False` keeps them shown.

## A million-atom run

The sample cell tiled $22 \times 22 \times 22$ is 1,107,392 sites. The coordinates go in as an array on disk, read in place, and
the frames are fetched as the playhead needs them:

```python
from pymatgen.core import Structure

cell = Structure.from_file("sample_data/Al_0co2-1.cif")
crystal = cell * (22, 22, 22)
coordinates = np.lib.format.open_memmap(
    "big-run.npy", mode="w+", dtype=np.float32, shape=(4, len(crystal), 3)
)
for index in range(4):
    coordinates[index] = crystal.cart_coords + rng.normal(0.0, 0.05, (len(crystal), 3))
coordinates.flush()

big = cavitas.View(
    cavitas.Trajectory(crystal, np.load("big-run.npy", mmap_mode="r"), stream=True),
    cavities=(),
)
print(big.summary)
```

Scenes of this size are covered in [large-scenes.md](large-scenes.md).

## A kernel on another machine

On the server, in a script or a notebook:

```python
remote = cavitas.View("sample_data/Al_0co2-1.cif")
remote.serve()
print(remote.tunnel)
remote.stop()
```

`serve()` prints the line to type on your laptop, `ssh -N -L <port>:127.0.0.1:<port> you@server`, and the address to
open. The browser on your laptop draws; only coordinates cross the link. Inside a PBS or Slurm job, cavitas first
forwards the port back to the login node, so the line you type does not change. Leave out `stop()` to keep serving.

In a Jupyter notebook on the server, the viewer needs no port beyond the notebook's: it draws in the cell, and with
`anywidget` installed it talks back to the kernel over the notebook's own connection.

## Double-click a file

- **JupyterLab**: `web/extensions/jupyterlab` opens a `.cif`, `POSCAR`, `.extxyz` or `XDATCAR` in a new notebook
  beside it, running the `View` call above.
- **VS Code**: `web/extensions/vscode` opens the same files in an editor tab, built by the interpreter the Python
  extension has selected.

Neither is published; each folder's README says how to build and install it.
