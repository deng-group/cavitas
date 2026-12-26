# Rendering: fetched frames kept on the viewing machine

## Demand

- Fetched frames are cached on the viewing machine and are never deleted
  automatically; the cache is managed by hand, from an app in the right
  panel (`../panel/cache-tab.md`). *(user, 2026-10-21: "for cache. u can add
  an app (right side bar) for cache management as by default cache dont
  delete"; "once its cached I wish the playing of md is smooth")*
- Memory stays bounded: the in-memory hold (`trajectories.md`) keeps its
  budget, and a piece leaving memory goes to a persistent browser store on
  the viewing machine (OPFS, or IndexedDB where OPFS is missing) rather than
  being dropped, so replay and reload read from there instead of the
  network. The cache is keyed by a run identity that survives a page reload
  and a kernel restart: a digest of the raw input bytes (frames and
  structure) plus the frame and group locator, never of parsed or computed
  values. Storage refused or full is said in the Cache app by name, and
  playback continues from the network. *(user's brief, 2026-10-21)* The
  identity is exactly `RunId` (`../rust/columns.md`) plus the locator.
  *(user, 2026-10-21)*
- "the goal is overrall performance of MD is smooth and user dont notice
  cache spline and stuff and feel like the thing is damn smooth": reading
  from the store never stalls a frame, a cached stretch plays with no
  buffering and no hitch, and nothing about the cache shows during playback;
  it shows only in the Cache app. *(user, 2026-10-21)*

- **Every group of every frame is kept, filled in behind the picture.**
  "check if cache stores all atoms locally so that, while display not all
  atoms displayed, but once one loop is displayed, no matter I zoom or
  rotate, it dont need to load agian." *(user, 2026-10-22)* "or at least,
  like at first atoms dont load full to save download speed, it gradually
  completes itself" *(user, 2026-10-22)* Agreed with the coordinator the
  same day: the groups the picture needs arrive first, so the first download
  stays small; then, while a run plays or rests, the page fetches every
  remaining group of every frame in the background, at lower priority than
  anything the picture needs, groups nearest those on screen first and
  frames near the playhead before far ones, and keeps them in the browser's
  store, not in memory. Memory keeps its bound and holds only what the plan
  needs. Once one loop has played and the fill has finished, no zoom, turn,
  cut or seek of that run asks the kernel for anything, and a new view's
  groups are read from the store with no spinner. The fill never slows the
  picture or the pieces it needs: it yields to them and keeps a byte window
  in flight. The Cache app shows the run's frames whole once every group is
  kept.
- **The fill starts as the page opens, played or not, and background work
  that makes viewing smoother is the agent's to design.** "also cache start
  immediately despite play starts or not. U can design it irself as well as
  we want background processes that makes everything as smooth as possible"
  *(user, 2026-10-22)* Agreed with the coordinator the same day: the first
  view's groups come first, then the rest by nearness to the view and to the
  playhead; any background work is within the memory bound and never delays
  the picture, and each one is listed here with what it does and its
  priority.

## Behaviour

- **Every fetched piece is kept on the viewing machine, and only a person
  deletes it.** A chunk, a frame alone, a pyramid block and a gaps block is
  written, as the page received it (inflated, as `receive` reads it), to a
  store in the browser the moment it arrives (`state/frame-store.ts`). The
  in-memory hold keeps its bound and its order of giving pieces up,
  unchanged; a piece it gives up is already in the store, so leaving memory
  drops nothing. A piece is asked of the store before the kernel: replaying,
  scrubbing back past what memory holds, and a page reloaded or built again
  after a kernel restart read what was played from the store, and the network
  carries only what was never fetched. A piece read from the store goes
  through `receive` as one from the network does, so the plan, the bound, the
  curve and `Buffering` are the same either way. Nothing in cavitas removes a
  stored piece except the Cache app's two buttons (`../panel/cache-tab.md`):
  there is no age limit, size limit or eviction. When the Cache app opens, the
  page asks the browser to keep the store through storage pressure
  (`navigator.storage.persist()`); the browser decides, and the app says what
  it decided. It is not asked while a run plays, since a browser may answer
  with a prompt, and nothing about the cache shows during playback. Writes
  go four at a time behind the page's own work; if the disk falls behind the
  link by 128 MiB of pieces, a piece past that is not queued yet: it is
  remembered, counted as not kept in the app, and written later from the
  in-memory hold once the queue has room, when the page is idle, so writing
  never stalls a frame. A piece the hold gives up before it is written is
  written then, before it is dropped, if the queue has room; otherwise it
  stays counted as not kept and is written the next time it arrives from the
  kernel. The app's count falls as these pieces are written. A chunk or a
  frame alone is written back from the hold byte for byte as the kernel sent
  it, and a gaps block's few bytes a frame are kept beside the hold for this.
  *(decided 2026-10-21, for the demand above; the backlog, user's brief
  2026-10-21, after a dry run on the 1.1 M-site M2 run kept 8 of 64 frames
  and a reload asked the kernel for 1,561 pieces)*
- **A piece handed to a worker is written from the worker.** A piece handed to the worker that composes a large run's frames is always
  written from the worker's hold, packed there, a task after it arrives: the
  page's bytes are transferred to the worker, and written from them a
  transfer during the write left an empty file under the piece's name (on
  main 144607b, 4 of M2's 2,450 files and 7 of the 22,464-site run's 77, each
  asked of the kernel again after every reload, which is the store gate's
  4 requests). A piece whose file reads back shorter than its name says is
  fetched again and kept again. A piece memory gave up before it could be
  written is counted as not kept. *(decided 2026-10-22)*
- **Where the store is.** The page origin's private file system (OPFS),
  one directory a run under `cavitas-frames`, one file a piece; IndexedDB
  (`cavitas-frames`, one record a piece) where the browser has no OPFS. A
  notebook's frame is sandboxed with an opaque origin and has neither, so it
  asks the window holding it (`{cavitas: "frame-store"}` messages), which
  keeps the same store on the notebook's origin
  (`cavitas/studio/frame_store_host.py`, written beside the frame as the
  settings bridge is, in the plain frame and the widget alike). A store
  belongs to an origin, so a run played in a notebook and in its served
  window is kept once in each. *(decided 2026-10-21)*
- **A run is named by its bytes.** The stream document carries `run`:
  `identity` is the run's `RunId` (`../rust/columns.md`), the one the
  kernel's own store is named by, computed by the same code
  (`run_id(run_sources(stream.given))` in `cavitas/studio/stream_store.py`):
  the SHA-256 of `cavitas-run/1` and a line `<sha256> <byte length>` for each
  input. A run read from a file in place (`Trajectory.read`) has the file as
  its input; a `numpy.memmap` and an array held in the kernel's memory are
  hashed as `"<dtype.str> <shape joined by commas>\n"` (`<f4 512,22464,3`)
  followed by their values, C-contiguous and little-endian, the length being
  header and values together. A file's or a memmap's digest is remembered
  under its path, size and modification time (`<store>/digests.json`), an
  array in memory is hashed each time it is shown. It is
  never a digest of parsed or computed values, so it is the same after a
  page reload and after a kernel restart, and changes when one byte of the
  input does. A piece is filed under that identity and its locator:
  `chunk-<chunk>-<group>`, `frame-<frame>-<group>`, `shifts-<level>-<block>`,
  `gaps-<block>-0`, with its byte length after a dot. Beside the identity,
  `run.layout` is the kernel store's `layout_digest`: the piece formats, the
  block and chunk frames, the tiles, groups and molecules and the first frame
  they were cut from. A locator names those sites only under that cut, so
  pieces kept under another cut are a separate entry and are never read under
  this one; the layout is not part of the identity. A run with no `RunId`
  (frames made on request by code, or read through MDAnalysis) is not kept,
  and the app says so. *(user, 2026-10-21: the cache is keyed by "exactly
  this RunId plus the frame and group locator", taken from what the server
  sends with the stream; the rest decided 2026-10-21)*
- **Reading from the store never stalls a frame.** A piece is read when the
  plan asks for it, which is ahead of the playhead, and reads go four at a
  time for the page in the order asked. A read the plan cancelled while it waited
  is skipped. Each piece read is handed to the stream in a task of its own,
  so its decoding never joins the next piece's in one long task. A loop the
  store keeps whole is asked for as the page opens, once the page has read
  what the store keeps (`FrameStream.loopIfKept`), so a reloaded page reads
  it from the disk before it is played; a loop the store does not keep is
  held whole in memory once it plays, as before, while the fill below brings
  the rest of it into the store from the moment the page opens. **A wait
  for frames the store keeps shows no spinner**: the playhead holds its pose
  until they are read (`PlaybackState.fromStore`, `waitsOnStore`), and the
  probe records it apart (`quiet`). *(user, 2026-10-21: "the goal is
  overrall performance of MD is smooth and user dont notice cache spline and
  stuff"; coordinator, 2026-10-22: a piece the store has never shows the
  spinner; decided 2026-10-21 and 2026-10-22)*
- **Every piece of the run is filled into the store behind the picture**
  (`state/stream-fill.ts`). From the moment the page opens, whether or not
  it plays, every piece a plan may ask for and the store does not keep is
  fetched from the kernel and written to the store, never put in memory:
  first every pyramid block of the levels the plan reads and every gaps
  block, then every chunk, group by group, the groups drawn in detail first
  and then the rest by how near their centre in the first frame lies to the
  nearest drawn in detail, and within a group the chunks nearest the
  playhead first (`remoteness`). The order is made again when the groups
  drawn in detail, the playhead's chunk or its way change. **It never delays
  the picture**: it starts nothing while the plan has a piece queued or in
  flight, a piece the picture needs going to the kernel first cancels what
  the fill has in flight (asked again later), it asks for pieces only when
  the page is idle (`requestIdleCallback`, at most a second late), and it
  keeps at most six pieces (the browser's connections to a host) and 32 MiB
  in flight. A piece is counted kept once its write has ended. With two in
  flight and no wait for idle, M2 played at 18.5 presents a second while
  the fill ran against 20.5 after it; with this, 18.2 against 18.9
  (Status). It runs only for a run with a `RunId`, into a store that can keep
  it, and only when the browser's estimate leaves room for the whole run
  (six bytes a site a frame and its pyramid; a browser that gives no quota
  is taken to have room); a pass that ends with a piece not kept is tried
  again 2 s later, three passes at most. Once it has finished, the plan
  finds every piece in the store: a frame sought whose chunk the store
  keeps is read as the chunk, never asked of the kernel alone, and the
  chunk stays asked for until the frame is exact, so a small bound does not
  give it up and read it again. A Cache app clear removes what the fill
  kept; a fill that had finished does not start again on that page, and one
  still running goes on. *(user, 2026-10-22, the
  demands above; the rest decided 2026-10-22)*
- **The background work, by priority.** Each yields to everything above it.
  1. The plan (`stream.ts`): the pieces the picture draws, under the
     playhead and ahead of it, from memory, the store, then the kernel.
  2. Reads from the store for the plan, four at a time, a task apiece; a
     loop the store keeps whole is asked for as the page opens.
  3. Writes to the store of what arrives for the plan, four at a time,
     128 MiB queued at most; past that, written from memory when the page
     is idle.
  4. The fill (above): the rest of the run, into the store only, while the
     plan has nothing in flight.
  Nothing else was added: read-ahead from the store into memory while
  paused is what item 2 already does for a loop kept whole, and a window
  read back from the store while playing could not be fed (Status).

- **A store that cannot keep frames says so, and playback goes on from the
  kernel.** Storage refused (no OPFS and no IndexedDB, a sandboxed frame
  with nothing beside it to ask, a `SecurityError`) stops every read and
  write; storage full (`QuotaExceededError`) stops the writes and keeps the
  reads. Either way the pieces the store cannot give come from the kernel as
  before, and the Cache app names what happened and what the browser said.
  *(decided 2026-10-21)*

## Never

- Deleting a kept piece for room, age or a change of run. The in-memory hold
  gives pieces up; the store never does.
- A cache key built from parsed coordinates, a settings digest or any value
  cavitas computed. The identity is a digest of the input's bytes.
- A line, badge or notice about the cache while a run plays.

## Status

- Writes are `createWritable`, one file a piece, from the page's thread.
- Not met, 2026-10-22: a loop that fits held as a window around the
  playhead with read-ahead from the store. So a loop that fits stays held whole.
- The groups the picture needs are those a WebGL plan draws, or, on a page
  WebGPU draws, whose rows are chosen on the card, those with a brick in the
  camera's view (`gl/detail-seen.ts`), looked for again within 0.1 s of a
  move of the camera and every second while only the atoms move. A scene its
  plan would draw whole needs every group on either.
- At the default view every group is drawn in detail (the plan sends
  `null`), so the first loop brings the whole run into memory and the
  store, and the fill has nothing left to fetch.
- Not met: the fill writes and receives on the page's thread, so a played
  run fills only as fast as the page is idle. Fetching and writing from a
  worker (`createSyncAccessHandle`) was not built.

## Where it lives

- `web/src/state/frame-store.ts` (keys, the run open on a page, the stored
  fetcher `stream.ts` asks through, listing and clearing, the fill's
  `missing`, `fill` and `room`), `web/src/state/frame-store-turns.ts` (the
  readers' turns, idle work, a task apiece), `web/src/state/stream-fill.ts`
  (the fill, its order and its pace), `web/src/state/stream.ts` (what the
  fill yields to, a frame sought read as its kept chunk),
  `web/src/state/frame-store-backends.ts` (OPFS, IndexedDB, the window
  beside a frame, memory), `cavitas/studio/stream_store.py` (`run_sources`,
  `run_id`, `layout_digest`, shared with the kernel's store),
  `cavitas/studio/frame_store_host.py` (the notebook's half),
  `cavitas/studio/trajectory.py` (`build_streamed` puts `run` in the stream
  document).

## Checks

- `web/scripts/frame-store.test.ts` (vitest): locators and run folders; a
  piece kept is read with no fetch after a reload, one not kept is fetched
  once and kept; a piece under another layout is never read; frames covered
  whole and in part; nothing removed without a clear; a run cleared while it
  plays is kept again; with a tiny queue bound, pieces skipped as they
  arrive are kept from memory once the queue drains, the not-kept count goes
  to zero, and the reload makes no request; full keeps reading and stops writing; refused and a
  run with no identity fetch every time; a piece handed to a worker is kept whole from the worker's hold though
  the page's bytes are gone mid-write; a file that reads back short is fetched and kept again.
- `tests/test_viewer_frame_cache.py`: `RunId` computed by hand from
  `../rust/columns.md` equals the page's; the same bytes in a new array, the
  same file under another name, and a rebuilt view give the same identity;
  one changed byte, dtype or shape gives another; frames made by code have
  none.
- `web/scripts/frame-cache.test.mjs`, driven by the slow tests there: it
  prints its numbers; the replay's p99 present interval and
  longest task are checked against a replay from memory only by the
  `performance` test, which runs alone; and every other check holds in the served page
  (OPFS), with the store forced to IndexedDB, and in a notebook's sandboxed
  frame keeping its store through its window; with a small bound, a stretch
  memory gave up replays from the store; the Cache app lists the run,
  clears it, and the next replay fetches again; refused, the app says so and
  playback goes on from the kernel. On this tree the 12 MiB stretch hung,
  frame 128 never exact, until a held chunk stayed asked for (c43ef06).
- `web/scripts/stream-fill.test.ts` (vitest): the fill's order (the groups
  drawn in detail, then by nearness; the pyramid and gaps first, then each
  group's chunks nearest the playhead); a run opened with one group of two
  drawn in detail ends with every piece in the store and not in memory, the
  Cache app's listing counting all 16 frames whole, and a reloaded page with
  every group drawn and two seeks asks the kernel for nothing; the fill
  starts nothing while the picture's pieces are on their way and is
  cancelled when one goes to the kernel; a run with no identity is not
  filled; a cancelled request's late empty answer does not make the plan ask
  a third time (fails with the bare `asked.delete` in `pump`).
- `web/scripts/stream-fill.test.mjs`, driven by the slow test in
  `tests/test_viewer_frame_cache.py`: the ALF cell 12 × 12 × 12 (179,712
  sites, 45 groups), 128 frames, zoomed in until 10 groups are drawn in
  detail, played round its loop: the fill keeps 62.7 MB in 72 pieces, then
  three zooms and turns, a 1600 × 1000 window zoomed out (all 45 groups in
  detail) and three seeks make 0 requests to the kernel, every view exact;
  after a reload, the loop and the same views make 0 again. With the fill
  not started, the views made 71 requests.

## Explicit cache (user, 2026-10-24)

The loading spinner’s hover card pauses playback, caches every trajectory frame for the current viewpoint, starts playback, then finishes the remaining groups in the background. The action uses bounded concurrent writes and never raises the memory hold budget. Runs fetched as whole frames use the persistent store after the user chooses this action; the default nearby-kernel whole-frame path is unchanged. Quota, refused storage, missing run identity, cancellation and unreachable resources must not be mistaken for completion. Previously cached pieces are retained and skipped on retry.

The spinner hover card calls the action “Cache all frames”. Its progress counts all committed pieces, including pre-existing cache entries, independently of request order. A slow first piece must not hide completed later pieces or prevent the progress display updating. The first-stage boundary requires every current-viewpoint piece and shared playback metadata to be committed; playback then resumes while the second stage continues. The download order retains current-viewpoint priority.
