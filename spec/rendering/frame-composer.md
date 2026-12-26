# Rendering: composing a fetched frame apart from the drawing

## Demand

- "the goal is overrall performance of MD is smooth and user dont notice cache
  spline and stuff and feel like the thing is damn smooth". *(user,
  2026-10-21)* Target: 30 presents a second, aiming at 60, at 1.1 million sites
  on the user's laptop (Chrome, D3D11). *(coordinator's brief,
  2026-10-22)*
- The design, agreed with the brief *(2026-10-22)*:
  1. compose off the main thread, the page only uploading and drawing, with no
     frame-sized loop left on it, shown by a counter;
  2. at most one new position frame uploaded a present;
  3. a clock that never spirals: a frame the curve needs and the composer has
     not finished holds the playhead at the newest composed pose, keeping its
     phase, with no jump back, and it catches up at the data rate, never by
     skipping a curve's window at once. The curve is evaluated every display
     frame, a wait for the network pauses under the spinner, the loop's seam
     is a plain cut, and a wait for the local composer shows no spinner;
  4. memory: a renderer under 1.2 GB at 1.1 M sites is the target;
  5. the frame cache, the coverage pass and the WebGPU path keep working.

## Behaviour

- **Where frames are composed.** A streamed run of `OFF_THREAD_SITES` (65,536)
  sites or more is composed in a worker (`state/stream-composer.worker.ts`); a
  smaller one on the page's thread, where a seek draws its frame in the next
  animation frame.
  Either way the same hold composes (`state/stream-hold.ts`), and a test may
  choose with `window.__CAVITAS_COMPOSER__` (`"worker"` or `"page"`). A page
  that cannot start a worker composes on its own thread. *(decided
  2026-10-22)*
- **The worker holds the pieces.** The page fetches every piece as before and
  hands a chunk or a frame alone over to the worker (transferred, not copied);
  the worker reads it in the bytes it came in (`readChunk`'s `inPlace`). The
  page keeps what each piece covers and costs, so the plan, the bound, the
  eviction, `exact` and the rail's band are decided on the page as before
  (`stream.ts`). A pyramid block is copied: the page keeps it too, for a frame
  no buffer holds. The frame store writes a piece it had not written yet from
  the worker's hold, packed there (`HeldPiece.bytes`, possibly a promise), at
  once if memory gives the piece up before its turn. *(decided 2026-10-22)*
- **A frame comes back as the buffer its texture takes.** The page lends the
  worker a buffer, the worker composes the frame packed into it (below) with
  its tile boxes and transfers it back, and the driver makes it the texture's
  frame (`Positions.adopt`, `stage`). The buffer a texture lets go is lent
  again (`state/stream-texels.ts`). Frames are asked for two at a time, the
  ones the picture reads first, then three past them in the direction of play
  (`onward`), and at most 32 MiB of them (`SPARE_BYTES`, never under three
  frames) wait off the card, counted at what each buffer holds: 6 bytes a site
  and 32 a tile packed, four at 1.1 M sites; 16 bytes a site where the page
  composes. A packed frame carries no floats (7.7 of 25.4 MB at M2): a
  texture's floats are its own, written from the packing only when wanted
  (`floatsOf`: a whole upload, an export, `Positions.data`); a reader on the
  CPU decodes xyz (`decodeXyz`); a preview is composed as floats in the
  worker's own array and packed. A hold keeps one `memberTile` a group.
  *(decided 2026-10-23, for the renderer's memory)* Past the points path's
  threshold this is what lets a 10.1 M-site run play: a buffer counted with
  its floats was 223 MB there, and four of them left the 1 GB bound no room
  for a frame's pieces, so none became exact and M4 never played. A run read
  whole (`local-playback.md`) hands the worker no first frame, and a frame not
  held whole is not composed. *(decided under delegation, 2026-10-23; "Packed
  is fine")*
  A frame is named by what had arrived of it (`FrameStream.version`, which a
  frame whose every group is held no longer owes to the pyramid), and one
  that changed while it was composed is asked for again. *(decided
  2026-10-22)*
- **At most one such frame is uploaded a present** (`Playback`'s `mayBind`,
  timed by `document.timeline.currentTime`, so a clock tick, a redraw at rest
  and a composed frame's arrival count against the same present). A rebuilt
  scene starts from the buffers the old driver's textures held
  (`Playback.handOver`), its one exception. *(decided 2026-10-22)*
- **The clock**, for a run composed off the page's thread
  (`viewer/drive-frames.ts`, `Composing.ready`, `Playback.prepared`); one
  composed on the page's thread has its frames at once and drops frames, as an
  embedded run does. While the frames under the playhead are not all on
  the card (a play begun, a frame that changed as its pieces arrived), the
  picture stays as it is and no time is owed; the one upload of the present
  goes to the frame lacking, into a texture holding none of the frames asked
  for and, where one is left, none the picture on screen reads. Then the playhead moves on at most one data frame
  a present, and only onto a gap whose frames are on the card or take the one
  upload. Where the next frame is not composed, it stands at the end of its
  gap (phase 1, the next frame exactly) and owes no more than that; once the
  frame is there it moves on, the time past the gap dropped, at the rate
  asked. A late present therefore slows the motion rather than skipping it,
  and never draws a chord where the curve was drawn. A frame not yet arrived
  from the kernel is not asked for here: playing waits for it under the
  spinner (`state/playback-buffer.ts`), as before. *(decided 2026-10-22)*
- **Readers on the CPU** (a pick, a still's coordinates, a scene rebuilt while
  playing) get a frame `sites × 3` from the buffer on the page holding it as it
  stands, or as it stood when it was drawn; a frame no buffer holds is the
  pyramid's preview, composed on the page (`cpuFrames`). *(decided
  2026-10-22)*
- **A frame composed in a worker reaches the card a slice a present.** The
  frame the next gap lacks (`Playback.prepared` with `ahead`, asked by
  `Viewport.tsx` for the gap after the playhead's) is made the buffer of a
  fifth texture no shader reads (`Positions.stage`), and sent in equal
  slices over the presents left before its step, less the step's own where two
  or more are left *(2026-11-29, `md60.md`: whole a present before its swap)*, one `texSubImage2D` of
  whole rows a present (`Positions.trickle`, `gl/slice-upload.ts`). The
  presents left are the time to the step on the playback clock over the
  present cadence (the median of the last nine presents, taken a tenth
  slower), this one included (`viewer/drive-frames.ts`, `Composing.ready`'s
  `presents`): at 60 presents a second and 30 frames, 8.85 MB a present for a
  1.1 M-site frame. A slice is never over `SLICE_BYTES` (9 MiB). *(coordinator,
  2026-10-22: "deadline-aware slicing")* At the step that texture takes the slot's place
  (`Positions.swapIn`): every material under the subject reading the slot's
  texture is pointed at it (`rebindUnder`, `Positions.onSwap`), and the page
  uploads nothing. A present has one slice or one whole frame of upload work,
  never both (`viewer/playback-staging.ts`); a swap, uploading nothing, is
  its one bind. The loop's head is staged the same way (`Playback.stage`).
  A frame not sent whole when its step is due holds the pose at the end of
  its gap, as a frame not yet composed does, and is counted a missed
  deadline: at presents of 36 ms a 17.7 MB frame takes two, about 14 data
  frames a second. The probe records the presents, each slice's call time
  and bytes, and the missed deadlines (`lib/probe.ts`); `window.cavitas.playbackReport(from)`
  sums them with the clock's drift against the rate asked. A seek, or a frame drawn
  at rest, is still uploaded whole in one present, and one the run stopped part
  way through sending has its other slices sent at once (`Staging.finish`). `window.__CAVITAS_UPLOAD_SLICE__`
  (bytes), read once at boot, sets another slice, for measuring. *(decided
  2026-10-22)*
- *(2026-11-29)* While WebGPU draws, a slice's bytes are copied into mapped staging buffers and moved to the card by a
  submitted copy (`gpu/staging-ring.ts`), `writeBuffer` taking only what no ready buffer holds (`md60.md`, "Pipelined
  presents").
- *(2026-11-29)* While WebGPU draws, the slices go to WebGPU's card the same way (`Drawer.stageSlice`,
  `gpu/stage-upload.ts`): a packed frame's texels into a scratch buffer of their own, its tiles and one decode into the
  buffer that will mirror the texture at the last slice, a float frame's rows straight into that buffer; the mirror
  carries the stage's token (`userData.stagedAs`), so the present that swaps the frame in uploads and decodes nothing.
  Before, WebGPU took no slice and the whole frame went on the present that first drew it. Any other write to the
  texture drops the token and it is sent whole. With `__CAVITAS_CHECK_DECODE__` the buffer is read back when first
  drawn and its largest error recorded, as a whole upload's is.
- A points scene takes no slices: its own path sends its frames packed and reads
  them so (`points/frames.ts`), and a frame decoded ahead for it would stand on the
  card at 16 bytes a site, read by nothing.
- **A frame composed in a worker goes to the card at eight bytes a site.**
  *(coordinator, 2026-10-22: "per-frame integer quantization, 8 B a site
  instead of 16")* The packing rides in the frame's buffer after its floats
  (`viewer/gl/packed-positions.ts`): per tile (the stream's 8 Å bricks of the
  first frame, or a molecule) an origin and a span on each axis, float32; per
  site three 16-bit integers, 65535ths of its tile's span from the origin, six
  bytes a site, in the order of the run's groups (`groupSites`), not of its
  sites. A streamed frame holds every site, so presence is not packed. A frame
  every group of which is held as a chunk (every frame played from memory) is
  packed as the chunk holds it: a chunk keeps each of its group's sites as a
  16-bit place in its tile's box over the chunk's frames, member after member,
  so the worker copies each group's run of integers whole and the box
  (`PieceHold.composePacked`, `placePacked`) and writes no float. The card puts
  each site back in its place as it decodes: WebGL's pass reads each site's
  place in the groups' order from a texture made once a run (`orderOf`), and
  WebGPU's compute pass runs over the groups' order and writes each site's
  place. *(decided 2026-10-23)* *(decided 2026-10-23, coordinator: "make
  the pack cheaper ... so a site is written once as u16 instead of float then
  u16")* Its floats are those integers decoded as `placeChunk` decodes them,
  written on the page only when something there reads them (`ensureFloats`):
  a reader on the CPU (`texels.frame`, `Positions.data`, a site under the
  pick, `pendingSite`), an export, or WebGL uploading the frame whole
  (`floatsBeforeUpload`). Any other frame (a pyramid preview in part) is
  composed as floats and packed from them: the origin the least coordinate of
  its sites at that frame, the span its extent, from the frame's tile boxes
  (`PieceHold.boxes`); a site outside its box is never clamped, the ranges are
  measured and the frame packed again. `window.__CAVITAS_PACK_FROM_FLOATS__`,
  read once at boot, packs every frame that way, to measure.
- **One worker is kept.** Sharding chunks across workers (each
  chunk index k to worker k mod N) would give each worker one chunk span of
  frames in eight; played in order, the frames asked next are in one span, so
  one worker composes at a time unless the window holds a span ahead, more
  frames than M2's three off the card. *(decided 2026-10-23)*
- **A buffer let go is composed into again.** At M2's limit of three frames
  off the card (`stream-texels.ts`), the buffer a swap let go was refused while
  two frames were being composed, and the next frame was composed into a new
  28 MB buffer, made in the worker and collected on the page. One buffer beyond the limit is kept to compose into. *(decided
  2026-10-23)*
- **A cold page at its limit still plays.** A ready frame that changed since it
  was composed (its pieces still arriving) is given up for a buffer as one not
  wanted is: kept, three such frames, all wanted, at the limit of three held
  the window shut for good, and playing held every present. *(2026-10-23)*
  The slices send the integers into an integer texture of the staging's own
  (R16UI, the float texture's width, three rows a row); once the last row is there a pass on the card decodes them into
  the staged texture's float storage (`gl/slice-upload.ts`, raw WebGL, three's
  state reset after it), so every shader reads floats as before and decodes
  nothing itself, the Catmull-Rom weights applied to decoded frames. WebGPU
  sends the same integers and decodes them in a compute pass into the storage
  buffer that mirrors the texture (`gpu/unpack.ts`). The per-frame tile table
  (32 bytes a tile, 1 MB at M2's 32,768 tiles) goes with the last slice. A
  card that cannot draw into a float texture (no `EXT_color_buffer_float`)
  is sent the floats whole when it draws. *(decided 2026-10-22: decoded by a
  pass before the draw rather than in every material's shader, so no shader,
  sampler type or WebGPU binding changes, and the companion textures of the
  followed cavities, which stay float, never meet a material compiled for
  integers.)*
- **The error.** A site is off by at most half its tile's step on each axis,
  `extent / (2 × 65535)`, and the float32 rounding of the decode. On M2, read
  back off the card after each decode (`window.__CAVITAS_CHECK_DECODE__`,
  `probe.decoded`), 515 frames: the largest error 0.084 mÅ against a half step
  of 0.084 mÅ (ratio 1.06 with the rounding); on the 22,464-site run, 385
  frames on WebGL and 38 on WebGPU, 0.063 against 0.062 mÅ. The one-pixel
  rule (`full-view.md`): 0.084 mÅ is a device pixel only where a pixel covers
  0.084 mÅ, a view 0.17 Å across on 2,000 device pixels. Where a device pixel
  at the rotation centre is finer than a frame's half step, the frame is
  drawn from its floats (`exactUnder` in `Viewer.draw`). A tile holding a
  molecule that crossed a cell face spans the cell: a step of 3.8 mÅ in a
  252 Å cell, a pixel on 2,000 device pixels 3.8 Å across. M2's coordinates
  wrap (11,614 sites step more than half the cell between frames, read from
  `coords.npy`), yet its composed tiles' boxes stay at 11 Å, the stream
  composing each frame from frame 0. The curve through four decoded frames is
  within the sum of its absolute weights (at most 1.25) of half a step of the
  exact curve, a wrapped molecule's tile included
  (`web/scripts/packed-positions.test.ts`): nothing tears that the floats do
  not tear.
- **Exact where it must be.** Readers on the CPU (a pick, a reader's frame,
  `Positions.data`, a rebuilt scene's hand-over) read the floats, written from
  the integers when they are read, the same floats composing writes. An exported picture (`Viewer.picture`,
  `tiledPicture`) makes every decoded texture exact first: uploaded whole from
  its floats, WebGPU's mirror written again. Playing on afterwards sends packed
  frames again.
- **WebGPU** mirrors each position texture's buffer into its own storage
  buffer when the texture's version or its `userData.written` moves
  (`gpu/drawer.ts`), so a buffer adopted from the worker reaches it as it
  reaches WebGL. While WebGPU draws, no slice is sent to WebGL: a staged frame
  is mirrored at its swap, packed where it was packed, and WebGL uploads its
  floats whole if it ever draws it. A position buffer no texture reads any
  more is kept for the next one (two at most), so a swap creates no buffer.
- **Rows a frame did not draw are uploaded after it** (`gl/renderer.ts`,
  `rows-upload.ts`), one mesh a task, so the page lets them go as it does a drawn
  mesh's. A mesh every row of which is too small to draw (M2's whole
  structure at 320 × 200) was never drawn, and its rows stayed on the page:
  196 MB for M2's atoms and bonds in the runs composed in a worker. They are
  on the card from then on, as a drawn mesh's are. *(decided 2026-10-22)*
- **The counter.** The probe counts every walk over a frame's sites on the
  page's thread by what for (`mainLoops`: `compose`, `decode`, `pack`,
  `frame`); played from memory off the page's thread, each stays where it
  was.
- **Each present is measured, with a probe** (`lib/present-profile.ts`,
  `playbackReport().perPresent`): the page's milliseconds by phase (`tick`,
  and within it `ready`, `advance`, `between`; `draw`, and within it `plan`,
  the detail plan and everything before the render, and `render`, its
  submission; `upload`, the slices sent; `arrival`, a composed frame taken in;
  `submit`, WebGPU's), and the card's by pass where the browser times passes:
  on WebGL (`EXT_disjoint_timer_query_webgl2`) the whole render and, on
  alternate frames, its coverage pass alone (one query at a time), the decode
  of a packed frame and the curve pass; on WebGPU one frame in four, pass by
  pass. *(coordinator, 2026-10-23)*
- **The curve evaluated once a present**, for a measurement
  (`window.__CAVITAS_CURVE_PASS__`, read once at boot; WebGL only;
  `gl/curve-pass.ts`): a pass on the card writes the four frames weighed into
  one texture, and the atoms, the cell, the plane's sheet and the hulls are
  drawn from it as a still frame is, reading one position a site rather than
  four. The followed cavities keep their own four.

## Never

- Uploading a 1.1 M-site frame in one `texSubImage2D`: 17.7 MB, more than
  Chrome's transfer buffer, so the page waited on the GPU process
  (`CommandBufferProxyImpl::WaitForToken`) once an upload. Not fixed by half-float
  positions (0.25 Å steps at a 270 Å box), by RGB32F (ANGLE on D3D11
  converts it), nor by a pixel buffer object (the same transfer buffer).

- Composing a frame of a large fetched run on the page's thread while it plays,
  and binding every frame the curve reads in one late present.

## Status

- Not met: a renderer under 1.2 GB at 1.1 M sites. A window around the
  playhead read from the store, which would give up most of M2's 545 MB of
  pieces, was built and could not be fed (`frame-cache.md`).
- Fixed 2026-10-22: on WebGPU the playhead stood on the loop's last frame for
  good. The next gap's frames 0, 1 and 2 took the texture of frame 63, the one on
  screen, as the farthest from frame 0, and frame 63 took one of theirs back
  at the next present, for ever. Whether it got there depends on whether the
  loop's head was staged first (`Playback.stage`): in the model of the clock
  in `composed-playback.test.ts`, presents of 36 ms and a worker of 30 ms a
  frame got round, a worker of 45 ms did not, and a playhead started on the
  last frame never did. The upload now goes into a texture the picture does
  not read where one is left.
- Each slice call says what it did (`playbackReport().uploads.slowest`:
  whether its integer texture or the float texture's storage was made).

## Where it lives

- `web/src/viewer/gl/renderer.ts` and `rows-upload.ts` (rows a frame did not draw, uploaded after it).
- `web/src/state/stream-composer.ts` (where frames are composed, the worker's
  messages), `stream-composer.worker.ts`, `stream-hold.ts` (the pieces and
  the composing, wherever it runs), `stream-texels.ts` (buffers on the page,
  readers on the CPU), `stream.ts` (what is held), `viewer/playback.ts`
  (`mayBind`, `prepared`, `handOver`), `viewer/drive-frames.ts` (the clock),
  `viewer/gl/positions.ts` (`adopt`, `stage`, `trickle`, `swapIn`,
  `SLICE_BYTES`), `viewer/playback-staging.ts` (which frame is staged, one
  upload's work a present), `viewer/gl/slice-upload.ts` (a slice sent round
  three, a packed frame decoded), `viewer/gl/packed-positions.ts` (the
  packing), `state/stream-composer.worker.ts` (packs each frame),
  `gpu/unpack.ts` and `gpu/drawer.ts` (`userData.written`, the packed mirror),
  `viewer/gl/viewer.ts` (`exactUnder` before an export and where a pixel is
  finer than the error), `lib/probe.ts` (`mainLoops`, `presents`, `uploads`,
  `missed`, `decoded`, `playbackReport`).

## Checks

- `web/scripts/composed-playback.test.ts` (vitest): the clock, the driver and
  the texel window over a worker that answers in set milliseconds, presents
  every set milliseconds: a looping run goes round its seam from a playhead
  started on the last frame and with a worker slower than the rate asked,
  binding each frame about once; all four fail on 144607b, standing at frame
  63. With a card that records the slices sent, at 1.1 M sites and presents
  of 16.7 and 36 ms: at most one slice a present, every texture swapped in
  holds on the card all of what its buffer holds, each frame bound about
  once, and the rate asked at 16.7 ms presents (90 % of it), and of a frame
  per two presents at 36 ms.
- `web/scripts/packed-positions.test.ts` (vitest): every site within half a
  step of its tile's extent, a molecule wrapped across a cell face included;
  a box that leaves a site out measured again, not clamped; the curve through
  decoded frames within its weights of the exact curve; a 1.1 M-site frame
  staged packed, sent at eight bytes a texel in two slices, its floats kept.
- `web/scripts/webgpu-playback.test.mjs`, driven by the slow test in
  `tests/test_viewer_streams.py`: the 22,464-site run of 64 frames composed in
  a worker and drawn by WebGPU on SwiftShader, started on the last frame,
  goes round the seam within a few presents and plays on; 0 frames advanced
  on 144607b.

- `web/scripts/stream-composer.test.ts` (vitest): a chunk read in place holds
  what a copied one does; the page asks for two frames at a time and the next
  as each returns, takes a frame only as it stands, reuses the buffers a
  texture let go within its limit, and gives a reader the frame's xyz; the
  clock moves one data frame a present however late, stands at the end of its
  gap while the next frame is composed and goes on from there, and holds the
  picture, owing nothing, while the frames under it are composed.
- `web/scripts/stream-composer.test.mjs`, driven by the slow test in
  `tests/test_viewer_streams.py`: the 22,464-site ALF run told to compose in a
  worker, played from memory for 5 s: no walk over a frame's sites on the
  page's thread, at most one frame bound a present, no preview, no wait, no
  spinner, the curve on every present; a seek drawn exact a few presents
  later. On main before 2026-10-22 there is no worker and the first check
  fails.

## Packed upload failure (2026-10-24)

A packed WebGL decode is accepted only with a complete float framebuffer, no GL error, and a successful sample readback against the CPU decoder on its first real frame per context. A refused, corrupt or unsupported decode falls back to the existing whole-float upload before that staged frame becomes live. A driver may advertise a float-render extension and still fail to write the requested target; this must never present stretched geometry. No browser name or camera pose selects the fallback.

Idle refinement must prepare pending whole-float position uploads too, before its order probe and before each actual slice. Staging can change the textures while the playhead is held; a refinement must never upload their unwritten CPU buffers or display zero positions.

`web/scripts/refine-packed.test.ts` checks a failed packed upload at the order probe and a new staging between refinement slices. Both must draw decoded positions, including presence, before their first render.
