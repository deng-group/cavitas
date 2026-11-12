# Library: static export

## Demand

A scene, a split or a streamed MD view is written once and opened later without
a kernel or a network. The exported player uses the viewer library and the
kernel's resource bytes, with no second rendering implementation. *(user,
2026-10-23)*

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
  the same for a saved scene. There are no format, transport or sizing flags.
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
