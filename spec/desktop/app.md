# Desktop: one viewer, native input

## Demand

Build a Tauri 2 Windows/macOS desktop application without Python, cavities or
extensions. Read files and build the existing v10 scene and stream formats in
Rust; display through the existing viewer library and a custom protocol, never
a localhost service. (User, 2026-10-23.)

**Except Find cavities (2026-11-06).** *(user, 2026-11-06, on a scene the app opened with "This scene was handed no
cavities": "cavity panel not displaying? make it default display", then "I mean the search cavity button u need to
ahve"; asked where it runs, chose "Mac Python": the app runs the search in a Python on the Mac, works offline, and
where none is found the button stays and says what to install.)* The Cavities app offers Find cavities in the app.
That Python is started in the background as the app launches and kept running with the search already imported
*(user, 2026-11-06: "cavity feature should be default imported in background in the app (thus alwaays hot loaded)")*, as
any feature's Python is (`spec/engine/workers.md`; `cavitas/studio/app_search.py` holds its commands); nothing listens. If
it ends, the next search starts another. The Python is the first with cavitas: `CAVITAS_PYTHON`, the path in
`~/.config/cavitas/python`, then the usual places (`rust/cavitas-features/src/python.rs`). The app hands it the run's coordinates,
with any molecule where the hand put it, and it never opens the file. It answers with the scene's cavity fields (`cavities`,
`cavityRegions`, `search`, `grouping`), which the Cavity feature lays over the scene on screen; it asks for them as any feature does
(`api.compute`, `WorkspaceHost.compute`). The same process then follows a run's cavities through every frame, as a
session does *(user, 2026-11-06: "in between md playing frames, it uses spline to smoothly go through frames, with
smart connection of different frame cavities")*: as soon as Find
cavities has answered, it hands every other frame to its frame workers at once, on the frame and settings the cavities
on screen were found with *(user, 2026-11-06: "for a list of frames the search is always parallel in background and it
must be fast")*; its steps of 16 frames only wait for the frames they name, and the links go into the
scene's `cavityTrack`, so a streamed run is followed too; a run whose cell changes
is followed the same way, each frame searched in its own cell (Changing-cell runs, below). Closing the file's last tab
stops the work on it, and following a tab's newer search stops following its older one. Making the
search itself fast, in parallel and in Rust where it pays, is its own work (`spec/rust/cavity-search.md`).

This explicitly extends the former Python-only encoder rule in rust/store.md:
the desktop native encoder is admitted only with Python-oracle checks.

### The Mac app (2026-11-03)

- **The app is an import of the web interface.** *(user, 2026-11-03: "lets design a mac app for cavitas. the
  mac app should be an import of the web interface")* It mounts `cavitas`'s Workspace
  (`workspace.md`) and imports nothing from `web/src` directly.
- **Several structures at once, in tabs, dragged into columns** (`workspace.md`). Opening a file adds a tab;
  closing a tab disposes its mount. This replaces "switching files disposes the previous mount" below.
- **Any file can be offered.** *(user, 2026-11-03: "the UI should allow user to open file (including xyz if its
  not supported)")* The dialog takes several files, Finder takes several, and the app is offered in Finder's
  Open With for every format below. A name the readers do not know is read by its content: XYZ (a count line,
  then a comment), POSCAR (a scale line, then three vectors), CIF (a `data_` line), PDB (`ATOM`, `HETATM` or
  `CRYST1`). A plain XYZ without a cell is a molecule; an extended XYZ `Lattice=` keeps it periodic. A file
  nothing reads is refused with every format that was tried, and the tabs open stay as they were.
- **Molecular dynamics files read as the field reads them** *(user, 2026-11-04: "make industry decisions. Search
  online to learn if u have no idea", on the MDAnalysis test set)*:
  - A PDB atom whose element columns are blank takes its element from its name, as Biopython and MDAnalysis do;
    a name that gives no element is still refused.
  - A dummy atom is `X`: an `X` in the element columns, or a water model's massless site named `M`, `MW`, `EP`,
    `EPW` or `LP` (numbered or not), as ASE (atomic number 0) and Biopython name it. It never bonds and is drawn
    at 0.3 Å (`cavitas/radii.py`, `DUMMY_RADIUS`), bonded or whole.
  - `CRYST1` of 1 Å, 1 Å, 1 Å and 90° is no cell, as the wwPDB format defines it for a structure not determined by
    crystallography and as MDAnalysis reads it; an all-zero `CRYST1` is no cell too.
  - An XTC with no box in any frame (every box entry zero) opens as a molecule in the app. The Python readers keep
    their refusal.
- **The window is matte glass, like the web interface.** *(user, 2026-11-03: "the app, like the web interface,
  should have matt glass like background")* The window takes macOS's own under-window material behind the tab
  strip and the empty window; the title bar is that strip, with the traffic lights in it. Panels inside a pane
  keep the frosted material of `design.md`; the scene's canvas stays opaque, so colour still means chemistry.
- **The window shrinks small.** *(user, 2026-11-04: "then reduce the min width and height", so the app can sit
  beside another one)* Its least size is 360×280 points (it was 640×420). Below 640
  points a pane's panel opens as a sheet over the whole pane, as the viewer already does on a narrow screen.
  Too small for its buttons, under 480 points wide or 360 tall, the window keeps only the picture *(user,
  2026-11-04: "when its too small, hide the buttons, tabs hide everything")*: the new-tab button, the list and
  play buttons and each pane's corner buttons hide; the frame rail, the keys (⌘T, ⌘W, ⌘1–9, ⌃Tab) and a panel
  already open stay. Tabs shrink to 40 points, and a tab under 72 points shows nothing, neither name nor close.
- **The empty window** is the glass, that nothing is open, one quiet "Open…" and the recent files under it, all on
  the window's centre line. *(user, 2026-12-27: "when its empty u should say its empty")*
- **A native menu bar**: the app menu; File (New Tab, Open…, Open Recent, Close Tab, Reopen Closed Tab, Save
  Image, Export Static); Edit; View (Split Right, Split Down, Frames, Link, Panel); Window; Help (Agent Manual,
  Install Agent Skill, Install Command Line Tool).
- **The same Rust makes the Windows app.** *(user, 2026-11-04: "this rust version should be easily made into
  windows version")* What differs per platform sits behind `cfg(target_os)` with both sides written: the window's
  material (macOS vibrancy, Windows Mica), the title bar (macOS overlay with the traffic lights; Windows a strip
  drawn by the app with its own caption buttons), the agent socket (a Unix socket, or a named pipe on Windows,
  through one local-socket crate), and keys (`CmdOrCtrl`).
- **On Windows the tabs and the caption buttons are one row.** *(user, 2026-12-27: "the tab share same row as windows
  minimize maximize and close buttons, with matt glass style effect")* The window has no system frame. The strip is 32
  points of Mica, a Windows title bar's own height, and the tabs fill it; their names, the new-tab button, the agent's
  mark and the glyphs of minimise, maximise and close stand on its centre line *("ur top row is not thin and icons are
  not vertically centered")*, the buttons 46 points wide as Windows draws them, close red under the pointer. There is no menu bar *("the mac
  tab things like files and stuff does not apply on windows thus u can just remove")*; its keys are answered by the
  page (`desktop/src/keys.ts`), and what has no key (Export Static, the agent manual and skill, the graphics report)
  is on the command `cavitas` alone, Export Static in the Python package's. The window opens at its least size,
  480×360 points *("app should have a rather small min size and at launch it show min size")*, the smallest that
  keeps its buttons.
- **The app comes forward only when asked.** An agent's launch and commands leave the person's own app in front
  (`quiet`) unless they ask the app to `pop`, and `hidden` keeps it off screen altogether (`../agent/channel.md`)
  *(user, 2026-11-04)*.
- **Agent native.** *(user, 2026-11-03: "the app should be agent native, ie, agent should feel comfortable using
  it (for, or replace, the user, with a manual for agent to use the app, a skill, built in)")* Everything a
  person does in the window an agent can do through `cavitas`, and the manual ships inside the app
  (`../agent/channel.md`).

## Behaviour

- The UI lives in desktop/; Rust crates in rust/ provide a window-independent
  document builder, resource handler and disk store. The platform window is an
  optional feature so Linux can exercise the very same handler without GTK.
- Open accepts dialog selections and dropped files. Recent paths persist in the
  app's own configuration. An opening failure names the path and remedy; the
  current viewer remains usable. Switching files disposes the previous mount.
- CIF symmetry, POSCAR/CONTCAR, XYZ and PDB parsing are copied from MIT megane at
  a pinned revision, preserving notices. Scientific coordinates use f64. The
  column readers retain atom IDs and index frames without materializing a run.
  Existing Python-native reader behaviour remains unchanged.
- Native geometry uses cavitas-geometry's bonds, components, declined contacts
  and polyhedra. Species cutoffs and radii come from the shipped Python tables,
  not an independent chemistry policy. Site order remains the input order.
- Document resources and trajectory pieces have the same relative names and
  binary layouts as kernelSource/staticSource. Reads are confined to a session
  and validated numeric resource paths; arbitrary disk paths are never URLs.
- IPC controls open/close, recents, image saving, static export and a feature's
  commands. Resource bytes travel through a custom protocol. No server runs, and
  no Python but a feature's.
- Export writes the existing cavitas-static/1 manifest, player and relative
  resource tree atomically. Image export captures the viewer's current image.
- Graphics diagnostics state the actual renderer/adapter/backend and limits.
  Unsupported WebGPU or unavailable adapter metadata is said explicitly.
- The shell uses the existing laboratory-instrument theme and preserves every
  viewer panel. It adds a compact file toolbar and a quiet empty state.

## Never

A TCP listener of the app's own (the agent channel is a Unix socket), a second renderer, LGPL xdrfile, a network font/CDN, account signing,
a bundled Python, unbounded trajectory loading, silent format approximation,
or claim a platform window was tested on headless Linux.

## Checks and status

Rust tests check Python-reader fixture positions within 1e-6 Å, cells,
species, IDs and frame counts; native document bonds/declined rows identical
and coordinates within f32 rounding on ALF 3×3×3, dense triclinic and disordered
fixtures. Headless Chromium draws bytes from the actual protocol handler and
compares with the Python page. All existing regression suites remain required.

Windows/macOS builds are described in `.github/workflows/desktop.yml`, not yet run. Linux lacks webkit2gtk-4.1 on the login node. Linux core/protocol and compiled-shell checks pass;
Windows/macOS window verification remains for those platform jobs.

### Status of the Mac app (2026-11-04)

- **Built and driven end to end on a Mac, through `cavitas` alone:**
  - tabs, with a file opened into a new column
  - a file named `notes.txt` opened by its contents
  - keywords set by their Python names, with browser keys and unknown names refused
  - Normalize and the link switches
  - exact selections, which carry the RunId
  - pictures of one pane and of the whole window
- **Not yet:**
  - the Windows build;
  - a picture of the native window, which needs the Screen Recording permission.

### Report an issue

- *(user, 2026-12-27: "also when report bug, this is ugly make it proper rounded corner thing. with a button for agents to submit issue automatically")*
- An error's box carries **Report issue…**, which opens a card holding the title and the text of an issue for github.com/deng-group/cavitas. Issues there are public: the card says so, every word can be changed, and nothing leaves the computer before the person presses its filled button.
- The report is written without paths, names of open files, the home folder, the user's name, accounts, addresses, and what the error quotes from a file (`desktop/src/issue-text.ts`). It adds the app's version and the system's.
- **Submit issue** sends those words with GitHub's command line, as the account it is signed in to, which the card names. No agent stands between the press and GitHub: an agent given the text of a file's error could be steered by it, and would need the same sign-in.
- With no `gh` or no sign-in the button is **Open GitHub**: the project's new-issue page in the browser, filled in, submitted there. **Copy for an agent** hands the words to an agent with a sign-in of its own.
- An agent writes a report with `cavitas issue --title T --text X` (`app.issue`), which shows it on the card. It cannot submit it.

### Notebook links open in the app

*(user, 2026-11-04: "can u edit cavitas so that when notebook makes a link to open in browser, the app acts like
others and detect if its from cavitas and if it is it opens it instead. for this u can change the link logic to add
some key whatever"; then "can u also change it so that if its cavitas-<10-hex>?"; then "can u also make it, when
receving, takes the data and display it using the in app logic?, ie, http://127.0.0.1:8766/cavitas-0a1b2c3d4e/data is
the data, so that maybe some in app optimization can be used")*

- **The key is the name.** A notebook session's page is served at `http://127.0.0.1:<port>/cavitas-<ten hex>/`; the
  `cavitas-` prefix says the link is cavitas's (`cavitas/studio/link_session.py`, `session_token`, `is_token`).
- **The page offers itself to the app**, as a meeting link offers itself to its own app, because a browser never
  hands an `http` link to another program. It asks once it has loaded and before the viewer starts, since going to
  another program's address ends a load under way and drops its requests. A page served by a session on loopback whose
  path is exactly its name asks the system to open `cavitas-view://open?url=<the page>`
  (`web/src/link/app-handoff.ts`). If the app comes forward (the browser loses the focus within 2.5 s), the tab says
  "Opened in the cavitas app." and keeps nothing live; "Show here instead" draws the view in the browser, and marks
  the address `?cavitas-browser=1` so a reload stays. With no app to answer, the view is drawn in the browser as
  before.
- **The app declares `cavitas-view`** (its `Info.plist`) and opens only `http` on loopback (`127.0.0.1`, `localhost`,
  `[::1]`), a port, and a `cavitas-` name as the whole path (`rust/cavitas-desktop/src/linked.rs`); any other link
  is refused, so no web page can steer the app to a site of its choosing.
- **It draws the data with its own logic.** The session's `GET <page>data` answers the scene document as a page
  carries it, its large columns left to be fetched from the session's absolute `frames` address, with its title
  (`View.link_data`; a split page answers 404). The app opens it as a Workspace tab like any file, so its own
  loading and drawing apply; a second link to the same view brings that tab forward.
- **Not yet:** the tab is the view as it stood, not kept in step with the notebook (the browser window's live link
  is not carried); a split page and a set of structures open only in the browser.

### Changing-cell runs

The existing stream wire format contains positions in one fixed lattice. A
changing-cell file must never be forced into that lattice. The desktop keeps
its indexed input and requests a native document for the chosen frame by IPC;
a compact frame row provides play/pause and a typed/dragged frame number. Each
new frame uses mount with the preceding camera/settings. Only the current and
next frame documents are resident. A fixed-cell trajectory uses the viewer's
existing streamed playhead and custom-protocol Source. Opening XTC asks for its
matching topology, which contributes to RunId. The Python readers retain their
existing fixed-cell refusals.

**The left panel is the only player** *(user, 2026-11-04: "we use the left panel as the play panel (only)", of a
frame row at the foot of the window)*. Such a run is stepped, played and listed from the left panel like any
run, and there is no frame row: the Workspace carries it as a set of whole scenes, one a frame (the host's
`open` returns `run: {count, scene(frame)}`), the first in hand and each other asked of the session
(`seek_file`) when the playhead reaches it, its camera and settings kept. Only the frame on screen stays resident.
So it rides the Workspace's rail, Leading or Normalize and the playhead link like any run. An agent's `--frame`
on such a pane seeks the same way, and `state` reports its frame and frame count. A later step wins over one
still loading.

**Its cavities move smoothly too** *(user, 2026-11-06, asked whether to extend smooth MD cavities to NPT runs: "Yes")*.
Each frame's scene is one of the run (`selectionRun`, `selectionIndex`), and a step between two of them slides the
atoms across the change of cell rather than cutting. Find cavities on any frame searches that frame (the frame on
screen, not the first), and the feature then follows the run through every frame in the same resident search,
each frame searched in its own cell (`frames.cells`); a frame whose region grid has another size is linked on the
reference's grid. Until the track arrives every frame stands the searched frame's cavities and regions at the same
place in its own cell, so no frame is searched alone; once it arrives, each frame reached carries its own tracked
cavities and regions (`dressedFrame`, `web/src/features/cavity/track.ts`). A step carries each sphere by name, a split's
parts from the cavity they divide (`markMoves`), and moves each region's surface from one frame's to the next's
at full strength (`RegionStage.step`); only a cavity that opens or closes fades, over the step.

**Its periodic context is the run's** *(user, 2026-11-06: "perodic context is locked no it should not be disabled and I
should be able to enable it")*. A scene of one frame has no periodic context, but these scenes are frames of a run:
the session reads the run once as it opens, unwraps it along the minimum image (each guest made whole on the first
frame), and boxes each site over every frame in fractional coordinates (`rust/cavitas-scene/src/run_context.rs`).
Every frame's scene carries that context (`id` `run-…`, `index` the frame), moved by the whole cells between where its
own scene places each site and the unwrapped run, so every frame draws the same copies. With periodic context on,
each atom also keeps the run's image at every frame (`runHomes`, `web/src/viewer/origin.ts`) instead of the image its
own frame would wrap it into, so the far atom completing each of its bonds across a face stays too (user, 2026-11-07:
md_N10's Cu #5 in cell 0 1 0 was drawn at frames 12 to 29 only). Across md_N10, thirty atom copies came and went
before and none do now: `web/scripts/run-frames.test.ts` checks every frame of a run at once, from the session's
own documents (`cargo run -p cavitas-desktop --example frame_documents -- RUN DIR`, then `RUN_FRAMES=DIR`). A run
longer than 20 million site positions is read every few frames for it.

**The search's process keeps its workers to itself.** Its answers go on a copy of standard output no child inherits,
so a frame worker never holds the app's end of the pipe; each worker runs one thread (a pool is already a process a
core; eight threads a query in eight workers made the 61 frames of a 270-site run take 44 s, one each takes 20 s) and
leaves once the search that started it is gone; frames nobody waits for any more are stopped, those already being
searched included; and the app asks a process that has stopped no question.

**A molecule's box is no lattice.** A file with no cell (a PDB's unit-cube CRYST1, a boxless XTC, an XYZ without
`Lattice=`) is drawn in a box around the molecule, and nothing is ever wrapped or taken as the nearest image
across it: before 2026-11-04 a streamed molecule wider than half that box (the NMR ensemble 2JUY) came apart into
pieces a box apart, joined by long streaks.

### Cache identity across runtimes

The native cache uses the kernel's schema and paths. Existing pieces are opaque:
if RunId, sources and layout digest agree, return the stored bytes unchanged,
including compression headers. The layout digest includes exact f64 reference
coordinates. NumPy/BLAS can round Cartesian/fractional conversions differently
from a native deterministic conversion, even when both scenes agree within f32
rounding. Such a cache must be refused with a fresh-cache remedy (since 2026-11-04 the scene still opens, and the refusal is said once: `launch.md`); never weaken
the digest comparison or overwrite the incompatible store. Checks cover both
matching kernel cache reuse and refusal without modification of mismatched data.

The Linux browser check also exercises the compiled desktop shell with a test
IPC bridge to those same native commands: dialog/drop/recent opening, failure
preservation, changing-cell seek/play, image and static exports, and graphics
readouts. This verifies shell behaviour without claiming to exercise a platform
webview, native dialog or the Tauri IPC transport. Streamed protocol pictures
are compared at an exact frame in the last chunk, then playback must advance.

Native trajectory placement retains one molecule-image checkpoint, independent
of run length. Forward reads advance it; a backward read restarts from the
reference if necessary. Previously encoded disk pieces remain seekable without
recomputing placement. The frame-offset index may grow with frame count; arrays
of atom positions or molecule images per frame/block may not. A native check
seeks far forward then backward and verifies both placement and checkpoint size.

A fixed-cell streamed document's periodic context uses the kernel's reference
frame envelope, widened to where the run takes each site (`rendering/lattice-window.md`),
including the conservative swept sphere around each finite
rigid unit. Per-site endpoints alone are insufficient: omitting that envelope
changes camera framing and can clip rotated molecules. Its fractional bounds,
required cross-bond images and unit membership follow the existing document.

Gap verdicts measure framework displacement with the true minimum periodic
image, including unreduced skewed cells. Search bounds follow the inverse-cell
column norms and the current distance bound; a fixed 27-neighbour search is
insufficient for such cells. Nonperiodic axes admit no lattice translation.
A skewed-cell regression exercises a nearest image more than one integer away
from the rounded fractional displacement.
