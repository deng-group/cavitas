# Engine: extensions installed from a zip

## Demand

- One zip installs a feature in the desktop app and notebooks. An embedder
  can import the same JavaScript module and call `activate(api)`.
  *(user, 2026-11-08, engine specification request)*
- Installation, compatibility, trust and removal have one shared contract.
  *(user, 2026-11-08, engine specification request)*

- Everybody else builds what they need on this engine, and a feature is all
  they write. *(user, 2026-12-26: "the idea is if people have a need they can
  dev their own featurs uing our engine")*

Sources: [Blender extensions](https://docs.blender.org/manual/en/dev/advanced/extensions/getting_started.html)
for a manifest and bundled wheels; [CSP Level 3](https://www.w3.org/TR/CSP3/) and
[Tauri's policy](https://v2.tauri.app/security/csp/) for a scheme of the app's own, which a policy must name; [MCPB](https://github.com/modelcontextprotocol/mcpb)
for a local bundle; [VS Code manifest and engines](https://code.visualstudio.com/api/references/extension-manifest)
and [activation](https://code.visualstudio.com/api/get-started/extension-anatomy)
for compatibility and `activate`;
[Obsidian `Component.register`](https://github.com/obsidianmd/obsidian-api)
for removing what was registered with its owner. The exact zip layout and host API below are
project contracts. This is not a Blender, MCPB or VS Code bundle format.

## Behaviour

### A feature and its `api`

A feature is one object: `id` (a reversed domain name), `name`, `engineApi`
(the versions of this interface it runs on, a semver range), an optional
`icon` (the `d` of one path on a 24 × 24 grid; a puzzle piece when left out),
an optional `fits(run)` and `activate(api)`. It can be one hand-written file with no build tools,
because everything hangs off `api`:

| Member | What it does |
| --- | --- |
| `shapes` | The makers of layer descriptions: `tube`, `ribbon`, `spheres`, `lines`, `arrows`, `mesh`, `labels`, `atomColors`, `field` |
| `layers` | `set(id, description)`, `update(id, patch)` and `remove(id)`, under the feature's own names, saved with the scene; `follow(id, describe)` draws one [worked out from the scene](layers.md#layers-worked-out-from-the-scene), never saved |
| `run` | `id`, `frames`, `moving`, `symbols`, `residues`, `positions(frame)`, `images(sites?)`, `cell(frame)`, `bonds(frame)`, `neighbours(frame, distance)`, `property(name)`, `hold()` |
| `scene` | The scene, the viewer's settings and what was set by hand: `get()`, `update(change)`, `subscribe(listener)`, `frame()`, `member()`, `show(document)`, `share(document)`, `dress(dress)` |
| `settings(properties)` | Declares settings and answers a reference to each |
| `panel(mount)` | Draws the feature's own part of its page, in an element it is given once; or the whole page, as components made with `ui` |
| `ui` | The panel's own controls, and the React they are made with |
| `command(title, run)` | A button on its page |
| `on(event, handler)` | Hears an event |
| `compute(command, parameters, options)` | Asks the host to run a command beside the page; `canCompute()` says who would answer |
| `working(name, work)` | Puts something the feature is busy with on the loading badge |
| `notice(message)` | Says one line over the picture |
| `agent(answers)` | Answers an agent: what joins `view.state`, and methods called as `view.<name>` |

- **One object runs in every host.** `mount(el, scene, { features: [...] })`,
  `mountWorkspace(el, host, { features: [...] })`, where it runs once in every
  tab, and a page's `__CAVITAS_FEATURES__`. `handle.features.add(feature)` and
  `.remove(id)` do the same in an open viewer.
- **Everything a feature registers goes when it goes**: layers, settings, page,
  commands, listeners and running work. It writes no clean-up code. What it
  still asks for afterwards is refused by its name.
- **A feature outside its `engineApi` range is refused naming both versions**,
  before `activate` runs. One that throws in `activate` is taken away whole and
  named; a handler, a command or a panel that throws is named once for each
  way it fails, and the viewer and the other features carry on.
- **A feature that makes the viewer slow is named too** *(user, 2026-12-26)*, once for each way it does, on its page, in the
  browser's console and, for one being written, in the terminal of `cavitas feature dev`: a listener or a followed layer's
  function that holds the page for 250 ms of a second over two calls or more, and a layer set 20 times within a second.
  Nothing is stopped or limited.
- **A feature may be for some structures only.** `fits(run)` is asked for each
  structure put on screen. While it answers false the viewer shows nothing of the
  feature; with each structure it fits, `activate` runs anew.
- **Its layers stand under its id** (`<id>:<name>`), so two features may each
  have a `path`. A layer hidden with its eye stays hidden when the feature sets
  it anew. A layer it `set`s is a thing of the scene's, saved with it and changed
  from Python and by an agent like any other. One it can work out wherever it
  runs it `follow`s, and that one is never saved: a scene holding it would open
  with two, the saved one and the feature's own. There is no option on `set` that
  says the same, because the answer of `describe` is what a layer nobody saved
  must have in any case: where it comes from when the scene is opened again.
- **A page that is loaded again starts a feature with a clean slate**: the browser remembers no layer a feature drew. What a
  feature holds in its script is gone with the page, so a picture of it that came back would be one it knows nothing of, and
  whether it did hung on the size of its arrays. Its settings are remembered, so `activate` draws again what they say.
- **What was saved is a picture and stays**: a saved scene, a frame card and an exported page keep the layers, whether the feature
  is there or not. A running one stands beside them and replaces or removes those of its own names. Where the feature is
  not, each is on the Layers page with an eye and Remove.
- **Where its settings stand is written with the scene**, for those not at their
  default: remembered with the structure, in a frame card, an exported page and
  `Handle.snapshot()`. Python gives them as
  `View(..., feature_settings={"<id>": {"<name>": value}})`, the id as it is written, or as a keyword,
  `<id>_<name>` in snake case. An id the view does not run is refused there, naming those it does. A name the feature
  has not declared once it has started, or a value that does not fit, is said on the page by the feature's name with
  what there is, and the default stands. One the browser remembers from an earlier version is passed over.
  `window.cavitas.setSettings` takes `<id>.<name>` and the keyword beside the viewer's own names, and refuses any other.
- **A feature may offer a way of drawing the atoms.** An on/off setting declared
  with `drawing: { title, note }` is a choice beside Covalent, Whole, Ball and
  Stick in Structure, Atoms and bonds. While it is on, the feature's other
  settings stand under the choices; choosing another way turns it off.
- **Its page says each thing once**: a setting that shows and hides a layer is
  that layer's eye. A choice may say what its values are shown as (`labels`).
- **The run is read as it is drawn.** `positions(frame)` is every site's
  `x y z` in Å as a `Float32Array` of the caller's own, with a molecule turned
  by hand where the hand put it, a changing cell as the smoothing draws it, and
  a site the frame lacks as NaN. An atom of a one-cell run that crosses a face goes on past it,
  whatever cell the file writes it into; frames with cells of their own are as the file has them.
  `cell(frame)` is the three cell vectors.
  `residues` is what a protein's or a nucleic acid's file says of its atoms: the
  chain, name, number, insertion code and record of each residue, each site's
  name, alternate location and B factor, and the recorded helices and strands
  ([Bio](../figure/bio.md)); null for any other structure.
  `property(name)` is one value a frame (`energy`, `fmax`, `frms`, `pressure`;
  `stress` has six), or null. A frame that is fetched is read exact, beside the
  playback: the playhead does not move, nothing held for it is given up, and
  no piece is asked for while the picture waits for one. A walk through the run
  asks for each piece once.
- **A position and a whole number of cells is where an atom is drawn.** `images(frame)` gives those cells for the copy of each
  site that stands in the lattice box on that frame, which changes when an atom crosses a face; a `click` gives them for the
  copy that was hit. `{sites, images}` takes them as they are, and `{sites}` alone stands at the copy in the box.
- **Bonds and neighbours are lists beside each site**, both of one form: the entries of site `s` run from `starts[s]` to
  `starts[s + 1]`, and each has a site, the cells from the copy of `s` it stands beside, and the distance. `bonds(frame)` are
  those the picture draws, with their orders and their lengths in that frame. `neighbours(frame, distance)` are all sites within a
  distance, other cells' copies included however small the cell is, of every site or of those named. They are looked for by a
  worker, so the page goes on drawing at any size. Within 3 Å the answers keep up with ten frames a second to about
  100,000 atoms; in a larger run they come later than the frames.
- **The scene is read and changed by the names it is saved under.** `scene.get()`
  is what a saved scene and the settings hold. `update` changes them as a hand
  on the panel does. `show` puts a scene the feature worked out in place of the
  one on screen, here and in every linked window. `dress` changes each frame of a
  run whose cell changes as it arrives.
- **A page may be drawn whole.** `panel({ Page, item, parts })` takes React
  components in place of an element. `item` is a page of its own for one named
  thing, with its heading and buttons; `parts` stand on the Structure page. They
  are drawn with `api.ui`: the rows, sliders, folds, tags and buttons of the
  built-in pages, `useScene`, and `ui.React`, which a feature uses in place of a
  React of its own, because hooks work with one React only. [Grafana](https://grafana.com/developers/plugin-tools/)
  and [WordPress](https://developer.wordpress.org/block-editor/reference-guides/packages/packages-element/)
  share theirs with plugins the same way.
- **Several commands can be asked about one picture of the run.** `run.hold()`
  keeps the coordinates as they stand, and `compute(..., { held })` asks about
  them: such work goes on whatever happens on screen, until it is cancelled or
  the feature goes. `hold({ asRead: true })` is each frame in the cell its file
  gives it.
- **Events do not depend on the page the panel shows.**

| Event | Carries |
| --- | --- |
| `click`, `hover` | The atom (site, cell shift, drawn radius) or the piece (layer, shape, number) drawn under the pointer with its point in Å, or null over nothing |
| `selection` | The picked atoms, in order |
| `frame`, `time` | The whole frame; the playhead, which may stand between two frames |
| `setting` | A setting's name and value |
| `run` | A new number: the run's coordinates changed, as when a molecule is turned by hand or the cell is smoothed otherwise |

  Hover is asked at most once a drawn frame and only while somebody listens. Asking draws the scene's atoms and pieces
  into one pixel, so the next question waits four times as long as the last answer took: every frame or two on a fast
  card, some ten times a second where an answer takes 25 ms.
  A feature hears its own settings and layers by the names it gave them;
  `Handle.on` hears every one by its full name.
- **`compute` answers through the host** (`Options.compute`,
  `WorkspaceHost.compute`): the request carries the feature, the command, its
  parameters, the first and last frame (both included), the run, a snapshot
  number that changes whenever the run's coordinates do, `changes()` (what the
  page did to those frames, for a host that holds the run itself), `progress(done,
  total)` and an `AbortSignal`. The answer holds `values`, `arrays` (typed
  arrays with their shapes) and `layers`. The request ends at once when the
  caller cancels, the feature is removed, or the coordinates change under it.
  A page with a Python session behind it asks that session when its embedder gives no host, and the app
  runs the feature's Python as a process of its own ([workers](workers.md)).
  With neither it is refused, naming the feature and the command.

### Cavity is a feature

Cavity comes with cavitas and is given to every viewer, before its first
picture, through the same registry as any other feature. It imports two files of
cavitas: `web/src/feature/public.ts`, which `cavitas` exports whole, and
`web/src/feature/ui.ts`, which is `api.ui`. Its
search is the commands `search`, `follow` and `link` of `cavitas.cavity`
([workers](workers.md)); its marks, regions and legend are one layer worked out
from the scene.

Two things are older than features and stay as saved scenes, Python and agents
know them. Its page keeps the place `cavities`, in `tiles` and in a remembered
panel. Its settings stand in the viewer's own schema, under their own names,
beside the scene's fields that hold what a search found: a feature written since
declares its settings under its id.

[Bio](../figure/bio.md) is the second, for the structures it `fits`. It needs
`public.ts` alone: its page is the rows the viewer lays out, and its ribbon and
the name beside the pointer are two layers worked out from the scene.

Placing a molecule by hand is the viewer's own: `ui.MoleculePose` stands on a
cavity's page.

### The zip

```text
diffusion-paths-0.1.0.zip
  cavitas-feature.json    the manifest
  web/index.js            the one script, which exports the feature
  python/wheels/*.whl     optional
  README.md, LICENSE      optional
```

```json
{
  "id": "org.example.diffusion-paths",
  "name": "Diffusion Paths",
  "author": "A. Author",
  "adds": "The path of one atom through the run",
  "version": "0.1.0",
  "engineApi": ">=0.2 <0.3",
  "platforms": ["darwin-arm64", "linux-x86_64"],
  "script": "web/index.js",
  "python": {
    "module": "diffusion_paths.commands"
  }
}
```

| Field | What it holds |
| --- | --- |
| `id` | A reversed domain name, at most 100 characters; the same as the script's own where that gives one |
| `name` | What people call it: one line, at most 60 characters |
| `version` | `major.minor.patch`, with a pre-release or build where wanted |
| `engineApi` | The versions of the feature interface it runs on, a semver range |
| `script` | A `.js` file under `web/` |
| `author`, `adds` | Optional; who made it, and what it adds in one line, for the card |
| `platforms` | Optional; every system when left out |
| `python` | Optional; the module whose `@command` functions it calls ([workers](workers.md)). It comes with wheels, and wheels with it |

`cavitas/features/cavitas-feature.schema.json` is its JSON Schema. `$schema` may stand in the manifest; any other
field is refused by its name.

**The script is one file that imports nothing.** It ends with `export default` of the feature, or exports `activate`;
a bundler's closing `export { feature as default };` counts. The feature runs under the manifest's id, name and
`engineApi`. A script that calls itself by another id is refused.

**A zip is checked whole before anything is written, and one that is refused leaves nothing behind.** The reason is
one sentence that names what is wrong, the same from Python and from the app:

- a path that leaves the feature's folder on any system, a name Windows cannot hold, a link, one name twice (upper and lower case are one), an encrypted file;
- more than 5,000 files, more than 512 MB unpacked, or a file longer than the zip says;
- a manifest that is missing, no JSON or has a wrong field;
- another platform; an `engineApi` range without the running version, naming both;
- a script that is missing, imports a file or exports no feature;
- Python that cannot be set up.

### One folder and one record

Features are kept in `<user data>/cavitas/features/<id>/<version>/`, where the user data folder is
`~/Library/Application Support` on a Mac, `%APPDATA%` on Windows and `$XDG_DATA_HOME` or `~/.local/share` elsewhere;
`$CAVITAS_FEATURES` names another folder of features. `.installed.json` beside them is the one record:

```json
{
  "version": 1,
  "features": {
    "org.example.diffusion-paths": {
      "current": "0.1.0",
      "next": "0.2.0",
      "on": true
    }
  }
}
```

The app, notebooks and the command line all read and write it. A change is made under a lock on `.lock` and the file
is replaced whole, so writers at the same moment lose nothing. A folder is filled under a name of its own and then
moved into place. A record of a later version is left alone.

### Three ways to install

- Drop the zip on the app, or open it from there.
- `cavitas install x.zip`, answered by the Python package and by the app's own command.
- `cavitas.features.install("x.zip")`.

**The app shows a card first**: the name and version, the author or "Author not given", what it adds, "Runs Python on
this computer" where it does, and "This feature can do anything you can do on this computer". It has Install and
Cancel, and Escape is Cancel. There is no sandbox, and the card says so in effect.

**A feature with wheels gets an environment of its own**, in its version's folder, made by the Python that has cavitas:
with uv where there is one, else with Python's `venv` and pip. Nothing is fetched. cavitas and what it needs are not
copied: the environment finds them, after its own packages, wherever that Python does. A requirement that is
neither among the wheels nor beside cavitas is refused by its name. Where the Python an environment came from has gone, the
environment is made again at its next use. The commands run through the [worker](workers.md) in that environment, from
the app and from a notebook alike.

### How the script arrives

| Host | How |
| --- | --- |
| The app | A module from `cavitas://localhost/features/<id>/<version>/web/index.js`, with a JavaScript content type |
| A notebook, a served page, VS Code | Python writes its text into the page as data, without its exports and with one line that hands them over; the page adds it as a script of its own |
| Somebody's web page | The page imports the same file and passes it to `mount` |
| An exported page | Only with `export(..., features=True)`, as in a notebook and without its Python. The layers a scene holds are data and always go in |

- **The app's policy names its own address and nothing else.** `script-src` holds `'self'`, `cavitas:` (macOS and Linux)
  and `http://cavitas.localhost` and `https://cavitas.localhost` (Windows). No website can serve those, and a script from the
  network, from data or from a blob is refused. The policy lets no text become code either, so nothing the
  viewer needs may compile any.
- The address serves only files under `web/` of an installed version.
- A page that runs a feature waits for no script: the scene is drawn first.
- `View(..., features=[...])` names a view's features: ids of installed ones, and folders of features being written.
  Without it a view runs the installed ones that are on; `[]` runs none. A split runs what its views name.

### On, off, updated, removed

- **Settings › Features lists each installed feature with a switch.** Opened, a row says what it adds, its version and its
  author, and has Remove, as the feature's own page does. Remove asks once, in its place; a feature that runs from the folder it is written in has none. The page is there in the app and
  where Python stands behind the page.
- **Off** takes the feature out of the viewers of that window at once, with everything it registered, and ends its Python. Other
  windows of the app follow; a page elsewhere follows when it next opens or its Settings are looked at. Where a view names its
  features, the switch is that view's alone. A page served only to be looked at (`../reach/`) may not switch or remove any.
- **A new version waits beside the old one, and replaces it once `activate` has succeeded in a viewer.** The old folder then
  goes. If it does not start, the new folder goes, the old version runs on, and the reason stands as a notice, under the
  feature's switch and on its page. With no viewer open, the first one that opens tries it.
- A feature that does not start is not tried again until its switch is pressed or it changes.
- **Remove** leaves no folder, environment, process, tile, layer, listener or graphics memory. The same version may be installed
  again, and is then read anew.
- An installed version is never written over: the same version again is refused by name.

### Writing one

- `cavitas feature new NAME` writes a folder with a manifest, a script that draws the path of an atom and follows
  another when it is clicked, and a README. It runs and packs as it is.
- `cavitas feature dev FOLDER [STRUCTURE]` serves a page that runs the folder's feature, on an example run where no structure is
  named. When a file changes the feature is started again in the open viewer, which keeps its camera and frame; a script that
  no longer runs is named and the running one stays.
- **What goes wrong in the page of a feature that is being written is said in three places**: the panel, the browser's console and
  the terminal the page is served from, a script that cannot be read with its line.
- A name there is none of is refused with those there are: an option of a maker, a member of a setting, an event.
- `window.cavitas.ready()` answers once the page's features have started or failed to; one at work for more than ten seconds is not waited for.
- A served page that is loaded again asks which features there are; it does not start those it was first written with.
- **A feature's own Python is the module its manifest names, standing in `python/`**: `python/diffusion_paths/` or
  `python/diffusion_paths.py` for `diffusion_paths.commands`. `pack` puts it in the zip as a wheel, and `dev` runs it and starts it
  again when a file of it changes, so nobody builds a wheel by hand. `python/wheels/` holds the wheels of anything else it needs. A
  wheel of the module's own name there is taken as it is.
- What the Python of a feature run from its folder prints, the traceback of a command that failed included, is printed where the page is
  served from.
- `cavitas feature pack FOLDER` makes the checks an installer makes and writes `<name>-<version>.zip`, the name being the last part
  of the `id`; the same files make the same zip. It also refuses what would only fail in a page: a script that calls itself by
  another id, and a script or a Python file that cannot be read, with its line. The script is read by Node, where there is one.
- `cavitas feature list`, `on`, `off` and `remove` do what Settings does.
- **How to write one is one page**, `docs/build-a-feature.md`, from an empty folder to an installed zip, and one reference,
  `docs/feature-reference.md`, written from the public types and the layer schema. Both stand beside the manual in the skill that
  `cavitas skill install` and the app write. The page builds one feature, whose files are the ones the tests run.

The outside proof is Diffusion Paths: a zip built in its own repository from the public interface alone. It unwraps chosen atoms
with [Kulke & Vermaas 2022](https://doi.org/10.1021/acs.jctc.2c00327), draws time-coloured paths with a window up to the
playhead, colours atoms by mean squared displacement and plots it. Private access is a gap in the interface, not a
shortcut for a feature.

## Never

- Let the app run a script from the network, or call trusted code sandboxed.
- Install wheels into the host's or another feature's environment, or fetch one.
- Give a feature private renderer or Cavity access.
- Add a catalogue, a store or compiled code of a feature's own; ready-made dependency wheels are allowed.

## Status

Implemented. Only a Mac can confirm that its web view runs a module from `cavitas:` under this policy, and refuses it once the
policy does not name the scheme.

## Where it lives

- Bonds and neighbours: `web/src/feature/bonds.ts`, `web/src/lib/neighbours.ts` and `web/src/state/neighbours.ts` with its worker.
- The interface: `web/src/feature/types.ts`; what a feature may import
  `public.ts` and `ui.ts`; what runs and removes a feature `registry.ts`, with
  `fits.ts` and `follow.ts`; `run.ts`, `scene.ts`, `ui.ts`, `surfaces.ts`,
  `events.ts`, `settings.ts`, `compute.ts`, `version.ts` and `tile-names.ts`
  beside it.
- The features cavitas comes with: `web/src/features/index.ts`, Cavity in
  `web/src/features/cavity/` and Bio in `web/src/features/bio/`. The exact read
  of a fetched frame:
  `web/src/state/stream-read.ts`.
- Its tile and page: `web/src/panels/tiles.tsx` and
  `web/src/panels/tabs/FeaturePage.tsx`.
- Public handle and exports: `web/src/library/types.ts` and
  `web/src/index.ts`.
- Installed features in a page: `web/src/feature/installed.ts` (what runs, tries and keeps them), `page-provider.ts`,
  `page-script.ts` and `page-features.ts` (a page Python wrote), `web/src/panels/tabs/FeaturesTab.tsx`.
- Python: `cavitas/features/`: `bundle.py` and `script.py` (the checks), `store.py` (the folder and the record),
  `environment.py`, `workers.py`, `page.py`, `author.py` with `example/`, `wheel.py` (a feature's own module as a wheel), `cli.py`.
- The app: `rust/cavitas-features/` (the same checks, folder, record and command), `rust/cavitas-desktop/src/features.rs`,
  `protocol.rs` (the address), `tauri.conf.json` (the policy), `desktop/src/features.ts` (the card and the window's features).
- A feature's Python in the app: `rust/cavitas-desktop/src/feature_host/` and `desktop/src/feature-host.ts`
  ([workers](workers.md)).

## Checks

- `web/scripts/neighbours.test.ts`: neighbours against every copy looked at one by one, in a large, a slanted and a thin cell.
- `web/scripts/feature-registry.test.ts` (versions, life, twenty additions and
  removals, failures, layers, settings, events), `feature-run.test.ts` (every
  way a run reaches the page, reading beside playback, `compute`) and
  `feature-mount.test.ts` (a host's events and look).
- `web/scripts/feature-api.check.mjs`: a feature written from outside, in a
  browser: clicks with the panel closed against what is drawn, in both
  renderers; its page, slider, search, widget and command; twenty cycles
  against the page and the graphics card; reach under a finger; the five CSS
  properties; a changing cell in `mount`; the Workspace.
- `web/scripts/feature-reference.mjs --check` (`pnpm check:reference`): `docs/feature-reference.md` is what the public types say.
- `tests/test_feature_guide.py`: the feature that `docs/build-a-feature.md` builds, taken from
  the page itself, runs as it stands there; its names and tables are those of the code.
- `web/scripts/scene-layers.test.ts`: a layer worked out from the scene, its eye,
  its failure and its removal; the scene, held runs, work, notices and agent
  answers of a feature.
- `web/scripts/cavity-pictures.check.mjs`: two builds draw the cavities and lay
  out their pages alike, at rest, in a run and across a changing cell.
- `web/scripts/engine-boundary.mjs`: Cavity imports `feature/public.ts` and
  `feature/ui.ts`, and nothing else of cavitas.
- `web/scripts/package-types.check.mjs`: what the built package's types allow a
  feature, and what they refuse.
- `tests/data/feature-bundles.json`: zips accepted or refused with the words of the refusal, version ranges, and one
  feature's life with the record after each step. Read by `tests/test_features.py`,
  `rust/cavitas-features/src/tests.rs` and `web/scripts/installed-features.test.ts`.
- `tests/test_features.py`: also the schema, many writers, Python and the app's command writing at once, the example, a page's
  questions, a real environment and its worker, and the command line.
- `cargo test -p cavitas-features -p cavitas-desktop`: also damaged zips, the address and its content type; with `-- --ignored` and
  `CAVITAS_PYTHON`, a real environment from a packed zip.
- `web/scripts/installed-features.test.ts`: on, off, a new version that starts and one that does not, failures, changed files.
- `web/scripts/features-install.check.mjs`: a feature's whole life in the pages Python serves, its Python, touch, VS Code's
  policy, a split, an export and `dev`.
- `web/scripts/desktop-protocol.test.mjs [features]`: the app's page under the text of its own policy, with the actual Rust behind
  its address: the card, a script from the app's address and from elsewhere, an update, the switch and Remove.
