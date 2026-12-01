# npm packages

## Demand

Ship three built and packed Apache-2.0 npm packages, never publish them. Preserve the
Python HTML viewer, library and frozen exports. *(user, 2026-10-23)*

## Behaviour

The pnpm workspace lives in `web/packages/`. All packages use version 0.2.0,
ES modules, typed exports and explicit sideEffects metadata. Tarballs contain
built output, README, LICENSE and notices; never tests, source maps or local paths.

- `@cavitas/core` exposes scene types, encodeDocument, decodeDocument,
  validateDocument, manifest validation and store resource paths, Source and the
  kernel/static adapters. It runs in Node without DOM, React or three.js.
- `@cavitas/studio` (named `@cavitas/viewer` until 2026-11-03, which stays as a package re-exporting it;
  `components.md`) exposes mount and mountWorkspace and explicit element registration with public
  types. It depends on core and bundles its own React and React DOM. Its composer
  is an emitted module worker resolved relative to import.meta.url; workerFactory
  takes precedence. Imports never register an element or read browser globals.
- `@cavitas/react` exposes the thin custom-element wrapper. Its only peer is
  React >=18; the host's React 18 or 19 owns the wrapper, and the viewer's bundled
  React owns rendering inside the element.

Unsupported document versions and manifest formats name the found version and
recommend upgrading cavitas or exporting with a supported version. A zero-sized
mount names its measured dimensions and asks for an explicit nonzero host size.
A malformed source resource names the resource, actual and expected bytes, and
asks for the matching source or a new export. Validation precedes rendering.

Disposal cancels asynchronous work, unregisters listeners, terminates workers,
frees GPU allocations and gives back the shared context after its last mount.
A packed 1,100,000-site scene is mounted and disposed twenty times in one page;
renderer RSS and JS heap after forced GC are recorded for every cycle. Disposed
handles are retained by the check, so a handle must also release its bootstrap
input/source references while preserving only its last view snapshot. Final
cycles must stay within a fixed allowance of initial cycles, recorded below.

Examples under `examples/npm/` install the packed tarballs: an element app,
React 18 app, React 19 app and Node static-store reader. Every browser example
builds and draws atoms without page errors. The Node reader uses core with
throwing getters for browser globals. Package inspection records contents and
sizes, and browser checks run five times.

Disposal explicitly drops per-runtime store/slot cache entries and its bootstrap
scene after cleanup callbacks finish and the current unmount task ends. Disposed texture owners release CPU array
references as well as GPU storage. Shared row textures count their geometry
owners, so removing one mesh preserves a live neighbour; the last owner evicts
and releases the texture. This also bounds memory when engine/driver callbacks
or JavaScript allocation-site caches outlive the detached scene.

Shadow CSS is compiled once per document into a shared constructed stylesheet
where supported, preserving the exact existing rules and falling back to a style
element. Mount removal detaches its stylesheet; repeated mounts do not repeatedly
parse the same reset and utilities. A disposed handle's snapshot preserves its
last camera/frame/settings without retaining the renderer or scene.

The registered element applies its default block layout before mount validation,
so width/height alone keep working in React and custom-element examples. Explicit
zero dimensions are still refused. This rule does not override host CSS display.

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

## Never

Publish, log into a registry, expose renderer objects or private worker protocols,
change existing tests to fit packaging, or replace the existing viewer.

## Where it lives and checks

`web/packages/`, package build/pack scripts, `examples/npm/`, and package unit,
Node and browser checks. The existing a–e regression suites remain required.

## Status

Implemented. Both builds and three packs pass. All required a–f checks pass, with the new package/browser check passing five final consecutive
runs. Existing tests are unchanged.
