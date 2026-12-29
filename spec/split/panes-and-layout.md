# Split: panes and layout

## Demand

- Several runs are shown side by side on one page, stepped and turned together.
  The user reads NEB, CI-NEB and VASP bands image by image. *(user, 2026-09-24)*
- **A pane looks like a plain viewer.** Its top-right corner holds only its
  panel toggle, on the same line as the page's row. Its caption uses the normal
  title style and stands on the pane's foot, always, across the whole row (clear of the page's rail), over the triad
  where they meet. A caption longer than that row ends in "…" (user, 2026-11-09: "the title is too big and it dont
  convert to ... consequently being weird. pls redesign", then "the text can overlap with the 3 axis (on top of 3
  axis)"; replaces the same day's rule that a long caption stood above the triad, whole). No grips, tabs or capsules. A lone viewer
  stays pixel-identical to how it was before splits existed. *(user, 2026-09-24)*
  Since 2026-10-02 the corner also holds the effects badge whenever
  something is imposed, periodic context (on by default) included
  (`../panel/effects-badge.md`).
- **One settings button** at the end of the page's left row, styled like the
  frame-rate popover. It holds which panes are shown and which camera channels
  are linked. No drag to rearrange. *(user, 2026-09-24)*
- The page may choose rows × columns ("Arrangement"). Only grids with no spare
  row or column are offered. *(user, 2026-09-24)*
- **The rail takes no space.** It stands over the leftmost pane, which is as
  wide as the others and frames its structure in the middle of the whole pane,
  so panes of an even split show their structures at one size. Only the pane's
  corner chrome (the triad, the caption, the panel) keeps clear of it. *(user,
  2026-11-09: "the left vertical drag should take no space (thus 3 object should
  default share same width, same size)"; replaces the 2026-09-24 rule that the
  leftmost pane was wider by the rail.)* When the leftmost pane is too narrow,
  its prev/next arrows are hidden. *(user, 2026-09-24)*
- **A narrow pane's panel.** Where a floating card would not fit the free band (`covers`, `spec/panel/card-or-cover.md`),
  the panel is a drawer along the pane's foot, dragged up and down, with the scene above it; in a pane under 400 px
  tall it fills the whole band, right of the rail and up to the pane's top, and the page hides its row
  except for the list button. Otherwise it is the usual floating card.
  *(user, 2026-09-24; the rule since 2026-11-26, the drawer since 2026-12-29)*
- **No button moves when a panel opens or closes.** The sheet's close button
  stands exactly where the toggle stood. *(user, 2026-09-24)*
- **What appears goes to the end of the corner's row.** The interpolated
  badge, or any indicator or button that comes and goes, is listed after the
  corner's own buttons, never over one, and moves in and out with a
  transition. *(user, 2026-09-30: the badge stood over Home in an open panel's
  header)*
- **A notice shows once, in the centre of the page.** "Copied", a cavity
  count or a failure is said by the page at the bottom centre of the whole
  split, never once in every pane. *(user, 2026-10-02: the notice appeared in
  every pane)*
- **A split opens on its scenes alone.** Every pane's right panel and the
  page's left list start closed: "when multiple scenes are opened with sync,
  default dont open left nor right panel for all scene" *(user, 2026-10-05)*.
  A pane named `panel_open=True` in Python still opens with it; what a lone
  viewer last left its panel at does not reach a pane.
- **All panes of a split run in one app instance, not one iframe each**, for
  the least memory and the most speed. *(user, 2026-09-30)*
- The calling interface stays minimal: `cavitas.Split(*views, show=, align=,
  distribute=, grid=, link=, direction=, sizes=, height=, width=)`; `distribute=` is `"leading"` (default) or
  `"normalize"` (`playhead.md`), and `link=` also takes `"playhead"` *(user, 2026-11-03/04)*. *(user, 2026-09-24;
  simplest interface first, 2026-09-28)*

- **The app's Workspace is separate.** Tabs and dragging into columns belong to the Mac app's Workspace
  (`../desktop/workspace.md`) *(user, 2026-11-03)*; a `Split` page keeps "no drag to rearrange".

## Behaviour

- A child of `Split` is a `View`, another `Split` (a pane beside a column of
  two), or anything `View` accepts. A plain list is still the frames of one
  scene, which is why a split is its own call rather than `show([a, b])`.
- `show` picks the panes drawn at open, by index or title. `link` is `True`
  (rotation, pan, zoom), a subset such as `("rotation",)`, or `False`.
- Which scenes are on the page is Python's. The page may only show and hide
  them and choose the grid.
- A pane is an element of the page's own document, `.shell-pane[data-pane=i]`,
  holding the viewer's React tree for one scene. A pane put away keeps its
  element, hidden, and is never unmounted; until it is first shown the element
  is empty and its scene is not made (`opening.md`).
- A pane put away shows nothing and takes no press, whatever its own panel
  says. Its element is the whole page, and a window opened from a notebook
  loads every pane, so a put-away pane's open panel stood as a card on the
  rightmost pane that its close button could not reach. Hidden with
  `content-visibility`, not `visibility` alone, which a child set visible
  escapes. *(user, 2026-10-02: "the third split's right tab cannot be closed")*
- The page's row along the top and each pane's corner buttons stand on one
  line in a VS Code notebook as well as in a browser.
- A corner's own buttons hold the slots nearest the corner: the panel toggle
  while the panel is shut; close and the link button in the panel's header
  (Home leads the header's other end, before the level's name).
  Everything that comes and goes (`ui/Appearing.tsx`: the effects badge, a cavity
  page's eye) stands past them, one gap apart, in the order it arrived, so
  something new never pushes aside what is already there. Its slot grows from
  zero width as it fades in and shrinks as it fades out, so whatever stands past
  it slides one slot in instead of jumping.

## Never

- **Never place such a control at a fixed offset from the corner.** The badge
  was put two slots along, and when the header gained its link button that was
  Home's slot.
- **Never move a pane's element in the DOM.** A reparented subtree remounts
  and loses its camera, poses and panel. The panes stand in one flat layer
  placed by `layoutRects`.
- Never read the row's end back off the page. It is computed as a sum of known
  widths, because the row and each pane's corner are laid out by different
  trees, each on its own measure.
- Never use rem for the corner offsets. In a VS Code notebook a rem-based
  corner put every pane's toggle about 17 px below the row.
- Never hide a covered row with `visibility: hidden`. It left a 282 px box that
  ate the header's clicks; `display: none` is used.
- No remembered layouts (not built, not asked for).

## Where it lives

- `cavitas/studio/split.py` writes one page carrying the bundle once, the panes
  in a JSON data block (`<script type="application/json" id="cavitas-panes">`),
  and each pane's scene (and each selection document) in a data block of its
  own, which the panes block names as `{"$block": "cavitas-pane-N"}`. One script
  holding every scene passed the longest string the page's engine can hold at a
  million sites (two panes, 693 MB). `web/src/served.ts` reads the blocks, fills
  each named scene in, removes every block, and sets `window.__CAVITAS_PANES__`
  before any other module runs. `View` and `Split` are both a
  `Page` (`cavitas/studio/page.py`): showing, serving, the notebook frame and its
  echo are written there once.
- `web/src/shell/` draws the page, and every pane in it (`PaneRoot` in
  `shell/Shell.tsx`). Each scene has a `Runtime` (`web/src/state/runtime.ts`)
  holding its own stores (`paneStore`) and per-scene state (`paneSlot`); React
  reads it from `RuntimeContext`, and code outside React takes it as its last
  argument. `onlyRuntime()` throws once a document holds more than one scene,
  so a caller that forgot to pass one fails by name instead of drawing the
  wrong pane. Chrome that a lone viewer puts on `<html>` goes on the pane's
  element (`rootElement`), and its popovers render inside it (`portalHost`).
  The width a pane decides its surfaces by is its element's (`viewWidth`),
  not the window's.
- **Anything the panes share (playhead, camera link, layout) belongs to the
  shell.** A pane only reports and follows. Messages are typed in
  `web/src/shell/protocol.ts` and delivered by direct call
  (`connectPane` / `tellShell` in `shell/conversation.ts`), in a notebook as on
  a served page. Python traffic from a pane carries `pane`, and `Split` routes
  it to that pane's own `View`.
- Chrome: `layoutChrome` (`shell/chrome.ts`) sums the row's widths into where
  it ends and how many pieces it puts away, and tells each pane how far it
  reaches. The pane works out its own drops below it (`measureRoom` in
  `shell/pane.ts`). Narrow band: `NARROW_BAND` in `shell/pane.ts`.

## Checks

- `web/scripts/split.test.mjs` drives a three-pane page end to end. Split
  tests address a pane through `web/scripts/panes.mjs`: its element, and
  `window.cavitas.panes[i]`, the pane's handle.
  With the panel open it checks that Home stands one gap before the title,
  and the badge one gap past the link button and close, covering none of them.
- `web/scripts/chrome.test.ts` covers the row and corner arithmetic.
- A chrome change is verified by measuring button centres closed, open and
  closed again in every pane.
- Worked example: a notebook showing ASE NEB beside CI-NEB (Start,
  NEB, CI-NEB, VASP in a 2×2 grid, VASP aligned by manifest).
