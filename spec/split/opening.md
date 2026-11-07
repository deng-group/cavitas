# Split: opening a page

## Demand

- A split page opens with every pane already in its final place. No pane jumps
  after it is shown. *(from code; the first pane used to appear a rail's width
  aside and then jump)*
- A notebook with many viewers stays responsive under Run All. *(user,
  2026-09-29; the user saw a notebook of about 20 outputs lag)*
- **A pane put away costs nothing until it is shown.** It loads when it is
  first shown, and stays loaded after that. *(user, 2026-09-30, after a
  notebook of five splits held 34 panes, half of them put away, each a whole
  copy of the application at about 5 MB)*
- **Every pane comes up at full strength together.** No pane may appear pale or
  dim and only reach its true look when it next happens to redraw. *(user,
  2026-09-30; the user saw the panes of a split in VS Code light up one by one)*
- **`cavitas file-1 file-2` opens a split of the two files**, prints a link to
  copy, opens the browser, and quits on Ctrl-C. *(user, 2026-10-12)*

## Behaviour

- On the command line, paths with no verb before them are a `Split`, one pane a
  path titled by its file name; one path is a lone `View`. The page is served on
  `DEFAULT_SERVE_PORT` (or `--port`) by the route `reach.route()` picks (on
  the editor route it moves to a fresh port first, `spec/reach/fresh-port.md`), its
  address is printed, the browser is opened (by the editor, or by `webbrowser`
  on a desktop with no SSH), and the process waits until Ctrl-C.
- A split page opens see-through. Each pane frames its own scene before it hears
  the page's inset and the link's view. The page waits until every pane on
  screen is ready and inset, asks each to draw what it has been told and say so,
  and fades them all in together.
- A pane put away is an empty element until it is first shown, from the Panes
  menu or the synchronized window; its scene is not made until then. It then loads, takes the view and the
  playhead it is owed, and is kept loaded. Python asking for the panes' state
  (`panel_state`, and so `to_pymatgen`) loads every pane put away, since one
  that has not loaded has nothing to report; the first ask raises saying so,
  and a later one reads the pane's report.
- A viewer (or a whole split cell) that opens out of sight renders nothing until
  it is first on the top-level viewport, unless anything is asked of
  `window.cavitas` (which is how scripts and Python's exports drive a viewer).
  A split cell waits as one.
- `window.cavitas.timeline()` reports when each document reached each point of
  its startup.

## Status

- Fixed 2026-09-30 (`68feeaa`): the pale panes were a view race, not a fade,
  between a notebook pane and the copy of it the page drew. Since 2026-10-01
  there is no copy (`linked-camera.md`, Status).

## Where it lives

- `settle` and `reveal` in `shell/conversation.ts`; `lib/wake.ts`;
  `lib/timeline.ts`.

## Checks

- `tests/test_cli.py::test_files_alone_are_a_split_with_a_pane_each_served_until_interrupted`
  and `::test_files_alone_on_a_desktop_open_the_page_in_its_browser`.
- `web/scripts/startup.test.mjs` checks the opening, and that the panes put
  away are not loaded.
- `web/scripts/split.test.mjs`: a pane put away is not loaded until it is shown,
  and opens turned as the linked panes are.
- `tests/test_viewer_split.py::test_a_pane_put_away_loads_when_python_asks_for_its_state`.
- `web/scripts/many.test.mjs`: at load, only the cells on screen start; each
  cell scrolled to starts within a second.
