# The cavitas app (macOS)

The app opens structures and runs from Finder in one window, with no Python:
- structures in tabs, dragged into columns and rows
- one playhead and one camera across them, each link switchable
- every viewer panel, per pane

Rust reads the files and builds their scenes. No Python, notebook kernel or localhost server is part of it.

## Build it

With Node, pnpm, stable Rust and the platform's Tauri prerequisites (the Xcode command-line tools on a Mac):

```sh
cd web
pnpm install --frozen-lockfile
pnpm desktop:build --bundles app
open ../rust/target/release/bundle/macos/cavitas.app
```

`desktop:build` builds the page, then the command `cavitas` (the app's own client), which it puts inside the bundle, then the app.

## Open files

- **File → Open…** (⌘O) takes several files at once; each opens in a tab.
- **File → New Tab** (⌘T, or the + in the strip) shows a New Tab with Open… and the recent files, as a browser's new tab page; pick one and it opens there. ⌘W closes the New Tab. Point at a recent file to show its bin, which takes it off the list (the file stays where it is).
- **Finder:** drop files on a column's edge to split it, or on its middle to join it. Open With and double-click work too.
- **Formats:** CIF (with symmetry), mmCIF, POSCAR/CONTCAR, XDATCAR, XYZ/extended XYZ, PDB, LAMMPS data and dump, ASE trajectories (`.traj`, a changing cell kept frame by frame), and XTC with its topology, which the app asks for. A PDB atom with blank element columns takes its element from its name; `X`, and a water model's massless site (`MW`, `EP`, `LP`), is a dummy atom, drawn small and never bonded; `CRYST1 1 1 1 90 90 90` (an NMR or model structure) and an XTC with no box open as molecules. The MDAnalysis test set opens whole: `cavitas open adk_oplsaa.xtc --topology adk_oplsaa.pdb` (10 frames, 47,681 atoms, 11,084 of them TIP4P dummy sites).
- **Unrecognised names:** a file whose name says nothing (`notes.txt`) is read by its first lines. A file that is none of these formats is refused, naming every format tried, and the tabs already open stay as they were.

## Tabs, splits, frames, links

- **Tabs:**
  - A file's tab appears immediately, with an opening sheet while its complete scene is prepared. You can choose,
    move or close the tab during the read, scene build and upload; its menu stays above the opening sheet,
    and ⌘W cancels that tab's work.
  - A run opens on its complete reference frame, then starts buffering playback once that first picture is ready.
  - The strip works like a browser's split view. Each file opens as a tab of its own, and clicking a tab shows that file across the whole window.
  - Drag a tab onto an edge of the scene showing to split: only that tab joins it, and every other tab stays where it was. Drag a tab of a split back to the strip and it is a tab of its own again; while a drag would take a tab out, the split's names turn italic, and Escape keeps it whole. Drag along the strip to reorder: the tab follows the pointer and the others slide aside.
  - Hold a split's first tab for a moment, then drag: the whole split moves along the strip as one tab.
  - Keys: ⌘W closes, ⌘⇧T reopens the last closed tab, ⌘1–9 selects along the strip, ⌃Tab steps, ⌘\ splits the tab right.
  - A tab's menu has Split Right, Split Down, Duplicate (a tab of its own; the file is not read again), Break Split (on a split's tab: every tab stands apart again), Close and Close Others.
  - The scene continues under the strip's matte glass as you turn or pan it. The scene renderer frosts that band in the same draw; the pane below, its controls and saved pictures keep their own box.
  - The tab showing is the page: it takes the scene's background and runs into the picture under it, as a browser's tab does. The other tabs sit on the window's glass. No tab shows a frame count.
  - A split is one tab, its tabs parted by thin lines. At rest it shows only its first tab, with up to two tabs tucked under it, each a shade darker, peeking out beside it; point at it and the other tabs open out to its right.
  - Folded, the first tab's × is the split's: it asks, in the system alert, whether to close every tab in it or only that one. Spread, each tab has its own ×, which closes that tab alone.
  - A file that names no scene is captioned by its file name.
- **Resting after a drag keeps each pane's own background**, including in splits with different backgrounds.
- **The axes' glass grows on hover.** Its square keeps a 6px inset at rest, then grows over 200 ms as the rings appear. Point at a ball and the glass extends over its title, which appears as plain text without a halo.
- **The left panel plays every run:** its list, the play button and the arrows. The list names each frame, a run streamed from disk included.
- **The split card** (the button at the end of the left row, shown while a split shows; each split keeps its own):
  - **Frames:** Leading puts frame *i* of every pane at the same place on the rail. Normalize spreads each run over the whole rail, gliding between real frames.
  - **Link:** rotation, pan, zoom and the playhead, all on by default.
- **The View menu** has the same choices.
- **The window can be small.** It shrinks to 360×280 points, enough to keep it beside another app. Where a pane is too narrow for its panel beside the picture, the panel opens as a drawer along the pane's foot, and so does the list along a narrow window's; its top edge drags up and down. Under 480×360 the window shows only the picture: the buttons hide and the tabs go blank, and the keys still work (⌘T new tab, ⌘W close, ⌘1–9 or ⌃Tab to change tab).
- **On Windows** the tabs share one row with minimise, maximise and close, and there is no menu bar. The keys are the same with Ctrl for ⌘: Ctrl+O opens, Ctrl+Shift+S saves the picture, Ctrl+\ and Ctrl+Shift+\ split right and down, Ctrl+Alt+P shows or hides the panel. The window opens at its smallest, 480×360.
- **Move to New Window** (the tab's menu, or the Window menu) moves a tab to a window of its own, at its camera, settings and frame. The file is not read again.
- **Find cavities on a run** searches the frame on screen, then every other frame in the background, all at once on every core, in the same Python, and links each cavity from frame to frame: the spheres and regions then move smoothly while the run plays, a split divides and a closing fades over one step, and the loading ring says `Cavities: k of n frames searched`. A frame not searched yet shows the last searched frame's cavities, moved with the atoms around them (they stand still in a run whose cell changes). The run opens with periodic context on, a run whose cell changes included; a single structure has none.
- **A run whose cell changes** (an NPT run, say) is a scene per frame, and it plays from the left panel like any other run: each frame is read from the session as the playhead reaches it, and the atoms slide from one frame to the next. `cavitas set --pane p0 --frame 2` steps it the same way. Find cavities searches the frame on screen and then follows the run as above, each frame in its own cell, so its spheres and regions move smoothly from frame to frame.

## Notebook views open in the app

With the app installed, a notebook's "open in a window" link opens in the app instead of the browser. The browser tab asks to open the app once (tick "Always allow" to skip that next time), and the scene arrives as a tab of its own, drawn by the app. "Show here instead" keeps it in the browser. Without the app, the link opens in the browser as before.

The app opens only a notebook session's own page, `http://127.0.0.1:<port>/cavitas-<ten hex>/`, and reads the scene from its `data` route:

```sh
curl -s http://127.0.0.1:8766/cavitas-0a1b2c3d4e/data | head -c 200   # the scene the app opens
open "cavitas-view://open?url=http%3A%2F%2F127.0.0.1%3A8766%2Fcavitas-0a1b2c3d4e%2F"
```

The tab shows the view as it was when opened; it does not follow later changes from the notebook yet.

## An agent drives it

The app listens on a local socket, never a network port. The command `cavitas`, inside the bundle, speaks to it: the same command, with the same verbs, as the Python package's `cavitas` (which also reaches notebook views), and `cavitas-app`, its old name, is gone. **Help → Install Command Line Tool and Agent Skill** links the command into `~/.local/bin` (leaving a Python `cavitas` already there alone) and puts its manual where Claude Code reads skills. **Help → Agent Manual** shows that manual.

`cavitas open PATH` returns the new pane id at once. `cavitas state` includes each tab's `status`: `loading`,
`building`, or `ready`. Scene commands during opening say "the scene is still building" and ask you to wait
for `ready`; `cavitas close p0` works throughout opening.

This session was run against the built app:

```sh
cavitas open desktop/fixtures/alf-3x3x3.vasp          # {"pane":"p0"}
cavitas open desktop/fixtures/stream.extxyz --split right
cavitas set --pane p0 stick_radius=0.2 camera_view=z  # {"applied":["camera_view","stick_radius"],...}
cavitas set --pane p0 stickRadius=0.3                 # refused: its keyword is stick_radius
cavitas group --frames normalize
cavitas group zoom=off
cavitas select --pane p0 0 3+1,0,0                    # exact atoms: site, and the lattice image
cavitas selection --pane p0                           # {run, frame, site, image} for each
cavitas shot --pane p0 p0.png
cavitas shot --window window.png
cavitas window p1                                     # {"moved":"p1"}: p1 now has a window of its own
cavitas windows                                       # each window, the files it holds; an agent drives the first
```

Whether the app comes forward is the agent's choice, and by default it does not. `cavitas launch` starts it with
`open -g`. Its window is drawn but never takes focus from the app you are using (`quiet`). `--present hidden` keeps
it off screen while its scenes still build, draw and capture. `--present pop` brings it forward. Any command takes
`--present`, and `cavitas present quiet` changes it for the running app.

This was run while another app was in front: `launch`, `open`, `shot`, `present hidden`, `shot` and
`present quiet` left that app in front. The hidden picture was byte-identical to the quiet one.

Every keyword `set` takes is a `cavitas.View` keyword, by its Python name. `cavitas keywords` lists all 110. Python reaches the same panes: `cavitas viewing` lists them beside notebook views, and `cavitas set --view p0 --option stick_radius=0.2` acts on one ([agent.md](agent.md)).

`cavitas graphics` names what draws (the Workspace's panes share one WebGL 2 canvas). `cavitas measure` times a frame of the focused pane while it turns once, to the GPU's completion.

## Find cavities

The Cavities app's **Find cavities** searches the structure on screen (the frame the playhead is on) in a Python of
your Mac's own, and draws what it finds as markers, exactly as a notebook's Find cavities does. The app needs a Python
with cavitas installed. It looks, in order, at `CAVITAS_PYTHON`, the path written in `~/.config/cavitas/python`, then
`~/.local/bin`, Homebrew, python.org, conda and the system's Python, and keeps the first that has cavitas:

```bash
echo ~/venvs/cavitas/bin/python > ~/.config/cavitas/python   # your Python with cavitas installed
```

The app starts that Python as it launches and keeps it running with the search loaded, so Find cavities answers
without waiting for Python to start. The app hands it the coordinates;
closing the tab stops a search that is still running.

A small framework takes a few seconds; a large one (tens of thousands of atoms and more) takes minutes, on one core.
Following a run's cavities through its frames, and **Auto search**'s tracks, stay with a notebook session.

## Save and export

- **File → Save Image…** writes the focused pane's picture as PNG.
- **File → Export Static Folder…** writes the same `cavitas-static/1` folder as Python's `View.export` ([library.md](library.md)).
- **An error stays in a box at the foot of the window** until you close it. **Report issue…** opens a card with the report's title and text, to read and change before anything is sent; issues at github.com/deng-group/cavitas are public. Paths, your user name and what an error quotes from your file are left out. **Submit issue** sends it with GitHub's command line (`gh`) as the account it is signed in to; without `gh` or its sign-in, **Open GitHub** opens the page in your browser with the text filled in. **Copy for an agent** gives the same words to an agent that has a GitHub sign-in of its own. An agent can fill the card in (`cavitas issue --title T --text X`) but not submit it.
- **Help → Graphics Report** names the backend and adapter in use, and says so when WebGPU is unavailable.

## Not yet

- With the playhead link off, only the focused column follows the rail. The others hold their frame until set.
- A tab dropped outside the window, or dragged between windows. Move to New Window (the tab's menu, or Window → Move Tab to New Window) is the way for now.

## Check a reported flicker

`cavitas measure --gesture rotate --frames 120` times the normal draw. Its `coverage.*.flickers` counts coverage
falls followed by rises; a crystal turning through a zone axis can produce these with a complete picture.
For a correctness check, compare every moving frame with an exact draw of the same view:

```sh
cavitas call app.measure '{"pane":"p0","gesture":"rotate","frames":120,"exact":true}'
```

Use the pane id from `cavitas viewing`, then repeat with the other pane leading. For both panes and both gestures,
`node desktop/scripts/flicker-run.mjs APP_PID p0 p1` runs the same-view checks and prints `0 flickers` when they pass;
replace `p0 p1` with the pair's ids. Its pan moves upward under the strip (`direction: "up"` in `app.measure`). It uses the built CLI and leaves the workspace intact. `pixels.flickers` counts steps
with more than eight differing pixels in a pane body or strip band; `pixels.steps` holds every comparison.
Exact checks add work between samples, so run the ordinary measure separately for speed. `lenses` reads the live
camera: orthographic views have `fov: null`, with `scale_y` reporting their projection scale; perspective views
report their actual field of view, including the close-up clamp.
