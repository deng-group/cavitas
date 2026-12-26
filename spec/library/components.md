# Components: cavity, studio, agent

## Demand

- **A component is imported by its short name.** *(user, 2026-11-03: "the current component thing is not good,
  like import cavity is like import from cavitas.component.cavity, it should be cavitas.cavity (made simple)")*
- **The web interface is a component, as the cavity engine is, and the app imports it.** *(user, 2026-11-03:
  "the mac app should be an import of the web interface. and the web interface should, like the cavity
  component, be a importable component")*
- **The agent is a third big component.** *(user, 2026-11-03: "maybe this agent component should be like a third
  big component. u can evaluate how many big components do we need")* Three components on one shared core was
  the evaluation, and the user chose it.
- **The viewer component is called studio.** *(user, 2026-11-03: "change name to window, or a more professional
  name?", then choosing `studio` over `display`, `scope` and `viewer`; `window` was ruled out because it is the
  browser's global, the page's `window.cavitas` handle and the app's own windows)*
- **The components are refactored before the app is built.** *(user, 2026-11-03: "u might need refactor out the
  web component and cavity these important components first")*

## Behaviour

| Component | Python | JS / Rust | Owns |
|---|---|---|---|
| cavity | `from cavitas import cavity`; `python -m cavitas.cavity` | n/a | The space map, cavities and windows (the engine), and the analysis on top: `Cavity`, `find_cavities`, guest search |
| studio | `from cavitas import studio` | `cavitas`, `<cavitas-studio>`, `<cavitas-workspace>` | One pane (`View`, `Split`) and the Workspace (`../desktop/workspace.md`) |
| agent | `from cavitas import agent`; the `cavitas` verbs | `cavitas/agent`; `rust/cavitas-agent`; the app's `cavitas` | The message set, its carriers, checks, sign-off, the manual |

- **The core is not a component.** Reading files, bonds, topology, radii and the identity of an atom across runs
  (`Selection`, `RunId`, `Refused` in `cavitas/identity.py`) are what every component stands on; nobody imports
  them as a unit.
- **Dependencies run one way, and importing one component loads only it.** *(user, 2026-11-04: "performance and
  speed is top priority (million atom rendering fps for example, memory for example, and launching speed is also
  very important). pls consider how other project does it and we learn from them")* The package root and
  `cavitas.cavity` load each name on first use, as scipy and scikit-image do (SPEC 1), with `.pyi` stubs listing the
  same names for editors: `import cavitas` loads nothing of a component, and
  `import cavitas.cavity.engine` loads the engine alone (its own scipy) and nothing else of cavitas. `show`
  is the root's one eager name, since it is also a module's name.
  In Python, studio imports cavity and agent; agent imports neither (in JS, `cavitas` imports
  `cavitas/agent` only): a studio view registers itself with the agent as a
  target. The app imports only the public entries of `cavitas` and `cavitas/agent`.
- **The agent asks the studio for what it needs through `cavitas/agent/target.py`**: the view class, its settings
  schema, marks, stills, the link hub, the session token and three HTTP replies. The studio supplies them as it is
  imported, so nothing under `cavitas/agent/` imports `cavitas.studio`. The checks read a view's structure through
  the studio and are called by the agent, never the other way round.
- **The old spellings still work and say what replaced them** once per process: `cavitas.components.cavity`,
  `cavitas.viewer` and its submodules, and `<cavitas-viewer>`.

## Never

- A fourth component for figures, export or guests: they are outputs and features of the three.
- A component importing back into one that imports it.
- Moving `web/src/viewer/`: it is the renderer inside studio, not the component's name.

## Status

- Built: the three Python components, `cavitas` with its elements, and the old spellings.
- Not built: a separate `cavitas/agent` import.

## Checks

- `tests/test_component_boundaries.py`: the engine's imports stay inside it; agent never imports studio; the old
  spellings resolve and warn.
- A vitest check that `desktop/src` imports only package entries.
