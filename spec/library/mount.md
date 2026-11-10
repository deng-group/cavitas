# Library: mount

## Demand

Expose the existing viewer through an independent mount and lifecycle handle beside the HTML build.

## Behaviour

For layer operations, `WorkspaceHandle.command(pane, "view.layers", params)`
may return a Promise of the result record. Existing synchronous methods retain
their synchronous behavior. Code routing arbitrary method names awaits the
result. *(user, 2026-11-09, choice "1"; extends the accepted layer contract)*

Mount a SceneDocument in any HTMLElement with an independent Runtime. The HTML build remains the Python viewer and preserves its behaviour. Importing either library entry never reads window, document, HTMLElement or customElements. Only main.tsx consumes page globals and publishes window.cavitas.

mount(el, scene, options?) returns a Handle: ready resolves after drawing; snapshot returns an immutable camera/frame/settings record; set applies that record; seek awaits an exact frame and accepts cancellation; on subscribes to frame, selection, ready or error; dispose is idempotent and cancels work, removes listeners, terminates workers and frees GPU resources. Source, theme, workerFactory and partial Settings are optional. Each mount owns focus-scoped keys and host-scoped theme. One GPU context pool per document serves all mounts. A disposed viewer cannot change another mount. Split panes always carry their own Runtime, including streamed playback.

*(user, 2026-10-23)*

### The Workspace and the studio name (2026-11-03)

*(user, 2026-11-03: "the web interface should, like the cavity component, be a importable component")* The
package is `@cavitas/studio` (`components.md`). Beside `mount`, it exports `mountWorkspace(el, host, options?)`:
tabs, groups in columns and rows, the split card's distribution and links (`../desktop/workspace.md`). The
`host` opens a path into a scene and a `Source`, and closes it, so the same Workspace runs over the kernel, a
static folder or the app's protocol. Its handle has `open`, `close`, `split`, `set`, `state`, `capture`, `on`
and `dispose`, and each pane under it is an ordinary mount with its own `Runtime`. `<cavitas-workspace>` and
`CavitasWorkspace` wrap it as `<cavitas-studio>` and `CavitasStudio` wrap `mount`.

## Never

Replace the single-file HTML build, leak per-viewer state between mounts, or infer a lone runtime from a split pane.

## Where it lives

web/src/library/, web/src/index.ts, web/src/react/index.ts, web/vite.lib.config.ts.

## Checks

Built Node import, adapters and disposal vitests; self-contained lib-mount.test.mjs; existing HTML and split suites.

## Status

Layer payload acceptance (user, 2026-11-09: "yes"): [the accepted schema](../engine/layers.md#payload-schema-review--accepted-2026-11-09)
has standalone Zod and generated JSON Schemas. `Handle.layers.set(id,
description)`, `.update(id, patch)` and `.remove(id)` are implemented
(2026-11-09) and resolve once the description is bound and drawn. Snapshots,
saved sessions, frame cards, captures and offline exports retain the mount's
layer descriptions and resolve every owned resource. Each mutation validates
the complete resulting state before replacing it, and disposal releases only
the disposing mount's layers. A mount draws on the library's own canvas, which
is WebGL whatever `__CAVITAS_RENDERER__` asks; WebGPU belongs to a lone viewer
on an HTML page. Checked by `web/scripts/layers-surfaces.check.mjs`.

Implemented and verified by both builds, Node import/adapters/disposal tests, the self-contained mount browser test and the unchanged HTML/split suites.

The Workspace (2026-11-04): `mountWorkspace`, `defineCavitasWorkspace` / `<cavitas-workspace>` and `CavitasWorkspace` are exported from `@cavitas/studio` and `@cavitas/react`, verified by `web/scripts/workspace.test.ts` and `workspace.test.mjs`. Its handle is the contract in `web/src/workspace/types.ts`: `open`, `drop`, `close`, `focus`, `split`, `duplicate`, `reopenClosed`, `set`, `state`, `pane`, `command`, `on`, `dispose`. There is no `capture` on the Workspace handle itself; a tab's picture is `pane(id).automation().capture()`. One Workspace per document, mounted once. Playhead link off is partial (`../desktop/workspace.md`).
