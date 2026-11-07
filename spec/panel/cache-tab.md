# Panel: the Cache app — the fetched frames kept on this machine

A page under Settings since 2026-11-07 (`settings.md`).

## Demand

- An app in the right panel for managing the cache of fetched frames, because
  the cache is never deleted by default. *(user, 2026-10-21: "for cache. u can
  add an app (right side bar) for cache management as by default cache dont
  delete")* What it serves: "once its cached I wish the playing of md is
  smooth". How the frames are kept is `../rendering/frame-cache.md`.
- It shows each cached run: its title or identity, its size, the frames it
  covers, and when it was last used; and the total size against the
  browser's storage estimate. One button clears a run, one clears them all.
  If storage is refused or full, the app says so by name, and playback
  continues from the network. *(user's brief, 2026-10-21)*

## Behaviour

- **A tile on home, Cache**, after Export, on every scene: the store belongs
  to the browser, not to the scene, so the app lists every run this origin
  keeps, whichever scene is on screen. It reads the store when it opens and
  again after anything it clears; it never moves the playhead. A run open on
  the page is listed at once from what the page knows it found and wrote,
  with no read of the store; the others as the store answers, each on its
  own, so a run whose record cannot be read (rewritten while it is read,
  `NotReadableError`) is listed without it rather than blanking the list;
  and the browser's estimate comes apart and never holds the list back.
  Until the other runs are read the app says `Reading what this browser
  keeps…`, never `No frames are kept yet`. *(decided 2026-10-22: on main
  144607b the app showed 0 B after a reload, and
  alternated between 0 B and 491 MB in one session, with 491 MB kept: the
  list waited on every run's record and on the estimate, and one record
  failing a read emptied it. A record read after a rewrite throws
  `NotReadableError`.)*
- **Head**: the total kept, as `2.41 GB` in the 13px body ink, and under it,
  faint, `of 118 GB the browser allows · 2.52 GB in use` from
  `navigator.storage.estimate()` (the origin's whole use, of which the frames
  are part), then where the frames are kept — `In this page's private file
  system`, `In this page's IndexedDB`, or `In the notebook's storage` for a
  sandboxed frame asking its window — and whether the browser keeps them
  through storage pressure: `Kept until cleared here` when
  `navigator.storage.persist()`, asked as the app opens, was granted, else
  `The browser may clear them when its disk runs short`. A 6 px bar under
  the head, as wide as the frames' share of what the browser allows, in ink,
  never a colour.
- **A problem is a line of its own, above the runs**, in the danger ink and
  marked `role="alert"` on a second channel:
  - refused: `This page cannot keep frames: <reason>. They come from the
    kernel each time.` The reason is what the last store tried said: `the
    browser has no IndexedDB`, `this sandboxed frame has no window beside it
    that keeps them`, or the browser's own words (`SecurityError: …`).
  - full: `Storage is full (<used> of <quota>): frames past this point come
    from the kernel and are not kept. Clear a run to make room.`
  - a write failed for another reason: `Frames are no longer being kept:
    <reason>. They come from the kernel.`
  - pieces not kept because the disk fell behind the link, in faint ink and
    not as an alert: `12 pieces not kept: the disk fell behind the link.`
  - a run with no `RunId` on screen: `This run's frames have no file or array
    behind them to name the run by, so they are not kept.`
- **Runs** (a table in the Summary tab's style): `Run`, `Size`, `Frames`,
  `Used`, and a trailing clear button a row.
  - `Run` is the run's title — the scene's title, else its file's name, else
    `<sites> sites × <frames> frames` — in 12px ink, truncated, its full text
    in the row's tooltip; under it, faint and mono, the first 8 hex digits of
    its identity. The run on screen says `on screen` beside them. A run kept
    under an earlier cut of the same input (`run.layout` differs) says
    `earlier layout` there instead: its pieces are not read, only cleared.
  - `Size` is the bytes of its pieces as stored, in kB, MB or GB with three
    significant figures.
  - `Frames` is how many frames have every group kept, `1,024`, with the
    run's length under it faint, `of 100,000`; frames with only some groups
    kept (the parts drawn in detail) are `+ 64 in part`.
  - `Used` is when a page last read or wrote a piece of it, as `now`,
    `5 min`, `3 h`, `2 d` or the date; the exact time is the cell's tooltip.
  - Ordered by last use, newest first.
- **Clearing.** A row's button (`Clear this run's frames`, a trash glyph in an
  `IconButton`) removes that run's pieces; `Clear all` (an outline pill under
  the table) removes every run this origin keeps. No confirmation: the store
  is a copy of what the kernel serves. The notice says what went, `Cleared
  1.2 GB`. A run that is playing while it is cleared keeps playing; its
  pieces are fetched again and kept again from the next one that arrives.
- **Empty**: `No frames are kept yet. A streamed run's frames are kept here as
  they arrive, and replayed from here after a reload.`
- Style (`design.md`): hairlines and whitespace, the 10px uppercase caption for
  column heads, every number mono, tabular and right-aligned; the only colour
  is the danger ink of a problem.

## Never

- Clearing anything on its own: by age, by size, when full, or when a run's
  input changes.
- A control that moves the playhead (`playhead-stays-out.md`).

## Where it lives

- `web/src/panels/tabs/CacheTab.tsx` (the app), `web/src/state/frame-store-listing.ts` (the listing, and
  the estimate apart), `web/src/state/frame-store.ts`
  (the store, its keys and records, and the status the app reads),
  `web/src/state/frame-store-backends.ts` (OPFS, IndexedDB, the window
  beside a frame, and memory for tests), `web/src/styles.css` (`.cache-*`),
  `web/src/panels/Panel.tsx` (the tile),
  `cavitas/studio/frame_store_host.py` (the notebook's half),
  `cavitas/studio/stream_store.py` (`run_sources`, `run_id`, `layout_digest`).

## Checks

- `web/scripts/stream-fill.test.ts`: once the background fill has kept every
  group, the run's frames are listed whole (16 of 16, none in part).
- `web/scripts/frame-store.test.ts`: the run on screen listed at once while the store does not answer; every
  run listed when one run's record fails to read; the locators and run names; a piece read
  from the store costs no fetch, a missing one is fetched once and kept; the
  frames covered whole and in part; a full store keeps reading and stops
  writing, a refused one reads and writes nothing, and the fetch goes on;
  clearing one run and all; nothing is removed without a clear.
- `tests/test_viewer_frame_cache.py`: the identity is the `RunId` of
  `../rust/columns.md` computed by hand, the same for the same bytes in a new
  array, under another file name and after a rebuild, different for one
  changed byte, dtype or shape, and absent for frames made by code.
- `web/scripts/frame-cache.test.mjs`, driven by the slow test in
  `tests/test_viewer_frame_cache.py`: a streamed run played over a stretch,
  then the page reloaded and the stretch played again — zero requests to the
  kernel for those frames, every frame drawn exact; the Cache app lists the
  run with its size and frames, clears it, and the next replay fetches again.
  The same with the store forced to IndexedDB, and in a notebook-style
  sandboxed frame whose window keeps the store.
