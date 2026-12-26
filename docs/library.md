# Embed the viewer

The viewer is the studio component: `cavitas` (`<cavitas-studio>`, `CavitasStudio`). The names
`<cavitas-viewer>`, `defineCavitasViewer` and `CavitasViewer` still work and mean the same thing.

The Python viewer still ships as one HTML file. The separate browser library is
built from the same viewer:

```bash
cd web
pnpm build:lib
```

`dist-lib/index.js` is the ESM entry and `dist-lib/types/index.d.ts` describes
its public API. The legacy build remains available. The npm package `cavitas` has four imports: `cavitas` (mount and element, bundling React and React DOM), `cavitas/io`
(files opened without Python), `cavitas/react` (the wrapper, with `react >=18` as its peer) and `cavitas/core`
(Node-safe documents and resource stores). It has no dependencies. Use a bundler to resolve the module worker asset.

Give the viewer a host with an explicit size and a scene document in the same
format Python writes into its HTML page:

```ts
import { mount } from 'cavitas';

const handle = mount(host, scene, {
  theme: 'dark',
  settings: { panelOpen: false },
});
await handle.ready;
const view = handle.snapshot();
handle.set({ camera: { ...view.camera, zoom: 1.5 } });
await handle.seek(0);
const unsubscribe = handle.on('selection', (selection) => console.log(selection));
unsubscribe();
handle.dispose();
```

Each host has its own settings, camera, playhead, focused shortcuts and shadow
styles. A document's first viewer has a canvas of its own and the others share one, so
a page holds at most two WebGL contexts. Dispose a
handle when its host is removed; this also stops fetches and composer workers.
The snapshot is an immutable record of camera, frame and settings.

For an element, register it explicitly and pass data as properties:

```ts
import { defineCavitasStudio } from 'cavitas';
defineCavitasStudio();
const viewer = document.createElement('cavitas-studio');
viewer.style.cssText = 'display:block;width:480px;height:360px';
viewer.options = { settings: { panelOpen: false } };
viewer.scene = scene;
document.body.append(viewer);
await viewer.handle.ready;
viewer.remove();
```

The element releases its handle on disconnect and mounts again on reconnect.
The React entry exports the same element as a thin wrapper:

```tsx
import { CavitasStudio } from 'cavitas/react';
<CavitasStudio scene={scene} options={{ theme: 'light' }}
  style={{ width: 480, height: 360 }} />
```

## Features, runs, tiles and the look

More of what `mount`'s options take:

| Option | What it does |
|---|---|
| `features: [feature, ...]` | Runs features in this viewer ([build-a-feature.md](build-a-feature.md)). `handle.features.add(feature)` and `.remove(id)` change them later |
| `compute(request)` | Answers the commands features ask of their Python. `request` has `feature`, `command`, `parameters`, `first`, `last`, `run`, `snapshot`, `progress(done, total)` and an `AbortSignal` as `signal`; the answer has any of `values`, `arrays` (each `{ data, shape }`) and `layers` |
| `run: { frames, scene(frame) }` | Plays a run whose cell changes: each frame is a scene of its own, and the mounted scene is the first |
| `tiles: ["structure", "layers", ...]` | The tiles of the panel's home, in order: `cavities`, `structure`, `selection`, `summary`, `properties`, `scene`, `export`, `settings`, `layers`, or a feature's id |

`handle.layers.set(id, description)`, `.update(id, patch)` and `.remove(id)` draw layers of your own.
`handle.on` also hears `click`, `hover`, `time`, `setting` and `run`, as a feature does.
Five CSS properties on the element set the look: `--cavitas-ink`, `--cavitas-panel`, `--cavitas-line`, `--cavitas-font`
and `--cavitas-radius`.

## The Workspace: tabs, splits and links

`mountWorkspace(el, host, options?)` is the app's window: a strip of tabs like a browser's split view, where tabs
dragged together form a split of rows and columns drawn as one tab, and a split card for how a split's panes
share frames and the camera. The host reads files; the Workspace never does:

```ts
import { mountWorkspace } from 'cavitas';

const workspace = mountWorkspace(host, {
  async open(path) { const { id, title, scene, source } = await readFile(path); return { id, title, scene, source }; },
  // A run whose cell changes instead returns its first scene and `run: { count, scene: (frame) => readFrame(id, frame) }`.
  close(id) { forgetFile(id); },            // no tab shows anything opened as `id` any more
  requestOpen() { showOpenDialog(); },      // ⌘T and the empty window's Open…
  recent: async () => recentPaths(),
  forgetRecent: async (path) => forgetPath(path),  // the start page's bin; resolves to the list as it now stands
  ask: async ({ message, detail, choices }) => showAlert(message, detail, choices),  // index taken; without it, confirm()
}, {
  theme: 'dark',
  distribution: 'leading',                  // or 'normalize'
  link: { rotation: true, pan: true, zoom: true, playhead: true },
  strip: { insetLeft: 76, attributes: { 'data-tauri-drag-region': '' } },
  glass: 'native',                          // the window's own material behind the strip and the empty window
});
await workspace.ready;
const neb = await workspace.open('/runs/neb.extxyz');
await workspace.open('/runs/ci-neb.extxyz', { split: 'right' });
workspace.set({ distribution: 'normalize' });
await workspace.pane(neb).seek(5);
workspace.command(neb, 'view.state', {});   // the agent's route: {result} or {error, fix}, in the same task
workspace.on('change', (event) => console.log(event));  // the state, or {request: 'new-window', pane}
```

- **Tabs.** A tab is one file in a pane with its own runtime. `open(path)` adds a lone tab after the one showing;
  `open(path, { split: 'right' })` puts it into the split showing instead. Opening a path another tab holds,
  `duplicate` and Split Right/Down share the parsed scene and never call `host.open` again. Closing the last tab
  of a file calls `host.close(id)`. A run whose cell changes (`run`) is stepped from the left list like any run.
- **Keys** (⌘ on a Mac, Ctrl elsewhere): ⌘T shows a new tab, ⌘O asks the host to open files, ⌘W closes the tab,
  ⌘⇧T reopens the last closed one at its camera and frame, ⌘1–9 select along the strip (⌘9 the last), ⌃Tab and
  ⌃⇧Tab step, ⌘\ splits right.
- **Dragging a tab** onto the scene showing puts it, and only it, into that split on the outer 18% of an edge; the
  middle stands it as a tab of its own after that one. On the strip it stands alone at that place (a split's tab
  leaves the split); out of the window it emits `{request: 'new-window', pane}` for the host. A tab's menu (right
  click) has Split Right, Split Down, Duplicate, Break Split (`breakSplit(pane)`), Move to New Window, Close and
  Close Others. A press held on a split's first tab moves the whole split along the strip. `drop(paths, point)`
  opens Finder files the same way.
- **Frames.** Leading stands frame `i` at `i`; a shorter run holds its last frame and its badge says "Ended".
  Normalize spreads every run on screen over the rail, frame `k` of `n` at `k·(N − 1)/(n − 1)`, gliding between
  its own frames with the interpolated badge.
- **Link.** Rotation, pan and zoom are the camera link. With the playhead link off, the rail moves only the
  focused group's tab, and every other group holds its frame until its own handle (`pane(id).seek`) or plot moves
  it; there is no second rail on screen yet.
- `state()` lists the `strip` (each entry's tabs and tree), the entry `showing` and its layout tree (`{group}`
  leaves with row and column shares), every group, each tab's frame and frame count, the split showing's
  distribution and links, and the focused tab. `set()` changes the split showing's; each split keeps its own. `pane(id)` is a mount's `snapshot`, `set`, `seek`
  and `automation`.

A document holds one Workspace, mounted once, and none beside a split page. `<cavitas-workspace>`
(`defineCavitasWorkspace()`, with `host` and `options` properties) and `CavitasWorkspace` in `cavitas/react`
wrap it.

A streamed scene accepts a `source`. `kernelSource('/frames/TOKEN')` reads the
current kernel routes, and `staticSource('./frames/TOKEN')` reads the same
resource tree from relative files. Both forward cancellation and report arriving
bytes through `onBytes`. A custom Source implements `read(resource, signal)`
and `info()`; optional `prefetch` and `onBytes` add scheduling hints and byte
notifications. `workerFactory` can supply a composer Worker when the host needs
to control worker creation.

To freeze those resources and a ready-to-open library player from Python, use
`view.export("player-folder")` or `view.export("small-scene.html")`.
[Static export](static-export.md) covers splits, MD runs and opening local files.

For a host that runs a small sealed embed with no network, such as a claude.ai Whiteboard, `view.embed("scene.html")` writes one HTML fragment under 16,000 characters, and `view.embed_parts()` gives the page and its data apart for a host that keeps an embed's state, twice the room. The page carries the features the scene uses (`features="auto"`), or the ones named in `features=[...]`, less `exclude=[...]`; `cavitas.embed_features()` lists them with their sizes. It draws the first frame, or plays a run, as the viewer draws by default; cavities, polyhedra, bond orders, labels and the panel are left out. From a shell: `cavitas embed STRUCTURE OUT [--features ...] [--exclude ...] [--parts]`.

The magnifier beside the panel's close button opens **Search all settings**: the
field grows over the header and searches labels, help, app names and keywords
across every app. Escape or its × clears and shuts it; clicking away with
nothing typed shuts it too. Results are editable rows. A dot marks a setting that
differs from its schema default; its reset arrow restores that default. The
existing app sections and their controls remain available.

Build and pack without publishing:

```sh
cd web
pnpm build:packages
node scripts/pack-packages.mjs
```

`build:packages` compiles the file readers for the browser, which needs Rust with its browser target
(`rustup target add wasm32-unknown-unknown`).

The packed package is `web/artifacts/cavitas.tgz`, which the examples in `examples/npm/` install. For the element, from the
checkout root:

```sh
python web/scripts/package-fixtures.py
cd examples/npm/element
pnpm install --offline
pnpm build
pnpm exec vite --host 127.0.0.1 --port 9700
```

Use `examples/npm/react18` or `react19` for the host React versions, or `core`
for a Node static-store reader. The package's README lists its public API and errors.

`cavitas/core` exports manifest/document validation and the existing codecs.
`loadDocumentPieces(scene, source)` reads external columns before decodeDocument;
a Node Source can read the same relative resource files from disk. No DOM globals
are needed. Unsupported document versions and manifest formats name the found
version and how to upgrade or re-export. Mounting an empty-size host names the
measured dimensions and asks for nonzero dimensions. Invalid Source bytes name
the resource, the found/expected layout and the matching-source/export remedy.
