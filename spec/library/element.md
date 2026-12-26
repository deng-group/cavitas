# Library: element

## Demand

Register a styled, isolated cavitas-viewer element explicitly.

## Behaviour

defineCavitasViewer explicitly registers <cavitas-viewer>; importing never registers it. The element accepts scene and options properties, mounts when connected and supplied a scene, and disposes on disconnect. Its shadow root contains the compiled viewer CSS including Tailwind reset; :root variables are :host variables and portals stay inside the shadow tree. The handle is available on the element. Reconnect and scene replacement release the preceding mount.

*(user, 2026-10-23)*

`options` carries what `mount` takes, features, tiles and a run of scenes included. A host sets the look with the five
`--cavitas-` properties of `../design/design.md` on the element itself.

Since 2026-11-03 the element is `<cavitas-studio>` and its registration `defineCavitasStudio`; `<cavitas-viewer>`
and `defineCavitasViewer` stay as aliases (`components.md`). `<cavitas-workspace>` wraps `mountWorkspace` the same way.

## Never

Replace the single-file HTML build, leak per-viewer state between mounts, or infer a lone runtime from a split pane.

## Where it lives

web/src/library/, web/src/index.ts, web/src/react/index.ts, web/vite.lib.config.ts.

## Checks

Built Node import, adapters and disposal vitests; self-contained lib-mount.test.mjs; existing HTML and split suites.

## Status

Implemented and verified by both builds, Node import/adapters/disposal tests, the self-contained mount browser test and the unchanged HTML/split suites.

Popover placement uses its anchor's viewport coordinates even when the host is
partway down a page. Fixed viewer chrome remains bounded by the viewer, while
portals sit beside that bounded surface within the same shadow tree. Pointer
checks use the event's composed path, so a press inside a shadow popover stays
inside it.
