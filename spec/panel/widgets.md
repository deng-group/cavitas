# Panel: widgets on the scene

## Demand

- Settings the user or an agent chooses stand on the scene as buttons of their own, in the manner of Apple's widgets; every setting can be one; their layout and orientation follow the scene's size. *(user, 2026-11-20: "studying the design philosophy of mac widgets so that users can ask agents to choose which to display, ie, to have certain buttons directly visible. this involves for all setting to adopt a widget like style ... the dimention of the viewpoint might change, that means how the buttons layout, how the buttons might need to change orientation, needs careful design")*
- An editor adds and removes widgets and keeps them as sets, which can be renamed, copied, deleted, exported and imported. While editing, neither the panel nor the list is open; a gallery that can be dragged about holds a search of every setting, and a setting is dragged from it onto the scene's grid. The whole scene is gridded so the buttons stand in their places. *(user, 2026-11-20: "make sure there is this app of allowing user to add or remove widgets and save widget sets (include set rename, copy, delete, export, etc). and during editing, no left or right panel is opened. a draggable panel is showing with a search bar to help user find the setting, and then drag to the grid (yes the whole app is gridded to make sure buttons are properly placed). make it good design")*

## Behaviour

- **A widget is one setting as a capsule**: the corner row's glass and 36 px height, holding the setting's widget name and its value (a colour as a swatch), and no glyph. Every setting has a widget name of at most 14 characters, unique among them (`settings/widget-names.ts`), so a row of widgets names every control apart.
- **A setting a feature or a layer declares can be a widget too**, named by its label cut to 14 characters. One whose feature is not running is kept in its set and not drawn.
- **What a press does is read off the setting's type** (`widgetForm`): a switch changes on the press and is filled with the ink while on, as a Control Center control takes its tint; a choice, a number or a colour opens the panel's own row on an opaque card beside the capsule; anything larger (a pair, a range, the repeat, the box, the cut) opens the panel and searches for the setting, and its capsule ends in a chevron. A right-click on a widget, or its "+N", opens the editor.
- **The grid.** Its cell is the corner row's button and its gap (41 px, 44 px under a finger); it starts at the corner row's inset on every side, so a widget lines up with every button already over the scene. Columns are quarter cells, so a capsule spans as many as its name and value need, fills them, and two widgets side by side stand one gap apart. A cell under any of the scene's own controls (the corner rows, the playhead, the axes, the caption) is blocked.
- **Where a widget stands.** One placed by hand keeps its count of cells from the scene corner it was dropped nearest, so a widget dropped at the foot stays at the foot when the scene grows, shrinks or turns. Widgets with no cell yet (ones Python or an agent named) are laid out in the set's order as lines: on a scene 420 px tall or more, rows aligned to the trailing edge filled from the foot upward, so each row reads left to right and earlier rows stand above later ones; on a shorter one, lanes down the trailing edge from the top. A line breaks only where the next widget does not fit. A widget whose cell is taken goes to the nearest free one. What does not fit folds, the last first, into a "+N" capsule; the scene draws none under 200 px on its shorter side.
- **Editing** (`WidgetEditor`), opened by W, Settings › Widgets, a right-click on a widget or its "+N": the panel and the list shut, and open again afterwards if they were open. The scene steps back under a veil and its free cells are drawn. Each widget can be dragged to another cell: it follows the pointer, the cells it would take are outlined (solid where it may land, dashed on the scene's own controls), and the widgets in the way slide aside to the nearest free cells as it passes. It is taken off by its badge, by dragging it back onto the gallery, or by Delete, and moved a cell with the arrow keys (a quarter cell with Shift), pushing others aside the same way. Done (or W) keeps the edit; Cancel or Escape puts the widgets and sets back as they were when editing began.
- **The gallery** (`WidgetGallery`) is an opaque card moved by its head: beside the grid on a wide scene, across the top half of a narrow one. It holds the set in use and its menu, a search of every setting (the panel's own search), and the settings found, grouped by where they live in the panel, each as its capsule with its current value (a switch is not filled there: the gallery shows what to take, not its state), names that match coming before help text that does, and the panel's longer name beside it only while searching. A capsule is dragged onto a free cell, or added with its button to the first free cell along the foot; one already on the scene says On, one folded says Folded.
- **Sets** (`settings/widget-sets.ts`): up to 24 named sets of up to 12 widgets, one in use. The set's menu chooses another and offers New, Rename (the name becomes a field in place), Duplicate, Export (a `cavitas widget-set` version 1 JSON file), Import (refused by name when the file is not one) and Delete, which asks once more in the same place, naming the set; the last set is emptied rather than deleted.
- **In the panel.** Every setting's row carries a pin, shown while the row is hovered or holds focus and always while the setting is on the scene, that adds it to or takes it off the set in use. Settings › Widgets holds the set's menu, Edit widgets, and every widget of the set as the panel's own row, so a widget folded off a small scene is one press away.
- **Where it is kept.** `widgets` is a `machine` setting kept with its window, like the panel: remembered on the device and never sent to another viewer. A set a call names joins the sets the device keeps and is put in use. Python: `View(widgets=["cavity_mode", "fog"])` is one set named "This view"; `widgets={"Cavities": [...], "Light": [...]}` names several, the first in use; names are Python keywords, snake-case keys or keys, and a name that is no setting is refused with the nearest ones. The panel, its button, the chrome and `widgets` itself cannot be widgets.
- **Agents** set `widgets` like any setting (`cavitas set`, `view.agent.set`), and `view.state` reports the set in use and which widgets are drawn and which folded. Every capsule is named by its setting's accessible name and carries `data-setting`; Delete carries `data-agent-confirm`.
- A split page's panes carry no widgets.

## Never

- Glyph-only widgets: a row of unlabelled glyphs is the dashboard this interface is not (`spec/design/PRODUCT.md`).
- A second size of widget that the dock switches between on a resize: the scene re-forms under the hand, and Apple warns against expanding a widget's content to fill a larger area.
- Bottom sheets or inline sliders on the scene: a number is typed as well as dragged, so it opens the panel's own row.

## Status

- A widget whose setting does not apply at the moment (a border width while the border is none) is drawn as usual, not faint: settings declare no "applies" yet.
- Touch: dragging works with a pointer and a finger; a long press does not open the editor yet (a right-click does).

## References

- Apple, Human Interface Guidelines, Widgets: https://developer.apple.com/design/human-interface-guidelines/widgets (glanceable, one purpose, buttons and toggles only, configuration by Edit, "avoid expanding a smaller widget's content to simply fill a larger area", 16 pt margins).
- Apple, WidgetKit: https://developer.apple.com/documentation/widgetkit (widgets, controls and their configuration and arrangement by the person).
- Apple, Human Interface Guidelines, Controls, Toolbars, Layout, Popovers: https://developer.apple.com/design/human-interface-guidelines/controls, .../toolbars, .../layout, .../popovers (a control is one action or toggle with its state; layout by size class, not device; popovers not in compact views).
- Vercel Labs, UI SDK, "Make it agent-ready": https://github.com/vercel-labs/ui (every control named, a person confirms destructive steps).

## Where it lives

`web/src/settings/widget-sets.ts`, `widget-names.ts`; `web/src/panels/widgets/` (`WidgetDock.tsx`, `WidgetEditor.tsx`, `WidgetGallery.tsx`, `WidgetSetMenu.tsx`, `WidgetCapsule.tsx`, `widget-grid.ts`, `widget-form.ts`, `widget-settings.ts`, `useSceneGrid.ts`, `editing.ts`); `web/src/panels/tabs/WidgetsTab.tsx`; `web/src/widgets.css`; the pin in `panels/settings/SettingRow.tsx`; `cavitas/studio/widgets.py`.

## Checks

`web/scripts/widgets.test.ts`; `tests/test_figure.py` (`widgets=`).
