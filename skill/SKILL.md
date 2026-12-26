---
name: cavitas
description: Use cavitas, the viewer and geometry toolkit for periodic materials, from an agent - open crystal structures, MD runs and NEB bands from Python (notebook, script or cluster), in the web app or in the macOS app; set what the person sees by Python keyword; read the atoms they picked; find cavities; run geometric checks; export pictures, movies and offline pages; write a feature that adds to the viewer. Use whenever the user works with a CIF, POSCAR, extended XYZ, XDATCAR, trajectory or NEB band and wants to see, compare, measure or photograph it, asks about cavities or pores in a framework, has cavitas open, or wants cavitas to show or do something it does not.
---

# Using cavitas

cavitas opens periodic structures and their runs, draws them in one viewer, finds the empty cavities of porous frameworks, and lets you, the agent, set what the person sees and read back what they picked. The same viewer comes in three forms, built from one source, and a setting has the same name in all three:

| Form | Where it runs | You drive it with |
|---|---|---|
| Python package | notebooks (Jupyter, JupyterLab, VS Code, Colab), scripts, cluster login nodes | `cavitas.View(...)` keywords, and `view.agent` |
| Web app | any browser: a page served by Python or `cavitas show`, an offline page from `view.export`, or `<cavitas-studio>` in a web page | the `cavitas` shell verbs below, or `window.cavitas` on the page |
| macOS app | a window of tabs and splits, no Python needed (a Windows build comes later) | the same `cavitas` shell verbs; see "The macOS app" |

Install: `pip install cavitas` (Python 3.11 or newer; the extra `md` adds XTC and DCD, `export` the parquet tables, `volume` density sections). `cavitas manual` prints this page; `cavitas skill install` writes it to `~/.claude/skills/cavitas` (`--agents` for `~/.agents/skills`, `--dir DIR` elsewhere). Every guide is also Markdown at https://cavitas.app/llms.txt.

## Which form to use

| The person | Do |
|---|---|
| works in a notebook | build `cavitas.View(...)` as the cell's last value; it draws inline, no extension needed |
| runs a script on their machine | `view.show()` opens a browser window |
| is on a cluster over SSH | `cavitas show PATH` or `view.serve()`; both print the `ssh -L` line for their laptop |
| has the macOS app open | the shell verbs against the app; see "The macOS app" |
| wants a page to keep or send | `view.export("scene")` (a folder) or `view.export("scene.html")` (one file); it opens with no Python and no network |

## Open a structure or a run

```python
import cavitas

view = cavitas.View("framework.cif")                      # any file pymatgen reads; cavities found on open. A file of many frames opens as the run
print(view.summary)
run = cavitas.View(cavitas.Trajectory.read("run.extxyz"), fps=12)   # extended XYZ, XDATCAR, ASE .traj; XTC/DCD with topology=
band = cavitas.View(cavitas.Trajectory.read("band.extxyz"))         # an NEB band: energies, forces and stresses open a Properties tab
```

`cavities=()` skips the cavity search. Any other format goes in as `cavitas.Trajectory(structure, coordinates)` with coordinates shaped `(frames, sites, 3)` in Å; a `numpy.memmap` is read in place, so runs of a million atoms play.

## Set what the person sees

Every panel control is a keyword of `cavitas.View`; `cavitas keywords` lists them all with types and defaults.

```python
picked = cavitas.View(
    "framework.cif",
    parts={"picked": {"sites": [0, 12]}},     # outlined, by 0-based site index
    camera_view="iso", camera_zoom=1.2, fog=0.5,
    show_cavities=True, cavity_mode="regions",  # or "spheres", "channels"
    box={"corner": (0.5, 0.5, 0.5)},          # the lattice box, moved by half a cell
)
```

Compare with `cavitas.Split(view, run)`: side by side, one playhead, linked cameras (`link=("rotation",)` links rotation only).

## Cavities and guests

```python
from ase.io import read
from cavitas import cavity

found = cavity.from_ase(read("host.extxyz")).cavities(probe=1.26)
found.table      # one row per cavity: label, class, volume, widest point
found.windows    # the windows between cavities, with clearance
```

`cavitas.insert_guest` says whether a rigid guest fits, with the margin in Å and the closest atom pair.

## Checks

`cavitas check PATH` (or `view.agent.checks()`) runs nine deterministic checks (overlaps, isolated atoms, coordination, hydrogens, metals, terminal oxo, broken molecules, stretched bonds) and cites each finding's atoms. `cavitas.check_hydrogen_positions(structure)` flags X-ray riding-model hydrogens, which make every clearance too large.

## Pictures, movies, offline pages

```python
cavitas.save_frames(run, "stills/", frames=[0, 5], size="85mm", dpi=600)   # the panel's Export tab, per frame
cavitas.save_frames(run, "panels/", frames=[0], length_scale="2mm", dpi=600)  # one ångström 2 mm long in every picture
cavitas.save_movie(run, "run.gif", fps=8)
view.export("scene")                                                     # a folder that opens offline
```

Pictures need playwright and its Chromium (`pip install playwright && playwright install chromium`).

## Talk to the person's view from a shell

When the person has a view open (a served page, a notebook view, or the macOS app), the `cavitas` verbs read and drive it:

```bash
cavitas viewing                                  # every open view: id, title, frame, camera, selection, frame card
cavitas set --frame 0 --camera-angles 30 -20 0 --camera-zoom 1.3
cavitas select 0 12 --mode frame                 # pick sites 0 and 12 for the person, and frame them
cavitas watch --once                             # wait for the person to pick an atom
cavitas shot --size 800x600 -o view.png          # the picture as the page holds it
cavitas signoff --decision accept --note "sites 0 and 12 checked" --out signoffs
```

Every verb takes `--view ID` when more than one view is open. An atom crosses as `{"run": RunId, "frame": F, "site": S, "image": [i, j, k]}` (written `12@3+1,0,0` on the command line). A command prints one line of JSON on stdout; a refusal is two lines on stderr, `cavitas VERB: what was missing` and `  fix: the command that supplies it`, and exit 2. From the kernel, `view.agent` has the same calls: `state()`, `set(...)`, `keywords()`, `show(...)`, `annotate(...)`, `covering(...)`, `selection()`, `capture(size)`, `checks(...)`, `signoff(...)`, `layers(...)`, `call(method, params)`.

## The web app

The viewer is a page. `view.serve()` and `cavitas show PATH` serve it on a loopback port (with the `ssh -L` line from a cluster); `view.export(...)` freezes it with its frames into files that need no server; `<cavitas-studio>` (`cavitas`) mounts it in your own page or React app. Every page carries `window.cavitas` (`setSettings`, `setCamera`, `setFrame`, `setPanel`, `capture`, `covering` and the rest; https://cavitas.app/docs/agent.md, "The page handle", lists every member), so a browser script can drive an exported page as you would a live view.

## Build a feature

When what the person needs is not in cavitas, write it as a feature: one JavaScript file, with a Python module where there is something to compute. It draws on the scene, colours atoms, answers clicks, and has its own page with settings and plots. Read `build-a-feature.md` beside this file first, from the empty folder to the installed zip, and look names up in `feature-reference.md` beside it (also https://cavitas.app/docs/build-a-feature.md and https://cavitas.app/docs/feature-reference.md).

```bash
cavitas feature new "My Paths"            # a folder with a feature that runs as it is
cavitas feature dev my-paths run.extxyz   # opens it, and starts it again whenever a file changes
cavitas feature pack my-paths             # checks it and writes the zip
cavitas install my-paths-0.1.0.zip        # a feature runs with the person's own rights: install only what they asked for
```

## The macOS app

The cavitas app is a window of tabs. Each tab is one structure or trajectory, and tabs split into columns and rows. You
drive what the person sees, with the same commands and the same keyword names as Python's `cavitas.View`. Everything
you do is visible to them, and a mark in the tab strip says an agent is connected.

The command is `cavitas`, the same on every machine. The app ships its own (Help → Install Command Line Tool puts it
on your PATH; until then it is `/Applications/cavitas.app/Contents/MacOS/cavitas`); where the Python package is
installed (`pip install cavitas`), its `cavitas`
answers the same verbs the same way, and also reaches notebook views.

A command prints its answer as one line of JSON on stdout (`viewing` and `keywords` print text unless `--json`). A
refusal is two lines on stderr, `cavitas VERB: what was missing` and `  fix: the command that supplies it`, and exit 2.

### Coming forward, or not

The person may be working in another app. Unless you need their attention, never bring the app forward:

```bash
cavitas launch                      # starts it quiet: drawn, but behind whatever they are using
cavitas launch --present hidden     # off screen altogether; scenes still build, draw and capture
cavitas --present pop open md.extxyz   # comes forward with focus: only when they should look now
cavitas present quiet               # change it for the running app
```

Every command takes `--present pop|quiet|hidden`. Without it, the app stays as it is.

### First look

```bash
cavitas viewing          # each pane's id, file, frame card; each app's windows, groups and tabs
cavitas state            # the same as JSON (viewing --json)
cavitas graphics         # the backend drawing (WebGPU or WebGL) and its adapter
cavitas issue            # the app's last error as a report to github.com/deng-group/cavitas, on a card the person reads
cavitas issue --title T --text X   # your own report on that card: what was done, what happened, what was expected
cavitas measure --view p0 [--frames 240] [--density 1.5]   # how fast it draws while turning: p50/p95 ms and fps
cavitas measure --view p0 --gesture rotate|pan             # a person's drag: press (pivot found), each move's handler work, and the frame
cavitas measure --gesture open PATH                        # what an open costs: tab shown, read, columns, tab made, first picture
cavitas measure --gesture open PATH --cancel-after 200     # the same, closing the tab after 200 ms; --task-probe times the longest main-thread task
cavitas keywords         # every keyword `set` takes: name, kind, type, default, help
```

Panes are named by id (`p1`, `p2`, …); `--view` takes an id, a prefix of one or a tab's title, and `--pane` is the
same flag. A command without `--view` acts on the pane the person is looking at. With more than one app running,
`cavitas apps` lists them and `--app PID` picks one.

### Open, arrange, close

```bash
cavitas open ALF.cif                       # a tab of its own, after the one showing
cavitas open md.extxyz --split right       # into the split showing, right of the focused tab
cavitas open neb.xyz --split down --group g1
cavitas focus p2                           # shows p2's tab (its split, if it is in one)
cavitas split p2 right                     # a copy of p2 beside it, in its split
cavitas close p3
cavitas window p2                          # p2's tab into a window of its own (the person's; an agent drives only the first)
cavitas windows                            # every window: shown, focused, which one an agent drives, its files
```

The strip is a browser's split view: each tab shows alone, filling the window, until tabs are put together into a
split, which the strip draws as one tab. `state` lists the `strip` (each entry's tabs) and the entry `showing`.

Any file opens: CIF, mmCIF, POSCAR/CONTCAR/XDATCAR, XYZ/extended XYZ, PDB, LAMMPS data/dump, XTC with its topology
(`--topology`). A file named for nothing (`notes.txt`) is read by its first lines.

### Several panes at once

These act on the split showing; each split keeps its own.

```bash
cavitas group --frames normalize     # or leading (the default)
cavitas group rotation=on pan=on zoom=off playhead=on
```

- **Leading** stands frame i of every pane at playhead position i. A shorter run holds its last frame, and its badge says
  "Ended".
- **Normalize** spreads every run over the whole rail, so all panes stand at the same fraction of their run. A short run
  glides between its real frames, and its badge says "Interpolated".
- Links are on by default: rotation, pan and zoom move every linked pane together, and so does the playhead.

### Settings, by their Python names

```bash
cavitas set stick_radius=0.2 atom_scale=0.45 camera_view=z
cavitas set --view p2 'cavity_overrides={"A": {"color": "#c33333", "opacity": 0.4}}' cavity_border_width=2
cavitas set --frame 120
cavitas set --camera-angles 0 90 0 --camera-offset 0 0 0 --camera-zoom 1.5   # degrees, Å, 1 is the opening framing
```

A run whose cell changes (an NPT run, say) is a scene per frame: `--frame` on its pane loads that frame's scene and
keeps the camera, and `state` shows its own frame and frame count. The shared playhead does not move it.

A value is read as JSON, and as a string where it is not JSON. Every keyword is checked before any is applied: one bad
name or value refuses the whole call and names it. Never send a browser key such as `stickRadius`; the refusal names
the keyword (`stick_radius`). What you set is remembered for that scene and travels to linked panes, as a change made
in the panel would.

A viewer's buttons stay shown (`chrome_on_hover`, off by default); `cavitas set chrome_on_hover=true` fades them out
until the pointer is over the scene and back in when it returns, and
`show_chrome=false` takes them away altogether, as for a picture.

Pulling an outer edge of the cell box out repeats the cell that way, and pushing it in takes one back
(`drag_cell_edges`, on by default). Repeated cells are drawn solid by default (`periodic_opacity` and
`periodic_guest_opacity` are 1); lower them to fade the copies.

### Layers

```bash
cavitas layers set L1 layer.json       # a layer, described as Python's View(layers=...) takes it
cavitas layers update L1 patch.json    # change part of it
cavitas layers remove L1
```

Each answers with every layer the view now holds.

### Separate pages that move together

From Python, each structure can be a page of its own (a card on a board) and still turn and play with the others:
`cavitas.View(run, link_group="name").export("cards/run", player="cards/player")` for each, and
`cavitas.Controls("name").export("cards/controls", player="cards/player")` for a page of play, frame, rate, reset view,
look down a, b or c, and one switch per channel. `link=` takes the names `cavitas group` does; a shorter run holds
its last frame; a page opened later takes the group's camera and frame; `link_scope=` (or `?link_scope=` in a
page's address) keeps two boards on one server apart. Pages of one board follow a drag in the same frame.

### Atoms, exactly

An atom is `SITE[@FRAME][+i,j,k]`:
- `SITE` is the 0-based index in the file's own order.
- `FRAME` is the 0-based frame (default: the one on screen).
- `i,j,k` is the lattice translation of the periodic copy (default: the home cell).

```bash
cavitas select 12 12+1,0,0 40@3 --mode frame     # pick them; frame also moves to their frame
cavitas selection                                # what the person has picked, as {run, frame, site, image}
cavitas watch                                    # one JSON line per pick, frame change or tab change
```

### Pictures

```bash
cavitas shot out.png                     # the focused pane, as drawn, at the screen's density
cavitas shot --view p2 -o p2.png
cavitas shot --window window.png         # every pane, as the window shows them
cavitas shot --size 1200x900 -o big.png  # at a size in CSS pixels instead of the pane's own
```

### Annotations, what covers what, checks

```bash
cavitas annotate --atom-text '{"sites": [12, 40]}' --text '[{"text": "CO2", "sites": [104, 105, 106]}]'
cavitas covering --target '[240, 241, {"shape": "all"}]' --margin 2    # what stands in front of them on screen
cavitas covering --target '[240, 241]' --margin-angstrom 1.5           # the footprint grown in Å instead of pixels
cavitas signoff --decision accept --note "H positions fine" --out signoff.json   # a decision about the view, as JSON
cavitas check            # the app refuses, naming `cavitas check PATH`, which needs the Python package
```

### Any message, and the other cavitas

Any message can also be sent by name: a `view.*`, `selection.*`, `checks.*` or `signoff.*` message goes to a pane,
any other to the app.

```bash
cavitas call view.state --view p1
cavitas call group.set '{"distribution": "normalize"}'
```

The Python package's `cavitas` speaks to the app with the same requests: `cavitas viewing` lists the app's panes
beside notebook views, and every verb here works from it. Only it has `cavitas show PATH`, `batch`, `export` and the
other corpus commands, and `cavitas check PATH`; the app's own `cavitas` refuses them, naming `pip install cavitas`.
`cavitas link HOST` joins the app's Workspace to the cloud cavitas on HOST (a name of the account's SSH configuration,
such as `myserver`): the two become one Workspace, and a change on either side, by a person
or an agent, is made on the other. `cavitas link` says what the app is linked to, `cavitas link --off [HOST]` ends a
link, and `cavitas sessions` lists the links with each cloud's Workspaces, linked Macs and jobs (on a server with no
app, the cloud cavitas running there).

### Messages

The routes are `app` (the window) and `call` (one pane). Every message:

- `app.state`
- `app.present {mode}` (pop, quiet or hidden)
- `tab.open {path, group?, split?, topology?}`
- `tab.close {pane}`
- `tab.focus {pane}`
- `app.windows` (every window: shown, focused, which one an agent drives, the files it holds, tabs handed to it not yet open)
- `tab.window {pane}` (moves the tab to a new window of its own, as it stands; that window is the person's, and an agent reaches only the first)
- `group.split {pane, direction}`
- `group.set {distribution?, link?}`
- `app.capture {}` (the whole window)
- `app.graphics` (the backend drawing, WebGPU or WebGL, and its adapter: the Graphics Report)
- `app.issue {title?, text?}` (puts a report on the app's Report issue card and answers with its words; the issue is public and only the person can submit it, so say what you wrote and leave the press to them)
- `app.measure {pane?, frames?, density?}` (frame times while a pane turns once: p50, p95, max, fps, submission and GPU wait apart, the slowest steps; `density` prices the pixels)
- `app.measure {gesture: "open", path}` (opens `path` as a person's open does and times it by stage: `shown_ms` the tab in the strip, `host` the read, `pieces` the large columns, `pane` the tab made, `picture` from the ask to a scene built, framed and compiled, `first_draw_ms` one draw waited on)
- `app.measure {pane?, frames?, density?, gesture: "rotate" | "pan"}` (a drag sent as pointer events through the pane's own handlers: `press_ms`, `move_p50_ms`/`move_max_ms` per event, then the frame as above)
- `view.state`
- `view.set {options?, frame?, camera?, settings?}`
- `view.keywords`
- `view.show {picked, mode?, frame?}`
- `view.annotate {marks}`
- `view.covering {target, margin?, margin_angstrom?}` (what stands in front of the target on screen)
- `view.layers {operation, id, description? | patch?}` (`operation` is set, update or remove)
- `view.findCavities {min_radius?, min_separation?}` (Find cavities on the frame on screen, as the panel's button does; a run's other frames are then searched in the background, all at once, and followed. `view.state`'s `cavities` says `running`, `following` with its `progress`, `followed`, or `failed`)
- `view.capture {}` (the pane as it stands)
- `selection.get`
- `link.connect {host}` (joins the app's Workspace to HOST's cloud cavitas; answers with the link and what the cloud holds)
- `link.disconnect {host?}` (ends the link to HOST, or every link)
- `link.state` (each link: the host, this app's peer name, whether it is up, and the cloud's sessions)
- `tab.pull {pane}` (on a cloud cavitas: fetches the file of a tab a linked Mac opened; a large file answers that it is still coming, ask again)

`watch` prints the events `selection.changed` (the person's picks), `frame.changed` (a move to another frame) and, in
the app, `tab.changed` (a tab opened, closed or moved), each naming its pane.

### Good habits

- Read `viewing` (or `state`) before acting, and again after anything the person may have changed.
- Prefer one `set` with every keyword over many calls: it is checked and applied as one.
- When the person asks "which atoms", read `selection`; never guess from a screenshot.
- Say what you changed. They can see it happen, and they should not have to wonder why.

## Where to read more

Every page of https://cavitas.app is also Markdown at its address plus `.md`; https://cavitas.app/llms.txt lists them. Start with https://cavitas.app/docs/quickstart.md, https://cavitas.app/docs/agent.md (every shell verb with every flag, its JSON, and the page handle), https://cavitas.app/docs/reference.md (its Public API section defines every Python name, method and property), https://cavitas.app/docs/python-keywords.md (every keyword), https://cavitas.app/docs/cavities.md and https://cavitas.app/docs/figures.md.
