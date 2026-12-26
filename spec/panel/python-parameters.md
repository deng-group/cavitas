# Panel: every control has a Python parameter

## Demand

- **Every parameter in the settings panel has a Python parameter, organised so it scales.** *(user, 2026-11-03: "ideally all the params in the setting panel needs a python param. plan how we can do this in a organized way that can scale"; plan acknowledged "do it")*
- **The page has an automation handle an agent can use freely, exported pages included.** *(user, 2026-11-03: "give the page automatiobh handle then. it should be built for agent so if u cannot use it freely, thats a problem.")*
- **`cavities=False` from Python means no cavity search in that view, whatever the device remembers.** *(user, 2026-11-03: "ok")*

## Behaviour

- Every control is one of four kinds, declared once in `web/src/state/python-parameters.ts`: a **setting** (its keyword is the setting's, snake case unless the registry names it), a **scene** keyword (state that is not a setting: `cavity_overrides`, `cavity_tolerance`, `poses`), a **camera** keyword (`camera_angles`, `camera_offset`, `camera_zoom`, `camera_view`, `camera_fit`), or a **panel** control (navigation, help, copy, save, search, selection), which needs no keyword.
- A control outside a settings row carries `data-python="<name>"`; the browser check fails on any control that has neither.
- The build writes, from the same list: `cavitas/studio/assets/python-parameters.json`, `cavitas/studio/view_options.py` (the typed keywords, each with its help, panel place and default) and `docs/python-keywords.md`. `View(**options)` is typed with them and with the hand-written builder keywords in `cavitas/studio/view_extras.py`.
- A keyword named in the call outranks what the browser remembers; one left out opens at what is remembered, or the default.
- A setting has one keyword. The build refuses a panel control whose keyword is already a setting's.
- A setting a layer declares is a keyword too, its namespace and its name joined in snake case: `namespace: "org.example.paths"` with `pathRadius` is `org_example_paths_path_radius`. `View(layers=..., org_example_paths_path_radius=0.4)` sets it in every layer that shares the namespace, `view.agent.set` and `cavitas set` set it on an open page, and `keywords()` lists it with its feature's name. *(user, 2026-12-26)*
- "Copy this view as Python" writes only keywords `View` takes, from the same names, including `cavity_overrides`, `poses`, `cavity_tolerance` and `feature_settings`.
- `cavity_overrides={"A": {"color": ..., "opacity": ..., "hidden": ...}, "B2": {...}}` styles a family or a cavity; a cavity's entry wins. `poses={"A1": {"angles": (..), "shift": (..)}}` places a guest of one structure. `cavity_tolerance` picks one of the tolerances the search measured. Each refuses a label, field or value the scene does not have, naming what it has.
- `camera_view` opens looking down x, y, z or isometric unless `camera_angles` is given; `camera_fit="central"` frames only the central cell.
- `cavities=False` sets `find_cavities_on_open=False` unless the call names it.
- `panel_place="properties"` opens the panel on that page (`cavitas/studio/panel_place.py`), written into the scene as `panelPlace`; the store opens on it over the remembered place, as `title` outranks a remembered caption (`openingPlace` in `web/src/state/store.ts`). It takes `home` and every place in `PANEL_PLACES` except `cloud`, which only a window that links servers has. It opens the panel itself, and refuses `panel_open=False` beside it, any other spelling (naming the accepted ones), and `properties` on a view with no per-frame properties and no charted layer. The handle's `setPanel(open, place)` puts the panel on a place, refusing one outside `PANEL_PLACES` by name. *(owner, 2026-12-10: the quickstart's NEB band "you will need to open its property panel otherwise users don't know where that is")*
- An exported page (`view.export`) puts the scene's automation handle on `window.cavitas` (a split's on `window.cavitas.panes`); the library's `Handle.automation()` returns it. The handle reads and moves the camera (`camera()`, `setCamera()`) as the Scene app's fields do.

## Never

Two keywords for one setting; a control Python cannot reach; a snippet keyword `View` refuses.

## Where it lives

`web/src/state/python-parameters.ts`, `web/src/state/python-surface.ts`, `web/vite.config.ts`, `cavitas/studio/scene_keywords.py`, `cavitas/studio/view_extras.py`, `cavitas/studio/style_arguments.py`, `cavitas/studio/layer_settings.py`, `web/src/lib/keywords.ts`, `web/src/library/`, `web/src/static/player.ts`.

## Checks

`web/scripts/python-parameters.test.mjs` (every control on every app and page), `web/scripts/python-parameters.test.ts`, `tests/test_panel_place.py` and `web/scripts/panel-place.test.ts` (the opening place and its refusals), `tests/test_layer_settings.py` (a layer's settings as keywords), `tests/test_python_parameters.py` (typed options cover every builder keyword; scene keywords refuse by name; the panel's copied call runs back into the same settings in a browser).

## Status

Implemented 2026-11-03.

## The agent route (2026-11-04)

An agent sets the same keywords, by the same names, through `view.set {options}` (`../agent/channel.md`). It
also takes `title`, which is `View`'s own parameter rather than a registry keyword. A setting's browser key is
not a second keyword: it is refused, naming the keyword.
