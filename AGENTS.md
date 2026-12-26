# Using cavitas from an agent

This file is for an AI agent that uses cavitas: opening a periodic structure or an MD trajectory, setting what the
human sees, reading back the atoms the human picked, and running geometric checks, from the kernel or from a shell.

cavitas is a Python package with a WebGL viewer for periodic materials. It runs in Jupyter, VS Code notebooks and
plain scripts, and it serves the viewer over SSH from a cluster. Every example below was run on
`sample_data/Al_0co2-1.cif` (a 104-site aluminium formate framework) from the repository root, by `docs/run_examples.py`.

## Install

Install it from PyPI, with the extras for the notebook viewer and its channel back to Python (from a checkout:
`pip install -e ".[viewer,widget]"`):

```bash
pip install "cavitas[viewer,widget]"
```

Python 3.11 or newer. Add `md` for XTC and DCD files (MDAnalysis). Pictures need playwright and its Chromium:
`pip install playwright && playwright install chromium`.

## Open a structure

```python
import cavitas

view = cavitas.View("sample_data/Al_0co2-1.cif")
print(view.summary)                             # 104 sites
print([cavity["label"] for cavity in view.cavities])
```

`View(path)` reads any file pymatgen reads (CIF, POSCAR, CONTCAR and the rest), finds the cavities, and builds the
page. In a notebook, a `View` as the cell's last value draws it. In a script, `view.show()` opens a browser window, or
serves the page and prints the `ssh -L` line when the session came in over SSH. `cavities=()` skips the cavity search.

## Open a trajectory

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

run = cavitas.View(cavitas.Trajectory.read("run.extxyz"))
print(run.summary)                              # 20 frames of 104 sites at 12 fps
```

`Trajectory.read` reads an extended XYZ, a fixed-cell XDATCAR or an ASE `.traj` in place, and an XTC or DCD with `topology=`. A path alone opens the run too:
`cavitas.View("run.extxyz")`. Any other
format goes in as `cavitas.Trajectory(structure, coordinates)`, with `coordinates` shaped `(frames, sites, 3)` in
$\mathrm{\AA}$; a `numpy.memmap` is read in place. Energies, forces and stresses in an extended XYZ open a Properties tab.

## Drive the view

What the human sees is set when the view is built:

```python
picked = cavitas.View(
    "sample_data/Al_0co2-1.cif",
    parts={"picked": {"sites": [0, 12]}},       # outlined, by 0-based site index
    camera_angles=(30, 20, 0),
    camera_zoom=1.4,
    box={"corner": (0.5, 0.5, 0.5)},            # the lattice box, moved by half a cell
)
```

`picked.move_box(...)` and `picked.move_cut(...)` move the box and the cut plane of a view already on screen. Any
setting of the panel is a keyword: `camera_projection="orthographic"`, `background_color="#ffffff"`, `repeat=...`.
`widgets=["cavity_mode", "fog", "show_cavities"]` keeps those settings on the scene as buttons of their own (a set
named "This view"; `widgets={"Cavities": [...], "Light": [...]}` names several), and `view.agent.state()["widgets"]`
says which the scene draws and which it folded for want of room.

A frame card names a file, its digest, a frame, picked atoms and a camera. An agent can write one and open it:

```python
import hashlib
import socket
from pathlib import Path

path = Path("run.extxyz").resolve()
card = f"""cavitas frame v1
file     {socket.gethostname().split('.')[0]}:{path}
sha256   {hashlib.sha256(path.read_bytes()).hexdigest()}
frame    5 of 20
select   #0 Al, #12 O
view     camera_zoom=1.4
"""
opened = cavitas.View(card)                     # frame 5, sites 0 and 12 picked, zoomed in
```

A card whose file has changed since is refused with both digests.

## Talk to the human's view from a shell

The human opens a view, `cavitas show PATH` from a shell or `view.serve()` from Python, and opens the address it
prints. An agent on the same machine then reads and drives that view with `cavitas` verbs:

```python
shared = cavitas.View("sample_data/Al_0co2-1.cif", title="formate")
shared.serve()                                  # the human opens the address this prints
```

```bash
cavitas viewing                                 # every open view: id, title, RunId, frame, camera, selection, frame card
cavitas set --frame 0 --camera-angles 30 -20 0 --camera-zoom 1.3
cavitas select 0 12 --mode frame                # pick sites 0 and 12 for the human, and frame them
cavitas annotate --atom-text '{"sites": [0, 12]}'
cavitas covering --target '[0, 12]'             # what stands in front of sites 0 and 12 on the human's canvas
cavitas shot --size 800x600 -o view.png         # the picture as the page holds it
cavitas signoff --decision accept --note "sites 0 and 12 checked" --out signoffs
```

- `cavitas watch` blocks and prints one JSON line for each atom the human picks and each frame change; `--once`
  stops after the first.
- Every verb takes `--view ID` (an id or title from `cavitas viewing`), which may be left out while one view is open.
- A refusal goes to stderr, names what was missing and the command that supplies it, and exits 2.
- Each atom crosses as `{"run": RunId, "frame": F, "site": S, "image": [i, j, k]}`. `RunId` is the SHA-256 of the
  file's bytes and `site` the 0-based index in the file's order. On the command line it is written `SITE[@FRAME][+i,j,k]`,
  for example `12@3+1,0,0`.
- No port beyond the view's own is opened.

From the kernel, `view.agent` carries the same calls: `state()`, `set(...)`, `keywords()`, `show(selections, mode=)`,
`annotate(...)`, `covering(target)`, `selection()`, `capture(size)`, `checks(names)`, `signoff(decision, note, out=)`,
`layers(operation, id, ...)` and `call(method, params)`. `cavitas.covering(view, target, camera_angles=, camera_offset=,
camera_zoom=, size=)` answers what covers a target without a browser (`docs/covering.md`). A page in a browser is driven
through `window.cavitas` (`docs/agent.md`, "The page handle").

```python
print(shared.agent.selection())                 # what the human, or `cavitas select`, picked last
shared.stop()
```

`docs/agent.md` documents every verb.

## Read what the human picked

- `cavitas watch` and `view.agent.selection()`, above.
- The Selection tab's **Copy** puts the picked atoms on the clipboard as text ending with a line such as
  `sites = [1, 0, 2]`, which goes straight into `parts=`.
- The copy button on the panel's home puts a frame card on the clipboard, which `cavitas.View(card)` opens.

`view.to_pymatgen()` and `view.to_ase()` return the structure as the panel has it (poses turned by hand included), once
the view is displayed in a notebook with `anywidget` installed, or served with `view.serve()` and opened.

## Run checks

These checks are deterministic: the same file gives the same answer.

`cavitas check PATH` (or `--view V`, or `view.agent.checks()` in the kernel) runs the nine named checks and prints
`{"findings": [{"check", "severity", "message", "evidence": [Selection]}]}`. The thresholds are a versioned policy
(`cavitas.checks.policy`) whose sha256 travels with the findings. The calls below are the older checks beside them.

```python
import warnings

structure = cavitas.load_structure("sample_data/Al_0co2-1.cif", cavities=False).structure

hydrogens = cavitas.check_hydrogen_positions(structure, warn=False)
print(hydrogens.riding_model, hydrogens.message)   # X-ray riding-model C-H distances, 0.150 short

with warnings.catch_warnings():
    warnings.simplefilter("ignore", cavitas.HydrogenPlacementWarning)
    loaded = cavitas.load_structure("sample_data/Al_0co2-1.cif", guest="CO2")
placed = cavitas.insert_guest(loaded.structure, "CO2", cavity="A1", cavity_analysis=loaded.analysis)
print(placed.insertable, round(placed.margin, 3), placed.closest_contact)

cuts = cavitas.box_cuts(structure, {"corner": (0.5, 0.5, 0.5)})
print(len(cuts["atoms"]), "sites placed by the box")
```

- `check_hydrogen_positions`: X–H distances that came from an X-ray riding model, which make every clearance too large.
- `insert_guest`: whether a rigid guest fits a cavity, with the margin in $\mathrm{\AA}$ and the closest atom pair.
- `box_cuts` and `quiet_box`: which bonds a lattice box cuts, and the box that cuts fewest.
- Bond perception warns (`cavitas.bondcheck.BondingWarning`) about bonds much longer than their kind, contacts just
  past the cutoff, and framework atoms with no bond.

## Save a picture

```python
stills = cavitas.save_frames(cavitas.Trajectory.read("run.extxyz"), "stills", frames=[0, 5])
print([still.name for still in stills])
```

## Not yet available

These are refused today. Do not rely on them.

- `cavitas select ... --mode isolate`: the page cannot yet hide the atoms outside a selection. `--mode highlight` and
  `--mode frame` work.
- A split page's panes do not join the channel yet.
- `pip install 'cavitas[native]'` from PyPI: the compiled readers and bond kernel are built from `rust/cavitas-py`
  with maturin.

## Where to read more

- `docs/agent.md`: every shell verb with every flag, its JSON, and the page handle `window.cavitas`.
- `docs/quickstart.md`: the Python guide: open a CIF, play an MD run, split two structures, a remote kernel.
- `docs/selection.md`: the Selection tab and its Find box (`within 3 of 12`, `bonded to Zn`).
- `docs/frame-card.md`: every line of a frame card.
- `docs/large-scenes.md`: a million atoms.
- `docs/reference.md`: the long reference; its "Public API" section defines every public name, method and property
  with its signature, return value and refusals.
