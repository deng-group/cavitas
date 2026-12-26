# The npm package

## Demand

Publish one Apache-2.0 npm package, `cavitas`, from the packed tarball its checks installed *(user, 2026-12-26: "can we have 1 only as we only need 1")*. Preserve the
Python HTML viewer, library and frozen exports. *(user, 2026-10-23)*

## Behaviour

The package is `web/packages/cavitas/`, with a folder of `dist` for each import. An import finds another by a relative
path, so no name is resolved inside the package. It carries the version of the
cavitas release (`cavitas/__init__.py`), ES modules, typed exports and explicit sideEffects metadata, and has no
dependencies; React is a peer, optional because only `cavitas/react` needs it. The tarball contains
built output, README, LICENSE and notices; never tests, source maps or local paths.

- `cavitas/core` exposes scene types, encodeDocument, decodeDocument,
  validateDocument, manifest validation and store resource paths, Source and the
  kernel/static adapters. It runs in Node without DOM, React or three.js.
- `cavitas/io` opens a structure or a run from its file's bytes, in a browser and in
  Node (`io.md`). It uses core and ships its readers as one WebAssembly file and
  its worker as another, both resolved relative to import.meta.url.
- `cavitas` (the studio component, `components.md`) exposes mount and mountWorkspace and explicit element registration with public
  types. It uses core and bundles its own React and React DOM. Its composer
  and the worker that fetches a run's pieces are emitted module workers resolved
  relative to import.meta.url, never carried inside the page's script, which a page
  whose policy forbids `blob:` workers could not start; workerFactory takes
  precedence for the composer. Every worker's address is written
  `new URL("./file", import.meta.url)`, the form a host's bundler takes as a worker:
  written otherwise, a small one is inlined as a `data:` address and may fetch nothing. Imports never register an element or read browser globals.
- `cavitas/react` exposes the thin custom-element wrapper. Its only peer is
  React >=18; the host's React 18 or 19 owns the wrapper, and the viewer's bundled
  React owns rendering inside the element.

The declarations stand on their own: they name nothing that is not
installed with the package, and `cavitas` types a feature as well as a mount.
`web/scripts/package-types.check.mjs` reads them as an installed copy is read.

Unsupported document versions and manifest formats name the found version and
recommend upgrading cavitas or exporting with a supported version. A zero-sized
mount names its measured dimensions and asks for an explicit nonzero host size.
A malformed source resource names the resource, actual and expected bytes, and
asks for the matching source or a new export. Validation precedes rendering.

Disposal cancels asynchronous work, unregisters listeners, terminates workers,
frees GPU allocations and gives back its own context, or the shared one after the last mount on it.
A packed 1,100,000-site scene is mounted and disposed twenty times in one page;
renderer RSS and JS heap after forced GC are recorded for every cycle. Disposed
handles are retained by the check, so a handle must also release its bootstrap
input/source references while preserving only its last view snapshot. Final
cycles must stay within a fixed allowance of initial cycles, recorded below.

Examples under `examples/npm/` install the packed tarball: an element app,
React 18 app, React 19 app, a page that opens a dropped file and a Node static-store
reader. The tarball is named without its version (`cavitas.tgz`), so a release
changes no example. Every browser example
builds and draws atoms without page errors. The Node reader uses core with
throwing getters for browser globals. Package inspection records contents and
sizes, and browser checks run five times.

Disposal explicitly drops per-runtime store/slot cache entries and its bootstrap
scene after cleanup callbacks finish and the current unmount task ends. Disposed texture owners release CPU array
references as well as GPU storage. Shared row textures count their geometry
owners, so removing one mesh preserves a live neighbour; the last owner evicts
and releases the texture. This also bounds memory when engine/driver callbacks
or JavaScript allocation-site caches outlive the detached scene.

Nothing that lives as long as the page may lead to a disposed scene:

- React keeps the last root it worked on and any state a clean-up set, so a root
  is emptied before it is unmounted (`web/src/lib/close-root.ts`).
- V8 keeps the accessors an object literal was given with the literal's shape, so
  an object that gets one viewer's accessors has a shape of its own
  (`web/src/lib/own-shape.ts`).
- A closing viewer drops its callbacks into the page: a WebGPU device still
  opening, or its `lost` promise, then holds a viewer without a scene.
- The record of the last WebGPU drawer lets go of a disposed one, and the index
  all atom meshes share lives only as long as a mesh uses it.

Shadow CSS is compiled once per document into a shared constructed stylesheet
where supported, preserving the exact existing rules and falling back to a style
element. Mount removal detaches its stylesheet; repeated mounts do not repeatedly
parse the same reset and utilities. A disposed handle's snapshot preserves its
last camera/frame/settings without retaining the renderer or scene.

The registered element applies its default block layout before mount validation,
so width/height alone keep working in React and custom-element examples. Explicit
zero dimensions are still refused. This rule does not override host CSS display.

### Publishing

A published GitHub release publishes the package, as it publishes the wheel to PyPI: `.github/workflows/publish-npm.yml`
builds and checks the tarball in one job and sends it in another, through npm's Trusted Publishing, so no token is kept
([npm's guide](https://docs.npmjs.com/trusted-publishers)). The release's tag must be `v` and the package's version. A
version npm already has is left alone. npm scans a new version before it is public, so it appears some minutes after
the run ends.

The owner names the repository, `publish-npm.yml` and the environment `npm` once in the package's settings on npmjs.com,
allows `npm publish`, and must publish a version within two days, or the setting expires.

## Memory measurement protocol

Use the same installed Chromium headless shell and Vulkan GPU flags.
Drive the memory page through a raw CDP pipe, enabling Runtime, Page and
HeapProfiler, but never Network. Network inspection buffers fetched response
bodies in renderer RSS, masking the viewer's lifetime. The examples
remain ordinary Playwright checks. Each cycle awaits drawing, disposes, waits
200 ms for native deletion tasks, forces GC twice, then records the sum of renderer VmRSS values,
V8 used heap, backing storage, DOM counters, global listeners and live contexts.

Compare the maximum of cycles 16–20 with the maximum of cycles 1–5. The final
fixed allowances are **32 MiB renderer RSS, 4 MiB V8 heap and 1 MiB backing**.

`web/scripts/closed-memory.check.mjs` finds a holder without installed packages.
It builds a page from the sources and mounts and disposes a packed scene of
64,000 sites and a small one with cavities and its panel open, a few times each:
on a canvas of its own and on the shared one, with WebGL alone and with WebGPU,
disposed when ready and once WebGPU has drawn. After every forced collection no
disposed scene is reachable, and the page's arrays stay within 1 MiB of what they
were before the first of them. V8 is told to make its literal templates at the first
run, so that what they would hold after a dozen mounts shows in the second.

## Never

Publish, log into a registry, expose renderer objects or private worker protocols,
change existing tests to fit packaging, or replace the existing viewer.

## Where it lives and checks

`web/packages/`, package build/pack scripts (`pnpm build:packages` needs Rust with its
`wasm32-unknown-unknown` target), `examples/npm/`, and package unit,
Node and browser checks, `web/scripts/closed-memory.check.mjs` among them. The existing a–e regression suites remain required.

## Status

Implemented.
