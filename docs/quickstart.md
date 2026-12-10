# Python guide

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

`autoplay=True` starts the run playing as soon as it opens and loops it at `fps=`, so a page written by
`cavitas.View(cavitas.Trajectory.read("run.extxyz"), fps=12, autoplay=True).export("run-page")` plays with no click.

A run or a band on a page that plays by itself can loop as passes instead. Each pass fades the guests (with their
edges) and the cavity display in on the first frame, rests there, glides to the last frame eased at both ends, holds
it, and fades out; the next pass starts with the next settings of `loop_cycle`, applied while nothing is visible:

```python
passes = cavitas.View(
    cavitas.Trajectory.read("run.extxyz"),
    fps=8,
    autoplay=True,
    loop_rest=(1.2, 1.8),
    loop_fade=0.7,
    loop_ease=True,
    loop_cycle=[
        {"show_cavities": False},
        {"show_cavities": True, "cavity_mode": "regions"},
        {"show_cavities": True, "cavity_mode": "channels"},
    ],
)
passes
```

| Keyword | Default | What it does |
|---|---|---|
| `loop_rest` | `None` (no rest) | Seconds held on the first and the last frame of each pass: one number for both, or `(first, last)`. |
| `loop_fade` | `None` (no fade) | Seconds the guests, their edges and the cavity display take to fade out at the end of a pass and in at the start. |
| `loop_ease` | `False` | Cross the frames as one glide that starts and ends at rest, rather than at the constant rate. |
| `loop_cycle` | `None` | Settings applied one a pass, in turn, while faded. It takes the keywords that say what is drawn: `show_cavities`, `cavity_mode`, `show_polyhedra` and the other figure settings. |

The glide takes as long as the frames take at `fps=`, so the rate control still sets its speed. The play button shows
the loop playing, a press pauses it, and the next press goes on from where it stood. Under reduced motion there is no
fade and no ease. A refused value names the spelling that is accepted, and a view with no frames refuses the keywords.

A run whose frames carry energies, forces or stresses (an extended XYZ written with them, an NEB band) plots them in the
panel's Properties page. `panel_place="properties"` opens the panel there, so the plot is the first thing a reader
sees: `cavitas.View(cavitas.Trajectory.read("band.extxyz"), panel_place="properties")`. It takes any page of the panel
(`"home"`, `"cavities"`, `"structure"`, `"summary"`, `"scene"`, ...), and refuses `"properties"` on a run with nothing
to plot.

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
