# Library: react

## Demand

Offer a thin React wrapper for the custom element.

## Behaviour

The react entry exports CavitasViewer, a thin React wrapper around the explicitly registered element. scene and options are properties, never JSON attributes. Mounting, updating and unmounting follow the element lifecycle. React >=18 is the only peer dependency of @cavitas/react; @cavitas/viewer bundles its own React and React DOM; renderer internals are not public.

*(user, 2026-10-23)*

Since 2026-11-03 the wrapper is `CavitasStudio`, from `@cavitas/studio`, with `CavitasViewer` an alias, and
`CavitasWorkspace` wraps `<cavitas-workspace>` (`components.md`).

## Never

Replace the single-file HTML build, leak per-viewer state between mounts, or infer a lone runtime from a split pane.

## Where it lives

web/src/library/, web/src/index.ts, web/src/react/index.ts, web/vite.lib.config.ts.

## Checks

Built Node import, adapters and disposal vitests; self-contained lib-mount.test.mjs; existing HTML and split suites.

## Status

Implemented and verified by both builds, Node import/adapters/disposal tests, the self-contained mount browser test and the unchanged HTML/split suites.
