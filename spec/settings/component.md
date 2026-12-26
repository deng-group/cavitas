# The settings component

## Demand

*(user, 2026-11-04: "I guess we need a setting component (apart from cavity and viewer).")* Settings now cross
machines through the cloud link and are set by agents as often as by hand (`spec/desktop/cloud-link.md`: "clean and
thorough setting control becomes more important"), so they become a component of their own, beside **cavity**,
**studio** (the viewer) and **agent**.

## What it owns

- **The declaration.** Every setting is declared once: its type, default and validation (the zod schema in
  `web/src/settings/schema.ts`), its panel presentation (`settings/registry.ts`), its Python name, and where it belongs.
  Everything else (the `Settings` type, the defaults, `settings.schema.json`, `STYLE_ARGUMENTS`, the panel's rows,
  the agent's `keywords`) is derived from it, as now.
- **Where a setting belongs.** The scope each key already declares (`settings/scope.ts`: *figure*, *opening*, *live*)
  says what a device remembers and what is pushed to other open viewers. The link adds one more question, answered
  in the same declaration, not in a second registry *(proposed)*: does it travel with the scene and the Workspace,
  or stay with the machine (appearance, window, drawing backend, density and other speed settings). A key without
  both answers does not build.
- **Validation at every door.** A value arriving from the panel, Python, an agent, a remembered record or the link
  is checked against the declaration field by field; a value refused is refused by its name with the reason, and
  nothing is applied in part.
- **Who changed what.** Each change carries its author (the side, and the person or the agent by name) and a clock
  that orders it against every other machine's (`cloud-link.md`, "Many to many"). The component keeps, for every
  setting, its value, who set it and when, and answers an agent asking why a setting is what it is. *(proposed)*
- **Merging.** Two changes to one setting resolve by the newest (the clock, then the peer id): the same rule
  wherever the two met, so every machine reaches the same value. A key one side does not know is kept and passed on,
  named as not applied there.
- **Remembering.** What is kept on a device (the rules in `settings/remember.ts`; the wiring to the scene stays in
  `state/persistence.ts`) is the component's, under the same rules.

- **Settings from outside.** A feature or a layer declares its own under a namespace (`web/src/feature/settings.ts`).
  They stand beside the component's, per viewer, only while what declared them does, are checked the same way at every
  door, and are saved with their layer rather than on the device. The component's own schema does not change.

## What uses it

- **studio** draws with the values and gives each a control in the panel; it never declares or validates one itself.
- **agent** reads and sets settings only through the component (`view.set {options}`, `view.state`, `keywords`).
- **The Mac app and the cloud service** sync settings through it.
- **Python** (`cavitas.settings` *(proposed)*) and **Rust** (`cavitas-settings` *(proposed)*) read the same built
  declaration (`settings.schema.json`), so neither keeps its own list.

## Boundaries

- It imports nothing from studio, cavity or agent. They import it. A test holds the boundary, as for the others.
- It knows no element of a picture and draws nothing.
- A setting is still added in two steps: declare it in the component, give it a control in the panel.

## Status

- *(from code, 2026-11-04)* Built: `web/src/settings/` holds the declaration, the place (`scene`, `workspace`,
  `machine`; `live.scene(...)` and the like, so a key without one does not compile), `check` (validation at every
  door), `SettingsLedger` (who set what, newest wins, unknown keys kept and passed on) and the remembering rules.
  `cavitas.settings` and `rust/cavitas-settings` read `settings.schema.json`.
- *(from code)* The places chosen: `machine` for the panel and window (`panelOpen`, `panelWidth`, `showPanelToggle`,
  `showChrome`), the input settings (`scroll`, `plainScroll`, `ctrlScroll`, `altScroll`, `rotateAbout`, `twist`),
  `rememberSettings`, and the searches that spend this machine's time (`findCavitiesOnOpen`, `cavityAccuracy`);
  `workspace` for `syncSettings`; `scene` for the rest. Not yet confirmed by the user.
- *(from code)* A remembered record is still restored field by field (a half-rotted record restores the half that
  fits, `settings/remember.ts`), not refused whole as a change is.
- Not yet: studio, the agent's `view.set` and the link do not route through `check` and the ledger yet; the zod
  refinement on `cut.hkl` (not all zero) does not reach the JSON, so Python and Rust do not check it.

## Where it lives

`web/src/settings/` (`schema.ts`, `schema-*.ts`, `scope.ts`, `registry.ts`, `validate.ts`, `provenance.ts`,
`clock.ts`, `remember.ts`, `json.ts`, `index.ts`); `cavitas/settings.py`; `rust/cavitas-settings/`.

## Checks

`web/scripts/schema.test.ts`, `settings-component.test.ts`, `settings-boundary.test.ts`, `settings-clock.test.ts`;
`tests/test_settings_component.py`, `tests/test_component_boundaries.py`, `tests/test_viewer_settings_sync.py`;
`cargo test -p cavitas-settings`.
