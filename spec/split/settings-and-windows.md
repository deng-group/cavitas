# Split: settings, the synchronized window, full screen

## Demand

- **Settings follow between viewers**: between the panes of one `Split`, and
  between notebook cells in VS Code. *(user, 2026-09-29)*
- **A link button in the panel header, between Home and close, "force pushes
  settings everywhere"**, and a user may leave it off. *(user, 2026-09-29)*
  It was later moved to stand left of Home *(user, `5c2cac7`)*, and then
  swapped back to the right of Home: "just swap the position of the link
  button and the home button. at home home button no need to show" *(user,
  2026-09-30)*. Home keeps its place, unseen, on the home screen, so the link
  button does not move as the panel goes home and back. Home then moved to
  the left end of the header, before the level's name: "can u move the home
  button to the left of the sub title?" *(user, 2026-10-02)*; the link button
  stands beside close. On a page with a way back (Lattice box, Cut plane, a
  cavity), the back arrow takes Home's slot rather than standing beside it:
  "the home button should overlap with the go back button for specific tabs"
  *(user, 2026-10-02)*. On, it shows only by
  its icon (a whole chain for a broken one), with no lighter ground: "when
  its linked, the link button no need to have a ligher background, it just
  change icon to linked and thats it" *(user, 2026-09-30)*.
- **A split's window is synchronized, not independent.** It keeps the
  arrangement, the camera link, each pane's view, the motion, and each pane's
  panel alike with the notebook. *(user, 2026-09-24; the user saw the notebook
  pane black and the window white)*
- **The window shows what the notebook shows, and the link holds there.**
  "on notebook its white background but when I open them on browser they are
  dark, and with the link on I change one to white others r still black, and
  the right panel is very slow" *(user, 2026-10-05)*.
- **Full screen** (the button or F11) is run once by the page for all panes.
  *(user, 2026-09-24)*

- **The link is a state, not a switch.** "Change link logic. Linked panel share same setting, offlink stay as they
  are. Which, currently link is a switch, it should be a state instead" *(user, 2026-10-29, on a split of three
  density panes that all opened on one pane's mode and lattice box because "all" was left on in the browser)*.

## Behaviour

- `syncSettings` has three values:
  - `off`: nothing travels.
  - `style` (the default): the live keys travel, under what Python named.
  - `all`: every key travels except `STAYS_WITH_ITS_WINDOW` (`panelOpen`,
    `panelWidth`, `showPanelToggle`, `showChrome`, `chromeOnHover`, `findCavitiesOnOpen`). It
    overrides figure keys and Python's values, among the viewers open when a hand
    linked them. A viewer opened afterwards opens unlinked, on its own Python
    values (`style`), and joins only when a hand links again or moves a setting
    while linked (`linkedAt`, `state/memory.ts`). The live style a device
    remembers still opens, as under `style`.
- The header button switches between `all` and `style`. The Scene tab shows the
  three-way choice.
- A setting changed in one pane reaches every other pane on the page and every
  other viewer in the notebook, including viewers inside a shadow root.
- A change is never lost to an older record that arrives later.
- The camera is not carried by the panel sync; it travels through the shell
  (`linked-camera.md`).
- Each pane of the window opens on the same pane's panel in the page it copies,
  carried in the window's opening reading (`panes` beside `page` and
  `motion`). A pane the page has not loaded opens on Python's own values. A
  window pane never reads the record its browser keeps for the window's
  address: every window is served from the one hub address, so that record is
  whatever any page last left there.
- A window holds one stream to the hub, the page's; its panes talk through it.

## Never

- **A stream to the hub per pane.** A browser allows one address six
  connections. A window of two panes held three streams, so two windows, or
  one of six panes, took them all, and every change the window posted, and the
  next window's page itself, waited behind them: the link looked dead and the
  window slow.
- **A window pane opening on its own address's record.** A dark background a
  browser page once left there opened a white notebook's window dark.

- **Taking an arriving record whole.** A scene snapshot queued before another
  viewer's slider moved carried the old settings back to every viewer. It
  failed about one run in three.
- **Relaying only to the frames a walk over the document finds.** It missed
  frames inside shadow roots.

## Where it lives

- One device record (`state/memory.ts`), which every viewer writes whole and
  merges by part (`merged`): the shared half by `sharedAt` (when a hand last
  changed it), each scene's snapshot by its own `at`. `all` is carried as
  `forced` beside the settings and dropped on leaving it.
- The notebook's relay reaches every window that has spoken to it (`_RELAY` in
  `viewer/transport.py`; a frame says `hello` on starting).
- The panes of a split are viewers of one document, which hears no storage
  event of its own writes; a shared write there reaches every other viewer of
  the document directly (`listeners` in `state/memory.ts`), and not the
  viewer that made it. Until 2026-10-01 each pane was a frame of its own and
  the shell relayed its writes (`shell/relay.ts`).
- The synchronized window is the same page with its shell as the link peer
  (`shell/window-link.ts`), over the transports a lone viewer's window uses. The
  window route itself is `Page`'s, with one repair loop in `reach.deliver_checked`.
- Each pane's panel is kept alike by that pane's own `link/sync.ts`, over a
  channel the shell carries as `pane` messages (`paneLinkChannel` in
  `shell/pane.ts`).
- Full screen: `state/immersive.ts` belongs to the shell on a split page, and
  its panes are told.

## Status

- The hosted (VS Code) window route: the window's half is covered end to end
  by `split-served-window.test.mjs`; the notebook's half over the kernel relay
  only by pytest.

## Checks

- `web/scripts/sync-all.test.mjs` (24 checks) drives two split cells, a lone
  cell and a cell in a shadow root. Run it several times after any change to
  memory or relay code, because the stale-write failure showed about one run in
  three.
- `web/scripts/split-window.test.mjs` for the synchronized window.
- `web/scripts/split-served-window.test.mjs`: a window served from the hub,
  over a stored dark "share all" record, opens every pane white with its panel
  closed, and holds one stream.
