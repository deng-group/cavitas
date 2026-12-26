# Build a feature

A feature is a small program that runs inside the cavitas viewer. It reads the structure or run on screen, draws on it, and has a page of its own in the panel with settings, buttons and plots. It is a folder with one JavaScript file, and a Python module where there is something to compute. One zip of it installs in the Mac app, in notebooks and in any page cavitas serves.

This page goes from an empty folder to an installed zip. [Feature reference](feature-reference.md) has every type, option and default.

## What a feature can do

| It can | With |
|---|---|
| Draw spheres, paths, ribbons, lines, arrows, triangles, text and the level surface of a grid, fixed to atoms or to places | `api.shapes`, `api.layers` |
| Colour atoms by a number or a category, and change their size, opacity and visibility | `api.shapes.atomColors`, `api.layers` |
| Read every frame's positions and cell, the bonds, the neighbours within a distance, the elements, energies and stresses, and a protein's chains and residues | `api.run` |
| Have sliders, switches, choices, colours and text fields that move the picture with no code | `api.settings` |
| Hear clicks, the pointer, the playhead and its settings | `api.on` |
| Add buttons, plots, histograms and its own HTML to its page | `api.command`, `charts`, `api.panel` |
| Run Python beside the page, with progress and cancelling | `api.compute` |

| It cannot | Instead |
|---|---|
| Turn the camera or move the playhead | |
| Draw with code of its own on the graphics card | `mesh` takes any triangles |
| Load a second script or an installed package from its script | Bundle it into the one file |

**A feature has your rights.** Its script runs in the page, and its Python runs as you, with your files and your network. There is no sandbox. Read what you install, and say in your README what yours does.

## Start

cavitas is a Python package (`pip install "cavitas[viewer,widget]"`). Its command writes a feature that runs, opens it, and packs it:

```bash
cavitas feature new "My Paths"              # writes the folder my-paths: a manifest, a script, a README
cavitas feature dev my-paths                # opens it in a browser, on an example run
cavitas feature dev my-paths run.extxyz     # or on a file of your own, with all its frames
cavitas feature pack my-paths               # checks it and writes my-paths-0.1.0.zip
cavitas install my-paths-0.1.0.zip          # installs it for every viewer opened from then on
```

Leave `dev` running while you write: when a file is saved, the feature starts again in the open page. Its tile is on the panel's home. `dev` prints the page's address. On a machine reached over ssh the page is served at the machine's own network address, behind a secret path: whoever has the whole address can open it, so keep it to yourself. Where that address does not connect, use the `ssh -L` line printed with it.

**A run is a file with several frames** (`.extxyz`, `.xyz`, `.traj`, `XDATCAR`, a LAMMPS dump), a list of ASE `Atoms`, or `cavitas.Trajectory(atoms, positions)` with positions shaped `(frames, atoms, 3)`. `cavitas.View(...)` takes each of them, as `dev` takes the file. The cell may change from frame to frame in a file or a list; a `Trajectory` has one cell.

The rest of this page builds a second feature by hand, Drift. It draws an arrow from where each atom started to where it is, measures the distances in Python, colours the atoms by them and plots their average.

## The folder

```text
drift/
  cavitas-feature.json        what it is
  web/index.js                the script
  python/drift/commands.py    its Python, where it has any
  python/wheels/*.whl         other packages its Python needs, where cavitas does not bring them
  tests/                      stays out of the zip
  README.md, LICENSE          go into the zip
```

**`drift/cavitas-feature.json`**

```json
{
  "id": "org.example.drift",
  "name": "Drift",
  "author": "A. Author",
  "adds": "How far each atom is from where it started",
  "version": "0.1.0",
  "engineApi": ">=0.2 <0.3",
  "script": "web/index.js",
  "python": {
    "module": "drift.commands"
  }
}
```

| Field | What it holds |
|---|---|
| `id` | A domain name you own, reversed, then the feature's name. It never changes: an update is a zip with the same `id` |
| `name` | What people see: one line, at most 60 characters |
| `version` | `major.minor.patch`. An installed version cannot be installed again, so raise it for every zip you give out |
| `engineApi` | The versions of the feature interface it runs on. Other viewers refuse it and name both versions |
| `script` | A `.js` file under `web/` |
| `author`, `adds` | Shown before it is installed and on its page. Optional |
| `platforms` | Only where it has compiled wheels: some of `darwin-arm64`, `darwin-x86_64`, `linux-arm64`, `linux-x86_64`, `windows-arm64`, `windows-x86_64`. Optional |
| `python` | The module whose commands the script calls. Leave it out where there is no Python |

## The script

One file that imports nothing and exports the feature. Everything it needs comes in `api`.

**`drift/web/index.js`**

```js
export default {
  id: "org.example.drift",
  name: "Drift",
  engineApi: ">=0.2 <0.3",
  async activate(api) {
    const { run, shapes, layers } = api;

    const settings = api.settings({
      radius: { type: "number", default: 0.06, minimum: 0.02, maximum: 0.3, label: "Arrow radius" },
      color: { type: "string", format: "color", default: "#d9480f", label: "Arrow colour" },
    });

    // The starts are one frame's places; the ends are a function of the frame, which the viewer calls as it plays.
    const start = await run.positions(0);
    await layers.set("arrows", shapes.arrows(start, (frame) => run.positions(frame), {
      radius: settings.radius,
      color: settings.color,
    }));

    api.on("click", (hit) => {
      if (hit?.kind !== "atom") return layers.remove("name");
      const { site } = hit;
      return layers.set("name", shapes.labels({ sites: [site] }, [`${run.symbols[site]} ${site}`], { size: 16 }));
    });

    const status = document.createElement("p");
    api.panel((element) => element.append(status));

    let working = new AbortController();
    api.command("Measure", async () => {
      working = new AbortController();
      try {
        const { arrays } = await api.compute("distance", { since: 0 }, {
          signal: working.signal,
          progress: (done, total) => { status.textContent = `Frame ${done} of ${total}`; },
        });
        const colours = shapes.atomColors({ frames: arrays.distance.data }, {
          map: "viridis",
          label: "Distance from the start",
          unit: "Å",
        });
        colours.charts = [{
          id: "mean",
          label: "Average distance from the start",
          xLabel: "Frame",
          yLabel: "distance",
          unit: "Å",
          points: Array.from(arrays.mean.data, (y, x) => ({ x, y })),
        }];
        await layers.set("distance", colours);
        status.textContent = "Measured";
      } catch (error) {
        if (error.name !== "AbortError") throw error;
        status.textContent = "Stopped";
      }
    });
    api.command("Stop", () => working.abort());
  },
};
```

What it registers goes when it is turned off, removed or started again: layers, settings, listeners, buttons, its part of the page and running work. There is no clean-up to write. Only what you make outside `api`, such as a `setInterval`, stays.

**A page that is loaded again starts the feature anew**: nothing it drew is there until `activate` or the person draws it, and what your script held in its variables is gone. Its settings stand where they were left. A scene that is saved or exported keeps the layers as a picture, and each stands until you set or remove one of its name.

## The Python

A command is a function with a decorator. The page calls it by name and passes its parameters.

**`drift/python/drift/commands.py`**

```python
import numpy as np
from cavitas.feature import command


@command
def distance(run, job, since):
    """How far each atom is from its place in frame ``since``, in every frame, and the average over the atoms, in Å."""
    moved = np.empty(run.positions.shape[:2], dtype=np.float32)
    for index, positions in enumerate(run.positions):
        job.progress(index + 1, len(run.positions))
        moved[index] = np.linalg.norm(positions - run.positions[since], axis=-1)
    return {
        "arrays": {
            "distance": moved,
            "mean": moved.mean(axis=1),
        },
    }
```

| Given | What it is |
|---|---|
| `run.positions` | `(frames, atoms, 3)` in Å, as `api.run.positions` answers them; read-only; NaN where a frame lacks an atom |
| `run.cells` | `(frames, 3, 3)`: each frame's three cell vectors, a row each |
| `run.symbols` | Each atom's element |
| `run.frames`, `run.first` | The numbers of the frames given (a `range`), and the first of them. The page may ask for some: `api.compute(name, parameters, { first: 0, last: 99 })`, both included |
| `run.id`, `run.snapshot` | The run's name for itself, and a number that is the same for the same coordinates |
| `job.progress(done, total)` | Says how far it is, and **ends the function here if it was cancelled**. Call it in every loop that takes long |
| `job.check()`, `job.cancelled` | End it here if it was cancelled; ask whether it was |
| Every other argument | The parameters by name, as JSON gives them |

It returns nothing, or a mapping with any of `arrays` (numpy arrays by name), `values` (what JSON holds) and `layers` (made with `cavitas.shapes`, ready for `api.layers.set`). An array arrives as `{ data, shape }`, `data` being a typed array with the last axis fastest.

- **It never opens the run's file.** It is given the coordinates on screen, with what the person changed there.
- **`numpy`, `scipy`, `ase` and `pymatgen` are there**, as is whatever else stands beside cavitas on your own machine. On somebody else's only cavitas and what it needs are certain. Put the wheel of anything else in `python/wheels/`: nothing is fetched when a feature is installed.
- **`pack` makes the wheel of your own module** from `python/drift/` (or `python/drift.py`), and `dev` runs it from there and starts it again when you save it.
- When the run changes on screen while it works, the call rejects with an `AbortError`.
- In a page with no Python behind it (an exported page, somebody's web page without a `compute` of its own), `api.compute` rejects and says so; `api.canCompute()` tells beforehand. Let the rest of the feature work without it.

## How the parts work

### Reading the run

`run.positions(frame)` answers `x y z` of every atom one after another, so atom `site` is at `3 * site`. `run.cell(frame)` answers the three cell vectors. Atoms are numbered from zero in the file's order, everywhere.

**The crystal repeats, so an atom has a copy in every cell.** A copy is named by its `site` and its `image`, three whole numbers of cells from where the position puts it:

```js
const place = (positions, cell, { site, image }) => [0, 1, 2].map((axis) =>
  positions[3 * site + axis] + image[0] * cell[0][axis] + image[1] * cell[1][axis] + image[2] * cell[2][axis]);
const [positions, cell, images] = [await api.run.positions(0), await api.run.cell(0), await api.run.images(0)];
const drawn = place(positions, cell, { site: 0, image: [...images.slice(0, 3)] });
```

- `run.images(frame)` gives, for every atom, the `image` of the copy that stands in the box on that frame, `run.images(frame, [3, 7])` for those two. That copy is always drawn. It changes when an atom crosses a face. A `click` gives the `image` of the copy it hit, which may be another.
- **In a run of one cell, positions go on across the faces.** An atom starts where frame 0 has it and each frame adds its step, so a path or a displacement needs nothing more, and the numbers are not the file's once an atom has left the cell. After a frame in which an atom moved more than 1.5 Å they start again at the file's.
- **In a run whose cell or atoms change, each frame is as its file has it.** An atom that leaves by one face may come back by the other, a whole cell away. To follow it, take each step the short way round, as `shortest` does in the script `cavitas feature new` writes. It serves both kinds of run.

**Bonds and neighbours are lists beside each atom.** The entries of atom `s` run from `starts[s]` up to `starts[s + 1]`: in `sites` the other atom, in `images` (three numbers an entry) which copy of it, in `distances` how far, in Å. `run.bonds(frame)` are the bonds on screen, with `orders`. `run.neighbours(frame, distance)` are all atoms that near, across the cell's faces too, an atom's own copies in other cells among them:

```js
// Every atom coloured by how near its nearest neighbour is, in each frame.
await api.layers.set("nearest", api.shapes.atomColors(async (frame) => {
  const { starts, distances } = await api.run.neighbours(frame, 8);
  return api.run.symbols.map((_, site) => distances.subarray(starts[site], starts[site + 1]).reduce((least, apart) => Math.min(least, apart), 8));
}, { range: [0, 8], label: "Nearest atom", unit: "Å" }));
```

The search runs beside the page, which goes on playing. Within 3 Å it keeps up with a run of about 100,000 atoms at ten frames a second; in a larger one the answers come later than the frames. `{ sites: [3, 7] }` asks for those atoms' alone.

A long loop over frames holds up the page. Every 50 ms or so let it breathe with `await new Promise((resolve) => setTimeout(resolve));`, or do the work in Python.

### Where shapes stand

| Give | It stands |
|---|---|
| `[[x, y, z], ...]`, or a typed array of `x y z` | At those places in Å, or in fractions of the cell with `space: "fractional"` |
| `{ sites: [3, 7] }` | At those atoms, and follows them as the run plays: on each frame at the copy in the box. Atoms joined by a line, a path or a triangle go together, with the first of them |
| `[{ site: 3, image: [0, 0, 0] }, ...]`, or `{ sites, images }` | At the copy you name, wherever it goes, out of the box too |
| A function `(frame) => ...`, or `{ frames: array }` with every frame in one typed array | At each frame's own places. `sites` and `images` may each be one too, for a copy that changes as the run plays |

**Mark an atom by its `site` alone**, as Drift does. Name images where it matters which copies are meant, as for the distance between two atoms a person clicked: two that are neighbours across a face have different images.

A shape is drawn once in every cell on screen. `periodicity: "cell"` wraps it into the cells and cuts it at their faces. `"none"` draws it once.

```js
// A line between two atoms that follows both, and a path that shows the last 20 frames up to the playhead.
await api.layers.set("line", api.shapes.lines([{ site: 0, image: [0, 0, 0] }, { site: 1, image: [0, 0, 0] }], { width: 0.1, color: "#1971c2" }));
const points = [], frames = [];
for (let frame = 0; frame < api.run.frames; frame++) {
  points.push([...(await api.run.positions(frame)).slice(0, 3)]);
  frames.push(frame);
}
await api.layers.set("path", api.shapes.tube(points, { frames, before: 20, radius: 0.08 }));
```

**Text at an atom follows it. Words that change are a function of the frame**, as the places may be:

```js
await api.layers.set("height", api.shapes.labels({ sites: [0] }, async (frame) => [`${(await api.run.positions(frame))[2].toFixed(2)} Å`]));
```

**Several paths, or many pieces, go into one shape.** `tube` takes `paths`, the number of each path's first point. One layer of a million spheres is fast; a thousand layers are not.

### Numbers as colours

Every shape takes `values`, one number a piece (for a path and a mesh, one a point), and draws them through `map` and `range`, or through `palette` where they are categories. `label` and `unit` put the key on the picture. `atomColors` takes one number an atom, or one for each of `sites`:

```js
const elements = [...new Set(api.run.symbols)];
const colors = ["#e8590c", "#1971c2", "#2f9e44", "#9c36b5", "#f08c00", "#0c8599"];
await api.layers.set("elements", api.shapes.atomColors(api.run.symbols.map((symbol) => elements.indexOf(symbol)), {
  palette: elements.map((label, value) => ({ value, label, color: colors[value % colors.length] })),
  label: "Element",
}));
```

- A palette names every value there is, in every frame; one it lacks is refused. Clamp counts to the last entry.
- With a function of the frame, give `range`: there are no numbers yet to take it from.
- Every number is finite. Leave out the atoms that have none, with `sites`.
- **One layer colours an atom.** A second that colours the same one is refused, naming both. Set your own layer again to change it.

Size, opacity and visibility are written as a description, with `target` in place of the colour (`AtomChannel` in the reference):

```js
const faded = [{ target: "opacity", sites: [2, 3], values: [0, 1], range: [0, 1], output: [0.2, 0.6] }];
await api.layers.set("faded", { engineApi: "0.2.0", periodicity: "cell", time: { mode: "static", data: { primitives: [], atomChannels: faded } } });
```

### A surface through a grid

`field` draws where a grid of numbers over the cell crosses `level`. The grid fills the cell and repeats with it: along an axis of `n` samples, sample `i` stands at the fraction `(i + 0.5) / n`. The index along the third cell vector runs fastest, which is a numpy array of shape `(na, nb, nc)` as it is.

```js
const size = 24, values = new Float32Array(size ** 3);
const from = (index, centre) => (index + 0.5) / size - centre;
for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) for (let k = 0; k < size; k++) {
  values[(i * size + j) * size + k] = Math.exp(-40 * (from(i, 0.3) ** 2 + from(j, 0.5) ** 2 + from(k, 0.6) ** 2));
}
await api.layers.set("cloud", api.shapes.field(values, { shape: [size, size, size], level: 0.5, color: "#1971c2", opacity: 0.6 }));
```

### Settings

A setting needs a `type`, a `default` and a `label`. `help` is a sentence under its row.

| Row | Type |
|---|---|
| Slider | `"number"` or `"integer"`, with `minimum` and `maximum`, and `step` where wanted |
| Switch | `"boolean"` |
| Choice | `"string"` with `enum: ["One", "Other"]` |
| Colour | `"string"` with `format: "color"`, written `#rrggbb` |
| Text | `"string"` |

**Give the setting itself to a shape** and moving it needs no code: a radius, width, opacity, colour, `visible`, an end of `range`, a `level`, a text's `size`, or the `before` and `after` of a path. It is `settings.radius`, not `settings.radius.value`. Where a setting changes what you compute, hear it and draw again. A slider tells every step while it is dragged, so where the work is slow keep only the last:

```js
const settings = api.settings({
  shown: { type: "boolean", default: true, label: "Show marks" },
  every: { type: "integer", default: 10, minimum: 1, maximum: 50, label: "Every" },
});
const draw = () => {
  const sites = api.run.symbols.map((_, site) => site).filter((site) => site % settings.every.value === 0);
  return api.layers.set("marks", api.shapes.spheres({ sites }, { radius: 0.6, opacity: 0.4, visible: settings.shown }));
};
api.on("setting", ({ name }) => { if (name === "every") return draw(); });
await draw();
```

`settings.every.value = 5` moves it from code. Declare a setting again with another `maximum` once you know the range of your numbers: it keeps its value where that still fits.

A setting is also found by the panel's search, can stand on the picture as a widget, and is a Python keyword: the feature's `id` and the setting's name, in snake case and joined by `_`, such as `org_example_drift_radius`. `cavitas.View(run, org_example_drift_radius=0.1)` opens with it moved, and so does `feature_settings={"org.example.drift": {"radius": 0.1}}`. A name there is none of is refused.

### Events

| Event | Its handler gets |
|---|---|
| `click`, `hover` | `null` over nothing, or `{ kind: "atom", site, image, point, radius }`, `radius` being how large the atom is drawn, or `{ kind: "piece", layer, shape, number, point }`: the piece's layer by your name for it, and its number in what you gave. A `field` is one piece, number 0; where it is see-through, the atom seen through it is hit instead. Text is not hit |
| `selection` | The atoms picked on the viewer's Selection page |
| `frame`, `time` | The whole frame; the playhead, which may be between two |
| `setting` | `{ name, value }` of one of your own settings |
| `run` | A new number. The coordinates changed, as when a molecule is turned by hand: read again what you keep |

**A mark you draw over an atom is hit in the atom's place**, see-through or not, and so is hit before the atoms behind it. Draw it a little larger than the atom's `radius`, and take a hit on your own mark, known by its `layer`, as the atom it marks, which its `number` tells.

A click is about the frame on screen, which is `api.scene.frame()`.

A handler that is slow can be overtaken by its next call. Count the calls, and drop an answer that is no longer the last one's.

### Plots

A layer carries plots in `charts`, and they stand on your page while the layer is shown. `x` rises from point to point, and `y: null` leaves a gap.

- **One line** is `points`, as Drift draws it. **Several** are `lines: [{ label, color, points }, ...]`, all at the same `x`.
- **Points belong to frames**: point `i` to frame `i`, or to `frames[i]`. A mark follows the playhead, and a click on the plot goes to that frame. Points that belong to none, such as a distribution, need `frames: null`, and there may be any number.
- **`bars: true`** draws `points` as a histogram, each bar centred on its `x`.

A layer may hold a chart and nothing else:

```js
const { distances } = await api.run.neighbours(0, 8), counts = new Array(40).fill(0);
for (const apart of distances) counts[Math.min(39, Math.floor(apart / 0.2))] += 0.5;
await api.layers.set("pairs", {
  engineApi: "0.2.0", periodicity: "none", time: { mode: "static", data: { primitives: [] } },
  charts: [{ id: "pairs", label: "Pairs of atoms", xLabel: "Distance (Å)", yLabel: "pairs", bars: true, points: counts.map((y, bin) => ({ x: (bin + 0.5) * 0.2, y })) }],
});
```

### Your part of the page

The page lists your layers with an eye each, your settings, your buttons and your plots by itself. `api.panel` gives an empty element below them for anything else. It is plain HTML that takes the panel's font and colours. Give every control an `aria-label` or words of its own, and make it 44 px high under a finger.

### For larger features

The built-in cavities are a feature on this same `api`. It has more members for a feature of that size; the reference has their types.

| Member | What it does |
|---|---|
| `api.scene.frame()` | The whole frame on screen now |
| `api.scene.get()`, `.update()`, `.subscribe()` | The whole scene and the viewer's settings, by the names they are saved under. They follow the viewer, so expect them to change between its versions |
| `fits: (run) => run.residues !== null`, beside `activate` | The feature stands only while a structure it is for is on screen, and starts anew with each |
| `api.layers.follow(id, describe)` | A layer worked out anew whenever the scene or a setting changes, or when the function it answers with is called: `{ shapes }` holds what a maker answers. It is not saved |
| `drawing: { title, note }` on a switch | The switch is a way of drawing the atoms, beside Covalent, Whole, Ball and Stick |
| `api.run.hold()`, with `{ held }` for `compute` | Several commands about one picture of the run, whatever changes on screen meanwhile |
| `api.canCompute()` | Who would answer `api.compute`: `"host"`, `"session"`, or null for nobody |
| `api.working(name, { said, progress })`, `api.notice(message)` | A line on the loading badge, until it is given null; one line over the picture |
| `api.agent({ state, methods })` | Answers for an agent that drives the viewer from a shell |
| `api.panel({ Page })` with `api.ui` | A whole page in place of the one the viewer lays out, made of React components |

```js
const { React, Section, SliderRow, Note } = api.ui;
function Page() {
  const [size, setSize] = React.useState(1);
  return React.createElement(Section, null, React.createElement(SliderRow, { label: "Size", value: size, onChange: setSize, max: 5 }), React.createElement(Note, null, `Twice that is ${2 * size}`));
}
api.panel({ Page });
```

## Test it

Test the Python as Python, and the rest in a real page. `cavitas.View(..., features=[folder])` runs a feature from its folder, `view.serve()` serves the page, and `window.cavitas` drives it: `ready()` (the scene stands and the features have started), `settled()` (the picture has stopped changing), `setFrame(i)`, `setPanel(open, place)`, `hit(x, y)`, `capture()` (a PNG as a data URL), `setSettings({ fog: 0, "org.example.drift.radius": 0.1 })` (the viewer's settings, and yours by `id` and name), `setCamera({ angles, offset, zoom })`. `page.keyboard.press("Space")` plays and stops the run. `hit` draws the scene once for each point it is asked about, so stop the run before you look through many. The rest, for the viewer's own checks, is in [the page handle](https://cavitas.app/docs/agent.md). This needs `pip install pytest playwright` and `playwright install chromium`.

The page is opened by playwright: `pip install pytest playwright`, then `playwright install chromium`.

**`drift/tests/test_drift.py`**

```python
import sys
from pathlib import Path

import numpy as np
import pytest
from ase.build import bulk
from playwright.sync_api import sync_playwright

import cavitas
from cavitas.feature import Job, Run, call

FEATURE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(FEATURE / "python"))
ATOMS = bulk("Cu", cubic=True) * (2, 2, 2)
MOVED = ATOMS.positions + np.linspace(0, 1, 11)[:, None, None] * [1.5, 0.0, 0.0]


def test_the_command():
    import drift.commands  # noqa: F401 - importing it declares its commands

    told = []
    run = Run("run", 1, 0, ATOMS.get_chemical_symbols(), MOVED, np.repeat(ATOMS.cell.array[None], 11, axis=0))
    answer = call("distance", run, Job(lambda done, total: told.append(done)), {"since": 0})
    np.testing.assert_allclose(answer.arrays["mean"], np.linspace(0, 1.5, 11), atol=1e-6)
    assert told[-1] == 11


@pytest.fixture
def page():
    view = cavitas.View(cavitas.Trajectory(ATOMS, MOVED), cavities=(), atom_scale=0.1, features=[FEATURE])
    view.serve()
    with sync_playwright() as playwright:
        page = playwright.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]).new_page(viewport={"width": 900, "height": 600})
        page.errors = []
        page.on("pageerror", lambda error: page.errors.append(str(error)))
        page.on("console", lambda said: page.errors.append(said.text) if said.type == "error" else None)
        page.goto(view.open_url)
        page.wait_for_function("window.cavitas")
        page.evaluate("cavitas.ready()")
        page.evaluate("cavitas.setPanel(true, 'feature:org.example.drift')")
        page.get_by_role("button", name="Hide Arrows").wait_for()
        yield page
    view.stop()


def under(page, kind):
    """What the picture shows of one kind, looked for on a grid of points."""
    page.evaluate("cavitas.settled()")
    return page.evaluate("""async (kind) => {
      for (let y = 40; y < innerHeight; y += 8) for (let x = 40; x < innerWidth; x += 8) {
        if (document.elementFromPoint(x, y).tagName !== "CANVAS") continue;
        const hit = await cavitas.hit(x, y);
        if (hit?.kind === kind) return { x, y, ...hit };
      }
      return null;
    }""", kind)


def test_the_page(page):
    page.evaluate("cavitas.setFrame(10)")
    assert under(page, "piece")["layer"] == "org.example.drift:arrows"
    page.get_by_role("button", name="Measure").click()
    page.get_by_text("Measured").wait_for()
    page.get_by_text("Average distance from the start").wait_for()
    atom = under(page, "atom")
    assert atom["values"][0]["value"] == pytest.approx(1.5, abs=1e-5)
    page.mouse.click(atom["x"], atom["y"])
    page.get_by_role("button", name="Hide Name").wait_for()
    assert not page.errors
```

`page.screenshot(path="page.png")` shows what a person sees. Outside your feature a layer goes by `<id>:<its name>`, as the test shows.

## Debug it

- **What went wrong is in the browser's console**, once for each way it fails, with the feature's name and where: `failed in activate`, `failed in its click handler`, `failed in "Measure"`. Under `dev` it is in the terminal too. The rest of the viewer goes on. A feature that throws in `activate` is taken away whole; a script that cannot be read is named with its line, and the running one stays.
- **A refused layer names the field**, what it wanted and what it got: `layers.time.data.atomChannels.0: expected one value per unique in-range site, not 5 values for 32 sites`. An option, a setting's member or an event there is none of is refused with those there are.
- **To look around**, put `globalThis.api = api;` in `activate` while you work, and try calls in the console: `await api.run.cell(0)`. The script is listed there under `cavitas-features/`, with breakpoints.
- **What the Python prints, and the traceback of a command that failed, are in that terminal**, where `dev` or the test runs. The page gets the error's last line.
- **No tile?** The page opened before the feature was installed, or it is off in Settings › Features, which also says why one did not start. A view made with `features=[...]` runs those it names alone.
- **Nothing drawn?** Check that its eye is open and that its places are in Å, not in fractions.

## Pack, install, share

`cavitas feature pack drift` makes the checks an installer makes, reads your sources for what cannot run, and writes `drift-0.1.0.zip`: the last part of the `id`, and the version. Give the zip out: a person drops it on the app, or runs `cavitas install drift-0.1.0.zip`, or `cavitas.features.install("drift-0.1.0.zip")` in Python. The app shows a card first with its name, its author, what it adds and that it can do anything they can.

- Raise `version` for every zip. The new version replaces the old one once its `activate` has succeeded; one that does not start is dropped and the old one stays.
- `cavitas feature list`, `on`, `off` and `remove` do what Settings › Features does. A page that is open follows when it is loaded again.
- `cavitas.View(run, features=["org.example.drift"])` runs only the features named, and `features=[]` none. `view.export("page.html", features=True)` puts the script into a page that opens with no Python. Without it the page keeps the layers and leaves the script out.

**In your own web page** import the same file and pass it to the viewer, `mount(element, scene, { features: [drift] })`. `compute` in the same options answers its Python commands, where you have a server that runs them ([Embed the viewer](https://cavitas.app/docs/library.md)).

**With more than one file, or TypeScript**, bundle into the one script: `esbuild src/index.ts --bundle --format=esm --outfile=web/index.js`. `import type { Feature } from "cavitas"` types it and leaves nothing behind.

## Keep it fast

- Turning the camera and playing cost a layer nothing once it is set. Setting one again sends all of it, so give every frame at once, or a function of the frame, in place of setting a layer in `on("frame")`.
- Give typed arrays (`Float32Array`), not lists, once there are thousands of numbers.
- Let a setting stand in the shape, so its slider sends one number.
- Work over many atoms and frames belongs in Python, where it leaves the page free.
- A feature that holds the page for a quarter of any second, or sets one layer 20 times in it, is named as slow on its page and where `dev` runs. `hover` answers less often where an answer takes long.
