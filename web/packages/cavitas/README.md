# cavitas

A viewer for crystals, molecules, proteins and runs of up to millions of atoms, on WebGPU and WebGL.

```sh
npm install cavitas
```

| Import | What it is |
|---|---|
| `cavitas` | the viewer and the workspace: `mount`, `mountWorkspace` and their custom elements |
| `cavitas/io` | `open`: a CIF, POSCAR, XYZ, PDB, LAMMPS, ASE or XTC file into a scene, without Python |
| `cavitas/react` | the viewer as a React component, for React 18 and 19 |
| `cavitas/core` | scene documents and resource stores, with no DOM; runs in Node |

Apache-2.0, ES modules with types, and no dependencies. The viewer bundles its own renderer and its own React; only
`cavitas/react` uses yours. Documentation: <https://cavitas.app/docs/>.

## The viewer

```js
import { mount } from 'cavitas';
const host = document.querySelector('#viewer'); // width:640px; height:480px
const handle = mount(host, scene);
await handle.ready;
handle.set({ frame: 0 });
handle.dispose();
```

Or use the element:

```js
import { defineCavitasStudio } from 'cavitas';
defineCavitasStudio();
const el = document.createElement('cavitas-studio');
el.style.cssText = 'display:block;width:640px;height:480px';
el.scene = scene; // property, never a JSON attribute
el.options = { theme: 'dark' };
document.body.append(el);
await el.handle.ready;
```

Public API: `mount(host, scene, options?)`, `defineCavitasStudio()`, `Handle`,
`Options`, `ViewState`, plus the core Source adapters and public data types.
`Options` accepts source, theme, settings and workerFactory. The default composer
is a shipped ES module worker resolved relative to the package; custom factories
override it. Use a bundler supporting worker URL assets (the examples use Vite).

`Handle` has ready, snapshot(), set(patch), seek(frame, signal?),
on('frame'|'selection'|'ready'|'error', callback), and dispose(). Unsubscribe with
the function returned by on(). Dispose cancels work, listeners and workers and
releases graphics resources. The element owns this lifecycle on connection,
scene changes and disconnection. Imports are inert, including in Node; mount and
registration require a browser. Keyboard focus, theme and shadow styles belong
to the host; mounts share one GPU context per document.

A host with zero width or height is refused with its measured size and advice to
set dimensions before mounting. Unsupported scenes name their version and the
upgrade/export remedy. Invalid Source data names its resource and expected bytes;
ready rejects or an error event reports asynchronous failures. Core's manifest
validation names unsupported export formats.

A complete page is `examples/npm/element` in the repository.

## Files

```js
import { mount } from 'cavitas';
import { open } from 'cavitas/io';
const file = await open(await dropped.arrayBuffer(), dropped.name);
const viewer = mount(document.querySelector('#viewer'), file.scene, file);
// later: viewer.dispose(); file.close();
```

Public API: `open(bytes, name, { topology }?)`, `OpenedFile`, `OpenOptions`, `NamedBytes`.

`bytes` is an ArrayBuffer or Uint8Array. The format is told by the name, then by the first lines: CIF and mmCIF,
POSCAR, CONTCAR and XDATCAR, XYZ and extended XYZ, PDB, LAMMPS data and dump, ASE `.traj`, and XTC with
`topology: { bytes, name }`, the structure it moves.

An `OpenedFile` is what `mount` takes as its options beside `scene`: `source` answers a large scene's pages and a
run's frames, and `run` is there for a run whose cell changes, each frame a scene of its own. `frames` counts them.
`close()` gives back the memory a run is read from; a file of one structure holds none once it is open.

In a browser a file is read in a module worker, so the page stays free; in Node it is read in the calling process.
Two files stand beside `index.js` and must be served with it: `cavitas.wasm`, the readers and the scene builder, and
the worker in `assets/`. Bundlers that support `new URL(…, import.meta.url)` copy both; Vite's development server
needs `optimizeDeps: { exclude: ['cavitas', 'cavitas/io'] }`.

A file that cannot be read rejects with the reader's own words, which name the format it was read as and what to
repair. Coordination polyhedra are not built here: the scene says so, and asking for them in the viewer names it.
Python and the desktop app build them.

A page that opens a dropped file is `examples/npm/open-file` in the repository.

## React

```tsx
import { CavitasViewer } from 'cavitas/react';
<CavitasViewer scene={scene} options={{ theme: 'dark' }}
  style={{ display: 'block', width: 640, height: 480 }} />
```

Public API: `CavitasViewer` and `CavitasViewerProps` (scene, options, className,
style). Scene/options pass as element properties, including on React 18. The
wrapper explicitly registers the element after mount; disconnecting releases its
viewer. No renderer objects cross between the host's React and the element.
Importing is safe during server rendering; rendering the scene needs a browser.

Give the element a nonzero size. The underlying viewer names zero dimensions,
unsupported scene versions and invalid Source bytes, with the corresponding
size, upgrade or matching-source remedy. Core validates static manifest versions.
Complete apps are `examples/npm/react18` and `examples/npm/react19` in the repository.

## Documents and stores

```js
import { readFile } from 'node:fs/promises';
import { validateManifest, validateDocument, decodeDocument, sitesOf } from 'cavitas/core';
const manifest = JSON.parse(await readFile('export/manifest.json', 'utf8'));
validateManifest(manifest);
const { scene } = JSON.parse(await readFile('export/document.json', 'utf8'));
validateDocument(scene);
// For paged scenes, await loadDocumentPieces(scene, diskSource) first.
console.log(sitesOf(decodeDocument(scene)).length);
```

The complete paged-store example is `examples/npm/core/read.mjs` in the repository.

Public API: `SceneDocument`, site/bond/vector types, `Settings`; `encodeDocument`,
`decodeDocument`, `sitesOf`, `validateDocument`, `validateDocumentVersion`, `DOCUMENT_VERSION`;
`Resource`, `Source`, `SourceInfo`, `kernelSource(baseUrl)`, `staticSource(baseUrl)`,
`resourcePath`, `resourceFor`, `responseBytes`, `loadDocumentPieces`;
`Manifest`, `ResourceDigest`, `STORE_FORMAT`, `validateManifest`,
`validateResourceBytes`, `validateStreamResource`.

A Source reads one Resource with an AbortSignal and returns uncompressed bytes;
`info()` names random access and latency. Optional prefetch and byte subscriptions
provide hints and accounting. HTTP adapters transparently expand gzip.
`loadDocumentPieces` fills paged wire columns in place; `decodeDocument` adopts
them as typed tables. The manifest describes the stored, possibly gzipped bytes,
so verify its hashes before decompression when checking integrity.

Unsupported document versions or export formats name the found version and
recommend upgrading cavitas or re-exporting. Invalid resources name the resource,
actual/expected bytes and matching-source remedy. The codec validates packed
column shapes and lengths. No renderer, store internals or worker protocol is
part of this entry's API.
