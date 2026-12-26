# cavitas-ui

The panelled viewer's front end. It builds to one self-contained HTML file at
`../cavitas/studio/assets/cavitas-ui.html`, which the Python package reads and
serves. That built file remains the interface between Python and the viewer. A separate
ESM library embeds the same viewer in a host page; it never replaces the HTML build.

```powershell
pnpm install
pnpm run build      # typecheck, bundle, and refresh cavitas-ui.html + scene.html
pnpm run build:lib  # ESM entries, module worker and declarations in dist-lib/
pnpm run dev        # live-reloading development server
```

The root `scene.html` is a build product and is not committed. The scene suite
prepares it from the committed browser fixture before it runs, so a clean
checkout and a stale local page behave the same way. Run `pnpm run
prepare:scene` when driving one of the scripts below directly. (The bundle
under `cavitas/studio/assets/` *is* committed, because the wheel cannot run
vite at import time.)

The build removes the previous root `scene.html` before compiling and, after a
successful build, recreates it with its existing scene document inside the new
UI bundle. A failed build therefore cannot leave a stale example page behind.

`pnpm run dev` opens the app with an empty scene, because the scene document is
written onto the page by Python. To develop against a real structure, generate
a page and open that instead:

```python
from pathlib import Path
from pymatgen.core import Structure
from cavitas import analyze_cavities, insert_guest, view_web

framework = Structure.from_file("framework.cif")
analysis = analyze_cavities(framework, guest="CO2", top_k=None)
loading = insert_guest(framework, "CO2", cavity=["A1", "A2"], cavity_analysis=analysis)
Path("scene.html").write_text(view_web(loading).page_html(), encoding="utf-8")
```

## Checking it

WebGL is what the viewer is, so the checks drive a real browser rather than a
DOM stub. One command runs every suite, a few at a time, and prints a line each:

```bash
pnpm build && pnpm build:lib && pnpm build:packages && pnpm build:desktop
(cd ../rust && cargo build -p cavitas-desktop)
pnpm test:suites                    # every scripts/*.test.mjs; name some to run those alone
```

Each suite builds the page it opens, so `node scripts/<name>.test.mjs` runs one.
A suite whose app or packages are not built is reported as not run, never as
passed. The other checks need `scene.html` built as above.

```powershell
pnpm run test:pivot                 # the camera arithmetic, no browser needed
pnpm run test:frame                 # the camera as typed numbers, no browser needed
pnpm run test:contacts              # the clearance readout against Python, no browser needed
pnpm run test:markers               # when a marker gives way to the hulls, no browser needed
pnpm run check scene.html out       # every interaction, with screenshots
pnpm run check:camera scene.html    # gestures act where they were aimed
pnpm run check:gizmo scene.html     # the orientation gizmo's clicks and rings
pnpm run check:fog scene.html out   # depth fog over a deep stack, tags included
pnpm run shots scene.html out       # one screenshot of each panel section
pnpm run test:tolerance [page]      # the tolerance regroups the list with no session
pnpm run test:glide                 # a played sequence is drawn on the curve through its frames
```

`test:glide` builds a page of its own rather than reading `scene.html`: a
sequence of at least four frames with something in it moving on an arc, which is
the only shape where the curve and the chord are different pictures.

`check` opens a cavity, types and steps a pose field, watches the clearance
readout follow it and turn negative when the guest is walked into a wall,
scrolls with alt held, resizes and collapses the panel, presses the camera
shortcuts, types into the camera fields and drags the scene to prove they follow
it, and saves a CIF and two PNGs — one whole and one cropped, whose headers it
compares — asserting after each that the scene or the downloaded file actually
changed. It exits non-zero if anything fails or the page logs an error.

`test:contacts` is the one check that crosses the language boundary. The panel
measures a pose's collision margin in the browser, because a round trip to the
kernel per keystroke is a wait rather than a readout — which makes it a second
implementation of what `cavitas.guest.pose_search.pose_contacts` already
computes, and an approximation that disagreed with Python would be worse than a
slower answer that did not. The two are pinned to one file:
`tests/test_viewer_contacts.py` writes `scripts/contacts.fixture.json` and
asserts Python still produces the numbers in it, and `test:contacts` asserts the
cell list in `src/lib/contacts.ts` produces them too. Neither side needs the
other language to run. Regenerate the fixture with
`python tests/test_viewer_contacts.py` whenever the scene document changes.

`test:markers` is the third of those: a translucent cavity marker that primes
the depth buffer deletes every translucent thing behind it, which is how the
markers used to eat the coordination polyhedra enclosing them. `markersBlend` in
`src/viewer/shapes.ts` is the rule that stops it — with hulls drawn the markers
blend instead of hiding — and both the renderer and the panel read it, so it is
pinned here rather than left to a screenshot.

`check:gizmo` is the check for the one control that claims exactness. Clicking
an arm of the orientation gizmo puts that axis at the camera, dragging one of
its rings turns the scene about that axis and no other, and holding shift lands
that turn on a multiple of fifteen degrees — none of which a screenshot can
corroborate, so each is read back off the view quaternion as the rotation it
made. It also asserts what is easy to lose: the gizmo is drawn in a square but
takes the pointer on a circle, so the corners of that square are still the
scene.

`test:pivot` and `test:frame` are the checks that need no browser. Holding a
pivot still while the scene turns is a claim about numbers, and a rendered frame
can only corroborate it in pixels, so the arithmetic in `src/viewer/pivot.ts` is
exercised directly and `check:camera` is left to prove it is wired to the mouse.
`test:frame` does the same for `src/viewer/frame.ts`: that any view the mouse
can reach reads out as angles, an offset and a zoom, and that those numbers
rebuild that same view — including at the quarter turn about y where the Euler
decomposition loses which axis a turn belonged to but must not lose the turn.

Most panel sections start closed, so anything below one has to be asked for
first: `check` calls `openFold("structure.neighbours")` and
`openFold("export.structure")` before reaching the controls inside them. The
identifier is the section's `aria-controls`, and the helper is idempotent.

Two more things the checks have to work around, both deliberate in the product.
Saving opens the operating system's own file dialog where the browser offers
one, which no automation can drive, so `check` removes `showSaveFilePicker`
first and exercises the download fallback — the path a notebook iframe takes
anyway. And a guest repeated into a neighbouring cell is drawn at 0.2, too pale
for a pixel comparison to see move, so `check` raises that opacity before
asserting the copies follow a pose and puts it back afterwards.

## How it fits together

`src/types.ts` mirrors `cavitas/studio/document.py`: change one and change the
other. Python does the expensive geometry once — molecule reassembly, bond
perception, symmetry families, cavity colouring — and the client instances that
result into cells, which is why the lattice repeat can be changed without asking
Python anything.

| Directory | What lives there |
| --- | --- |
| `src/lib` | Lattice arithmetic, colour, CIF writing, the clearance cell list, the Python snippets, the bridge back to the kernel |
| `src/state` | The store, default/document setting resolution, and the remembered browser profile |
| `src/viewer` | What is drawn and how: draw groups, shapes, controls, camera, capture, and `gl/` — the three.js seam that rasterises all of it |
| `src/panels` | The floating panel, its four sections, and the cavity list |
| `src/ui` | The controls those panels are built from |

`src/lib/bridge.ts` is the one part of the page that talks outwards. It reports
the panel's state whenever it changes, to whatever window is holding the page and
to the address in `window.__CAVITAS_RETURN__` when a served page set one. It
reports rather than answers on purpose: a Jupyter kernel cannot pump its own
message channel from inside the cell that is blocking on it, so a page that
waited to be asked would work in a script and hang in a notebook. See
`cavitas/studio/transport.py` for the other end.

`src/lib/pythonExport.ts` is the other direction over the same two channels: a
request to have a file *written*, down the same postMessage relay to the widget
or posted to the origin the page was fetched from — a link session's port
included — and answered with the path the session wrote it to. The
page does not write these files. A download lands beside the browser, which over
a tunnel is not the machine the work is on, and a GLB of this scene cannot be
written here at all — the model exporter is in Python. What goes with a model
request is what this page drew, built in `src/lib/exportRequest.ts`: the drawn
cells and their opacity, every marker where `shapes.ts` put it, the palette the
elements are in and the sizes the sliders were left at. This page is the
renderer, so its report is what the model has to agree with. See
`cavitas/studio/panel_export.py`.

Shapes are rebuilt in two halves, because they change for unrelated reasons. The
frame — cell edges and the bonds no single cell can close — follows the drawn
cells and two toggles. The cavity markers are diffed cavity by cavity against
what is already drawn and redrawn on an animation frame, so dragging one
cavity's colour or opacity rebuilds that cavity and leaves the rest of the scene
standing.

A few more things keep a heavy lattice moving, all of them in `src/viewer`:

* **One frame is drawn per frame.** `setView` never draws for itself: it marks
  the scene dirty and `viewer.draw()` happens once on the next animation frame,
  so a drag that changes the camera three times inside one frame costs one
  picture. `requestDraw` in `Viewport.tsx` gathers everything else a change
  reached — an opacity, the frame layer, a marker rebuild — into that same
  frame, and `silently` wraps a rebuild that sets the view several times on its
  way to the framing it wants.
* **Nothing is re-meshed to draw a frame.** There is no distinction left
  between drawing and rebuilding, because nothing about a camera move, a fog
  step, a background, an opacity or a whole trajectory playing touches a
  buffer. A frame of a sequence is one `texSubImage2D` and a uniform.
* **Instance data is written once.** Every attribute in `gl/instances.ts` — the
  site index, the cell offset, the radius, the colour — is written when the
  atoms change and never again. Only a change to *which atoms exist* rebuilds
  one.
* **Things that look alike are one draw call.** Twenty-seven cells' worth of
  cell edges, cross-face bonds and repeated markers come to a handful of
  instanced meshes rather than several hundred objects, grouped by the colour
  and opacity a single material cannot vary within itself. The atoms go the
  same way: a cell is drawn one of two strengths and a guest is drawn apart
  from its framework, so `gl/scene.ts` builds four meshes however far the
  structure is repeated rather than two per cell. At a 3x3x3 repeat that is
  fifty-four objects, and their hundred-odd draw calls and shader changes per
  frame, gone.

`fog.ts` holds the depth cue, solved inside the draw so it is measured against
the camera each frame is about to use. It reads how deep the drawn structure is
under the current rotation and hands the imposters the band; the badges are
sprites rather than surfaces, so it fades those itself on the same curve.

## Library and settings rows

See [the embedding guide](../docs/library.md) and [the library specs](../spec/library/).
`src/index.ts` exports only the public mount, registration, source adapters and
public types; `src/react/index.ts` wraps the element. Both entries import in Node
without accessing browser globals. `main.tsx` captures HTML boot data before
loading `html-main.tsx`; library mounts create their own Runtime and shadow styles.

`state/schema.ts` composes the Zod fields by subject. `state/settings-registry.ts`
holds presentation metadata beside it. App controls retain their labels and folds,
while `panels/settings/` supplies the common row and cross-app search. Search and
reset go through `state/settings-write.ts` so a setting keeps its app semantics.

`node scripts/lib-mount.test.mjs` is self-contained. It creates its Vite entry,
builds it, serves only on 127.0.0.1:9600–9649 and closes its browser/server in
`finally`. Run it on the GPU node like the other browser tests.
