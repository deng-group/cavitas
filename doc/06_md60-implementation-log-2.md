# Million-atom MD at 60 fps: implementation log, part 2

**This log continues `doc/04_md60-implementation-log.md`, which reached its length limit after step 10.** The style, the benchmark (`web/scripts/md60.bench.mjs` through the session's runner, 1440 x 860 CSS px at ratio 1.5, 8 s playing and turning, every effect on) and the footnote sources of `doc/04` carry over.

## Step 11: the memory of a whole M2 session, server and browser (2026-11-29)

**This section records where the memory of an M2 session went, the six changes that cut its peak by about a gigabyte without changing a byte of what is drawn, and what is still held.** The user asked for memory to count as much as speed. On this laptop (16 GB, 3 to 4.5 GB left free by other programmes) the session's RAM watchdog (600 MB free) had stopped five M2 runs in step 10, three while the Python server solved polyhedra hulls. Every figure below is the working set of the process named, sampled every 2 to 8 s by a scratch logger beside the benchmark, unless a row says otherwise.

### Where the memory went

**The server's peak was its own scene build, not the hull solve: a neighbour list of every pair both ways, 1.1 GB at the peak.** Python's tracemalloc[^20] with a snapshot taken at the traced peak of `cavitas.View` on M2 showed 592 MB in pymatgen's neighbour search (`site_arrays.neighbour_list`, 12.9 million rows of centre, other, image and distance) and 541 MB more in the copy that drops each site's pair with itself. The process peaked at 1.81 to 1.90 GB while building and settled at 1.02 to 1.09 GB. A second snapshot after the build found 380 MB of Python objects in the periodic context: each site's bounds as lists of three floats (two pairs of 169 MB, five objects a site) and its tracks as a list of 1.1 million integers (42 MB). The hull solve, run alone, added 230 MB over 100 s, most of it one small array per hull waiting to be joined.

**The page held its ArrayBuffers, not JavaScript objects: 130 to 200 MB of V8 heap beside 410 to 1,190 MB of array memory.** The Chrome DevTools Protocol's `Runtime.getHeapUsage`[^19] splits the two (`usedSize`, `backingStorageSize`); the bench's `heapMB` is their sum, so its swings are mostly array memory. A V8 heap snapshot of the page took free RAM from 4.9 GB to 17 MB and the watchdog stopped it (see Never), so a scratch init script (`buf-track.js`) wrapped the typed-array constructors, `slice` and `arrayBuffer`, recorded the stack of every allocation of 0.5 MB or more and dropped it when a `FinalizationRegistry` saw it collected. At the far view after load it found the bond rows' WebGL texels (137.5 MB, 1.2 million bonds at 112 bytes, never drawn far), the atom rows' texels (51 MB, let go once drawn), the coordination hulls' meshes (149 MB, 19 floats a vertex), and five float mirrors of packed position frames (17 MB each) that nothing read while WebGPU drew.

| Process (M2, every effect, orthographic) | Peak working set before (MB) | What holds it |
| --- | --- | --- |
| Python server | 1,427 | scene build (neighbour list), then document and memory-mapped frames |
| Chrome renderer | 2,414 | composer worker's hold of the whole run (527 to 535 MB), page arrays, V8 heap |
| Chrome GPU process | 836 | WebGPU buffers (about 240 MB by `webGpuBytes`), WebGL context, staging |
| Chrome browser and utilities | 330 | |

### What changed

**The server's neighbour list is cut as it is made, a quarter of the sites at a time, to the rows its two readers keep.** `neighbour_list(structure, r, keep=...)` (`cavitas/site_arrays.py`) searches 262,144 centres a call and keeps only the rows `keep` accepts; the scene build passes `within_envelope` (`cavitas/studio/declined.py`): a pair whose own cutoff is positive and whose distance is under 1.25 times it, the only rows the perceived bonds and the declined contacts read. pymatgen's search is a cell list[^21] whose grid is laid from the extent of the centres it is given, and a centre's rows come in that grid's order, so each chunk is searched with two extra centres at the corners of every site's extent: the grid, the images and the rows are then the whole search's, row for row. A unit test checks this against the whole list for chunks of 1, 7 and 59 sites. The chunking with corner centres is this project's own construction over pymatgen's search; the kept rows, in the whole list's order, give both readers the same answer because each reads a pair's rows alone, sorts the bonds, and breaks the declined contacts' ties by list order.

**The Python hull solver gathers 4,096 hulls at a time.** `_solids` (`cavitas/studio/polyhedra.py`) now solves a block with scipy's Qhull[^22] as before, joins its vertices, corners and wound faces into flat columns (`_solid_block`), and starts the next block; the columns are those of solving every centre at once, value for value and type for type (unit test at block sizes 1, 2 and 4). This is this project's own construction.

**A large scene's periodic context holds arrays.** From 10,000 sites (`RECORDS_FROM_SITES`, where sites and bonds already become columns) `periodic_context.envelope` keeps each pair of bounds as arrays, one array where every row of both holds the same bits, and `prepare_trajectory` keeps the tracks as `numpy.arange`; `pack_context` packs an array as it packed the list. This is this project's own construction.

**A packed frame's position texture no longer reserves a float mirror.** `positions.ts` `take` gives the texture the frame's size and a four-float placeholder (`shaped`), as the points path already did; `floatsOf` makes the array the first time the page or WebGL reads it, and a texture keeps an array once made, so nothing is made again at each frame. WebGPU's mirror of a packed texture is sized by the texture, four floats a texel (`gpu/drawer-resources.ts`). The renderer writes packed frames' floats before a draw only where WebGL will upload them (`gl/renderer.ts`, not `layOnly`), which also takes a 1.1-million-site decode off the page at every swap while WebGPU draws. This is this project's own construction (lazy initialisation).

**A bond group's row texels are made the first time anything reads them.** `gl/instances.ts` `lazyRowTexture` gives the texture a getter for `image.data` that runs `bondTexels` once and then holds the array; a draw's upload, WebGPU's mirror, the row store or a write that lets the rows go all see the same array as before. Atoms keep the eager texels, since their coverage list is read before any draw. This is this project's own construction.

### Measured effect

**The server's build peak fell by 0.6 to 0.8 GB and its steady size by 0.47 GB, at 1.3 s more build time.** A scratch script built M2 as `benchmarks/md60_serve.py` does, made the served page and answered `polyhedra.json`, once with the new code and once with the three server changes undone by monkeypatching (`md60_serve_old.py` in the session's scratch folder), sampling the process every 0.1 s.

| Server, M2 (RSS, MB) | Before | After |
| --- | --- | --- |
| Peak while building the scene | 1,696 to 1,895 | 1,089 |
| After the served page is made | 1,094 | 621 |
| Peak while solving hulls (`polyhedra.json`) | 1,166 | 969 (before the context change) |
| Build time (s) | 12.6 to 13.7 | 14.7 |

**The whole session's peak fell by a gigabyte in the orthographic views and the frame rate did not move.** The orthographic runs were made back to back at the start and end of the step with GPU pass times within 0.2 ms of each other; the perspective "before" run fell in a slow stretch of the laptop in which every GPU pass took about twice its usual time (size bin 9.7 against 3.6 ms, cull 5.7 against 3.1), so its frame rates are not comparable, while its memory is. Warm-up took 0 to 7 s in all four runs, since the run was held whole during the 2 min the bench waits for hulls.

| Run, every effect on | Python | Renderer | GPU process | Session total | Least free RAM |
| --- | --- | --- | --- | --- | --- |
| Orthographic, before (s11-base-o) | 1,427 | 2,414 | 836 | 4,610 | 494 |
| Orthographic, after (s11-new-o) | 788 | 1,954 | 836 | 3,612 | 2,116 |
| Perspective, before (s11-base-p) | 1,779 | 2,318 | 873 | 4,523 | 1,632 |
| Perspective, after (s11-new-p) | 710 | 2,333 | 854 | 4,056 | 1,850 |

| View | Orthographic fps, before / after (p95 ms) | Perspective fps after (p95 ms) |
| --- | --- | --- |
| Cold far | 49.6 / 48.4 (36.4 / 36.6) | 46.1 (37.0) |
| Cold close | 37.0 / 36.6 (55.3 / 54.1) | 36.5 (54.7) |
| Warm far | 49.4 / 50.3 (36.1 / 36.4) | 46.4 (36.6) |
| Warm close | 39.8 / 38.5 (54.0 / 54.1) | 38.0 (53.9) |

**The page's array memory at the far view fell from 538 to 577 MB to 408 MB.** In the tracker runs (polyhedra on, 40 s of play, far then close) the bond texels and the float mirrors no longer appear; after the close view and a collection the page held 474 MB of arrays against 570 to 598. In the perspective views the far view draws the bonds, so their texels are made there and the renderer's peak did not fall.

### Correctness

**Nothing drawn or served changed, and the checks show it.** On M2 the served page (stream tokens aside), its ten page blocks, the `polyhedra.json` reply and its ten blocks have the same SHA-256 with the new server code as with the three changes undone. The pytest files that cover the changed code pass (`test_site_arrays`, `test_viewer_declined`, `test_viewer_polyhedra`, `test_viewer_lazy_polyhedra`, `test_viewer_document`, `test_viewer_document_codec`, `test_viewer_periodic_context`, `test_viewer_trace`, `test_arrows` and six more: 236 passed, 11 skipped, the native and browser ones as `cavitas_native` and playwright's own Chromium are not installed). `gpu-parity.mjs` with OUTDIR on the 4 x 4 x 4 supercell with outline and occlusion wrote 24 raw WebGL and WebGPU pictures with the step-10 bundle and the new one, byte for byte the same; `engine-pictures.mjs` gave culled equal to whole equal to the stored-shape reference in every view. A scratch check (`streamed-frames.mjs`) held a 104,000-site streamed run whole and captured paused WebGPU pictures far and close with both bundles: equal, and culled equal to whole; its `setPhase` calls did not move the streamed playhead, so it compares one paused frame per zoom. Vitest: `position-memory.test.ts` (its float-reservation case now asks that floats are made only when read and kept), `lazy-bond-rows.test.ts` (new), `positions`, `packed-positions`, `stage-upload`, `row-store`, `row-store-restore` and eight more pass.

### Open

**The composer worker's hold of the whole run, about 530 MB, is the largest item left and was kept.** A smaller hold makes a looped run read the rest from the frame store each lap; even with the farthest-in-the-future eviction a loop calls for, which the plan already uses (Belady's rule[^23]), the misses a lap are the run less the hold, and a 256 MB hold stood M2's close view still (Never, `spec/rendering/md60.md`). Two cheaper levers are left. The page receives a copy of every chunk to write to the frame store, about 430 MB of collectable copies during the first lap; writing the store from the worker would remove them. The hull meshes (149 MB) are kept on the page for WebGL and could be let go once WebGPU has packed their corners. The GPU process did not change (836 MB).

[^19]: Google. "Chrome DevTools Protocol: Profiler, HeapProfiler and Runtime Domains." 2024. https://chromedevtools.github.io/devtools-protocol/
[^20]: Python Software Foundation. "tracemalloc: Trace Memory Allocations." Python 3.12 Documentation, 2024. https://docs.python.org/3/library/tracemalloc.html
[^21]: Allen, Michael P., and Dominic J. Tildesley. Computer Simulation of Liquids. 2nd ed., Oxford University Press, 2017, section 5.3 "Neighbour Lists". https://doi.org/10.1093/oso/9780198803195.001.0001
[^22]: Barber, C. Bradford, David P. Dobkin, and Hannu Huhdanpaa. "The Quickhull Algorithm for Convex Hulls." ACM Transactions on Mathematical Software, vol. 22, no. 4, 1996, pp. 469-483. https://doi.org/10.1145/235815.235821
[^23]: Belady, L. A. "A Study of Replacement Algorithms for a Virtual-Storage Computer." IBM Systems Journal, vol. 5, no. 2, 1966, pp. 78-101. https://doi.org/10.1147/sj.52.0078

## Step 12: the whole frame timed, hulls drawn indexed and culled, and the governor on the whole frame (2026-11-29)

**This step acted on the reviewer's diagnosis in `doc/07`: about 6 ms of every close frame, the translucent polyhedra, had been outside the timed total, and once it was timed and cut every warm view reached the display's rate.** The coordinator decided, under the user's delegation, that polyhedra at their default opacity of 0.85 stay in the all-effects case, that the whole GPU frame is budgeted at a median of 14 ms with the page tick at 5 ms, that shares under 0.35 are a last resort, and that the one-present lag of reviewer item 3 is allowed only if the other items fall short. They did not fall short, so item 3 was not built.

### What the timed frame missed

**The first build stamped the translucent pass and the upscale, and the translucent pass alone took 5.7 to 7.2 ms in every view.** `gpu/pass-timing.ts` gained `translucent` and `present`; the reopened pass after the effects stage is now stamped, and the upscale's pass too. In that run (orthographic, the display then at 17.8 ms) the translucent pass took 6.55 ms far and 5.95 ms close, against a timed frame of 7.5 and 15.4 ms without it. The vertex stage dominated: it cost as much far, where every hull is on screen, as close, so the 681,472 triangles' 2.04 million vertex invocations, each reading three sites, were the cost rather than their fragments.

### What changed

**Six changes cut the whole frame, each checked against the pictures it may change.** The table names where each lives, whether it is a published method or this project's own, and its bound on the picture.

| Change | Where | Origin | Bound on the picture |
| --- | --- | --- | --- |
| Hulls drawn indexed: distinct corners (8 bytes each) and three indices a triangle; the face normal from screen-space derivatives | `gpu/hull-corners.ts`, `gpu/shader-shapes.ts` | Own construction on indexed drawing and WGSL derivatives[^27] | At most 32 of 388,800 pixels by one level |
| Translucent hull triangles culled against the frustum and the depth pyramid, listed in order by stream compaction, one indexed indirect draw | `gpu/hull-cull.ts`, `gpu/shader-hull-cull.ts` | Two-phase occlusion culling[^24] over a hierarchical depth buffer[^25], stream compaction[^26]; applied to hull triangles by this project | None: culled equals whole |
| No fragment depth for hulls and the cell, orthographic, one sample | `gpu/drawer-encode-steps.ts` `planarDepthOf` | Own construction; WGSL has no conservative depth output[^27] | None measured on moving frames |
| Opaque canvas alpha mode while the background is opaque | `gpu/drawer-present.ts` | WebGPU canvas configuration[^28] | None (the canvas is not read back) |
| The outline's early exit on the nearest depth of 8 x 8 blocks | `gpu/screen-effects.ts`, `gpu/shader-effects.ts` `ringless` | Nearest-depth level of a hierarchical depth buffer[^25] | None: identical |
| One-sample quads widened by 0.05 pixel, not 0.71 | `gpu/shader-common.ts` `quadMargin` | Own derivation (`doc/07`) | None: identical |
| Governor on the whole frame: affine cost fit, integral law, budget 14 ms, last-resort shares 0.30 and 0.25 | `gl/governor.ts`, `gl/governor-model.ts` | Jacobson's estimator[^29], recursive least squares[^30], anti-windup[^31]; the law and its gain bound are this project's own (`doc/07`, queue model after Lindley[^32]) | Moving frames at 0.30 or 0.25 draw one pixel for 2.2 or 2.7 CSS pixels |

**A hull triangle is left out only where it cannot reach a pixel.** Its three corners are computed as its vertex stage computes them; it is dropped where all three lie past one side of the clip volume (with a margin of 1e-5 of w), or where its nearest corner's depth, less 1e-5, lies behind the farthest depth of the pyramid over its pixel box widened a pixel. The pyramid is built from the seeds, a subset of the frame's opaque rows, so the final depth at every pixel is no farther and every fragment of a dropped triangle would fail its depth test. A triangle reaching the camera's plane is kept. The kept triangles keep their order, so the blend meets them as the whole draw does.

**The planar depth is used only at one sample a pixel.** At four samples the rasteriser takes a plane's depth at each sample while a sphere writes one depth at its pixel's centre, and the supercell's resting pictures moved at 0.46 per cent of pixels, by up to 92 levels, where faces cut atoms; at one sample both are taken at the centre and the moving pictures were equal to the byte. Perspective keeps the written depth because the buffer holds depth linear in distance, which the rasteriser cannot interpolate.

**The governor now reads the cost as affine in the area and holds it at the budget by an integral law.** Each window's cost c at area a (the share squared, the whole share counted twice for its four samples) updates a fit c = F + K a by recursive least squares with forgetting 0.95; the fit's error is smoothed as a mean deviation v with gain a quarter; the area moves by a <- a + 0.3 (B - 2v - c) / K, with B = 14 ms, and a window over 16.7 ms also cuts it in proportion. The gain 0.3 lies under the bound 2 sin(pi / (2 (2d + 1))), 0.45 for a cost three windows late. A step up needs both the law and the model's a* = (B - 2v - F) / K to leave a tenth to spare for two windows. Two scratch traces shaped this: a deviation taken from the mean's error read the change of cost a step makes as noise and sent a cheap card to the last resort, and an area free to wind up between two steps hunted between 0.7 and 0.85 (Never in `spec/rendering/md60.md`).

### Measured effect

**In one session, back to back with the step-11 bundle, every warm view ran at 60.1 fps with an interval p95 of 16.8 ms, against 38.5 to 54.0 fps before.** The laptop's display ran at 16.7 ms an interval in this session (it had run at 17.8 ms in every earlier one, and in this step's first runs), so these runs are compared only with each other. The GPU figures are probed medians; the new totals include the translucent pass, the upscale and the hulls' culling, the old ones do not.

| View (warm, every effect) | Step 11 fps | Step 12 fps | Step 11 p95 (ms) | Step 12 p95 (ms) | Step 11 timed GPU (ms) | Step 12 whole GPU (ms) | Page tick (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Far, orthographic | 53.0 | 60.1 | 33.4 | 16.8 | 7.2 (no translucent) | 8.2 | 5.2 to 3.4 |
| Close, orthographic | 38.5 | 60.1 | 50.0 | 16.8 | 14.8 (no translucent) | 10.4 | 6.8 to 4.3 |
| Far, perspective | 54.0 | 60.1 | 33.3 | 16.8 | 7.3 (no translucent) | 9.9 | 4.1 to 4.0 |
| Close, perspective | 42.5 | 60.1 | 49.9 | 16.8 | 12.1 (no translucent) | 13.2 | 3.9 to 4.3 |

**Before the governor and the effects changes, the hull changes alone already gave most of the gain at the slower display rate.** At 17.8 ms an interval, the bundle with timing, indexed and culled hulls, planar depth and the opaque canvas ran warm at 54.6 and 52.5 fps orthographic (far, close; step 11: 49.9 and 39.0) and 50.4 and 47.4 in perspective (46.5 and 38.5), with the translucent pass at 1.34 and 0.52 ms orthographic and the hulls' culling at 2.06 and 1.41 ms. The planar depth was measured in its own run before the indexed corners: the translucent pass took 6.55 ms far with it, so its share of the gain is small next to the vertex stage's.

**The governor is what takes the close views under budget: at the floor share of 0.35 the close perspective frame was 18.0 ms whole, and with the last-resort shares it is 13.2 ms.** The seeds pass fell from 3.0 to 1.5 ms and the drawn pass from 1.9 to 1.1 ms; the passes that do not scale with the share (positions 1.5, cull 2.3, hulls 1.3 ms) are now most of the close frame. On the card, hulls take 4.1 MB of corners and 16.5 MB of indices and culled lists, against 10.9 MB before; the page heap is unchanged (640 to 710 MB).

### Correctness

**Every picture check passes, and the picture changes are the two stated above.** `engine-pictures.mjs` on the 6,656-site supercell with polyhedra, outline, occlusion and cell gave culled equal to whole equal to the stored-shape reference in all nine views of both projections, the hull culling running in each (its pass is listed). `governed-pictures.mjs` at shares 0.35 and 0.5 in both projections gave culled equal to whole. `gpu-parity.mjs` raw pictures of the step-11 and new bundles differed at 2 to 32 of 388,800 pixels by one level (the derivative normals); the outline's early exit and the quad margin were each compared with the bundle before them, byte for byte equal at rest and on moving frames at share 0.5 in both projections. One perspective parity run showed one pixel of culled against whole differing by four levels; it recurred with the hulls' culling switched off and not in a second run, so it is not this step's. Vitest: `governor`, `hull-corners`, `hull-cull` (new), `cull-blocks`, `screen-effects-view`, `splat-engine`, `row-store`, `packed-positions`, `detail-depth`, `stage-upload`, `gpu-targets` and two more pass (57 tests).

### Not built, and open

**Reviewer items 3 and 8 were not needed and were not built; three smaller items and the memory lever remain open.** The alternation of blend and cull (item 3) and the moving-frame fragment variant (item 8) were not built, as every view met the budget without them. Sending staged slices after the frame's task, staging buffers past eight, and holding a swap whose block boxes are late (the rest of item 5) were not built; the page tick is now 3.4 to 4.3 ms. Building followed hulls compact from the polyhedra columns, which would free about 150 MB of page arrays, was not built. The hulls' culling costs 1.3 to 1.9 ms even where it keeps nearly every triangle (far views); a block-level first test would cut that. The governor's cost is still the card's submission-to-completion time, which includes work queued before the frame. The close views now sit at the last-resort shares while moving, and their perspective whole frame (13.2 ms) leaves little margin under the budget.

[^24]: Haar, Ulrich, and Sebastian Aaltonen. "GPU-Driven Rendering Pipelines." Advances in Real-Time Rendering in Games, SIGGRAPH 2015. https://advances.realtimerendering.com/s2015/
[^25]: Greene, Ned, Michael Kass, and Gavin Miller. "Hierarchical Z-Buffer Visibility." Proceedings of SIGGRAPH 93, ACM, 1993, pp. 231-238. https://doi.org/10.1145/166117.166147
[^26]: Billeter, Markus, Ola Olsson, and Ulf Assarsson. "Efficient Stream Compaction on Wide SIMD Many-Core Architectures." Proceedings of the Conference on High Performance Graphics 2009, ACM, 2009, pp. 159-166. https://doi.org/10.1145/1572769.1572795
[^27]: W3C GPU for the Web Working Group. "WebGPU Shading Language." W3C Candidate Recommendation, 2024, sections "Built-in Values" and "Derivative Built-in Functions". https://www.w3.org/TR/WGSL/
[^28]: W3C GPU for the Web Working Group. "WebGPU." W3C Candidate Recommendation, 2024, section "Canvas Configuration". https://www.w3.org/TR/webgpu/#canvas-configuration
[^29]: Jacobson, Van. "Congestion Avoidance and Control." Proceedings of SIGCOMM 88, ACM, 1988, pp. 314-329. https://doi.org/10.1145/52324.52356
[^30]: Bjorck, Ake. Numerical Methods for Least Squares Problems. Society for Industrial and Applied Mathematics, 1996. https://doi.org/10.1137/1.9781611971484
[^31]: Astrom, Karl Johan, and Richard M. Murray. Feedback Systems: An Introduction for Scientists and Engineers. Princeton University Press, 2008. https://fbswiki.org/
[^32]: Lindley, D. V. "The Theory of Queues with a Single Server." Mathematical Proceedings of the Cambridge Philosophical Society, vol. 48, no. 2, 1952, pp. 277-289. https://doi.org/10.1017/S0305004100027638
