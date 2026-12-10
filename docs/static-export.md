# Open a scene without Python

Freeze a view into a new folder:

```python
import cavitas

view = cavitas.View("sample_data/Al_0co2-1.cif", cavities=())
view.export("formate-player")
view.export("formate.html")
```

Open `formate-player/index.html` and choose `formate-player` when the browser
asks for its folder. Browsers cannot read sibling files automatically from a
`file://` page; the folder picker grants access to the exported files. The single
`formate.html` opens directly without a picker. Neither needs a kernel or network.

To serve the folder locally instead, run `python -m http.server 9650 --bind
127.0.0.1 --directory formate-player` and open `http://127.0.0.1:9650/`.
HTTP(S) loads the same relative resources without a folder prompt.

Splits and streamed MD views use the same method:

```python
cavitas.Split(view, view).export("comparison-player")
# With a streamed trajectory view you already hold:
# run.export("md-player")
```

A streamed export includes every frame and chunk, so export it while the
original view still holds its trajectory. Afterwards seeking and playback read
only files. Exporting a long run can take time and disk space: it materializes
all its resources, copying the kernel's existing stream cache where available.

For a scene saved with `view.write("formate")`:

```bash
cavitas static formate.cavitas.json formate-player
cavitas static formate.cavitas.json formate.html
```

The `.html` suffix chooses inline output. Inline admission uses the total player
and resource bytes (counting gzip resources at their expanded size), with a
16 MiB bound measured in Chromium; the data is in `spec/library/static-export.md`. Larger
exports name their size and bound and recommend a folder. Existing destinations
are preserved; choose a new path to write another export.

`manifest.json` records `cavitas-static/1`, the cavitas version, frozen player
digest, scene kind, frame count, total bytes and each resource's SHA-256. Keep
the whole folder together when sharing it. The player is the viewer library;
exported files contain its code and worker, with no CDN dependencies.

## Many exports from one server

A host that serves many folder exports, such as a board of cards, can share one
copy of the player between them:

```python
from pathlib import Path

Path("views/player").mkdir(parents=True, exist_ok=True)
view.export("views/formate", player="views/player")
other.export("views/acetate", player="views/player")
```

The player's script and style are written to `views/player` once, named by
their digest, and each export's `index.html` loads them by a relative path, so
the browser fetches them once for every card. Serve that folder with a long
cache lifetime: a new player gets a new name. This form needs HTTP(S); a
`file://` page cannot load a module script from a file.

A host that enlarges the frame holding an export (a board zoomed in, which scales the frame with a CSS transform the page cannot see) keeps the viewer sharp by posting the density it is shown at; `null` gives the page its own choice back:

```js
frame.contentWindow.postMessage({ board: "density", density: devicePixelRatio * zoom }, "*");
frame.contentWindow.postMessage({ board: "density", density: null }, "*");
```

## Driving an exported page

An exported page carries the same automation handle a notebook's viewer does, on `window.cavitas` once the scene has
opened; a split's is `window.cavitas.panes`, one handle a pane. An agent or a browser script reads and changes it as it
would a live viewer:

```js
await page.waitForFunction(() => window.cavitas);
await page.evaluate(() => window.cavitas.setSettings({ fog: 2.5 }));
await page.evaluate(() => window.cavitas.settings().fog); // 2.5
await page.evaluate(() => window.cavitas.setCamera({ angles: [0, 45, 0] }));
await page.evaluate(() => window.cavitas.camera()); // { angles, offset, zoom }, as the Scene app's fields read
```

`handle.automation()` returns the same object to a page that mounts cavitas itself. Every member of the handle is
defined in [agent.md](agent.md#the-page-handle).
