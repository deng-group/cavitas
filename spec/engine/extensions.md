# Engine: extensions installed from a zip

## Demand

- One zip installs a feature in the desktop app and notebooks. An embedder
  can import the same JavaScript module and call `activate(api)`.
  *(user, 2026-11-08, engine specification request)*
- Installation, compatibility, trust and removal have one shared contract.
  *(user, 2026-11-08, engine specification request)*

Sources: [Blender extensions](https://docs.blender.org/manual/en/dev/advanced/extensions/getting_started.html)
for a manifest and bundled wheels; [MCPB](https://github.com/modelcontextprotocol/mcpb)
for a local bundle; [VS Code manifest and engines](https://code.visualstudio.com/api/references/extension-manifest)
and [activation](https://code.visualstudio.com/api/get-started/extension-anatomy)
for compatibility and `activate`. The exact zip layout and host API below are
project contracts. This is not a Blender, MCPB or VS Code bundle format.

## Behaviour

### Bundle and manifest

```text
diffusion-paths-0.1.0.zip
  cavitas-extension.json
  web/index.js
  python/wheels/*.whl
  settings.schema.json
  README.md
  LICENSE
```

The web entry is an ES module exporting `activate(api)`. Python wheels and the
settings schema are optional. Wheels include the feature and its dependencies
when it has a Python worker.

```json
{
  "manifestVersion": 1,
  "id": "org.example.diffusion-paths",
  "name": "Diffusion Paths",
  "version": "0.1.0",
  "engineApi": ">=0.1 <0.2",
  "platforms": ["darwin-arm64", "linux-x86_64"],
  "entry": "web/index.js",
  "python": { "worker": "diffusion_paths.worker" },
  "contributes": {
    "commands": [],
    "panels": [],
    "layers": [],
    "settings": "settings.schema.json"
  }
}
```

`manifestVersion` versions the manifest format. `id`, `name` and `version`
identify the installed feature. `engineApi` is the supported semver range of
the [layer contract](layers.md), independent of cavitas's package version.
`platforms` declares supported targets. `entry` names the web module;
`python.worker` names the optional Python entry point.
`contributes` declares commands, panels, layers and settings.

Paths are relative to the bundle. Extraction stays within its destination.
A malformed bundle or unsupported platform is refused before activation.
An incompatible `engineApi` is refused with both the required range and the
running version, for example: `Extension requires engineApi >=0.1 <0.2;
running engineApi is 0.2.0`. Nothing activates partially after that refusal.

### Install and activate

Three routes install the same bundle:

- Drop the zip on the app window.
- Run `cavitas install x.zip`.
- Call `cavitas.extensions.install("x.zip")`.

All routes use `<user data dir>/cavitas/extensions/<id>/<version>/`.
The user data dir is the operating system's per-user application-data base.
The app and notebook discover the same installed copy.

When wheels are present, uv builds one environment for that extension alone.
It contains those wheels and the host's own cavitas version. Environments are
not shared between unrelated extensions. No Python environment is required
merely to draw a JavaScript-only layer.

The desktop app serves the module through its `cavitas:` resource protocol.
Its CSP remains `script-src 'self'`. The loader must prove the module is
accepted under that policy; broadening the policy is not an implementation.
An embedder skips zip installation, imports the module from npm and calls
`activate(api)` using the same public API.

Commands and panels use the public layer, settings and worker APIs. Their
controls use `aria-label`, never native `title` tooltips. Dragged things follow
the cursor. Installed but idle code adds no frame cost to the million-atom path.

### Trust and lifecycle

Before installing, show the manifest's name, author when declared,
contributions and whether Python runs. Say the bundle is unsigned trusted code
that can do anything the user can. Do not claim a Python sandbox.

Disable stops the extension's active contributions. Update installs a compatible
new version. Remove deletes the chosen installed version folder and its
environment, and releases its layers and GPU resources. Disabled or removed contributions must not keep callbacks,
worker work or pane resources alive. The exact version-selection and in-flight
work rules need acceptance below.

The first external proof is Diffusion Paths: a zip built outside this repository
using only public APIs. It unwraps selected trajectories using
[Kulke & Vermaas 2022](https://doi.org/10.1021/acs.jctc.2c00327), draws a
time-coloured tube with a window up to the playhead, colours atoms by MSD and
plots MSD. It works beside Cavity in one pane. Private access is an API gap,
not a permitted extension shortcut.

## Never

- Loosen CSP to make an extension load, or call trusted code sandboxed.
- Install wheels into the host or another extension's environment.
- Give an extension private renderer or Cavity access.
- Add a catalog, extension store, Windows packaging or extension-supplied
  compiled native code. Prebuilt dependency wheels are allowed.

## Status

Accepted contract; the extension loader and installation lifecycle are not implemented in this step.
Existing editor integrations are not implementations of this bundle contract.

The current desktop CSP does contain `script-src 'self'`. The current
`cavitas:` handler serves resources belonging to an open session, not installed
extension modules. It accepts a session identity followed by a resource and
returns JSON or binary MIME types. Module routing, JavaScript MIME handling
and origin/CSP compatibility still need implementation and a browser check.

The source manifest example has no author field although the trust notice asks
to show an author. Before acceptance, choose that field and whether it is
required. Also choose contribution payload schemas, activation teardown,
active-version selection, update rollback, cross-host refresh, and what
disable/remove do with in-flight work. No automatic cancellation, replacement
of an active version, or automatic update policy is established here.

## Where it lives

- Current public handle and exports: `web/src/library/types.ts` and
  `web/src/index.ts`.
- Current desktop routing: `rust/cavitas-desktop/src/protocol.rs` and
  `rust/cavitas-desktop/src/window.rs`.
- Current CSP: `rust/cavitas-desktop/tauri.conf.json`.
- Current settings: `web/src/settings/` and `cavitas/settings.py`.
- Worker host migration: [workers](workers.md), starting from
  `rust/cavitas-desktop/src/cavity_search.rs`.
- Target: a shared installer/discovery layer, desktop protocol loader and
  activation registry. These modules are proposed, not existing code paths.

## Checks

- Required: a fixture with a worker installs by all three routes and is found
  by the app and notebook at the same identity/version.
- Required: incompatible API ranges name both versions. Malformed manifests,
  unsupported platforms and paths escaping the destination are refused.
- Required: real module loading under unchanged CSP, including imports and
  disposal; an embedder calls the same module without installing a zip.
- Required: install/activate/disable/update/remove cycles leave no orphaned
  worker, environment or GPU allocation. Validate the accepted update policy.
- Required: the external Diffusion Paths proof needs no private import and
  changes no engine code specially for itself.
- Existing baselines: `web/scripts/desktop-protocol.test.mjs`,
  `web/scripts/packages.test.mjs` and `web/scripts/library-dispose.test.ts`.
  They do not yet test extension installation.
