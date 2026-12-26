# Library: files opened in the browser

## Demand

A web page opens a structure or a run from its file, without Python and without a server. *(user, 2026-12-26)*

## Behaviour

`cavitas/io` exports one function, `open(bytes, name, { topology }?)`. It resolves to what `mount` takes:
`mount(element, file.scene, file)`.

- **`scene`** is the document the desktop app builds from the same file, by the same readers and scene builder
  (`../desktop/readers.md`, `../rust/workspace.md`), field by field, polyhedra apart.
- **`source`** answers a large scene's pages and a run's frames, and lives in memory (`source.md`).
- **`run`** is there for a run whose cell changes: `{ frames, scene(frame, { cellDamping }) }`, as `mount` takes it
  (`mount.md`). Every other run is streamed through `source`.
- **`frames`** counts the frames, and **`close()`** gives back the memory they are read from. A file of one structure
  holds no reader once it is open; a frame asked for after `close()` is refused, naming the file.
- **`topology`** is `{ bytes, name }` of the structure an XTC moves.

The format is told by the name, then by the first lines, as in the app. A file that cannot be read rejects with the
reader's own words and nothing added.

A file is read in a module worker, so the page stays free while it is; where there is no `Worker`, as in Node, in the
calling process. Requests are answered one at a time, and one cancelled before its turn is not worked on.

A browser has no Qhull, so no scene opened there has its coordination polyhedra built: the document says
`polyhedraBuilt: false` (`../rendering/scene-document.md`), and showing them raises the viewer's notice that they did
not load, with the reason.

The same file is the same run however often it is opened: its resources are named by the digest of its bytes.

## Never

A second reader or scene builder written in TypeScript; a request to any address but the package's own files; a file's
bytes taken from the caller (they are copied, never detached).

## Where it lives

- `web/src/io/`: `index.ts` (`open`), `reader.ts` (the compiled module's calls), `reader.worker.ts`.
- `rust/cavitas-wasm`: the calls a page makes, over `cavitas_scene::Opened`, which the app's session opens a file
  through too. It has no generated bindings: bytes go in and out of the module's memory.
- `web/packages/cavitas/dist/io/`: the import. Its `cavitas.wasm` is built from `rust/cavitas-wasm` by `pnpm build:packages`
  (`web/scripts/build-reader.mjs`) and, as the whole `dist/`, is not committed.
- `examples/npm/open-file`: a page that opens a dropped file.

## Checks

- `web/scripts/io-native.check.mjs` holds the scene, every resource and every frame of `sample_data`, the fixtures of
  the Rust tests and any file named to it against the native build's answers, and the refusals word for word. Numbers
  agree within 1e-12, since two machines' sines differ in the last bit; packed pages and stream pieces agree byte for
  byte.
- `web/scripts/packages.test.mjs` opens a structure, a run and a run whose cell changes with the installed packages,
  and drops a file on the example's page.
