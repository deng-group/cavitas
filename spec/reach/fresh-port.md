# Reach: every editor open goes to a fresh port

## Demand

- "consider we always retry on a fresh port when use the command as usually
  the old one is dead" / "(like always use the respond part of logic)" / "ask
  cavitas to always use this logic as well". *(user, 2026-10-14)*

  Restated: the step that used to be the repair -- move the page to a port
  nothing has stood on, and ask the editor again -- is now the first step,
  every time. A forward VS Code already holds for a port used before is usually
  dead, so the port the page was first bound on is never the one handed to the
  editor. *(user, 2026-10-14)*
- "can u still preserve the old address? also its usually port + hash it
  should not loss the address. we restart the same port no?" *(user,
  2026-10-14)*

  Restated: a move adds a port; it never closes one. Every address already
  handed out -- an old port and its path -- keeps serving the same page until
  the page or the hub stops for real. *(user, 2026-10-14)*
- Before 2026-10-14 the editor was asked for the page's own port first and the
  page moved only after FIRST_FETCH passed with nothing fetched. *(from code)*

## Behaviour

- When an editor started this process (`reach.route()` is `editor`), every open
  through it -- the terminal's `cavitas ...` and a notebook page's synchronized
  window alike -- first moves the page to a port asked of the system (port 0),
  then asks the editor to open that address.
- Not fetched within `FIRST_FETCH` (6 s): the page moves to a second fresh port
  and the editor is asked again; it has `SECOND_FETCH` (4 s).
- Not fetched again: the unreached wording, as before. The `ssh -L` line, the
  "Then open" address and the button's `tunnel` field name the port being
  served at that moment, never the one the page started on.
- The terminal prints each address the editor was asked to open, as it is
  asked.
- With no editor, nothing moves: the direct and tunnel routes print the page's
  own port, and a notebook window's hub keeps its number.
- Every earlier address keeps answering. A move binds one more listener on
  the same page (or the same hub, with the same scenes under the same names);
  the ports before it stay open, so a window already open on
  `http://127.0.0.1:<old port>/<name>/` keeps its page and its link. All of
  them close together when the page or the hub is stopped.
- The status line, the instructions, the `ssh -L` lines and the reply's `url`
  and `tunnel` name the newest port.
- Only a fetch on the port just handed to the editor counts as that address
  having been reached; a window still open on an older port says nothing about
  the new one.
- A page that cannot move (`move()` False) is asked for on its own port, as
  before, and reported unreached if nothing fetches it.
- On the editor route `--port` and `DEFAULT_SERVE_PORT` decide only the first
  bind; the editor is never handed that number.
- A notebook window's move is the hub's (`rehome_hub`), so every scene on the
  hub gains the new number together, and keeps the old ones.

## Never

- Asking the editor for the page's first port and moving only once the wait
  has shown it dead. That cost six seconds on almost every open from a
  terminal used before, for the same outcome.
- Closing the port a page moved off. Until 2026-10-14 a move stopped the old
  server, so every window already open on it lost its page; the user's address
  is port plus name, and it must not be lost.

## Status

- Met as of 2026-10-14.

## Where it lives

- `cavitas/studio/reach.py`: `deliver_checked` does the first move and the
  retry, for every caller.
- `cavitas/studio/serving.py`: `LoopbackServer.listen` binds one more port
  on the same routes; `stop` closes them all.
- `cavitas/studio/present.py`: `Served.move` / `Served.rebind` (terminal).
- `cavitas/studio/page.py`: `_LinkWindow.move` -> `Page.relink` ->
  `session.rehome_hub` -> `LinkHub.listen` (notebook window).

## Checks

- `tests/test_viewer_present.py` and `tests/test_viewer_web.py`: the first
  address handed to the editor is not the port the page was bound on; a second
  fresh port is tried when the first is not fetched; the unreached forward line
  names the final port; with no editor nothing moves.
- `tests/test_viewer_session.py`, `tests/test_viewer_present.py`: after a
  move the old port and path and the new one both serve the page; stop closes
  both; a fetch on the old port does not count for the new one.
