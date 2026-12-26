# Panel: searchable settings rows

## Demand

Every setting is an independently searchable, editable row across all apps. A registry beside state/schema.ts declares its key, accessible label, help, app, keywords, control kind and optional collapsible group once. Zod retains types and defaults. *(user, 2026-10-23)*

## Behaviour

All apps draw settings through the registry with one row: label, a fixed control column, help and reset to the Zod default. No dot marks a changed setting (user, 2026-11-07: "remove the dot"); a changed setting is said to a screen reader ("Changed from default") and its reset is enabled. Toggle, choice, slider with number, colour and text controls share spacing, focus and disabled states. Search matches across apps and shows each setting independently with its app and an editable control. Structured settings expose their members without changing their stored shape. Actions, readouts and Cut remain available. Existing accessible names and section aria-controls IDs remain stable, including effects links unfolding Structure.

Use the existing styles.css tokens and themes; preserve cavitas's precise, quiet laboratory instrument design. Scope theme and portals to each viewer host when embedded.

- **An icon and its text always sit side by side on one line, centred on each other** — home's app tiles, buttons and links alike; never an icon above its word. *(user, 2026-11-03: "icon and text must always align horizontally")*
- **The settings apps are laid out for reading** *(user, 2026-11-03: "a lot of them suffers from inconsistent design, not functioning features, and too compact layout. pls redesign")*: the panel opens 400 px wide; a row is a 13 px label with its 12 px help under it, a slider or choice takes the full width under the label and a switch stays on the right; a number's unit is inside its field; a section whose own switch is off, or whose settings cannot act now, is dimmed and says why; sections indent at most once.
- **The search is a glyph in the panel's header that grows into a field over the whole line** *(user, 2026-11-06:
  "put the search as an icon on top, to the left of close right panel, and when clicked the search input field expands
  and covers whole width (fade hide other icons meanwhile), which enables search. design quit search mechanism as
  well. I want smooth animation.")*: the magnifier stands just left of the close-panel button, with no field under the
  header. Pressed, the field widens out of the glyph to the header's full width while every other button in the line
  fades (`--dur`, `--ease`; none under reduced motion), and the cursor is in it. It is left by Escape or its ×, which
  clear it, shut it and give focus back to the glyph, or by leaving it empty; left with words in it, it stays open
  with its results. A cavity, box or cut page has no search; the query waits for the way back.

- **A setting a feature or a layer declares is the same row.** A property with a type (`number`, `integer`, `boolean`,
  `string`), a default and a label is a slider with its number, a switch, a choice (`enum`), a colour (`format:
  "color"`) or a text field, with its reset and its pin. It stands on the feature's page, or on Layers for a layer no
  running feature drew, and the search finds it with the others, its feature's name in the app's place.
- **A feature has one tile and one page.** The tile is its icon beside its name, after the built-in ones. The page
  holds its layers (a name and an eye each), its settings, its commands, its charts, and then what it draws itself.
  Layers no running feature drew share one Layers tile, shown only while there are some. Where a page's feature or last
  layer goes while it is open, the panel is home again. *(user, 2026-12-26)*

## Never

Remove existing controls to simplify search, rename selectors driven by the browser scripts, add a new palette, or put the playhead in the settings panel.

## Where it lives

web/src/state/settings-registry.ts; web/src/panels/settings/; web/src/feature/settings.ts (settings declared by features and layers); web/src/panels/tiles.tsx; existing app panels.

## Checks

Existing settings and scene scripts run unchanged. tests/test_viewer_settings_sync.py and settings.schema.json continue to agree.

## Status

Implemented. Registry coverage/search, editable controls and reset are verified; the existing settings-sync, scene and split checks pass with their selectors unchanged.
