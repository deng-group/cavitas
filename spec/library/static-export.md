# Library: static export

## Demand

A scene, a split or a streamed MD view is written once and opened later without
a kernel or a network. The exported player uses the viewer library and the
kernel's resource bytes, with no second rendering implementation. *(user,
2026-10-23)*

An export framed in a board stays sharp when the board is zoomed in. *(user, 2026-12-02: "the zoomed in look of cavitas the resolution drops so much as if cavitas perceived the screen to be small.")*

## Behaviour

- An export has no kernel, so its pop-out never asks one. Framed in another
  page, the button opens the synchronized window as a notebook's does; where
  the browser refuses that window, it opens the export's own address in a new
  tab, not synchronized, and says so. Before, the refusal fell through to the
  notebook route and failed with "No linked window — restart the kernel".
  *(user, 2026-11-12: the pop-out of an export framed in another page failed)*
- `View.export(path)` and `Split.export(path)` write a new export and return its
  path. A path ending in `.html` selects one self-contained file; every other
  path selects a folder. `cavitas static SCENE.cavitas.json DESTINATION` does
  the same for a saved scene. `export(path, features=True)` puts in the scripts of
  the features the view runs (`../engine/extensions.md`), in `document.json`;
  without it a scene's layers go in and no feature runs. There are no format, transport or sizing flags.
- `export(path, player=FOLDER)` writes a folder export whose `index.html`
  loads the player's script and style from `FOLDER`, an existing folder, by a
  relative path. They are written there once, named by the first 16 hex digits
  of the player's digest (`cavitas-player-<digest>.js` and `.css`), and every
  export that names the folder shares them, so a browser that opens many
  exports from one HTTP server fetches the player once and a host can serve
  those files as immutable. Before, every card of a board carried its own
  2.4 MB copy and each new card missed the cache. The rest of the folder, the
  manifest and `playerSha256` are as without it. It is for exports served over
  HTTP: a browser opening `file://` refuses a module script from a file. A
  `.html` path with `player=` is refused, since that form is one file, and so
  is a folder that does not exist. *(user, 2026-11-23: "faster loading of views
  in arca yes")*
- An export in a frame answers its parent's `{board: "snapshot"}` message with `{board: "snapshot", png}`: the viewer's still laid where its canvas sits on the page's background, at the window's size and at the density the message asks for (`{board: "snapshot", density}`, at most 4), else at most twice its pixel density. Where WebGPU drew the frame, the still is that frame drawn again into a texture freed after; elsewhere it is the WebGL still, drawn and read in one task (a WebGL still of a WebGPU frame would upload the whole scene a second time and keep it on the card). Once its viewer is ready, the export posts `{board: "snapshots"}` to its parent, saying it answers. A board (tabula) asks as it puts a frame to sleep behind a poster, and copies no canvas of a frame that has said it answers. Before, the board copied the frame's canvases itself every second, read nothing from the WebGPU canvas and a white sheet from the canvas the page's shared WebGL context copies into, so the sleeping card went blank, and the copies of sixty live viewers grew the card's memory by about 100 MB a second. *(user, 2026-11-27: "some card can still go blank", page "Every NEB on the collaboration hosts"; "its also kind of taking too much memory")*
- An export in a frame draws every canvas at the density its parent gives in `{board: "density", density}`, each pane of a split's included (WebGPU's canvas over a pane as well as the page's shared canvas, `spec/rendering/contexts.md`), and refits them at once (`setHostDensity` in `viewer/gl/density.ts`, at most 8); `density: null` gives the choice back to the page (at most 2, 1.5 for a canvas under half the screen). A board zooms with a CSS transform the page cannot see: its window keeps its size and `devicePixelRatio`, so before, the canvas kept the pixels it chose at zoom 1 and the browser stretched them, and at zoom 3 on a density-2 screen each canvas pixel covered four screen pixels across. The board (tabula) sends the screen's density times its zoom once its camera rests, and null at zoom 1 or below and for frames off screen. The frames' shared WebGL buffer (`viewer/gl/frames.ts`) shrinks back when it holds more than twice the pixels its largest frame now needs, so zooming out frees what zooming in took. *(user, 2026-12-02)*
- A folder contains `index.html`, `manifest.json`, `document.json` and the
  resource tree. A lone scene uses `scene/piece/page`, `chunk/index/group`,
  `frame/index/group`, `shifts/level/block`, `gaps/block/0`, `whole/frame/0`
  and `boxes/block/0`, exactly as the kernel does. A split scopes each pane's
  identical tree under `panes/N/`. No token or live URL is needed to read it.
- Resources come from the existing scene-page and stream builders, consulting
  the stream's disk store first. Existing bytes are copied verbatim; no export
  codec exists. Every frame requested alone and every chunk/pyramid/gap/whole
  resource applicable to the stream is available after export.
  Newly built gzip resources use a zero timestamp, as scene pages already do,
  so rebuilding an evicted piece produces identical bytes. Existing cached
  files remain opaque and are copied without changing their headers.
- The manifest has `format: "cavitas-static/1"`, the cavitas version,
  `playerSha256`, `kind` (`scene`, `split`, `streamed-run`), `frameCount`,
  `totalBytes`, and a `resources` map of relative path to `{bytes, sha256}`.
  `document.json` is a resource too. `totalBytes` counts the frozen player and
  all resource bytes, excluding the manifest (which describes that total).
  The player digest identifies the shipped player template before scene data.
- Validation runs before creating output: the document uses the same lattice,
  camera, repeat and column validation as scene construction/serving; streamed
  documents must still have their matching stream, and every selection member
  must be available. Errors name the invalid field and how to rebuild it.
  An existing destination is refused with advice to choose a new path. Output
  is staged beside its destination and renamed only when complete; a failure
  leaves neither a partial destination nor staging files.
- HTTP(S) uses `staticSource` on relative paths. No request leaves the export
  directory. All code, CSS, fonts and composer-worker code are frozen in the
  player. Streamed runs seek and play using those files with the ordinary
  library lifecycle and source contract.
- `file://` folder exports show an accessible directory input and, where
  supported, a File System Access folder button. The one-sentence explanation
  is: “Your browser cannot read this folder automatically; choose the export
  folder to open its scene and frames.” The picked files supply a disk Source
  with exactly the same resource paths, gzip handling and cancellation as the
  HTTP adapter. Choosing the wrong folder says to choose the folder containing
  `manifest.json`. The picker follows the existing theme and focus styles.
- An inline export embeds the manifest and every resource in the frozen player,
  uses a memory Source, and opens from `file://` without a prompt or requests.
  Size admission counts the player plus the larger of stored and expanded bytes
  of each resource, so gzip compression cannot admit an arbitrarily large
  decoded payload. Atom count is never an admission criterion. A refusal names
  the requested bytes, the byte bound, and the folder form as the remedy.
- Scene mounts use the library's `mount`. Split exports reuse its engine and
  the existing shell, preserving the one document, per-pane Runtime, camera
  link, layout, playhead, inset and buffering semantics. No iframe per pane or
  separate renderer is introduced. Sources remain scoped to each pane.
  Carried selection members' columns are loaded before the mount reads them.

## Inline bound

The bound is **16,777,216 bytes (16 MiB)** of player plus resources, counting
each resource at the larger of stored and gzip-expanded bytes. It is a byte
gate, independent of atom count. A 512 MiB renderer budget leaves space for the
browser and other work on a laptop with 1–4 GB free. It is a conservative admission policy,
not a guarantee about every browser, GPU driver or scene's total process memory.

## Never

Use a CDN, leave kernel URLs active, alter the kernel's compression layouts,
decide inline admission by atom count, or replace existing viewer behavior.

## Where it lives and checks

`cavitas/studio/static_*.py`, `web/src/static/`, the library engine and source
adapters. `tests/test_viewer_static_export.py` checks manifests, atomicity,
size refusals and byte identity. `web/scripts/static-export.test.mjs` builds its
fixtures and compares exact pictures, streamed seeking/playing, offline HTTP,
the folder picker and inline file loading; it must pass five consecutive runs.
All existing Python, scene, split, library and GPU parity checks remain intact.

## Status

Implemented. Both builds, 951 vitests (including Node import), all required
Python/scene/split/library/GPU regressions and the static browser suite pass.
The static browser suite passed five consecutive final runs; all comparisons
are exact pixels. Sixteen new Python export checks pass.
