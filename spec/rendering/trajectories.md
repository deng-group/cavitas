# Rendering: playback and streamed runs

## Demand

- 10⁵ frames play, seek and scrub smoothly (see `scale-target.md`). *(user,
  2026-09-24)*
- The picture between two frames is the in-between of those two frames, not a
  jump. *(from code)*
- The coordination polyhedra move with their atoms while a sequence plays.
  *(user, 2026-10-12: "polyhedra dont move with the octahedral", on a NEB band)*
- A long molecular-dynamics run plays and scrubs well: "it also need to be
  good for md playing", on a run of 200,001 frames of 104 sites.
  *(user, 2026-10-21)* It is traversed with the rail: "I like the current UI
  as it is. no need to change much (ie, use the vertical drag for md directly
  as it also serves similar purpose)", so there is no "every Nth frame"
  setting. *(user, 2026-10-21)*
- A streamed run of a million sites plays and scrubs well and its memory stays
  bounded: "we are designing this tool because new generations of compute now
  runs on million atom scale". *(user, 2026-10-21)* The kernel runs on a cluster
  and the page on the laptop, over an SSH tunnel; the laptop has 1–4 GB free.
- "because of it we may need higher budget on large atoms scale high framerate
  (and fast encode decode for server pc communication)". *(user, 2026-10-21)*
  A larger budget is spent only where it buys smooth playback of a large run,
  and it is bounded and released.
- The link between the kernel and the laptop is slow, and no picture comes
  from the kernel: "Assme aveage bandwidrh is 2mb per sec"; "Try avoid send
  image"; "I like the current UI as it is. no need to change much". *(user,
  2026-10-21)* At about 5 bytes a site a frame, a frame of 1.1 million sites
  is 5.2 MB, so most frames scrubbed to or played are first drawn from the
  preview, and the page says so without a new control.
- Streamed playback behaves as a video player does: "Make it like video where
  if drag it sync with new position". *(user, 2026-10-21)* Decided with it:
  the page buffers ahead of the playhead in the direction of play within its
  budget; a seek or a drag follows the new position at once, cancelling what
  it left; playing waits while the next frame is missing and says
  "Buffering"; the rail shows what is buffered on its existing track; what
  was fetched is kept within the budget. The UI otherwise stays as it is: "I
  like the current UI as it is. no need to change much (ie, use the vertical
  drag for md directly as it also serves similar purpose)". The link
  averages 2 MB/s and no picture comes from the kernel (the demand above);
  the target is million-atom MD. *(user, 2026-10-21)*
- **Cached playback is smooth, and the machinery does not show.** "once its
  cached I wish the playing of md is smooth. the spline fit also seems to be
  gone ... the repeated playing is gone as well"; "the goal is overrall
  performance of MD is smooth and user dont notice cache spline and stuff and
  feel like the thing is damn smooth". *(user, 2026-10-21, on a run of
  1,107,392 sites, 64 frames of 300 K MD)* Checked on the cached stretch:
  every display frame advances the picture, the curve is drawn on every
  display frame, the loop wraps without waiting, and nothing says buffering
  or preview.
- **The loop's seam is a plain cut.** The last frame goes to the first, both
  exact, with no in-between drawn across the seam; the repeat works again,
  and the plan has the first frames before the last have played, so the wrap
  never waits. *(user, 2026-10-21)*
- **Playback that outruns the data pauses and buffers, as a video does, with
  a spinner in the top-right corner:** "pause and buffer, but like try show
  it on top right, e.g. we have an icon that used to show special effect such
  as periodic context. add a new icon to show buffering with a spinner". The
  icon stands in the effects badge's row, at its size, only while playing
  waits for data, never over a cached stretch; on resume the motion goes on
  from the pose held, with no rewind and no jump. *(user, 2026-10-21)*
- Fetched frames are cached on the viewing machine and are never deleted
  automatically; a cache app in the right panel manages them. *(user,
  2026-10-21: "for cache. u can add an app (right side bar) for cache
  management as by default cache dont delete"; "once its cached I wish the
  playing of md is smooth")* The demand in full is in `frame-cache.md`.

## Behaviour

- **A file that holds a run opens as the run**, by its path alone, in Python, the shell and a feature's `dev`: every frame, in
  order, each in its own cell where the cells differ. `kind="structure"` opens one frame. (`tests/test_open_run.py`)
- **The playback curve is evaluated on the card** from four bound frames
  (the `weights` uniform). A data frame costs one upload of `sites × 4 × 4`
  bytes and a draw. **It is drawn on every display frame, however late the
  renderer is**: a display frame that crosses a data frame draws once whatever
  it draws, and the weights cost nothing beside the frame. Until 2026-10-21 a
  renderer under 90 % of the rate asked drew frames outright instead
  (`155ef9b`, 2026-09-24), so a million sites at 30 frames a second
  stepped from frame to frame. *(user, 2026-10-21, the demand above)*
- **A fetched frame is composed into the buffer its texture uploads**, and a
  frame whose every group is held is placed alone, never first copied from the
  reference frame. It does not grow with the lattice repeat or the bond count,
  because a row carries a site index rather than a position. *(decided
  2026-10-21)*
- **A large run is composed off the page's thread, and the playhead never
  spirals** (`frame-composer.md`): from 65,536 sites a worker composes each
  frame into the texel buffer its texture uploads; at most one such frame is
  uploaded a present; the playhead moves on at most a data frame a present,
  only onto frames on the card, and while the next is composed it stands at
  the end of its gap, with no spinner. *(decided 2026-10-22)*
- **Which of the four textures a frame is in is not its part in the curve.**
  A played sequence puts each frame it needs in whichever texture already
  holds it, writes only a frame none holds into one the picture no longer
  needs, and gives the shader each texture's weight (`playbackFor` in
  `viewer/playback.ts`, `put`/`weigh` in `gl/positions.ts`); a tween is two
  of those weights, and the shader reads only textures weighted above zero.
  Only `from` is full size from the start: the three others are one texel
  until a frame is first written into them, so a scene that never moves holds
  one frame of positions, not four (54 MB at a million sites).
  A pose solved on the CPU (a rigid unit turning) goes into a texture neither
  endpoint is in, so both are still there for the next ordinary step. A
  followed track's cavities fill their own textures slot for slot
  (`companionOf`). *(from code, 2026-09-30)*
- A sequence reads its frames through `Frames.frame(index)`, never out of
  `frames.positions` by offset.
- **A polyhedron's corners are sites, not points.** Which atoms are corners and
  which faces join them is solved once on the reference frame, as bonds are;
  each corner is sent as `[site, i, j, k]` (`corners`, beside `vertices`), and
  the hull's vertex shader reads the three sites of its triangle from the bound
  frames and rebuilds the face and its normal. A scene written before
  `corners` existed draws its hulls where they stood. *(from code, 2026-10-12)*
- **Each scene's playback weights are its own.** The curve's four weights are
  one vector per driver, handed to that scene's materials; every pane of a
  split runs in one document, so a vector shared at module level was every
  pane's. *(from code, 2026-10-02)*
- **A scene rebuilt while playing stands at the frame on screen at once.** A
  cut plane, or periodic context off, places a playing sequence again at every
  frame, and the rebuild hands over a new driver whose textures hold the
  reference frame. The new driver draws, before the rebuild returns, what the
  old one last drew: the same frames, the same phase, chord or curve
  (`Playback.standing`, `drawStanding`); a fetched run's new driver starts
  from the buffers the old one's textures held (`Playback.handOver`), not
  from frames composed again. The frame the clock last drew
  outright is also remembered with the driver it was drawn through.
  *(from code, 2026-10-02)*
- **Streamed runs**: a `cavitas.Trajectory` too large to embed is streamed
  (`viewer/streams.py`, `web/src/state/stream.ts`). `frames.positions` is then
  the first frame only, and `frame()` composes the rest from the pyramid and
  the chunks that have arrived.
- A texture holding a fetched frame is named by the frame and
  `stream.version(frame)`, so a frame is written again when more of it arrives.
- A chunk carries its tiles' boxes beside its sites, and so does a texture
  written from a fetched frame (`Positions.boxes`), so the detail plan never
  passes over a million sites to learn where its bricks are.
- A molecule is drawn on its own path through the periodic images, which the
  kernel walks once in the background (`FrameStream.walk`). A chunk quantizes
  each tile in its own box, so a guest far from the rest of its group loses
  nothing.
- The rail's cuts come a block at a time (`gaps` pieces).
- **A chunk spans a block, or fewer frames for a large run.** A block is 64
  frames; a run of more than 174,762 sites is sent in chunks of a power of two
  fewer frames, so one chunk of every group costs the page at most 64 MiB
  (`CHUNK_SET_BYTES`; 8 frames at 1.1 M sites). Every chunk of a block is
  quantized in its tiles' boxes over the whole block (`_extent`), so a frame
  decodes to the same values whatever a chunk spans. *(from code, 2026-10-21)*
- **On the wire** a chunk is its 16-bit deltas, every low byte and then every
  high byte, gzipped by its Huffman code alone, and served with
  `Content-Encoding: gzip`, so the browser's network process inflates it rather
  than the page's own thread. A piece still in gzip's wrapping is inflated by
  the page. *(from code, 2026-10-21)*
- **The page keeps a chunk in 16 bits**, six bytes a site a frame, and turns a
  frame into angstroms only when it is drawn (`state/stream-pieces.ts`). What
  it draws is the `Float32` value the decode on arrival gave, to the bit.
  *(from code, 2026-10-21)*
- **The curve is continuous where two chunks meet.** A frame decodes to the
  same values whichever chunk carries it, and the plan asks, with the chunk
  under the playhead, for every chunk the curve's four frames lie in: two
  behind the frame aimed at and one past it, in the direction of play. A frame
  drawn from the preview at one end of a chunk would kink the curve there.
  *(user, 2026-10-21: "make sure that between chunk the spline fit is
  continusous")*
- **What the page holds is bounded by what the playhead needs.** Every chunk,
  pyramid block and composed frame is counted. The bound is the chunk under the
  playhead, the chunks behind it the curve reads, and a second of playback ahead of it at the pace the playhead has
  been moving (at least the two frames the next gap's curve reads, sixteen chunks at most: at one frame a chunk,
  past 5.6 M sites, one chunk left M4 waiting on frame 2 for good, 2026-10-23), for the groups drawn in
  detail, plus one pyramid block a level and the composed frames: never under
  256 MiB, never over the device's ceiling (a sixteenth of `navigator.deviceMemory`, between 256 MiB and 1 GiB,
  `state/stream-limits.ts`; 1 GiB on every device before 2026-11-29). **A looping run whose every chunk fits under
  that ceiling is held whole** (`holdsWholeRun`), so every pass after the first
  plays from what is held: M2 holds about 530 MB against a 729 MB bound on a 16 GB machine and asks
  for nothing more; under 16 GB it replays from the frame store. Until 2026-10-21 the bound at rest was 357 MB, five of
  its eight chunks, so each pass fetched again what the last had dropped. A loop the browser's store keeps whole is
  asked for as the page opens; a window read back from the store was measured and could not be fed (`frame-cache.md`). Composed frames are six, fewer for a large run
  (64 MiB of them), never under four, since a curve reads four.
  *(from code, 2026-10-21)*
- **It buffers ahead of the playhead, as a video does** (`state/stream-plan.ts`).
  The plan asks, in this order, for the coarsest pyramid level, the chunk under
  the playhead, the chunks the curve reads (one frame past it, two behind), the
  chunks ahead in the direction of play as far as the bound holds them, then
  finer pyramid levels and the rail's gaps. What the plan asks for is never
  given up for room. When the bound is reached, what goes first is what the
  plan does not ask for, farthest from the playhead first, and everything
  behind it before anything ahead of it, chunks and pyramid blocks alike
  (`remoteness`). So what is just ahead is never starved by what was fetched
  before it, and what was played stays held as long as there is room:
  scrubbing back over it is exact at once. Until 2026-10-21 the pieces used
  longest ago went first, so a piece fetched ahead could go before one just
  played. *(decided 2026-10-21, for the demand above)*
- **In a loop the run's head lies ahead of its tail** (`Aim.loop`, told by the
  playhead's `waits` each tick): the chunks ahead of the last are the first,
  and what goes first is what was just played, everything counted forward
  around the loop (`chunksWanted`, `remoteness`). A wrap is a pace of one
  frame, not a seek. Until 2026-10-21 nothing past the last chunk was asked
  for, so a loop whose first chunk had gone held on its last frame, saying
  `Buffering`, for as long as it was left (M2: 27 s, until the check ended).
  *(user, 2026-10-21)*
- **The seam uploads no more than any other step.** While the last two frames
  play, the first two are written to the card, one a data frame, into
  textures the picture does not read (`Playback.stage`); the cut to the first
  frame then writes only the third. *(decided 2026-10-21)*
- **A seek follows the new position at once.** A request in flight that the
  new plan does not ask for, and that lies behind the playhead or more than a
  chunk past what it asks for ahead, is cancelled (`AbortController`), so its
  connection goes to the frame under the new playhead first; the coarse
  preview is drawn at once, as before. The kernel's server takes a page
  hanging up mid-answer as the end of the connection, not as an error
  (`serving.py`). *(decided 2026-10-21)*
- **After a seek the fetch unit is the frame.** "a drag syncs to the new
  position as in a video"; at 2 MB/s a chunk of every group of 1.1 million
  sites is 8 frames and about 42 MB, 21 s, where one frame is about 6.6 MB,
  3 s. *(coordinator's throttled run, 2026-10-21)* While the frame under the
  playhead is not exact, the plan asks for that frame alone, one request a
  group (`frame/<frame>/<group>`), and nothing else but the coarsest pyramid
  level; every request in flight not over that frame is cancelled. Once the
  frame is exact the plan asks for its chunks and buffers ahead as above. The
  page asks the browser for up to 64 pieces at once (`IN_FLIGHT`); the browser
  sends six at a time and queues the rest, so the link stays busy while the
  page draws. A
  single frame is quantized in its tiles' own boxes at that frame, so the
  kernel places that frame and no other (a block's boxes would cost the
  block's 64 frames); it decodes to within a quantum of what its chunk gives
  (about 0.1 mÅ), and the chunk replaces it when it arrives. *(decided
  2026-10-21)*
- **The kernel builds chunks and frames one at a time** (`_building`), and
  skips a request whose page has hung up while it waited its turn, so a drag
  that cancels pieces faster than they are built costs only what is still
  wanted. A pyramid or gaps block, seconds of work at a million sites, is
  built beside that line, never in it: in it, one level-0 pyramid block held
  every chunk back while playing after a scrub. A block's
  tile boxes are kept apart from the built pieces (32 MiB, `EXTENT_BYTES`):
  in the 128 MiB of pieces a scrub pushed them out, and every chunk after it
  rebuilt its block's 64 frames. *(2026-10-21)*
- **Playing waits while buffering** (`state/playback-buffer.ts`). The playhead
  moves on from a frame only when every frame the picture reads on the way to
  the next has arrived: the frame, the next, and the curve's frames either
  side. Otherwise it holds on the frame it stands on, drawn alone, and a
  loading ring stands in the top-right corner's row, filling as what it
  waits for arrives (`BufferingBadge`, `PlaybackState.buffering`,
  `../panel/effects-badge.md`), unless the store keeps all it waits for
  (`frame-cache.md`): then it holds with no spinner. A wait that begins part of the way through a
  step keeps that pose on screen and the time owed to it, so the motion goes
  on from there: neither back to the frame nor on to where the wall clock
  would have put it. Held, it
  moves on once it may move on and every frame from the one behind it to a
  second ahead at the rate asked has arrived, or to the end of the chunk the
  next frame lies in where that is fewer frames, so a slow link plays each
  chunk as it arrives: at 2 MB/s and 1.1 million sites, 8 frames every 21 s,
  which is what the link carries. Until 2026-10-21 evening it waited for the
  chunk under it and the next, twice that. A hand on the rail is never held: taking hold of it ends
  the wait, and a drag draws previews at once, as before. A playhead that was
  put on a preview by hand and then played waits on that frame until it is
  exact. *(decided 2026-10-21, for the demand above)*
- **It waits for its layers the same way** (`state/layer-wait.ts`): a layer read a frame at a time (`../engine/layers.md`)
  holds the playhead before a frame it has not got, and once held until the few read ahead have come too. The spinner says
  so once such a wait has lasted 300 ms. In a run whose cell changes the layers stand on the frame whose scene is drawn, not
  on the one the list has moved on to.
- **The timing contract.** The clock still advances at the rate asked and
  drops frames rather than slowing when the renderer is late, but a fetched
  sequence moves on at most a data frame a present (above); the one thing it
  waits for is a fetched sequence's frames. While it waits it owes no more
  time, draws no new in-between and counts no rate, so it moves on from the
  pose it held at the rate asked, as a video does once its buffer has filled, rather
  than jumping to where the wall clock would have put it. A tick that would
  cross frames that have not arrived stops at the last one that has
  (`advance` returns the steps taken). The probe (`lib/probe.ts`) records each
  tick's steps actually taken, and each start and end of a wait (`waits`), so
  a check of the rate counts the time not spent waiting. A split's panes wait
  together on one frame (`../split/playhead.md`). *(decided 2026-10-21)*
- **The rail shows what is buffered**: a light band along the track, under the
  played weight, over every run of frames whose every wanted group is held
  (`FrameStream.buffered`), as a video's buffered bar. It is a display, not a
  control, and the rail draws again only when that set changes. A split's page
  rail shows none: its panes' runs are their own. *(decided 2026-10-21)*
- A test may set the bound (`window.__CAVITAS_STREAM_BUDGET__`, bytes, before
  the page loads), so a run of tens of thousands of sites fills it while
  SwiftShader draws it fast.
- **The kernel reads what a chunk needs.** A chunk reads and places only its
  group's sites, its frames together; a molecule's path is walked a frame at a
  time from its atoms alone, never from a slice of whole frames. What the
  kernel keeps built is bounded at 128 MiB (`CACHED_BYTES`), and a stream is
  served for as long as a view holding it lives: the registry holds it weakly
  and its walk stops when it goes. *(from code, 2026-10-21)*
- **A preview says it is one.** While a frame the picture weighs is not exact
  (`FrameStream.exact`, for the groups drawn in detail), the effects badge
  (`spec/panel/effects-badge.md`) lists `Preview, data arriving`; the line
  goes with the first draw whose frames are all exact. The driver says so on
  a change only (`PlaybackScene.previewed`, `usePlayback`'s `preview`). What
  is drawn is unchanged. While playing waits, the spinner says so instead and
  the line is not listed. *(decided 2026-10-21; until the video design the same day, the
  playhead did not wait and drew previews)*
- **A picture waits for the frame to be exact.** Every picture goes through the
  viewer's `screenshot` (the panel's Save PNG, `window.cavitas.capture`, every
  Python still), which waits on `whenExact` (`state/playback.ts`) until the
  picture drawn is not a preview, and is refused after 120 s with
  `Frame N is still a preview after 120 s: not all of its pieces have arrived
  from the kernel, so no picture was taken`. The panel shows the refusal as
  its notice, or in the save dialog. `settled()` does not count a preview as
  rest. *(decided 2026-10-21, for the demand above)*
- **What a streamed run costs the link.** About 4.7 to 5.3 bytes a site a
  frame on the wire; a frame is the site count times that, and exact playback
  needs that times the rate (1.1 million sites at 12 frames a second: about
  62 MB/s). At 2 MB/s with every atom drawn in detail: 10⁴ sites, 47–53 kB a
  frame and the 64-frame pieces under the playhead in 1.5–1.7 s; 10⁵ sites,
  0.47–0.53 MB a frame and 15–17 s; 10⁶ sites, 4.7–5.3 MB a frame and the
  8-frame pieces in 19–21 s. The reference's (`docs/reference.md`) "Playing a sequence of frames"
  carries the table. *(from code, 2026-10-21)*
- A streamed run's cavities are not followed; that would be one search a frame.
  A page asking for them is refused by name.
- **A split holds each sequence once.** Every pane plays its own frames in
  the split's document and draws them into the page's canvas, so a large or
  fetched sequence costs a split pane what it costs a lone viewer. Until
  2026-10-01 the page also held a window of each notebook pane's frames
  (`WHOLE_BYTES`, `WINDOW_BYTES`, `viewer/gl/remote.ts`), sent across by the
  sandboxed pane, to draw its own copy; that copy is gone.
- **Fetched frames are kept on the viewing machine** (`frame-cache.md`).
  Every piece is written to a browser store as it arrives and asked of the
  store before the kernel, filed under the run's `RunId` and its locator; the
  in-memory hold above keeps its bound, and nothing removes a kept piece but
  the Cache app (`../panel/cache-tab.md`). *(decided 2026-10-21, for the
  demand above)*

### Smooth motion

*(user, 2026-11-07: "I can see structure shaking"; "make this an option in the structure setting, and default turned
on"; "I believe the shake is data problem because CO2 and framework shake together"; "use the unit cell as reference
and normalized atom position based on unit cell, which then we suppress unit cell shake"; "its not using the first cell
as we allow unit cell change, just use spline fit with some dampening to avoid frequent vibration"; "remove ur average
molecule posiiton thing, replace ur original design to my design completely")* A barostat redraws the cell about its
mean at every saved frame (md_N10: the a length steps 0.158 Å rms a frame, as large as its whole spread), and every
atom, guest and framework alike, moves with it.

- **The cell is the reference.** Each atom keeps its own fractional coordinates of its frame, exactly as read; nothing
  about an atom or a molecule is averaged across frames.
- **The cell is fitted over the whole run by a damped smoothing spline**: a Whittaker smoother (a discrete smoothing
  spline, the one a followed cavity's path is fitted with, `web/src/engine/smoother.ts`; Eilers 2003,
  [doi:10.1021/ac034173t](https://doi.org/10.1021/ac034173t)) of each lattice component, with
  lambda = (damping / 2 pi)^4, so a change of the cell faster than the damping, in frames, goes and a slower one stays.
  A cell that grows or shrinks is followed; a steady drift is kept exactly. The cell is not pinned to any one frame's.
- Where: `rust/cavitas-scene/src/smooth_frames.rs` (`fitted_cells`, `in_cell`); the app asks `seek_file` for a frame
  with its damping (`web/src/lib/cell-damping.ts`), and the frame a run opens on is asked for again, so the loop back
  to it does not jump. A frame's box, periodic context and cavity spheres are in the fitted cell too.
- **Structure › Motion**, last in the tab and shown only while a series of frames is drawn (a trajectory or an
  animation; user: "move the option to the end and only visible when plotting a series of frames"): `smoothMotion` (on
  by default) and `smoothMotionDamping` (10 frames by default, 10 to 200; user, 2026-11-07: "default ... with motion
  dampening with 10 frame"). Python: `smooth_motion=`, `smooth_motion_damping=`. A
  series whose cell does not change is drawn as read, and the fold says so.
- The file, the document's own numbers and exports keep the numbers read (`export.rs` asks for damping 1).
- Measured on md_N10 (`frame_documents`, damping 40): the cell's largest edge change a frame, rms, 0.167 Å as read,
  0.008 Å fitted. Every atom's fractional coordinates are the file's to 1e-15. What still moves is each atom's own
  vibration about the cell: 0.27 Å rms a frame; the whole structure's common step is 0.013 Å rms.

## Never

- Reading a frame out of `frames.positions` by offset. For a streamed run that
  array is only the first frame.
- Evaluating the in-between on the CPU for a large scene.

## Status

- Not met: a renderer under 1.2 GB at 1.1 M sites (`frame-composer.md`).
- Fixed 2026-10-12: the polyhedra stood at the reference frame while their
  atoms played. Their corners were world points baked from frame zero. On a
  NEB band (61 frames, 8 Al octahedra) a drawn corner stood up
  to 1.09 A from its oxygen at frame 60; with only the polyhedra drawn, frame 0
  and frame 60 differed in 0 of 74,115 hull pixels before and in 55,941 of
  74,131 after, and frame 60 played differs from the band built on image 60 in
  0 pixels.

- Fixed 2026-10-02: in a split, a drag during playback flashed every linked
  pane back to frame 0. *(user, 2026-10-02: "when I rotate the structure during video playback, the
  molecule flashes"; "我拖动最左边，但全闪。闪的意思的一下0frame一下当前frame")* The weights were one module-level vector
  since `cda5ae7` (2026-09-24), shared by every pane once `6452366`
  (2026-10-01) put all panes in one document. A pane redrawn for its camera
  alone weighed its own textures by the last pane's weights. Found in review.
  It was not what the user saw: see the next entry.
- Fixed 2026-10-02: the user's split still flashed after that, and so did a
  single View. Their panes had a cut plane on, carried in from another
  notebook by `syncSettings: "all"`, so every pane was rebuilt at every frame
  while it played. *(user, 2026-10-02: "when I disable cut the problem is
  gone")* A rebuilt scene stood at the reference frame until the clock's next
  tick drew through the new driver; the redraw a drag asks for in every linked
  pane, and the rebuild's own, landed in between. 08185e1 had only stopped the
  wait from lasting a whole frame. On the user's three formate bands with the
  cut on every pane, played under a drag: draws at frame 0 between two that
  are not, 22, 205 and 205 per pane before, 0, 0 and 0 after.
- Fixed 2026-10-02: a band with a cut plane, turned by hand while it played,
  made its guest flash. *(user, 2026-10-02: "when I rotate the structure
  during video playback, the molecule flashes")* The clock draws a frame
  outright when transitions are off, at the wrap, and when the renderer misses
  the rate, which a turn brought on. It remembered the frame as drawn and did
  not draw it again through the rebuilt scene's driver, so until the next frame
  every draw showed the reference frame. On a
  CO2 CI-NEB band, 31 frames with the frame card's cut and
  camera, `transition="cut"` and a drag: the CO2 stood back at an earlier frame
  in 141 of 505 draws before and in 0 of 627 after; with `"morph"`, 0 both
  times.
- Fixed 2026-09-30: every data frame of playback rewrote all four textures,
  since each was bound to one part of the curve and every part moves on at a
  data frame, 64 MB at a million sites where 16 would do. Measured on a
  24-frame band: float texture uploads per data frame 4.47 before, 1.24 after
  (one frame, and a followed track's cavities). The picture is unchanged:
  old and new builds pixel-identical at 36 in-betweens (curve and straight,
  a free arc and a turning molecule, visited out of order), where two
  in-betweens of the same gap differ by 137 and 1,874 px.

- A fetched sequence in a split is driven end to end only by
  `stream-split.test.mjs` (waiting and playing on together).

- Not met, 2026-10-21: a streamed million-site run's playback stays exact.

## Checks

- `web/scripts/stream-pieces.test.ts`: a chunk kept in 16 bits draws every
  frame's sites and boxes to the bit as the `Float32` decode on arrival did;
  fails with the span left in double precision.
- `web/scripts/when-exact.test.ts`: a picture goes ahead at once on an exact
  frame, waits while the picture is a preview and goes ahead once it is not,
  and is refused after its wait naming the frame.
- `tests/test_viewer_streams.py`: chunks of eight frames decode to the whole
  block's values; built pieces stay under `CACHED_BYTES`; a stream is not
  served once its view is gone; the minimum image equals the search of every
  image in a skewed cell.

- `tests/test_viewer_polyhedra.py::test_a_played_frame_draws_the_hull_of_that_frame`:
  an octahedron whose oxygens turn by 0.4 rad between two frames, polyhedra
  only. Frame 1 played differs from frame 1 built on its own in 0 pixels, and
  from frame 0 in more than a tenth of the hull; before the fix, 10,119 pixels
  differed from frame 1 built on its own.

- `web/scripts/split-playback.test.mjs` (in `pnpm test:scene`): a split of two
  16-frame bands.
  - Pane A set at frame 15, pane B at frame 0, A redrawn with a bare draw: A
    stands at frame 15 in 100 of 100 redraws; with the shared vector it stood
    at frame 0 in 100 of 100.
  - Both panes cut (a plane that keeps every atom), played under a drag: no
    draw stands at frame 0 between two that do not; 36 and 132 such draws
    without `drawStanding`.
- `web/scripts/playback-rebuild.test.mjs` (in `pnpm test:scene`): `band.html`
  with a cut that keeps every atom, played under a drag with transitions off
  and on. Where the walking guest stands in every draw, read from the textures
  that draw samples, never goes back by half a frame or more except at the
  wrap. Fails with 38 draws standing back, transitions off, without the fix.
- `web/scripts/stream.test.mjs`, driven by the slow tests in
  `tests/test_viewer_streams.py`, seeks and plays a procedural 100,000-frame
  run. What it checks holds whatever else the machine is doing, read from the
  page's own record (`lib/probe.ts`, `window.cavitas.probe()`, kept only when
  a test sets `window.__CAVITAS_PROBE__` before the page loads): a seek's
  frame is drawn in the next animation frame and becomes exact
  (`FrameStream.exact`); played from 14 frames before block 10 into it, a
  block nothing has touched, the playhead advances the frames its rate asks
  for (35 in 2.9 s at 12 a second) and every frame drawn had all its pieces
  (148 bound, 0 partial; with the next block no longer asked for ahead, 3
  partial, so the check can fail). With its chunks and single frames held back, frame 1285 is
  listed as `Preview, data arriving`, a capture asked for then resolves only
  after the chunks are let through, and the line goes once the frame is exact;
  all three fail on the bundle before 2026-10-21. The milliseconds (a seek drawn within 50
  ms, pieces within 400 ms, the display frame's median under 20 ms) are
  checked only by the `performance` test, which runs alone.
- `web/scripts/stream-plan.test.ts`: the plan's order, what goes first, the
  buffered runs, and when playing moves on and resumes; in a loop, the first
  chunks asked for ahead of the last and what was just played going first.
- `web/scripts/stream-pieces.test.ts`: aimed at a frame not held, the page asks
  for that frame alone first and its chunks only once it is exact; fails on
  f003018, which asked for the chunks at once.
- `tests/test_viewer_streams.py`: a single frame places that frame alone and
  decodes to within a quantum of its chunk; a block's tile boxes outlive the
  pieces scrubbed through after them (on f003018 the next chunk placed the
  block's 64 frames again); a request cancelled while it waited its turn is
  never built (f003018 had no line to wait in). The browser check that scrubs
  every frame and then plays passes on f003018 as well at 22,464 sites: the
  stall it guards against came from a kernel at a million sites.
- `web/scripts/stream-buffer.test.mjs`, driven by the slow test in
  `tests/test_viewer_streams.py`: the ALF cell 6×6×6 (22,464 sites), 2,048
  frames vibrating, played at 30 a second with the bound set to 32 MiB. A seek
  away from frames whose chunks are on their way cancels them (6 cancelled)
  and every piece of the new frame's chunk arrives before any of the old;
  played into a chunk held back, the badge says `Buffering`, the playhead
  stands within the frames that arrived, the probe records the wait and the
  resume, and no frame drawn while playing was a preview; with the bound
  full, playing on keeps fetching (about 40 MB in 9 s), the playhead crosses
  three chunks on exact frames and what is held stays within the bound; the
  rail's band covers exactly the frames that are exact; and a frame scrubbed
  back to inside the band is drawn exact at once. On 7012cc6 every check but
  two fails: nothing is cancelled, the old chunk's pieces arrive first, the
  playhead plays on through previews (253 of 309 frames bound), there is no
  `Buffering`, no wait recorded and no band. The two the old page passes are
  the resume after the chunks are let through and, with the same bound set by
  hand, playing on exact with the bound full: at this size the old
  least-recently-used eviction also keeps the chunk ahead, so that check
  guards the behaviour without having caught the old fault.
- `web/scripts/stream-split.test.mjs`, driven the same way: a split of two
  such runs of 1,024 frames, one pane's next chunk held back. Both panes say
  `Buffering`, nothing more is drawn while they wait, short of the frames held
  back; let through, both play on and no frame either drew was a preview. On
  7012cc6 the panes played on through 416 previews of 962 frames bound.
- `web/scripts/playback.bench.mjs`.

## Focused close-up playback regression (user, 2026-10-24)

Playback must not flash at `camera_angles=(180, 0, 180)`, `camera_offset=(48.7603, 88.6873, 54.2786)`, `camera_zoom=4.8373` for a million-atom MD run (1,107,392 sites, 64 frames). The fix must apply to general structures, including dense triclinic and disordered scenes, without pose-specific constants.
