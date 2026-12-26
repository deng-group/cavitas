# Desktop: the Workspace (tabs, columns, links)

## Demand

- **Several structures, one per tab, in a strip that looks like a browser's.** *(user, 2026-11-03: "top should
  look like a browser tab like design for multiple structure")*
- **Dragging a tab makes columns, as in VS Code.** *(user, 2026-11-03: "when drag, we can make it multiple
  column, like vs code")*
- **Once there are columns, a control says how a series of frames is spread across them.** *(user, 2026-11-03:
  "at this point, there should be a control of, ie, if its a series of frames, how the frames are distributed
  (normalize or only use the frames at the front)")* The two modes are Leading and Normalize; Leading is the
  default *(user, 2026-11-03, choosing between the offered modes)*.
- **Whether the viewing angle and the rest are linked is the user's choice.** *(user, 2026-11-03: "also need to
  have option of if the view point angle and stuff are linked")*
- **Tabs and dragging belong to the app's Workspace only.** The lone viewer and `cavitas.Split` keep "no drag
  to rearrange" (`../split/panes-and-layout.md`) *(user, 2026-11-03, choosing "App workspace only")*.
- **The Workspace is part of the importable web interface, and the app imports it.** *(user, 2026-11-03: "the
  mac app should be an import of the web interface. and the web interface should, like the cavity component, be
  a importable component")*

## Behaviour

- **The model: a browser's split view.** *(user, 2026-11-04: "bug, when I drag one tab into the tab group every
  tab went it"; then, asked, chose "Browser split view": only the tabs dragged together form the split tab, the
  other tabs stay plain tabs beside it, and choosing a plain tab shows that file across the whole window)* The
  strip holds entries: a **lone tab**, or a **split**, two tabs or more laid out as a tree of rows and columns (the
  `SplitNode` tree of `web/src/shell/layout.ts`), drawn as one tab. One entry shows at a time and fills the window.
  Each tab of a split stands in a group of its own, a leaf of that tree. A tab is one structure or run: a scene
  document and its `Source`, in a pane with its own `Runtime` (`../library/mount.md`). `state()` lists the
  entries as `strip`, and `showing` names the one filling the window.
- **The tab strip** stands in the window's title bar, beside the traffic lights, on the window's own glass
  (`app.md`). A tab names the file, and no tab draws a frame count *(user, 2026-11-04: "remove the small number
  next to the merged tab group sub tab"; then "also I asked remove the number on top of the tab")*. Its close
  button is drawn on hover and on the tab showing.
  - **The scene runs under the strip** *(user, 2026-11-05: "can u allow the molecule to move into the top row so
    that its a whole canvas? ... the top row is a matte glass and the molecule can go under it"; "do it then")*.
    While a tab shows, the strip is matte glass, and the panes of the top row draw on up under it, blurred. A
    pane's box, its framing, its controls, the linked camera and a captured picture are the pane below the strip,
    as before: a structure opens centred there and only goes under the glass when turned or moved there. The
    showing tab is a lighter pane of the glass, not the page's own ground flared into it. Under the glass the
    picture is the one drawn while moving; the whole-scene refinement at rest fills the pane below it.
    The scene draw frosts this band in GL (16px blur and 160% saturation); the strip keeps its CSS matte tint
    but uses no CSS backdrop filter while a scene shows. The frost is submitted with that pane's draw,
    touches only the band, and a refinement of the body preserves it. Its temporary pixel buffers are released
    after the hand rests, without redrawing; ordinary panes allocate none. Captures keep the unextended pane.
    A shared refinement fills the body with that pane's own background, never another pane's clear colour.
    The band stays as drawn while moving. *(flicker fix, user, 2026-11-06)*
    *(user, 2026-11-06: if the band cannot be smooth, "drop the CSS backdrop-filter and draw the glass in GL
    over the band"; WKWebView confirmation remains a Mac check.)*
  - **Fullscreen, the tabs start at the window's left edge** *(user, 2026-11-05: "when it fullscreen tab should
    align left")*: the room kept for the traffic lights goes with them, and comes back when the window leaves
    fullscreen.
  - **Nothing on the window selects** but what is typed into *(user, 2026-11-04: "fix selection issue (ie,
    elements on page should not be selectable)")*: captions, labels, the gizmo and the tabs never take a text
    selection from a drag or a double-click. Fields, and the agent manual's text, still do.
  - **The tab showing is joined to the page, as a browser's is.** *(user, 2026-11-04: "edit so that it can be
    like broswer where the window is connected with tab, sharing same color backgorund, and tab have that matte
    glass effect")* The tab showing (a split showing: its sheet) is filled with that scene's background, rounded at
    the top, flared into the page at its feet, and covers the strip's foot hairline. The other tabs stand on the
    window's matte glass; one under the pointer is a lighter pane of that glass. A short hairline parts two resting
    tabs.
  - **A split's tabs are one group.** *(user, 2026-11-04: "when they are merged into split, the tab should become
    a grouped tab, where there is this visual effect of tabs over lapping, and if hover on this overlapped group
    it expands"; then "design a indicator of a tab group, and when its in the viewpoint of the tab group, the tab
    group expands. and I want ur tab group collapse view to improve to be more professional"; "just show the edge
    of whats behind, max 3 layer, no need for part of file name"; "only the front tab shows the x, and when
    clicked, ask the user if they want to close the whole group"; "use mac's built in alert instead")*
    Then *(user, 2026-11-04)*: "remove this stupid tab group logo. the tab group over lapping there is only spread
    horizontally with no vertical component. when hover on to the first tab, the tab expands with smooth
    animation where user cursor can then choose on any tab. the tab can then be seen to form a huge tab with
    verticle separation line to express there are in a tab group".
    - A split is **one tab** of the strip; the lone tabs beside it are tabs of their own. Showing, it is a
      single sheet in the focused scene's
      background, rounded at the top and flared into the page, holding every tab of the split, parted by
      hairlines. No mark. Resting (another entry showing), the sheet stands on the strip's glass as a resting lone
      tab does, a lighter pane of it under the pointer, and a short hairline parts it from a resting neighbour.
    - **Folded** (the rest state): only its first tab has width, and after its name a small grey pill counts the tabs behind it ("+2"). Nothing peeks out beside it and nothing overlaps its neighbours *(user, 2026-11-09: "the overlapping tab looks ugly. redesign pls")*. This is how Firefox shows a collapsed tab group that holds the active tab: that tab stays in view with a "+N" count of the rest ([Mozilla bug 1971232](https://bugzilla.mozilla.org/show_bug.cgi?id=1971232), [bug 1975486](https://bugzilla.mozilla.org/show_bug.cgi?id=1975486)). It replaces the darker cards that used to peek out to its right *(user, 2026-11-05: "add another tab under it with a slight darker color")*.
    - **Spread**: the pointer resting on the group's tabs (or keyboard focus in it, or a tab being dragged
      from it) spreads it: each tab grows to its width with the panel's ease, the count fades, and any tab can be chosen. It
      folds again when the pointer leaves.
    - Folded, the split's close is its front tab's own close, so the front tab keeps one width folded and spread
      *(user, 2026-11-04: "mouse hovering onto the tab, the covering tab has a reduction in width, if this is by
      design it needs animation")*. It asks, in the host's own alert (the system alert in the app, `confirm()` in
      a browser), "Close all N tabs in this split?" with Close All, Close This Tab (the front one) and Cancel. The
      pointer on that close does not spread the split.
    - Spread, a tab under the pointer is a pill set inside the sheet, clear of its top, foot and hairlines, so no
      tint runs into the page or past the flared feet *(user, 2026-11-04: "also the shadow, as u can see when
      hovered, hasa defect")*.
    - **Held on its front tab, a split moves whole** *(user, 2026-11-04: "if hold the covering tab (of a tab
      group) for longer, then it automatically means move the whole tab group (as one tab) and so the top tab
      order can be changed by dragging the tab group. this does not mean dealing with splitting")*: a press on the
      split's first tab held 400 ms folds the split and takes it as one tab, which a drag moves along the strip
      only (no drop zones, no new window). A press that moves first takes that tab alone.
    - **Breaking a split** *(user, 2026-11-04: "add some mechanism (subtle) to deal with breaking a tab group,
      including changing the tab ggroup name to 斜体 breaking tab group as a notification")*: while a drag would
      take a tab out of a split (to the strip, another scene, the middle, out of the window), the split's names
      turn italic; Escape keeps it whole. A split's tab menu adds Break Split, which stands every tab of it apart,
      each a lone tab, where the split stood, in its order (`breakSplit(pane)` on the handle).
    - Spread, every tab shows its own close, which closes that tab alone, and the group's close goes *(user,
      2026-11-04: "when the tab expands like this, each sub tab have x as well, in this case it directly removes
      that tab (only)")*. The group spreads after the pointer rests 120 ms on its tabs, so a pointer passing
      over the folded tab to the group's close does not spread it away from under itself.
    - Behind a New Tab the sheet is the glass, not the page.
    - **The front tab is always the group's first and never moves** *(user, 2026-11-04: "instead of tab expands
      leftward, pushing the top tab right, top tab stays where it is, other tab push to the right"; "inside a
      tab group, it always has the first tab (I think thats the default state) on top, despite which focus the
      mouse is on in the merged tab group. otherwise the top tab thing would flip and its bad design")*: the row
      keeps the groups' own order, and folded it shows its first tab whichever tab has the focus, with its count;
      spread, the others open out to its right. The group's close asks about the whole split,
      or that first tab alone.
    - An unseen margin, 6px out on three sides, belongs to the group, so the pointer can stray a little without
      folding it; it draws nothing and moves nothing *(user, 2026-11-04: "add a bit extra background as touch
      margin around the tab group"; "this is not visible. its invisible help"; "it should not affect
      formatting")*.
  - **A pane's caption falls back to the file name.** *(user, 2026-11-04: "if there is nothing, show filename
    here", of the caption reading "Untitled scene")* A file whose scene names no title is titled by its file name
    when it is opened.
- **A new tab is a browser's new tab.** *(user, 2026-11-04: "when a new tab is opened, this page should still show
  instead of directly show the file selection tab")* ⌘T, File → New Tab and the strip's + add a New Tab at the end
  of the strip, joined to the start page under it (the empty window's Open… and recent files, those opened since the
  window did among them, on a lighter sheet of the glass) over the groups. Choosing a file there opens it as a tab and the New Tab goes; choosing a tab, or its
  close, or ⌘W leaves it. The file dialog is Open… (⌘O) only.
- **A file opens at once** *(user, 2026-11-05: "right now opening a big file is slow. so this is what I want: in the
  "new" page, when selected a file, e.g., from recent files, it jumps to that page immediately with a loading spinner
  at the center of the screen, with fade in and out animation for the actual structure")*. The same holds for a file
  of any size, one frame or a molecular dynamics run *(user, 2026-11-05: "also load a md pls", md meaning molecular
  dynamics)*.
  - Choosing a file that opens as a tab of its own (a recent file, Open…, a Finder drop in a group's middle, ⌘⇧T, an
    agent's `tab.open` without `split`) puts its tab in the strip under its file name at once, shown, where it will
    stand. The start page goes in the same moment.
  - Under it the stage is a sheet of the ground the scene opens on, with a spinner at its centre and "Opening NAME"
    beneath. The sheet comes at once; the spinner waits about 0.2 s before it shows, so a quick open never flashes
    one.
  - The sheet stays until the scene is built, framed and its programs compiled, then fades away (about 0.4 s), so
    the structure fades in under it. A tab left showing nothing after 30 s loses its sheet anyway.
  - Choosing another tab while a file reads shows that tab; the file still opens, behind it, and its tab can be
    chosen again. The opening tab's close (or ⌘W while it shows) stops the wait: the tab goes and the file read
    for it is let go. A file that cannot be read takes its tab away, says why, and puts back the start page if it
    was showing.
  - **The window never waits on an open** *(user, 2026-11-05: "also when its opening, I should still be able to close
    the tab, which, right now it seems stucked")*. While a file reads and its scene is built, the page answers at
    once: the opening tab's close, ⌘W, choosing another tab and the spinner never wait for the read, the columns or
    the scene's build. Closing an opening tab lets go of everything made for it, wherever the open had got to.
  - **A tab's state and its scene's build are separate, and the build is asynchronous** *(user, 2026-11-05: "scene
    building and tab state should be separate, async")*. Opening, closing, choosing, moving and splitting a tab change
    the Workspace's model and the strip at once, whatever any scene is doing. A scene is built beside that, in steps
    that yield or off the page, and is told when its tab goes; it never holds up a change to the tabs, and a tab
    never waits for its scene to exist before it can be closed or moved.
    `state().tabs` lists the tab from that first moment: `status` is `loading` during the read, `building` during
    preparation and upload, then `ready`. A scene command during either opening status is refused with
    "the scene is still building" and the instruction to wait for `cavitas state` to show it ready.
    A tab's menu stays above the opening sheet, so its commands remain usable while the scene builds.
  - A file opened into a split (a drop on a group's edge, `tab.open {split}`) lands in the split once read, as
    before.
  - `opened` says what each open cost, by stage (`host`, `pieces`, `pane`, `picture`); `cavitas measure --gesture
    open PATH` times an open that way in the app.
- **The viewer is made before the first file** *(user, 2026-11-05: "also, the moment the app launches, the viewer
  component loads in background in preparation for new file opening")*. Once the window has shown its strip and is
  idle, the app's Workspace (`warm: true`) reads a small framework it carries (`host.warm()`, never a recent file)
  into a pane put away, builds it, compiles its programs on the page's one canvas, and closes it. Tabs are named
  apart from it: the first file opened is still `p0`.
- **The recent files on the start page** carry no tooltip; under the pointer each shows a bin that takes it off the
  list, never off the disk *(user, 2026-11-04: "starting page hover dont show this addition alt, also when hover
  show a bin icon to remove file from recent list")*. The host's `forgetRecent(path)` does it; without one there
  is no bin.
  Under the pointer the bin only darkens, from the faint ink to the ink; it never gains a background *(user,
  2026-11-04: "when hover, only the icon gets darker. no backgorund change pls")*.
- **Keys:** ⌘T shows a new tab, ⌘W closes the tab (or the New Tab), ⌘⇧T reopens the last closed one (path, camera,
  frame), ⌘1–9 selects by position along the strip, a split's tabs counted one by one (⌘9 the last), ⌃Tab and
  ⌃⇧Tab step along it, ⌘\ splits the tab focused right.
- **A tab's menu:** Split Right, Split Down, Duplicate, Break Split (a split's tabs only), Move to New Window, Close,
  Close Others (every other tab of the window). Split Right and Down put a copy of the tab beside it, in its split; Duplicate opens a copy as a lone
  tab just after it. Both share the parsed file and its streamed pieces; neither reads the file again.
- **The tabs move, never jump** *(user, 2026-11-04: "the tab merging needs better smoother animation")*: a tab
  joining or leaving a split, a split folding, a tab reordered or closed beside another, each slides from where it
  stood to where it stands (280 ms, the panel's ease); a new tab fades in. Choosing another tab moves nothing and never fades an end of the row: only a change in which tabs stand where slides, and each slide starts from where the tabs stood once any fold or spread had finished *(user, 2026-11-09: "the tab I see werid flashing when I enter different tabs")*. Reduced motion turns these off.
- **A dragged tab follows the pointer** *(user, 2026-11-04: "when drag the tab, I want to see the tab actually
  move following cursor (so dynamic animation")*: along the strip the tab itself (or the split held whole) moves
  with the pointer, lifted over the strip, and the tabs it passes slide aside to show where it lands; no ghost
  label and no insert marker then. Over a scene the drop overlay names the target, and out of the strip the
  tab's name follows the pointer as before.
- **No native tooltips** (`../panel/tooltips.md`): a tab never shows its path in the browser's hover box, and no
  control in the strip carries a `title`.
- **Dragging a tab** is a pointer drag, not HTML drag-and-drop (the platform's file drop takes that over). A press
  does not show the tab; letting go without moving does. So a tab is dragged onto the scene showing, and over one
  of its groups a drop overlay names the target: the outer 18% of an edge puts the dragged tab, and only it, into
  that split against that edge (a lone tab showing becomes a split of two); the middle stands it as a lone tab
  just after that entry. A drop on the strip stands the tab alone at that place, between entries: a lone tab
  reorders, a split's tab leaves the split. Dropping outside the window opens a new window. Finder files dropped
  on a group's edge split the same way; dropped on its middle, they open as lone tabs after it, in the order
  dropped.
- **Many tabs narrow together, then the row scrolls.** Tabs give up width together down to 96 px, which still names
  them; past that the row scrolls sideways (the wheel scrolls it too), keeps the showing tab in view, and fades at an end
  with tabs past it. The new-tab button stays in view after the row, and stops short of the agent's mark once the mark
  shows (user, 2026-11-09: "when they are too much tab, the + should not overlap with the agent icon, and tab should
  reduce in width and with horizontal scroll if needed"). A window under 480 × 360 keeps the browser's narrowest tab.
- **The groups of a split share it equally** whenever one joins or leaves it, so three columns are three equal
  columns (user, 2026-11-09: "it should auto equal width in split"); a divider dragged afterwards holds until the
  split's groups change again.
- **Closing a tab of a split** leaves the split showing, its groups sharing it equally; a split left with
  one tab is a lone tab. Closing a lone tab shows the entry to its right, or else to its left. The last tab of the
  window closing leaves the empty window (`app.md`).
- **Dividers** are the split page's own (`../split/panes-and-layout.md`): the canvas gutter, a wider handle,
  drawn heavier under the pointer, `MIN_SHARE` 0.08. A double-click on a group's caption fills the window with it
  and a second gives the layout back.
- **The window's split card** opens from one button at the end of the left row while a split shows, and is the
  split page's settings card (`../split/panes-and-layout.md`). Each split keeps its own; a split opens with the
  Workspace's options (since 2026-11-04, the user choosing the browser split view: "Each split keeps its own
  Leading/Normalize and links"). It holds:
  - **Frames:** Leading | Normalize (`../split/playhead.md`).
  - **Link:** rotation, pan, zoom and playhead, each on or off, all on by default *(user, 2026-11-04: "during MD
    by default they move together")*. Rotation, pan and zoom are the camera channels of
    `../split/linked-camera.md`. Playhead off splits the window into playhead-linked sets
    (`../split/link-design.md`): the group the card was opened from gets its own rail and clock.
  - These are the split's arguments, not pane settings: `Split(distribute=, link=)` in Python (`link=` gains
    `"playhead"`), `mountWorkspace`'s and `group.set`'s `distribution` and `link` in the app and the agent
    channel. They have no entry in the settings registry.
- **The axes stand on a glass square** (`../figure/axes.md`). At rest its background is inset 6px, leaving
  margin beyond the arrowheads; when the rings show (`data-reached` on `.scene-gizmo`), it grows to the full
  box over 200 ms. *(user, 2026-11-05: "when not hover, use small background, when hover ... use current size
  border with smooth animaiton"; "u still need some margin otherwise the axis arrowhead touches the edge")*
  With a ball's title showing on hover (`data-labelled`), the square grows up over the title (`::before`
  inset `-22px 0 0 0`), and the title loses its halo: plain text on the glass. *(user, 2026-11-05: "the background
  should enlarge to the extent so that it covers the text so that text need no more white border and can be regular text")*
- **The panel header's link button stays settings sync** (`../split/settings-and-windows.md`); it does not
  unlink the camera or the playhead.
- **Groups showing the same file** keep their own camera and frame unless linked.

## Never

- HTML5 drag-and-drop for tabs.
- A drop zone wider than 18% of an edge: VS Code's larger target split on accidental drags.
- A shorter run frozen without saying so: past its end, the effects badge says "Ended".
- A tab that re-reads a file another tab already holds.
- Tabs or dragging in a notebook, a served page or `cavitas.Split`.

## Status

- **Since 2026-11-04 the strip is a browser's split view** (lone tabs and splits, each split with its own frames
  and links), replacing the VS Code groups in which a split took every tab of the window.
- **Built in the web component and mounted by the Mac app (2026-11-04).** `mountWorkspace`, `<cavitas-workspace>` and
  `CavitasWorkspace` (`../library/mount.md`) drive the split page's shell as their engine: every tab is a pane, the
  entry showing is the shell's layout (a group a leaf of it), the tabs of every other entry are panes put away, and
  the
  shell's pane list, layout and shown set now grow and shrink at run time (a closed tab keeps its index and is
  unmounted, its runtime disposed). The strip, keys (CmdOrCtrl), the tab menu, pointer-drag with the 18% zones
  and strip reorder, close-last-closes-group, caption double-click, the split card from two groups, Leading and
  Normalize, the camera links, Duplicate without a re-read, the empty window, and `command` (the agent route,
  `carryOut` on a tab's pane) are in. Move to New Window and a drop outside the window are `change` events
  (`{request: "new-window", pane}`) for the host to carry out; `newWindow(pane)` on the handle asks the same.
- **The Mac app carries out Move to New Window (2026-11-04).**
  - The new window is the same page with the first window's glass. It takes the tab with its camera, settings and
    frame, and adopts the session the first window opened (`adopt_file`): the file is never read again.
  - A session lives while any window holds it; a window closing lets its sessions go.
  - Menus and Finder's opens go to the focused window only.
  - Every window follows the app's presentation (`app.md`). An agent drives the first window. `app.windows` lists
    them all with the files each holds, and `tab.window {pane}` moves a tab as the menu does.
  - Missing: a drop outside the window, and dragging a tab between windows.
- **Playhead link off is partial.** The focused group keeps the window's rail and clock; every other group holds
  the frame it stood on, and is moved only by its own handle (`pane(id).seek`, `set({frame})`, `command`) or its
  own Properties plot. Missing: the rail and clock of their own that an unlinked group should draw, and more than
  one unlinked set (today it is "the focused group, and everyone else held"). Focusing another group hands it the
  rail at the frame it stands on.
- One Workspace per document, mounted once: the shell's stores are module singletons.
- The app's own host (`desktop/src/`) and the `cavitas` end-to-end check belong to the app session.

## Where it lives

- `web/src/workspace/` (the model, the tab strip, drop zones, `mountWorkspace`); `web/src/shell/` (layout,
  dividers, split card); `web/src/sync/` (playhead, links); `desktop/src/` (the app's host).

## Checks

- A reported flicker is checked against an exact draw of that same camera and frame, for the body and the band
  separately, with burial on and off. Coverage changes between different views alone do not certify flicker.
  `app.measure` with `exact: true` reports every same-view comparison under `pixels.steps`, and counts a step
  under `pixels.flickers` when either region differs by more than eight pixels. Lens samples name the projection;
  an orthographic camera has no field of view (`null`), and exposes its projection scale instead. A measured pan
  with `direction: "up"` carries the structure under the strip; the ordinary pan measurement keeps its direction.

- vitest: the model's open, close, split, move and reopen; distribution placement; drop-zone geometry
  (`web/scripts/workspace.test.ts`).
- A browser script drives `mountWorkspace` with three files: split, drag, link, Normalize, close
  (`web/scripts/workspace.test.mjs`, light and dark, screenshots at device scale 2 under `SHOTS=`).
- GL band/state/idle-buffer and periodic-pattern checks: `web/scripts/band-glass.test.mjs`; two panes' refinement
  against exact bodies with an unchanged band: `web/scripts/shared-refine.test.mjs` (five launches of five rounds).
  The native-reader large-pair oracle is `web/scripts/flicker.test.mjs` (`BASELINE=` and `BURIAL=off` for comparisons).
- The Mac app end to end, driven through `cavitas` only (`../agent/channel.md`).
