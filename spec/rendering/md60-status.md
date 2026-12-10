# Rendering: MD60 measured status

This file holds the Status of `md60.md` (the demand, behaviour and rejected designs are there; memory in `md60-memory.md`).

## Status


- Baseline, 2026-11-29, default settings, 1440 x 860 CSS px at ratio 1.5, playing and turning: far 31 fps (GPU
  17.4 ms a frame), close 17 fps (GPU 52.2 ms: shape pass 14.4, draw 36.7). Chrome 2.2 to 3 GB, server 1.3 GB.
- After plan items 1 and 2, 2026-11-29: far 33 fps (26 to 36 over six runs; GPU 16.8 ms), close 28 fps (GPU 32.2 ms:
  shapes 15.0, cull 9.1, seeds 4.8, drawn 1.8). Open: the shape pass and the cull test in the close view; the fog
  measurement on played frames (6.5 ms page time); the hidden WebGL context's 4x framebuffer (about 100 MB); one
  400 to 480 ms interval in some far runs, cause not found.
- After plan items 3 and 4, 2026-11-29: close 43 fps (39 to 43 over three runs; GPU 21.1 ms: positions 2.0, seeds 4.4,
  cull 9.4, drawn 1.8, shapes 0.2; page tick 5.1 ms, hooks 1.6), far 31 fps (29 to 36; GPU 19.2 ms). Card rows 9.5 MB
  far and 31 MB close (54 and 198 before), shapes 0.2 and 0.7 MB (18 and 101). Open: the culling test's pass over every
  row (about 4 to 5 ms close) until block boxes come from the stream's tile boxes; the 2 ms blend; repeats (copies)
  keep the stored-shape path; the page still holds every rows array (plan item 8).
- After hierarchical culling, 2026-11-29, measured off then on in one session: far cull 7.7 to 4.7 ms (GPU 17.8 to
  15.9), close cull 8.5 to 4.8 ms (GPU 20.3 to 16.1); far 35 fps both, close 43 to 45 fps. On a held frame the cull
  fell from 8.8 to about 3.5 ms far, 7.0 to about 2.5 close, and 9.6 to 0.8 with nothing on screen. The display rate
  is not set by GPU time alone: the interval p50 stays at 18 ms and p95 at 37 (close) to 90 ms (far). A new data frame
  adds 2 ms of block boxes. The pyramid costs 0.1 ms on a moving frame; only a resting four-sample frame pays 2.5 to
  7 ms. Plan item 6 (the compute size bin) is not built: the splat path it would generalise emulates four samples and
  reads stored shapes, while moving frames are one sample and engine groups store none (the implementation log).
- After the pacing and memory work, 2026-11-29 (the implementation log): far 46.4 fps (interval p50 18.3 ms, p95 37.1), close 45.6
  (p50 18.1, p95 36.7), against far 35.0 (p95 90.5) and close 44.6 (p95 36.8) before, the close one measured after
  the run was held. Intervals over 50 ms fell from about 35 to 2 to 6 in 8 s in the far view. The GPU frame is about
  18 ms at the floor share, so the median interval is held by GPU work, not by pacing: in one run where every GPU pass
  took half its usual time (7 to 8.5 ms a frame) both views ran at 60 fps with a p95 of 16.8 ms; the laptop's speed
  moved between 38 and 60 fps over three runs of the same code. Renderer processes 1.7 GB far (2.1 to 2.3 before),
  GPU process 0.62 GB close (0.83 before), page heap 0.57 to 1.0 GB depending on when the collector last ran.
  Open: a swap present is still twice as likely as others to take two intervals (block boxes of the new frame); a
  played present sends about 3 MB of slices (2 to 4 ms of page time); the WebGL fallback's multisampling.

- After the shared effects stage and compact hulls, 2026-11-29 (the implementation log), all the effects on (fog, outline,
  ambient occlusion, polyhedra, unit cell, periodic context, curve playback, resting multisampling): orthographic far
  44.6 fps and close 51.8 (GPU 14.1 and 12.5 ms; ao 0.2 to 0.35, effects 0.3 to 0.4), perspective far 33.6 and close 45.5
  (GPU 21.8 and 15.1). Before, with the outline, polyhedra (not yet arrived in that run), cell and context on: far 18.4
  and close 17.0 fps, GPU 53 and 55 ms of which 40 to 42 the drawn pass (the contour's copy of every row, unculled).
  The outline alone went from 20.5 and 17.5 fps to 53.8 and 54.5; card rows with it from 154 and 174 MB to 9.5 and 31; hull
  vertices from 156 MB to 11. Open: the perspective far view (cull 9.5 ms, and 4 ms of page time laying WebGL's
  perspective plan); hulls are not culled by block and the page keeps their per-vertex attributes; periodic copies still
  keep stored-shape rows rather than lattice translations of the row store; the median interval stays near 18 ms even
  where the GPU frame is 12 to 14 ms; polyhedra on M2 cost the server about 100 s and 1 GB to solve when first shown.

- *(2026-11-29)* The display's own ceiling: on this laptop Chrome's `requestAnimationFrame` runs every 17.8 ms (about
  56 Hz) even on a blank page, headed or headless, with or without `--disable-gpu-vsync`, and a 104-site scene measures
  55.7 fps (interval p50 17.8 ms, p95 18.7) in the benchmark (coordinator's measurement). So "60 fps" is read here as the
  ceiling: interval p50 at about 17.8 ms and p95 under about 20 ms, about 55 fps or more in the benchmark, every effect on,
  measured warm (from 2026-11-29: after every frame of the run is held).
- After the size bin, the tight perspective bound, the block-level size rule and the coverage range from boxes,
  2026-11-29 (the implementation log), every effect on: orthographic far 55.8 fps (p50 17.9, p95 18.5; GPU 5.1 ms, splat 2.8,
  resolve 0.3, cull 0.35), which meets the ceiling; perspective far 50.9 and 51.5 fps over two runs (p95 36; GPU 7.9 to
  8.6 ms); orthographic close 45.4 (GPU 14.0), perspective close 38.9 and 40.3 (GPU 16.5 to 16.8). Before: 44.6, 33.6,
  51.8 and 45.5 fps. Open: the close views, held by passes that do not shrink with the share (positions 1.8 to 3.9 ms,
  cull 3.5 to 4.6) and by the quads' fragments (seeds 3.4 to 3.7 ms); the perspective far view's tail (GPU p99 17.5 ms,
  splat p99 12); hulls are still not culled by block and periodic copies still keep stored-shape rows.
- After step 7 (Hilbert blocks with quarters, the measured curve bound, the capsule stick test), 2026-11-29 (the implementation log),
  every effect on, measured against the step-6 bundle back to back while the laptop ran 10 to 20 per cent slow:
  orthographic close 38.1 to 40.9 fps (GPU 15.9 to 15.4 ms, cull 4.1 to 3.75), perspective close 36.0 to 38.9 (GPU 18.5
  to 16.2, cull 4.7 to 3.7, seeds and drawn 1.0 ms less), far views unchanged within the spread (orthographic 46.1 and
  51.5, perspective 45.1 and 47.0). No view meets the ceiling in that session; interval p95 is 36 ms far and 53 ms close.
  The close cull is held by the in-view rows hidden behind the front, each walking its pixels, not by rows off the frame.
  The perspective far view's missed intervals coincide with stretches where the playhead waits for data frames, in which
  the size bin runs 7 to 12 ms instead of 3.4 to 3.9 (about 30 per cent of timed frames, none in blended stretches; the
  share stayed 0.35). Not built: blending only near the frustum (item 2, see Never), blending from packed frames (item
  4), the affine depth, items 3 and 5.
- After step 8 (warm benchmark, the Hi-Z test measured and left, verdict bookkeeping by set bits), 2026-11-29 (the implementation log),
  every effect on, warm, against the step-7 bundle back to back while the laptop ran slow: orthographic far 43.0 and 42.5
  fps, close 32.4 to 33.2 (GPU 18.2 to 17.0 ms, cull 5.5 to 3.7), perspective far 32.4 to 38.5, close 27.1 to 31.4 (GPU
  22.4 to 17.6, cull 6.1 to 3.9; the step-7 perspective run fell in a slower stretch). Early in the session, step 8 gave
  45.9 fps far and 39.9 close orthographic (step 7: 44.6 and 37.4). No view meets the ceiling: p95 37 to 39 ms far and
  about 55 close. Warm far views are no faster than cold (every present blends; page tick 7 to 9 ms). Open: the close
  frame's 15 to 17 ms at the floor share (positions 2.0, seeds 3.8 to 4.2, about half of it vertices computing each row's
  shape four times, cull 2.8 to 3.7, drawn 1.7); the far views' doubled intervals with a 9 to 12 ms GPU frame.

- After step 9 (pipelined presents, listed rows' records, tight perspective quads), 2026-11-29 (the implementation log), every effect
  on, orthographic, warm, step 8 against A against A+B in runs back to back while the laptop's speed moved by up to a half:
  far 39.1, 42.6 and 49.0 fps (p50 19.0, 18.5, 18.0 ms; p95 38.2, 37.2, 36.3; page tick 14.2, 9.6, 6.8 ms; upload 5.6,
  2.3, 1.6 ms a present), close 29.1, 39.0 and 40.6 fps (p95 56.1, 53.4, 40.4; GPU 20.8, 13.3, 12.6 ms). Cold far 49.5, 49.5,
  49.1 fps. No view meets the ceiling; the orthographic far view's median interval does. The perspective views were not
  measured: the RAM watchdog stopped those runs (other programmes left 1.7 to 2.7 GB free). Open: about 7 ms of page time a
  warm far present (uploads, fog range, encoding, the gizmo); the close seeds are fragment-bound (every fragment writes its
  depth); the perspective views, the tight quad's gain and a same-session records on and off probe.

- After step 10 (the gizmo without React, a data step's work made ahead, staged frames whole a present early), 2026-11-29
  (the implementation log): not measured warm on M2. With 3.3 to 4.5 GB free the RAM watchdog stopped every M2 run (three with polyhedra
  while loading; two without, at the cold close view and at the warm-up); their cold far views gave 52.1 fps (p95 28.4 ms,
  step-9 bundle) and 49.5 (p95 35.6, new), single samples. On a 104,000-site streamed run the gizmo's script time a present
  fell from 1.39 to 0.34 ms (profiled), block boxes made on a swap's present from 1.5 a swap to about none, and culled
  pictures of staged frames equal whole ones. Smaller runs do not show M2's doubled intervals. Open: warm M2 in all four
  views (perspective unmeasured since step 8) on a machine with about 4.5 GB free; the close seeds' fragments.

- After step 11 (the second implementation log), 2026-11-29, every effect on: session peak 4,610 to 3,612 MB orthographic (Python 1,427 to 788,
  renderer 2,414 to 1,954, GPU 836 to 836) and 4,523 to 4,056 in perspective (renderer 2,318 to 2,333: the far view draws
  bonds); fps unchanged (warm far 49.4 and 50.3, close 39.8 and 38.5). Open: the composer's hold (about 530 MB), the page's
  frame-store copies in the first lap (about 430 MB, collectable), hull meshes on the page (149 MB), the GPU process.

- After step 12 (the second implementation log), 2026-11-29, every effect on, polyhedra at 0.85, warm, against the step-11 bundle back to back
  (the display then ran at 16.7 ms an interval): orthographic far 53.0 to 60.1 fps and close 38.5 to 60.1, perspective
  far 54.0 to 60.1 and close 42.5 to 60.1, interval p95 16.8 ms in all four (33 to 50 before). The whole GPU frame, now
  timed whole (translucent pass, upscale and hull culling included): 8.2, 10.4, 9.9 and 13.2 ms; page tick 3.4 to 4.3 ms.
  At 17.8 ms an interval, the hull changes alone gave 54.6 and 52.5 fps orthographic, 50.4 and 47.4 in perspective. This
  meets the demand on this laptop. Open: the close views move at the last-resort shares (0.30, 0.25); the perspective
  close frame leaves 0.8 ms under the budget; hull culling costs 1.3 to 1.9 ms where it keeps nearly every triangle; the
  governor's cost includes queued work; the rest of the second rendering advice item 5 and its memory levers (hull meshes on the page,
  about 150 MB) are not built.
