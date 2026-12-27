<p align="center"><img src="desktop/icon.svg" width="112" alt="cavitas icon"></p>

<p align="center"><a href="https://pypi.org/project/cavitas/"><img src="https://img.shields.io/pypi/v/cavitas" alt="PyPI version"></a> <a href="https://pypi.org/project/cavitas/"><img src="https://img.shields.io/pypi/pyversions/cavitas" alt="Python versions"></a> <img src="https://img.shields.io/pypi/l/cavitas" alt="License"></p>

<p align="center"><a href="https://cavitas.app"><img src="https://cavitas.app/assets/million-wide.gif" width="100%" alt="1,107,392 atoms of aluminium formate in cavitas, the camera flying from the whole 25 nm cube in to single atoms and back"></a></p>

<p align="center"><sub>1,107,392 atoms, from the whole cube to single atoms. The same engine draws more than a million atoms at 60 frames a second on a MacBook with an M1 chip.</sub></p>

# Cavitas

Cavitas is a viewer and geometry toolkit for periodic materials and their molecular-dynamics runs. It opens crystal structures and trajectories, plays runs of up to a million atoms, puts structures side by side on one playhead with linked cameras, and finds the empty cavities of porous frameworks such as metal–organic frameworks.

Website and documentation: [cavitas.app](https://cavitas.app). Every page there is also Markdown at its address plus `.md`, and [cavitas.app/llms.txt](https://cavitas.app/llms.txt) lists them all for agents.

The same viewer comes in three forms, built from one source:

| Form | For | Start with |
|---|---|---|
| **A desktop app** (Windows and Mac) | Opening files in tabs and splits, with no Python | [The app](#the-app) |
| **A Python package** (`pip install cavitas`) | Notebooks, scripts and clusters: view, compare, export pictures and offline pages, find cavities | [The Python package](#the-python-package) |
| **A web component** | Embedding the viewer in your own page or React app | [The web component](#the-web-component) |

What a structure looks like, how a run plays and what a setting means is the same in all three, because the app and the Python package both draw with the web component.

## What it opens

CIF (with symmetry), mmCIF, POSCAR/CONTCAR, XDATCAR, XYZ and extended XYZ, PDB, LAMMPS data and dump, XTC and DCD with their topology, and anything else pymatgen or ASE reads from Python.

## Speed and memory

Six open-source web viewers, each at its default settings, on five metal–organic frameworks of about a million atoms each. Speed is measured while the whole block turns, memory at rest.

<p align="center"><a href="https://cavitas.app/blog/benchmark-2026-12-27"><img src="https://raw.githubusercontent.com/deng-group/cavitas/main/docs/images/benchmark-0.4.3.png" width="560" alt="Speed against memory at rest for six viewers on a million atoms: cavitas at 94 fps and 0.22 GB, megane, Mol*, NGL, 3Dmol.js and matterviz between 12 and 33 fps and 0.61 and 5.80 GB"></a></p>

| Viewer | Speed, median fps | Memory at rest, GB |
|---|---|---|
| cavitas 0.4.3 | 94 | 0.22 |
| megane 0.22.0 | 33 | 0.61 |
| Mol* 5.14.0 | 29 | 0.62 |
| NGL 2.5.0 | 23 | 2.30 |
| 3Dmol.js 3.0.0 | 22 | 2.48 |
| matterviz 0.12.0 | 12 | 5.80 |

Averages over aluminium formate, MOF-5, HKUST-1, ZIF-8 and UiO-66, measured on 27 December 2026 on a MacBook Pro with an M1 chip in Chrome 159, at 1440 × 900 with the screen's 60 Hz limit off. Each viewer was run once on each framework. With the whole block in view, cavitas and Mol* draw no bonds; the others do. More: [cavitas.app/blog/benchmark-2026-12-27](https://cavitas.app/blog/benchmark-2026-12-27).

## Cavities

Cavitas finds the empty cavities of a porous framework and draws them three ways: a sphere at each cavity's widest point, the region of space each cavity owns, or the channels left between them. Below, an NEB band of a CO2 crossing from one cavity of aluminium formate to the next plays with its cavities as light filled regions, then as solid channels, then not drawn, beside the panel plotting the band's energy at each frame.

<p align="center"><img src="https://cavitas.app/assets/cavity-loop.gif" alt="A CO2 molecule moving between two cavities of a porous framework in cavitas, the cavities shown as light filled regions, then as solid channels, then hidden, beside the panel plotting the band's energy at each frame"></p>

```python
band = cavitas.View(cavitas.Trajectory.read("band.extxyz"), cavity_mode="regions", panel_place="properties")
```

How cavities are found and drawn: [docs/cavities.md](docs/cavities.md).

## The app

The app is the viewer's Workspace in a window: files open in tabs, tabs drag into columns and rows, and one playhead and one camera can be shared across them, each link switchable. Rust reads the files and builds their scenes; no Python, notebook kernel or local server is involved.

Build it from a checkout, with Node, pnpm, stable Rust and the platform's Tauri prerequisites:

```sh
cd web
pnpm install --frozen-lockfile
pnpm desktop:build --bundles app
```

- How to use it: [docs/desktop.md](docs/desktop.md).
- What it must do: [spec/desktop/app.md](spec/desktop/app.md), [spec/desktop/workspace.md](spec/desktop/workspace.md), [spec/desktop/readers.md](spec/desktop/readers.md).

## The Python package

```bash
pip install cavitas
```

Python 3.11 or newer, from [PyPI](https://pypi.org/project/cavitas/). Optional extras: `widget` (the notebook panel talks back to the kernel through anywidget), `viewer` (IPython display, 3D model export with trimesh, layer checks with jsonschema), `export` (parquet tables for `cavitas export`), `md` (XTC and DCD), `volume` (density sections), `figures` (the store plates). For development, from a checkout: `pip install -e ".[viewer,widget]"`.

```python
import cavitas

view = cavitas.View("framework.cif")                          # a structure, with its cavities
run = cavitas.View(cavitas.Trajectory.read("run.extxyz"), fps=12)   # an MD run, read as it plays
cavitas.Split(view, run)                                      # side by side, one playhead, linked cameras
```

In a notebook the last line draws the viewer inline: classic Jupyter, JupyterLab, VS Code and Colab. There is no notebook extension to install, because the viewer is one self-contained page shipped inside the package. From a script, `view.show()` opens a browser, or serves the page when there is no display; from a cluster, `cavitas show framework.cif` prints the SSH tunnel to type on your own machine.

The package also exports what it shows:

| Export | Call |
|---|---|
| Pictures, at a size in pixels or millimetres | `cavitas.save_frames(frames, "stills/", size="85mm", dpi=600)`, or the panel's Export tab; see [docs/figures.md](docs/figures.md) |
| Pictures of different structures at one scale | `cavitas.save_frames(frames, "panels/", length_scale="2mm", dpi=600)`: one ångström 2 mm long in each |
| A movie of a run | `cavitas.save_movie(run, "run.gif", fps=8)` |
| An offline page or folder that opens with no Python and no network | `view.export("scene.html")`; see [docs/static-export.md](docs/static-export.md) |
| The structure back into Python | `view.to_pymatgen()` |

And it holds the cavity engine on its own:

```python
from ase.io import read
from cavitas import cavity

space = cavity.from_ase(read("host.extxyz"))
found = space.cavities(probe=1.26)
found.table          # one row per cavity: label, class, volume, widest point
```

- Start here: [docs/quickstart.md](docs/quickstart.md), then the topic guides in [docs/](docs/README.md); cavities in [docs/cavities.md](docs/cavities.md) and [docs/cavity-component.md](docs/cavity-component.md).
- Every keyword of `cavitas.View`: [docs/python-keywords.md](docs/python-keywords.md).
- What it must do: [spec/library/components.md](spec/library/components.md), [spec/reach/notebook-transport.md](spec/reach/notebook-transport.md), [spec/library/static-export.md](spec/library/static-export.md), [spec/rendering/cavities.md](spec/rendering/cavities.md).

## The web component

The viewer is one npm package, `cavitas`, with four imports:

| Import | What it is |
|---|---|
| `cavitas/core` | Scene documents and resource stores; runs in Node |
| `cavitas/io` | `open()`: a CIF, POSCAR, XYZ, PDB, LAMMPS or ASE file into a scene, in the page |
| `cavitas` | `mount()` and the `<cavitas-studio>` element |
| `cavitas/react` | A React wrapper, with React 18 or 19 as a peer |

```ts
import { defineCavitasStudio } from 'cavitas';

defineCavitasStudio();
const viewer = document.createElement('cavitas-studio');
viewer.style.cssText = 'display:block;width:480px;height:360px';
viewer.scene = scene;   // the scene document Python writes, or one you build with cavitas/core
document.body.append(viewer);
```

Each element has its own settings, camera and playhead; a page holds at most two WebGL contexts however many it has. `npm install cavitas` installs it, `pnpm build:packages` in `web/` builds it, and [examples/npm/](examples/npm/README.md) has a working page for the element, a dropped file, React 18, React 19 and Node.

- How to use it: [docs/library.md](docs/library.md).
- What it must do: [spec/library/packages.md](spec/library/packages.md), [spec/library/element.md](spec/library/element.md), [spec/library/mount.md](spec/library/mount.md), [spec/library/react.md](spec/library/react.md), [spec/library/source.md](spec/library/source.md), [spec/library/io.md](spec/library/io.md).

## For AI agents

An agent in a shell can read what a person has open, in the app, a notebook or a served page, set the view, select atoms for them, hear the atoms they click and take exact pictures, with the `cavitas` command:

```bash
cavitas viewing          # every open view: title, frame, camera, selection
cavitas set --frame 0 --option stick_radius=0.2
cavitas shot --size 800x600 -o view.png
```

An agent starts at [AGENTS.md](AGENTS.md) and [skill/llms.txt](skill/llms.txt); the commands are in [docs/agent.md](docs/agent.md) and the protocol in [spec/agent/channel.md](spec/agent/channel.md).

## How it is built

| Component | What it owns |
|---|---|
| **cavity** | The map of a structure's empty space, its cavities and the windows between them, and guest insertion |
| **studio** | The viewer: one pane, splits, and the Workspace the app shows |
| **agent** | The commands an agent uses, their carriers and the sign-off record |
| **settings** | Every setting declared once, with its scope, default and Python keyword |

They stand on one core of readers, bonds, radii and atom identity, written in Python and in Rust (`rust/`). The viewer is TypeScript and WebGL/WebGPU (`web/`).

## Specifications

Every behaviour is written down as the user asked for it, one topic a file, in [spec/](spec/README.md): the demand in the user's words, what a person sees, the designs that were rejected, and the tests that hold it. Code follows the spec. The main sets:

| Folder | Covers |
|---|---|
| [spec/split/](spec/README.md) | Splits, the linked camera, the one playhead, synchronized windows |
| [spec/rendering/](spec/README.md) | Scale, which atoms may be left undrawn, playback and streamed runs, cavities, WebGPU |
| [spec/figure/](spec/README.md) | Pictures: axes, light, labels, arrows, legends, polyhedra |
| [spec/panel/](spec/README.md) | The panel's tabs: Properties, Selection, the frame card, shortcuts |
| [spec/desktop/](spec/README.md) | The app, its Workspace, readers and cloud link |
| [spec/library/](spec/README.md) | Components, the web packages, static export |
| [spec/agent/](spec/agent/channel.md), [spec/settings/](spec/settings/component.md), [spec/rust/](spec/README.md), [spec/reach/](spec/README.md) | The agent channel, settings, the Rust workspace, notebook transport |
