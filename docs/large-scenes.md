# Large scenes: a million atoms and their MD

A structure of a million atoms opens with the call a small one uses, without its cavity search:

```python
view = cavitas.View(structure, cavities=())
view.serve()
```

A long or large MD run is handed over as the structure and an array of coordinates, `(frames, sites, 3)` in
angstroms. A `numpy.memmap` of a file on disk is read in place:

```python
coordinates = np.load("run.npy", mmap_mode="r")
view = cavitas.View(cavitas.Trajectory(structure, coordinates, stream=True), cavities=())
view.serve()
```

With `stream=True` the page holds the first frame, and the kernel serves the rest as the playhead needs it. A run
past about 1.3 million site-frames streams without being asked.

Two things decide how fast a large `View` builds:

- **Install the native layer.** `pip install "cavitas[native]"` adds `cavitas-native`, the Rust readers and
  geometry. Without it the same scene is built in Python, several times slower.
- **Hand over the `ase.Atoms` as it is.** A plain `Atoms` (elements, positions, a cell and `info`; no tags,
  charges, magnetic moments, momenta, constraints or calculator) becomes a structure held as arrays, with no
  pymatgen site made per atom. With anything else pymatgen's adaptor is used, so nothing it carries is dropped.

## What is drawn and sent

- **The calls above skip the cavity search** with `cavities=()`. Hand over a search of your own with `cavities=` when you need markers.
- **Every atom is drawn.** An atom is left out only when four opaque atoms bury it, when it is out of view, or when it
  would be drawn with a radius under half a device pixel. Such an atom still lays its colour into the pixel it covers,
  in proportion to its area, so a framework zoomed out keeps its red oxygen. The picture is never thinned to keep up. A
  saved picture is always the full one, the colour of its own sub-pixel atoms included.
- **Burial requires a complete coverage proof.** Every screen cell touched by a brick must be wholly covered
  by four nearer opaque atoms; covering only the cell centres is insufficient. When that cannot be proved,
  the viewer draws the brick. This can draw more geometry than the older centre-sampling test while retaining
  visible atoms during motion. Exact exports keep the full picture.
- **What the page receives is for drawing.** Coordinates, boxes and bond lengths cross the link as 32-bit floats. A
  fractional coordinate keeps the whole number it had, so no atom changes cell. A scene file written with
  `View.write` keeps every value as Python holds it.

## While a large scene opens, and the device test

A large scene's page draws a loading screen at once: what it is doing (receiving the scene, with megabytes of the
total; measuring this device; building) beside the panel's frame, until the application takes over.

The first time a scene the points path draws (2 × 10⁶ sites and up) opens in a browser on a machine, the page measures
how that GPU draws points fastest: generated scenes, no data of yours. The result, a *device profile*, is kept in `~/.config/cavitas/devices.json` (or `$CAVITAS_DEVICES`) for every
viewer Python opens on that machine, and in the browser. It changes speed only, never a picture. Measure again from the
Cache tab's **This device** row, or on its own page:

```
$ cavitas device test
cavitas is serving on http://127.0.0.1:9973/
Open http://127.0.0.1:9973/ in the browser to measure; it reports back here. Ctrl-C to quit.
…
kept in /home/you/.config/cavitas/devices.json
```

From another machine, forward the port first (`ssh -N -L 9973:127.0.0.1:9973 <host>`): a browser offers WebGPU only
to a page at localhost or over HTTPS. A software GPU (SwiftShader) is not measured; it keeps the default layout.

## Ten million atoms

A page shown by `view.serve()` or in a notebook fetches a large scene's coordinates, bonds and polyhedra from the
kernel after it opens, as binary pages, so the page itself stays small. A notebook fetches them over the widget's
own connection to the kernel, so no port has to be forwarded for it. A page that has to stand alone keeps every
value inside it: a popup, the HTML a notebook saves, stills and movies, and a split page. At ten million atoms such
a page is more text than a browser holds in one string, and it does not open; show it with `serve()` or
in a notebook instead.

### Polyhedra are solved when first read

A scene of 10,000 sites or more finds its polyhedra's corners when the `View` is built and solves the hulls the first
time anything reads them: the page, a written scene file, an export, or your own code. What is read is what was always
built, byte for byte. A part that sets `polyhedra` or `polyhedra_color` has them solved at once. The solids follow
when first read:

```python
view = cavitas.View("million.extxyz", cavities=[])
len(view.document["polyhedra"])                      # solved here
```

A served page or notebook is sent none of them, and asks the kernel for `polyhedra.json` only when Show polyhedra is
turned on, as the desktop app's page does, then keeps them. A synchronized window opened from the page loads them
first, so the copy is whole.

## Over a slow link

The kernel serves, and the browser on your own machine draws. Only coordinates cross the link, never pictures.

- **Playing a million-atom run** waits on the link. It plays as a video does on a slow line:
  - it buffers ahead of the playhead and plays what has arrived;
  - a loading ring shows in the top-right corner while it waits, its arc filling as the frames it waits for arrive;
    hover it for how far it is and how fast frames arrive ("Loading frames — 42 % · 3.1 MB/s"). The motion goes on
    from where it stopped;
  - the rail's light band marks the frames held.
- **A looping run** asks for its first frames before its last have played, so the loop never waits at the end. A run
  whose every frame fits in 1 GiB is held whole once it has played through, and every pass after the first plays
  from memory.
- **Dragging the rail** shows each frame at once as a preview, from a coarse track of where every brick and molecule
  is. The frame under the hand is fetched first. The badge reads "Preview, data arriving" until the frame is exact.
- **Frames already fetched** stay within the page's budget, so dragging back over them is exact at once, and are
  kept in the browser past it (below).

## Frames kept in the browser

Every frame the page fetches is kept on the machine the browser runs on, and played from there the next time: a
stretch played once replays, and plays again after a page reload or a kernel restart, with nothing fetched from the
kernel. Nothing is deleted on its own. The **Cache** page, under Settings on the panel's home screen, lists every run kept, with its
size, how many frames it covers and when it was last used, against what the browser allows; its buttons clear one
run or all of them. A looping run kept whole is read back from the browser's store as the page opens; if playing
reaches a frame before it has been read, the picture holds for it with no ring, since nothing is waiting on the
kernel.

- **The rest of the run fills in behind the picture.** The page first fetches only what the picture draws in detail,
  so the first download stays small. From the moment it opens, played or not, it then fetches every other part of
  every frame into the browser's store, never into memory, the parts nearest the view first, and only while the
  picture is waiting for nothing. Once that has finished, no zoom, turn, cut or seek of the run asks the kernel for
  anything, after a reload too, and the Cache app shows every frame of the run kept whole. While the run plays, the
  fill waits for the page to be idle.

- **A run is kept under its identity**, the digest of its input's bytes that names the kernel's store below: the
  file for `cavitas.Trajectory.read`, or the array for `cavitas.Trajectory(structure, coordinates)`. The same file or
  array gives the same run after a restart; one changed byte gives a new one. Frames made on request by your own
  code (an object with `__getitem__`), or read through MDAnalysis, are not kept, and the Cache app says so.
- **Where**: the page's private file system, or IndexedDB in a browser without one. A viewer in a notebook keeps its
  frames in the notebook's own storage, through the window holding it; a served window keeps its own, so a run
  played in both is kept twice.
- **When storage is refused or full**, the Cache app says so by name and playback goes on from the kernel.

How to reach a kernel on another machine is in [the reference](reference.md#viewing-from-another-machine), under "Viewing from another machine".

## Read natively

With `pip install 'cavitas[native]'`, extended XYZ, XDATCAR, XTC and LAMMPS dumps and data files are read by the
compiled reader, bit for bit the same values as the Python one.

## Kept on disk

A streamed run read from a file, a `numpy.memmap` or `cavitas.Trajectory.read`, keeps every piece the kernel sends
in `$CAVITAS_STORE`, else `~/.cache/cavitas/store`, under a folder named by the digest of the file's bytes. While no
page is asking for anything, the kernel builds the rest of the run ahead into the same folder. The next time the
run is opened, by this kernel or another, its pieces come from there and the trajectory is not parsed again.

```bash
export CAVITAS_STORE=/scratch/$USER/cavitas-store   # where the pieces go
```

Nothing deletes a store. A folder written for a different tiling of the same file is left alone with a warning
naming it, and the run is parsed as before; move the folder aside to build it again.

## Cache before playing

While MD is buffering, hover over the loading ring at the top right (or focus it with the keyboard). Its card shows loading progress for the current viewpoint and speed, with **Cache all frames** directly available. Choose it to pause at the current frame and cache in two stages: **Current viewpoint** saves that viewpoint across the trajectory and starts playback; **All frames** then finishes the remaining data in the background. Each stage has its own progress. While caching all frames, progress covers the whole run, including data saved before you chose the action. The current viewpoint still downloads first. **Cancel caching** keeps data already saved. Before the first stage finishes, playback remains paused; after it starts, cancellation leaves it running. Moving away or closing the card lets caching continue. Click or press Enter/Space on the spinner to keep the card open on a touchscreen or with the keyboard. If storage or the connection fails, the card explains the problem and offers a retry. The cache remains managed through the Cache app; memory retains its usual bound.

The same ring reports cavity searches and following. Hover or focus it to see each active purpose, such as **Cavities: 16 of 80 frames searched**, alongside any frame-loading or cache progress. A known fraction fills a stationary circular arc; an unknown amount spins. Inline sequences already carry their frame coordinates and offer no **Cache all frames** action.

## Scroll with scene focus

Click or tab into the scene to focus it. With **Interaction → Scroll → Auto**, scrolling now translates the viewpoint, including a MacBook's two-finger trackpad gesture. A pinch and Ctrl/⌘ scroll still zoom. An unfocused notebook viewer leaves plain scroll to the notebook. Explicit **Page** and **Scene** settings continue to override Auto.

While an MD trajectory plays, you can rotate the camera without stopping playback. Camera moves that keep the
same visible bricks reuse their visibility plan; changes that reveal or hide bricks still rebuild it. Playback
speed remains limited by the device, rendering cost and available frame data.
