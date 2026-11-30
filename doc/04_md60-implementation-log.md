# Million-atom MD at 60 fps: implementation log

## Plan items 1 and 2: culling at one sample, fixed surfaces, and a lighter main thread (2026-11-29)

**This section records how items 1 and 2 of the ranked plan in doc/03 were built, what they changed in the benchmark, and what is still open.** All figures come from the M2 benchmark (1,107,392 sites, 1440 x 860 CSS px at ratio 1.5, Iris Xe, Chrome, 8 s playing and turning a view, `web/scripts/md60.bench.mjs`). One run varies by a few frames a second, mostly in the far view, so the far view was measured five times.

### What changed

**A frame the governor draws smaller is now culled, as a whole frame is.** Before, a frame at a reduced share went to one sample, and one sample turned culling off, so the close view drew all 2.4 million rows through the vertex stage. The depth pyramid now has a one-sample form beside the four-sample one (`gpu/shader-cull.ts` `pyramidShader`, with its own layout and pipelines in `gpu/drawer-setup.ts`), and the encoder no longer forces a whole frame at one sample (`gpu/drawer-encode.ts`). At one sample every pass now writes the output texture itself; before, a pass that was not the last wrote a separate colour target that the last pass never read. The scheme is the two-phase occlusion culling of Haar and Aaltonen[^1] over the hierarchical depth buffer of Greene et al.;[^2] the one-sample variant is this project's own adaptation.

**A step of the governor no longer makes any surface.** The WebGPU canvas keeps the WebGL canvas's size. A frame drawn smaller is drawn into the top-left rectangle of colour, depth and pyramid targets of the canvas's size, every pass setting its viewport to the drawn size, then into a stage texture that one linear-filtered triangle stretches over the canvas (`gpu/drawer-present.ts`, `gpu/drawer-targets.ts`). A change of share only rewrites the pyramid's level table. Pixels outside the drawn rectangle hold the clear depth, so a pyramid block that straddles its edge is never nearer than its drawn pixels and the test stays conservative. Frames whose passes size textures of their own from the drawn size (density, regions, the far volume, a points scene, splats) keep targets at their drawn size, as before; only the canvas stays. One target set is kept per sample count, and a set not drawn with for 3 s is given back. Drawing into a viewport of fixed targets is the usual form of dynamic resolution, but doc/01 found no authoritative source for it, so it is recorded here as this project's own construction.

**The governor now steps back up, with hysteresis.** It steps up one share when the cost predicted at the larger share, read as proportional to area, has been under 12 ms for two windows in a row (`gl/governor.ts` `climb`). The step into the whole share also goes from one sample to four, so its prediction is doubled. A step down within two windows of a step up doubles the windows the next step up waits for, up to 16. A pause between draws now keeps the share instead of drawing a whole frame and stepping down again. This is this project's own construction.

**The main thread does less for each present.** WebGL no longer renders a hidden frame under every WebGPU frame: it lays the frame (camera, matrices, primitives) with a new `layOnly` draw and clears its canvas only once after a frame it drew, a change of background, or for a pane of a shared canvas (`gl/renderer.ts`, `gpu/backend.ts`). The scene is searched for WebGPU items once a frame instead of twice. Bind groups are made once and reused while their resources stand (`gpu/bind-cache.ts`), and the uniform staging arrays are reused. On a frame on screen, a scene measured by bricks takes its fog band and camera front from the brick boxes alone (`gl/detail-measure.ts` `boxRange`), which read the stream's tile boxes and no position; an exact draw (a picture, an export, a check) still measures atoms. The brick combination and the box pass were rewritten as tight loops over local arrays. All of this is this project's own construction.

**Each before-draw hook now has its own probe phase.** `lib/present-profile.ts` adds `hook-layers`, `hook-stand` (with `stand-bricks`, `stand-points` and `stand-reach`), `hook-fog`, `hook-text`, `hook-badges`, `hook-outline`, `hook-edge`, and under WebGPU `lay` and `items`. The benchmark also reports work counters and the page phases inside any display interval over 200 ms.

### Measured effect

**The close view rose from 16.9 to 27.8 fps, and the far view stayed at about 32 fps with less page time.** The table compares the baseline run with the last run after every change (run t10); the far fps of the five runs after item 1 were 26.4, 27.8, 34.3, 29.0 and 33.1, and a far view measured alone gave 35.6.

| Measure | Far before | Far after | Close before | Close after |
| --- | --- | --- | --- | --- |
| Frames a second | 32.0 | 33.1 | 16.9 | 27.8 |
| Interval p50 / p95 (ms) | 18.5 / 89.6 | 18.3 / 88.8 | 54.3 / 109.8 | 35.9 / 55.4 |
| GPU frame p50 (ms) | 18.2 | 16.8 | 53.2 | 32.2 |
| Shapes / seeds / pyramid / cull / drawn (ms) | 3.7 / 18.7 / 4.2 / 7.3 / 17.2 | 3.8 / 4.0 / 0.1 / 5.1 / 3.9 | 14.1 / - / - / - / 39.0 | 15.0 / 4.8 / 0.1 / 9.1 / 1.8 |
| Hidden WebGL render on the card (ms) | 1.0 | 0 | 0.9 | 0 |
| Page tick / hooks / between (ms, mean) | 4.5 / 4.8 / 3.9 | 4.3 / 3.8 / 3.7 | 17.0 / 9.7 / 15.9 | 11.7 / 6.8 / 11.0 |
| Colour, depth and stage while moving (MB) | about 3 | 33 | about 3 | 33 |

**The probe phases show where the page time now goes.** Laying WebGL's frame costs 0.2 ms, finding and ordering the items 0.06 ms, and fog, outline, edge and text together under 0.3 ms, so writing those uniforms only on change was not worth its risk and was not done. The fog measurement (`stand-bricks`) is the largest hook: about 1.5 to 2 ms on a held frame and 6.5 ms on a played curve frame, where 32,000 bricks are combined under the curve weights and 39,000 brick images are projected. Encoding and submitting the frame costs 1.3 to 1.6 ms.

### Correctness

**Culling stays exact at one sample and at any share.** `web/scripts/governed-pictures.mjs` (new) draws the contacts fixture repeated four times along each axis (64 cells, 6,848 atom rows and 768 bond rows, enough to cull) with the governor forced to a share, and compares each moving frame's culled picture with its whole one. At share 0.5 orthographic, and at 0.42 and 0.35 in perspective, every culled moving picture equals its whole one to the byte while culling kept 25 to 72 per cent of the atoms; the resting four-sample pictures are equal too. `scripts/gpu-parity.mjs` still finds culled and whole WebGPU pictures equal and WebGL coverage within its 1 per cent limit. A screenshot taken while moving shows the stretched half-size picture in place over the canvas.

**The fog band on screen may now differ from the exact one by a stated bound.** For a scene of more than 20,000 atoms, each end of the fog band and the camera's front on a frame drawn on screen lies outside the exact one by at most one brick box's extent along the view direction, never inside it, so no atom is clipped; pictures and exports are unchanged. `scripts/detail-depth.test.ts` checks that the box range contains the exact range and reads no position.

### Open

**Four things remain open.** The fog measurement on played frames (6.5 ms) is now the largest main-thread cost; moving the brick combination to the composer worker or to the GPU block bounds is the next step. The hidden WebGL context still holds its 4x multisampled framebuffer (about 100 MB): multisampling is fixed when the context is made, and shrinking it to 1 x 1 would change the size read in 54 places. In three of five runs one display interval of 400 to 480 ms appeared in the far view with no page phase inside it; a far view measured alone had none, so it is likely load-time work in the GPU process, but it is not proven. While moving, the full-size one-sample targets and stage hold 33 MB where the old drawn-size targets held a few.

[^1]: Haar, Ulrich, and Sebastian Aaltonen. "GPU-Driven Rendering Pipelines." Advances in Real-Time Rendering in Games, SIGGRAPH 2015. https://advances.realtimerendering.com/s2015/
[^2]: Greene, Ned, Michael Kass, and Gavin Miller. "Hierarchical Z-Buffer Visibility." Proceedings of SIGGRAPH 93, ACM, 1993, pp. 231-238. https://doi.org/10.1145/166117.166147

## Plan items 3 and 4: one positions stage, a shared row store, no stored shapes (2026-11-29)

**This section records how items 3 and 4 of doc/03 were built, what they changed in the M2 benchmark, and what is still open.** The benchmark is the one of the section above. Run-to-run spread on this laptop is large, so the final code was measured three times and the table gives the last run with the range beside it.

### What changed

**Each site's playback curve is now blended once a frame, into one buffer that every primitive reads.** A group that tweens two frames or weighs four on the curve gets the blend at its from slot and uniforms that say neither, so its shaders read one buffer as for a still frame (`gpu/positions-stage.ts`). Groups that read the same frames with the same weights share one blend, and one buffer is reused from frame to frame. Atoms, bonds, outlines, badges, arrows, hulls and the coverage points all read it. The curve is the Catmull-Rom spline[^3]; blending it once a site is this project's own construction.

**Opaque culled atom and bond groups now draw from one shared row store.** Rows are sorted by their site's 8 A cell (the stream's tile size), numbered along a Z-order curve[^4], so a block of 256 rows holds near neighbours (`gpu/row-store-cells.ts`). An atom row is 8 bytes (its site, a 16-bit style and a 16-bit placement) and a bond row 16 (both sites, a style, a placement). Every shared value sits once in a style table (radius, colours, alpha, veil, sectors, trims) or a placement table (lattice offsets, a lane's guide), so a per-row exception is just one more entry (`gpu/row-store-encode.ts`). The shaders rebuild each original texel bit for bit (`gpu/row-store-wgsl.ts`), so the lane and trim code of `stickShapeOf` runs unchanged. Outline groups over the same rows, and the coverage points with their list renumbered, read the same buffers. Periodic copies, markers, one-layer groups and parts silhouettes keep their rows as they were. The store and its tables are this project's own construction.

**A store group keeps no shape on the card.** Its draws compute each row's shape from the store and the blend (`Group.flags` bits 2 and 16, `gpu/drawer-uniforms.ts`). Its culling test first bounds each row cheaply from its sites, offsets and the group's largest radius and lane offset, tests the block's box against the depth pyramid, and computes full shapes only in blocks that may show (`gpu/shader-cull-engine.ts`, dispatched by `gpu/drawer-engine.ts`). A block that cannot show now skips the verdict reduction and the scatter's scan too (`gpu/shader-cull.ts`), which also helps the stored-shape path. The culling scheme is still the two-phase occlusion culling of Haar and Aaltonen[^1] over Greene's hierarchical depth buffer[^2]; the computed-shape test is this project's own.

**The fog measurement on played frames now costs about 1 ms instead of 6.5.** `gl/detail-box-range.ts` groups the bricks by lattice offset and 32 A cube, keeps each group's box per position slot (remade once a data frame), and per frame searches only the groups whose bound can beat the best wall found. This is branch and bound[^5]; using it over brick groups is this project's own construction. Its answer equals the old pass over every brick exactly (`scripts/detail-box-range.test.ts`), so the step-one bound of the fog band is unchanged. A profile showed the first version slow because every `ctx` field is a getter, and a later run showed groups made before any slot was measured put every brick in one group; both are fixed (arrays read once a search; groups made again after a search reads most bricks).

### Measured effect

**The close view rose from 27.8 to 43.1 fps, and the page time fell to a third; the far view is unchanged within its spread.** The figures compare the last run of step one (t10) with the final run (s3final4). Over the three runs of the final code the close view gave 38.8 to 43.1 fps and the far view 29.1 to 35.5.

| Measure | Far before | Far after | Close before | Close after |
| --- | --- | --- | --- | --- |
| Frames a second | 33.1 | 31.5 | 27.8 | 43.1 |
| Interval p50 / p95 (ms) | 18.3 / 88.8 | 18.3 / 89.2 | 35.9 / 55.4 | 18.2 / 37.1 |
| GPU frame p50 (ms) | 16.8 | 19.2 | 32.2 | 21.1 |
| Positions / shapes / seeds / cull / drawn (ms) | - / 3.8 / 4.0 / 5.1 / 3.9 | 2.1 / 0.1 / 4.5 / 7.3 / 3.4 | - / 15.0 / 4.8 / 9.1 / 1.8 | 2.0 / 0.2 / 4.4 / 9.4 / 1.8 |
| Page tick / hooks (ms, mean) | 4.3 / 3.8 | 3.3 / 1.4 | 11.7 / 6.8 | 5.1 / 1.6 |
| Card rows / shapes (MB) | 54 / 18 | 9.5 / 0.2 | 198 / 101 | 31 / 0.7 |

**The blend adds one 17.7 MB buffer and about 2 ms, and the culling test now carries the per-row work the shape pass did.** In the close view the shape pass's 15 ms became 2 ms of blend and no extra cull time; in the far view, where nearly every block shows, computing each atom's shape in the test costs about 2 ms more than reading a stored one. The page heap stayed at 750 to 1,000 MB.

### Correctness

**Still frames are unchanged to the byte, and culling stays exact.** `scripts/engine-pictures.mjs` (new) draws a supercell trajectory twice in one browser, once with the engine and once as the reference (`__CAVITAS_ENGINE_ROWS__` and `__CAVITAS_POSITIONS_STAGE__` false: stored shapes, every row blending its own sites). On 4 x 4 x 4 and 6 x 6 x 6 supercells of the sample framework (6,656 and 22,464 sites, about 15,000 and 51,000 rows, both projections, outline, polyhedra and cell on), every still view equals the reference and every culled picture equals the whole one, with the same rows kept. The governed check at share 0.5 and one sample, the repeat case on the old path, and `gpu-parity.mjs` against WebGL all pass. `scripts/row-store.test.ts` checks that every encoded row decodes to its original texels bit for bit.

**Frames between data frames may differ from the old picture by float rounding, which is the stated bound.** With the row store alone the pictures match; the differences come from the blend, which rounds the same sum once instead of in each row. They touch at most 146 of 388,800 pixels, all at edges where two surfaces nearly tie.

### What did not work

**Two designs were measured and dropped.** Computing every row's full shape before testing its block cost 13.5 ms in the close view, against 11.6 with a cheap bound first. Block boxes made from per-cell boxes, reduced each frame by one invocation a cell, cost 2.2 ms for the cells and did not make the block test cheaper, because a bond block names many cells. An experiment with every block forced hidden put the block stage alone at about 5 ms close, which is the next target.

### Open

**Four things remain open.** The culling test still reads every row once a frame (about 4 to 5 ms close); taking block boxes from the stream's per-tile boxes of each data frame, combined under the curve weights, would remove that read. The blend costs 2 ms. Repeats (periodic copies) still store shapes, because their compact copies and near-row lists read rows as they are. The page still holds every rows array (plan item 8), so the card-side saving (198 to 31 MB of rows) does not yet lower the page heap.

[^3]: Catmull, Edwin, and Raphael Rom. "A Class of Local Interpolating Splines." Computer Aided Geometric Design, edited by Robert E. Barnhill and Richard F. Riesenfeld, Academic Press, 1974, pp. 317-326. https://doi.org/10.1016/B978-0-12-079050-8.50020-5
[^4]: Morton, G. M. "A Computer Oriented Geodetic Data Base and a New Technique in File Sequencing." IBM Ltd., Ottawa, 1966. https://dominoweb.draco.res.ibm.com/reports/Morton1966.pdf
[^5]: Land, A. H., and A. G. Doig. "An Automatic Method of Solving Discrete Programming Problems." Econometrica, vol. 28, no. 3, 1960, pp. 497-520. https://doi.org/10.2307/1910129

## Hierarchical culling: blocks first, then rows (2026-11-29)

**This section records how the engine's culling test was split into a block phase and a row phase, what it changed in the M2 benchmark, and why the compute size bin was not built.** The benchmark is the one of the sections above. The laptop's speed drifted by 10 to 20 per cent over the session, so the main comparison was measured off and then on in one sitting, with the boot switch `__CAVITAS_BLOCK_CULL__ = false` passed through the new `BOOT` variable of `web/scripts/md60.bench.mjs`.

### What changed

**Each position frame now keeps one box per block of rows, made once, and each drawn frame tests blocks before rows.** A block is 256 rows of an engine group, which the row store has already sorted by 8 A cell, so it covers a small region. When a frame is first read, or its contents change, one pass bounds the centres of each block's rows in the mesh's own space (`slotBoxes`, 64 lanes a block, each lane bounding four rows before the lanes are reduced). Each drawn frame then runs five short dispatches in the culling pass (`gpu/cull-blocks.ts`, `gpu/shader-cull-blocks.ts`). A combine pass sums the boxes of the frames the group reads under its blend weights. A block test widens each sum by the group's largest reach and tests it against the frustum and the depth pyramid, one invocation a block, and appends the blocks that may show to a list. A one-invocation pass turns the list's length into indirect dispatch arguments. The row test and the scatter then run one workgroup a listed block. A block left out clears its verdict words and counts, so the scan and the next frame read it as keeping nothing. This is the cluster culling of GPU-driven pipelines described by Haar and Aaltonen[^1] over Greene's hierarchical depth buffer;[^2] keeping the boxes per data frame and combining them per drawn frame is this project's own construction.

**The combined box is a sound bound because it is an interval sum.** A blended site is the weighted sum of its frames, and for any values inside their boxes the weighted sum lies inside the sum of the weighted boxes, where a negative Catmull-Rom weight swaps a box's corners. This is plain interval arithmetic.[^6] The sum is widened by 4e-6 of its terms' size plus 1e-6 A, more than ten times the rounding the blend can make, and then by the group's largest reach (radius grown, and a stick's lane offset). Every pixel a row can shade lies within that reach of its centre, so a block left out holds no row that shows, and the rows' verdicts are those of the single-phase test.

**A row's pixel test now walks its box coarse to fine.** Before, a row's box of up to 1,024 pixels was tested two by two pixels, a thin row up to 256 pixels long was tested row of pixels by row of pixels, and anything larger was kept. Now `keptWalk` (`gpu/shader-cull.ts`) takes the pyramid level that holds the box in at most 16 texels a side, passes whole each texel that is out of the row's reach or already nearer on every sample, then does the same for each 2 x 2 block inside the texels left, and only then checks pixel centres. A texel holds the farthest depth of the blocks under it, so the verdict equals that of testing every pixel. Boxes up to 256 x 256 pixels are walked, so large atoms close up are now culled exactly rather than kept. The walk is shared by every culled path. It is this project's own construction on the hierarchical depth buffer.

**The layout had to fit in eight storage buffers.** The first version bound the whole culling layout plus four frames' boxes and the list, 14 storage buffers a stage, which the device refused. The block layout now leaves out the counts and the stored bounds, folds the frames' boxes into one combined buffer, and keeps the list and its tally in one buffer. `gpu/bind-cache.ts` gained bind groups at given binding numbers for that sparse layout.

### Measured effect

**Measured off and then on in one session, the culling pass fell by 40 per cent and the GPU frame by 2 to 4 ms.** The table gives the two runs (hz4off and hz4on).

| Measure | Far off | Far on | Close off | Close on |
| --- | --- | --- | --- | --- |
| Frames a second | 35.4 | 35.0 | 43.1 | 44.6 |
| Interval p50 (ms) | 18.3 | 18.5 | 18.1 | 18.1 |
| GPU frame p50 (ms) | 17.8 | 15.9 | 20.3 | 16.1 |
| Positions / seeds / cull / drawn (ms) | 2.2 / 4.2 / 7.7 / 3.3 | 2.1 / 4.6 / 4.7 / 3.5 | 2.0 / 4.5 / 8.5 / 1.9 | 2.0 / 4.7 / 4.8 / 2.0 |

**On a held frame the saving is larger, and the block phase alone is under 1 ms.** A probe of single frames at rest (`webGpuTime`, same cameras) gave the cull below, over three runs; one further run in which every pass was slower gave 8.5 ms far. Switching off parts of the test showed where the remaining time goes in the close view: the block phase and listing about 0.9 ms, computing the shapes of the listed rows about 1.1 ms, and the pixel walk the rest. The listed blocks hold about 590,000 of the 2.4 million rows close up, but nearly every atom in the far view: at that zoom a block's box spans pyramid texels that see through the framework's pores, so occlusion removes rows only one by one.

| Held frame | Cull before (ms) | Cull after (ms) | Rows kept |
| --- | --- | --- | --- |
| Far | 8.6 to 9.8 | 3.0 to 4.7 | 157,559 atoms |
| Close | 7.0 to 8.0 | 2.2 to 4.0 | 19,821 atoms, 23,370 bonds |
| Nothing on screen | 9.6 | 0.8 | none |

**The frame rate did not follow the GPU time.** The display interval's median stayed at 18 ms and its 95th percentile at 37 ms close and 88 to 107 ms far in every run, so the pacing of presents, the data frames' arrival and the page, not the GPU frame alone, now set the rate. A new data frame adds about 2 ms of block boxes to the frame that first reads it. The depth pyramid costs 0.1 ms on a moving frame, which is one sample at a governed share; only a resting four-sample frame pays 2.5 to 7 ms, and that was left as it is.

### Correctness

**Culled pictures equal whole ones on every check, and the rows kept are unchanged where the old test applied.** `scripts/engine-pictures.mjs` on the 4 x 4 x 4 supercell, orthographic and perspective, with a new closest view whose atoms are walked, gave culled equal to whole at every view and the same rows kept as the stored-shape reference; frames between data frames differ from that reference only by the blend's stated rounding bound (22 to 88 pixels). `scripts/governed-pictures.mjs` with the supercell (both projections) and with the repeated contacts fixture, and `scripts/gpu-parity.mjs`, pass. On M2 itself, at 2160 x 1290 and four samples, the culled and whole pictures were equal to the pixel far, close and at three times the close zoom, on a data frame and on a frame between two, in three runs of the final code. One earlier run showed whole pictures apart from culled ones at two views; its kept counts showed the frame still changing between the captures, so the probe now captures the whole picture twice and reports a view unstable where the two differ, and no run since has differed or been unstable. `scripts/cull-blocks.test.ts` checks the blend weights, that a frame's boxes are made again when it changes or is being sent, and the sparse bindings.

### The compute size bin was not built

**Plan item 6 was assessed and left, because the path it would generalise does not fit the engine's moving frames.** The existing splat (`gpu/splat.ts`) is the two-pass 32-bit compute rasterisation of Schuetz et al.[^7] but emulates four samples per pixel to stay exact, reads stored shapes, keeps the frame at four samples and at drawn-size targets, and lists its quad rows for a culling test of its own. The governor's moving frames are one sample, the engine's groups store no shapes, and their culling is now block first. A size bin for them needs a one-sample splat that computes shapes from the row store, writes the same depth the pyramid reads, and lists its rows to the block test; with its picture bound stated as sub-pixel shading differences, that is a piece of work of its own. Close up it gains nothing, as no atom is under 1.5 pixels.

### Open

**Three things remain open.** The display rate is now held by present pacing and stalls rather than by GPU time, which needs a trace of the presents. In the far view the block test removes few blocks, so the row test still reads every atom; tighter blocks, or a per-pixel visibility buffer (plan item 5), would be the next step. The seeds pass (4.5 ms) is now the largest GPU item in both views.

[^6]: Moore, Ramon E., R. Baker Kearfott, and Michael J. Cloud. Introduction to Interval Analysis. Society for Industrial and Applied Mathematics, 2009. https://doi.org/10.1137/1.9780898717716
[^7]: Schuetz, Markus, Bernhard Kerbl, and Michael Wimmer. "Rendering Point Clouds with Compute Shaders and Vertex Order Optimization." Computer Graphics Forum, vol. 40, no. 4, 2021, pp. 115-126. https://arxiv.org/abs/2104.07526

## Pacing and memory: the display interval, its spikes and the page's copies (2026-11-29)

**This section records why the display interval stayed at 18 ms with a long tail after the GPU frame fell to about 16 ms, what was changed, and what the M2 benchmark showed.** Figures come from `web/scripts/md60.bench.mjs` through the session's runner, and from a diagnostic copy of it that adds a Chrome trace, long animation frames and the probe's raw records. The laptop had 4 to 5 GB of free memory, and the RAM watchdog stopped four diagnostic runs that traced or measured both views, so most diagnostics measured one view at a time.

### What the trace showed

**A long interval was the page's thread reading fetched pieces, not GPU work or garbage collection.** The long animation frames API[^8] gave frames of 50 to 107 ms with no script in them and their rendering start 44 to 100 ms late. A trace with Chrome's `toplevel` category then showed the page's thread busy for 45 to 85 ms of each such interval in 130 to 820 short tasks, nearly all of them the network loader's (`PostTaskToMainThread`) and the response bodies' data pipe (`ArmOrNotify`, 1.3 ms each), while the compositor sent no begin-frame. Each piece of a streamed run was fetched by the page and passed to the composer worker, about 270 responses a frame at M2. One major collection of 46 ms appeared in 8 s, and the GPU process's longest task was 44 ms.

**The median of 18 ms is GPU work.** The governor's share sat at the floor (0.35) in 98 per cent of moving frames in both views, the GPU frame stayed at 17 to 19 ms there, and in a typical interval the GPU process's main thread was busy for all of it, part of that waiting in `Present`. The passes that remain (positions 2.2 ms, cull 4.7, seeds 4 to 5) do not scale with the share, so lowering the governor's target to 15 ms changed nothing and was undone.

**A present that swapped in a new frame was ten times as likely to take two intervals in the far view.** Under WebGPU a staged frame was not sent ahead: the whole packed frame (6.6 MB) was written and decoded on the present that first drew it.

### What changed

**Pieces are now fetched by a worker of their own.** `state/piece-fetch.worker.ts` fetches each piece, inflates it where it is still gzipped, and transfers its bytes to the page in one message (`state/piece-fetch.ts`, used by `state/stream-fetch.ts`). The page then pays one task a piece. A first version fetched in the composer worker instead; the page stayed free, but fetching and composing on one thread composed a third of the frames, so it was dropped. Both are this project's own construction on the platform's workers and transferable buffers.

**A staged frame is sent to WebGPU's card a slice a present, ahead of its swap.** `gpu/stage-upload.ts` writes a packed frame's slices into a scratch buffer of its own and, at the last slice, its tiles and one decode into the buffer that will mirror the texture; a float frame's slices go straight there. The mirror carries the stage's token (`userData.stagedAs`, set by `Positions.stage`, dropped by any other write), and the drawer reads it as current after the swap, so the swap uploads nothing. The decode pass is shared with whole-frame uploads (`gpu/unpack.ts` `decoderFor`). This is this project's own construction.

**The page lets go of every group's rows once the card holds them.** Before, only rows mirrored as they are were let go, and their prepared texels stayed; the large atom and bond groups, held by the shared row store, kept their whole arrays on the page. Now `letGo` also releases rows the store holds, and the prepared texels with them (`gl/instances.ts` `letGoRows`). A reader that needs them gets them back from the card bit for bit: a mirror is read back as before, and the store's buffer is read back and decoded row by row into each original row's place (`gpu/row-store-restore.ts`, `gpu/rows-restore.ts`). The store keeps the encoding of rows let go while they are alive; a group that reads such rows through a mirror makes WebGL draw that frame while they come back, and a layer owning atom style waits a draw for them. The WebGL planner's lists and row bits are made only when a plan first writes a list (`gl/detail-geometry.ts` `listsOf`). All of this is this project's own construction.

**The hidden WebGL canvas is no longer multisampled where WebGPU draws, and the stream's hold scales with the machine.** `gpu/backend.ts` `webGlMultisampled` makes the WebGL context without antialiasing when the browser has WebGPU; WebGPU's own frame keeps its samples, and a WebGL fallback after a WebGPU failure is then single-sampled, which `full-view.md` records for the user to confirm. The hold ceiling is a sixteenth of `navigator.deviceMemory` between 256 MiB and 1 GiB (`state/stream-limits.ts`); a fixed 256 MB, measured first, left M2's close view standing still for 319 of 384 presents while the frame store was read again. Both are this project's own construction.

### Measured effect

**Far rose from 35 to 46 fps and its 95th percentile fell from 90 to 37 ms; close stayed at about 45 fps with fewer long intervals.** The table gives the official runs of the session runner, before (hz4on, the last run of the section above) and after (final1); a further diagnostic run after all changes (e7) gave 46.4 and 46.1 fps. The close view before was measured after the run was held in memory, so it had no fetching to suffer from.

| Measure | Far before | Far after | Close before | Close after |
| --- | --- | --- | --- | --- |
| Frames a second | 35.0 | 46.4 | 44.6 | 45.6 |
| Interval p50 / p95 (ms) | 18.5 / 90.5 | 18.3 / 37.1 | 18.1 / 36.8 | 18.1 / 36.7 |
| Intervals over 50 ms in 8 s (diagnostic runs) | 33 to 36 | 2 to 6 | 32 (first view) | 2 to 5 |
| GPU frame p50 (ms) | 15.9 | 18.2 | 16.1 | 17.7 |
| Page upload / submit (ms, mean) | 0 / 2.0 | 1.1 / 2.0 | 0 / 1.6 | 2.1 / 1.9 |

**When the card's frame fitted the interval, the display reached 60 fps with nothing left of the tail.** Two more official runs of the final code show how far this laptop's speed moves. In one (final2) every GPU pass took half its usual time, 7.1 ms far and 8.6 ms close a frame, and both views ran at 60 fps with intervals of 16.7 ms at the median and 16.8 ms at the 95th percentile; in the next (final3), with the GPU frame back at 18 ms and free memory down to 390 MB by its end, they ran at 40.6 and 38.5 fps (p95 33.5 and 50 ms). Neither is a like-for-like comparison with the run before, but final2 shows that pacing no longer holds the rate back once the GPU frame is under the interval.

**The renderer processes held 0.3 to 0.6 GB less in the far view, and the GPU process 0.2 GB less in the close view.** Process memory was read with `Get-CimInstance` for the bench profile's `chrome.exe` processes (private bytes); before is the same bundle measured at the start of this work, far and close in separate runs, after is the diagnostic runs e6 and e7. The page heap depends on when the collector last ran, so it is given as a range, and the close view's renderer figure after spans the one before, so only the far view's drop is clear.

| Measure | Far before | Far after | Close before | Close after |
| --- | --- | --- | --- | --- |
| Renderer processes (MB) | 2,059 to 2,319 | 1,721 to 1,728 | 1,986 | 1,683 to 2,163 |
| GPU process (MB) | 626 to 683 | 658 to 663 | 825 | 617 to 624 |
| Page heap (MB) | 846 to 889 | 675 to 749 | 879 | 572 to 1,031 |
| Rows let go of on the page (MB) | 0 | 51 | 0 | 189 |

### Correctness

**Every picture check still passes, and the staged frames hold exactly what a whole upload would.** `engine-pictures.mjs` on the 4 x 4 x 4 supercell gave culled equal to whole and to the stored-shape reference at every still view, and 22 to 81 bytes apart between data frames, the blend's stated bound. `governed-pictures.mjs` (contacts and the supercell, both projections) and `gpu-parity.mjs` (coverage apart on at most 0.07 per cent) pass. The three scripts now draw until WebGPU draws before comparing, as a device compiling the engine's pipelines took 3 to 4 s to start on this laptop. On M2 with `__CAVITAS_CHECK_DECODE__` every staged frame's buffer was read back when first drawn: the largest error was 1.5e-5 A against a half step of 8.5e-5 A, the float rounding a whole upload has. `stage-upload.test.ts`, `row-store-restore.test.ts` (rows given back bit for bit) and `stream-limits.test.ts` are new. Fetching in a worker brings the same bytes, so it cannot change a picture; the WebGL fallback's single sampling is the one change to a picture, its edges within a fraction of a CSS pixel.

### Open

**Three things remain open.** The median interval is held by about 18 ms of GPU work at the floor share, in passes that do not shrink with it. A swap present is still twice as likely as another to take two intervals, likely the new frame's block boxes (about 2 ms), which could be made at the last slice. A played present now sends about 3 MB of slices, 2 to 4 ms of page time, and the composer still spends about 200 ms on each frame it builds from the pyramid while a run is first fetched.

[^8]: W3C Web Performance Community Group. "Long Animation Frames API." Draft Community Group Report, 2024. https://w3c.github.io/long-animation-frames/

## Plan items 5 and 7: one effects stage from the opaque depth, and compact hulls (2026-11-29)

**This section records what every effect cost M2 before this step, how the outline, a new ambient occlusion and the polyhedra were moved onto shared stages, and what the benchmark showed with all the effects on.** Figures come from `web/scripts/md60.bench.mjs` through the session's runner (1440 x 860 CSS px at ratio 1.5, 8 s playing and turning). The laptop's speed moves by 10 to 20 per cent between runs, so single runs are given with that caveat.

### What each effect cost before

**The outline was the whole of the cost; the other effects cost little or had not been measured.** The table gives one run per setting on the bundle before this step. The polyhedra row is misleading: the server solves M2's hulls only when they are first shown, which took about 100 s, while the benchmark measured 3 s after turning them on, so no hull was drawn. A separate probe found the hulls held 156 MB on the card once they arrived (76 bytes a corner).

| Setting added to the defaults | Far fps | Close fps | GPU far / close (ms) | Drawn pass far / close (ms) | Card rows far / close (MB) |
| --- | --- | --- | --- | --- | --- |
| Outline | 20.5 | 17.5 | 47.5 / 52.0 | 36.2 / 40.9 | 154 / 174 |
| Polyhedra (not yet arrived) | 44.1 | 50.3 | 19.2 / 17.0 | 4.2 / 2.0 | 9.5 / 31 |
| Perspective | 40.5 | 55.4 | 22.5 / 12.6 | 3.1 / 2.0 | 31 / 31 |
| Outline, polyhedra, cell, context | 18.4 | 17.0 | 53.2 / 54.9 | 40.2 / 42.3 | 154 / 174 |

**The outline cost so much because it drew every atom and bond a second time, unculled.** The scene's contour is a widened copy of each group's atoms and bonds, drawn from its back faces after the solids, so that only a ring past each silhouette survives the depth test (`viewer/outline.ts`). Under WebGPU those copies were neither culled nor in the shared row store, so 2.4 million rows went through the vertex stage again and their rows were mirrored as they are (144 MB more on the card).

### What changed

**One effects stage now draws the outline and the ambient occlusion from the depth every opaque primitive wrote.** After a frame's opaque items and before its translucent ones, the encoder ends its pass and hands the frame's colour and depth to `gpu/screen-effects.ts`, which runs two passes whatever the scene holds and opens a pass for the rest (`withEffects` in `gpu/drawer-encode.ts`). The first pass computes the occlusion at half resolution; the second draws one full-screen triangle that blends the outline's ink and the occlusion's shade into the colour, at the frame's own sample count and share. No pass before the stage may be the frame's last, so the depth is stored, and the targets are no longer transient when effects apply. What a frame applies is decided on the page (`gpu/screen-effects-view.ts`): the scene's opaque contour meshes, which `gl/scene.ts` now marks, are taken out of WebGPU's items, and ambient occlusion is read from the setting through the camera. Fog stays in each primitive's shading, where it costs nothing measurable. The stage as a design is this project's own construction; its two methods are named below.

**The outline is now found from depth discontinuities.** Finding silhouettes where depth steps is the method of Saito and Takahashi.[^9] Here a pixel takes the contour's ink where a neighbour within the contour's width (at most 3 pixels) lies nearer by more than 1.5 pixels of depth and by more than twice that neighbour's own slope over as many pixels, and where the pixel past that neighbour lies nearer too. The slope rule keeps a sphere's own rim from ringing itself, as its depth steepens towards the rim by less than that factor; the last rule leaves out features under two pixels across, such as the cell's hairlines. The ink covers the pixel by the contour's width in pixels at the neighbour's depth and fades with the fog there, as the widened copy's ring did. These rules and tolerances are this project's own construction.

**Ambient occlusion is a new effect, off by default.** It is ground-truth ambient occlusion (GTAO) as Jimenez et al. give it:[^10] for each pixel, slices through the view direction are searched on both sides for their highest horizon within a world radius, and the cosine-weighted visible arc is integrated against the normal projected into each slice. It is reduced here to two slices of four steps a side, one invocation a half-resolution pixel, with the steps spaced by their square and the visible share raised to a final power, both as Intel's XeGTAO does.[^11] The slices turn over a 2 x 2 pattern, a depth-aware 3 x 3 mean inside each 8 x 8 workgroup removes that pattern, and the composite brings the result to full resolution by a bilinear upsample weighted by depth. The radius is 2.5 A and the search reaches at most 48 pixels, so the cost per pixel is bounded whatever the zoom; a device profile may give other slice and step counts (`effects`, between 1 and 8 each). The reduction, the denoise and the upsample are this project's own choices around the published method. The setting is `ambientOcclusion` (Python `ambient_occlusion`), in the Scene app beside the outline; WebGL draws none.

**A followed hull now costs 16 bytes a triangle on the card instead of 228.** Each vertex of a hull that follows the played frame carried its triangle's three sites, their three offsets and its corner. `gpu/hull-corners.ts` packs a triangle as four floats: its three sites and the places of its three offsets in a table of the mesh's distinct offsets, eight bits each in one exact float. The vertex stage reads its corner from them and from the shared positions (`Group.packing` 4). The sums are the ones the old packing made, so the picture is unchanged; a mesh with more than 256 distinct offsets keeps the old packing. This is this project's own construction.

**A fault found on the way: rows of items WebGPU does not draw were being sent to the card.** The backend asked whether every found item's rows were on the card before drawing, contours included, so the first view after load mirrored the contours' 144 MB while WebGL drew it as "rows uploading" (29 fps far). It now asks only for the items WebGPU draws.

### Measured effect

**With every effect on, the orthographic views run at 45 and 52 fps, against 18 and 17 before.** The before row is the run above, which had no hulls yet and no occlusion; the after rows have hulls (waited for, up to 240 s, by a new step in the benchmark) and ambient occlusion.

| Run | Far fps | Close fps | Interval p50 / p95 far (ms) | GPU far / close (ms) | ao / effects far (ms) | Hull vertices (MB) |
| --- | --- | --- | --- | --- | --- | --- |
| Before, orthographic | 18.4 | 17.0 | 53.8 / 73.5 | 53.2 / 54.9 | - | 0 (not arrived) |
| Outline only, after | 53.8 | 54.5 | 17.9 / 18.8 | 13.3 / 13.7 | - / 0.32 | 0 |
| All effects, orthographic, after | 44.6 | 51.8 | 18.1 / 36.5 | 14.1 / 12.5 | 0.17 / 0.32 | 10.9 |
| All effects, perspective, after | 33.6 | 45.5 | 18.5 / 54.6 | 21.8 / 15.1 | 0.18 / 0.34 | 10.9 |

**The stage costs well under a millisecond on M2, and card rows with the outline fell from 154 and 174 MB to 9.5 and 31.** Occlusion took 0.17 to 0.37 ms and the composite 0.3 to 0.5 ms (1.5 ms in one perspective close run), mostly at the governor's floor share. The perspective far view is held by its culling test (9.5 ms) and by about 4 ms of page time laying WebGL's perspective plan, both present without effects too (40.5 fps there before). The median interval stays near 18 ms even where the GPU frame is 12 to 14 ms. The page heap rose to 0.9 to 1.0 GB with the polyhedra, as the page still keeps their per-vertex attributes.

### Correctness

**Culled pictures still equal whole ones with the effects on, and still frames equal the stored-shape reference.** `scripts/engine-pictures.mjs` on the 4 x 4 x 4 supercell (6,656 sites) with the outline and occlusion on, in both projections, gave culled equal to whole at every view and still views equal to the reference; frames between data frames differed by the blend's stated rounding (53 to 154 pixels of 388,800). `scripts/governed-pictures.mjs` with the same style (the contacts fixture and the supercell, moving frames at share 0.5 and one sample, both projections) and `scripts/gpu-parity.mjs` passed. A scratch comparison drew the supercell with the old contour meshes (`__CAVITAS_SCREEN_OUTLINE__ = false`) and the new stage at five zooms.

**The outline's picture changed within this bound.** Where atoms span more than about ten pixels, the new ring covers 94 to 97 per cent of the pixels the widened copy inked and darkens the picture within 10 per cent of it; where atoms are a few pixels across, it inks 67 to 80 per cent of them and darkens by 65 to 76 per cent as much, spreading the same width over partial coverage. It draws no ring where the surface behind lies within the tolerances above or round features under two pixels across, and it now rings every opaque surface, hulls and cell bars included. A faded or stacked group's contour, a guest's or part's edge and WebGL keep the meshes.

### Open

**Five things remain open.** The perspective far view needs its culling test and WebGL's perspective planning made cheaper. Hulls are drawn whole rather than culled by cell block, and the page keeps their attributes. Periodic copies still keep stored-shape rows rather than lattice translations of the row store. Resting multisampling stays on every device; analytic edge coverage was not built. Solving M2's polyhedra costs the server about 100 s and 1 GB the first time they are shown.

[^9]: Saito, Takafumi, and Tokiichiro Takahashi. "Comprehensible Rendering of 3-D Shapes." Proceedings of SIGGRAPH 90, ACM, 1990, pp. 197-206. https://doi.org/10.1145/97880.97901
[^10]: Jimenez, Jorge, Xian-Chun Wu, Angelo Pesce, and Adrian Jarabo. "Practical Realtime Strategies for Accurate Indirect Occlusion." SIGGRAPH 2016 course notes, Activision technical report ATVI-TR-16-01. https://www.activision.com/cdn/research/PracticalRealtimeStrategiesTRfinal.pdf
[^11]: Intel Corporation. "XeGTAO: An Implementation of Ground Truth Ambient Occlusion." GitHub, 2021. https://github.com/GameTechDev/XeGTAO

## Step 6: a size bin for far views, tight perspective bounds and the display's ceiling (2026-11-29)

**This section records how the far views were brought to the display's ceiling or near it, what that ceiling is, and what still holds the close views back.** Figures come from the session's runner over `web/scripts/md60.bench.mjs` (1440 x 860 CSS px at ratio 1.5, 8 s playing and turning), every effect on: fog, outline, ambient occlusion, polyhedra, unit cell, periodic context, curve playback and resting multisampling. Pass costs inside a run come from a scratch probe that times single moving frames at the governor's floor share of 0.35; its absolute times move by up to a factor of two with the laptop's clocks, so only ratios within one run are compared.

### The ceiling

**The browser presents at about 56 Hz here, so 55 to 56 fps is the most any view can show.** Chrome's `requestAnimationFrame` runs every 17.8 ms on this laptop even on a blank page, headed or headless, with or without `--disable-gpu-vsync`, and a 104-site scene measures 55.7 fps in the benchmark (interval p50 17.8 ms, p95 18.7). The acceptance criterion is therefore an interval p50 at about 17.8 ms and a p95 under about 20 ms, which is 55 fps or more in the benchmark.

### What changed

**Perspective frames no longer measure every atom's depth on the page.** WebGL lays each WebGPU frame as an exact draw, so its coverage range (`gl/coverage.ts` `leastPixels`, which says which atoms may fall under the size rule) was measured from the atoms on every perspective frame: 3 to 4 ms of page time on M2. The lay now passes the frame's own exactness, and a frame on screen of more than 20,000 atoms reads the brick boxes (`Detail.boxRange`), which lie no nearer than the atoms, so the range only grows and still holds every row the shaders could cover. The page's `depth` phase fell from 3.2 to 0.4 ms. This is this project's own construction.

**A perspective atom's culling test now bounds its pixels by its silhouette, not by its quad.** The test kept an atom if any pixel within the disc round its quad's corners could show; under perspective that disc has about twice the silhouette's area, and in a porous framework the extra pixels see through pores. The sphere's silhouette is the ellipse of its tangent cone's section, the bound Mara and McGuire derive for a projected sphere;[^12] its centre is the view point's xy times q / (q^2 - r^2), its semi-axes r sqrt(q^2 - r^2 + rho^2) / (q^2 - r^2) along the radial direction and r / sqrt(q^2 - r^2) across. The test now walks the capsule along the major axis as wide as the minor semi-axis, which holds the ellipse (`silhouetteCapsule`, `gpu/shader-cull.ts`). Atoms kept in the far perspective view fell from 370,000 to 249,000. Using the capsule as the walk's shape is this project's own construction.

**A block whose rows are all too small to draw is left out before its rows are tested.** Under perspective the page cannot hide a mesh by the size rule, as it does under an orthographic camera, so all 1.29 million of M2's bonds went through the row test in the far view, each found undrawn one by one. The block test now also asks whether the group's largest radius is under the size rule's threshold at the block box's nearest corner (`blockWithoutQuads`, `gpu/shader-cull-blocks.ts`); the rows' own tests would give every one of them radius 0, so no verdict changes. The far perspective cull fell to the orthographic one's cost (4.2 against 3.9 ms in one run, where it had been 1.9 times it). This is this project's own construction.

**A moving frame's small atoms are now drawn by compute, in a size bin of the shared engine.** In the far view at the floor share M2's atoms are about one drawn pixel across, half the visible ones change each frame, and two-phase culling drew about 1.5 times the visible atoms as quads after testing every row. The size bin (`gpu/splat-engine.ts`, `gpu/splat-engine-wgsl.ts`) is the two-pass 32-bit compute rasterisation of Schuetz et al.:[^7] for every engine atom of drawn radius at most the device profile's `splat.pixels` (default 1.5 device px), one pass keeps each drawn pixel's nearest depth by `atomicMax` and a second swaps it for the atom's id; a triangle over the frame then shades each owned pixel as the atom's own fragment would and writes its depth, before every other draw. Such an atom has radius 0 in every quad draw and culling row, and the block test leaves out a block whose largest atom is splatted. Because a pixel is the atom's exactly where its quad covers the pixel's centre and its centre ray meets the sphere, the picture is the quads' at one sample. The bin runs only where it repays its two passes over every row (`worthSplatting`): at least half the group's projected box on the frame and its largest atom at most twice the bin's radius at the box's farthest corner. One word a drawn pixel costs 1.4 MB at the floor share and 11 MB at the whole canvas. The adaptation to computed shapes, one sample and the block test, and the judgement of when it pays, are this project's own construction.

### Measured effect

**The orthographic far view now runs at the ceiling, the perspective far view near it, and the close views are unchanged within their spread.** The before runs are the last of the effects step (fx-all-o, fx-all-p); after are s6-o2, s6-p2 and s6-p3, the last two the same code.

| View | Before fps | After fps | Interval p50 / p95 after (ms) | GPU before / after (ms) | Main passes after (ms) |
| --- | --- | --- | --- | --- | --- |
| Orthographic far | 44.6 | 55.8 | 17.9 / 18.5 | 14.1 / 5.1 | positions 1.9, splat 2.8, resolve 0.3, cull 0.35 |
| Perspective far | 33.6 | 50.9, 51.5 | 18.0 / 35.6, 35.9 | 21.8 / 7.9, 8.6 | positions 2.0, splat 3.3, resolve 0.4, cull 0.6 |
| Orthographic close | 51.8 | 45.4 | 18.0 / 36.5 | 12.5 / 14.0 | positions 3.7, seeds 3.7, cull 3.5, drawn 1.5 |
| Perspective close | 45.5 | 38.9, 40.3 | 18.4 / 53.8, 53.4 | 15.1 / 16.8, 16.5 | positions 1.8 to 3.9, seeds 3.4, cull 4.2 to 4.6, effects 1.7 |

**The close views did not change in code, and their spread is the laptop's.** No change of this step runs in them except the tighter perspective test; their GPU frame moved by 1 to 2 ms between runs, mostly in the positions blend (1.8 to 3.9 ms for the same work). A run measured between steps (s6-p1, before the size bin) gave perspective far 45.3 fps on the bound and the block rule alone, and perspective close 45.6. An orthographic close view measured with the bundle before this step and then with this one, in one sitting while the laptop ran slow, gave 23.1 and 33.1 fps (GPU 29.3 and 18.6 ms), so the step costs the close views nothing.

### Correctness

**Every picture the changes must not alter is unchanged, and the size bin's pictures equal the quads'.** A scratch page drew the 4 x 4 x 4 supercell of the sample framework (6,656 sites, 7,414 atom rows) at a forced share of 0.35, with the size bin on and with `__CAVITAS_ENGINE_SPLAT__ = false`, at four zooms in both projections, with and without outline, occlusion and cell: zero pixels apart wherever it splatted (up to 7,030 rows), and culled equal to whole in both arms. `engine-pictures.mjs` in both projections with the effects gave culled equal to whole and still views equal to the stored-shape reference, frames between data frames within the blend's stated bound (53 to 154 pixels); `governed-pictures.mjs` (share 0.5 in perspective, 0.35 orthographic) and `gpu-parity.mjs` pass. `splat-engine.test.ts` and two cases in `row-store.test.ts` are new; the coverage range from boxes is the bound already stated for the fog.

### Open

**The close views and the perspective far view's tail remain, and the next gains need a decision.** The close views spend 7 to 8 ms in passes that do not shrink with the share (the blend of all 1.1 million sites and the culling of the 590,000 rows of blocks that see through pores) and 5 ms in quads' fragments; restricting the blend and the test to what may show needs the sites sorted by cell or a visibility buffer. The perspective far view misses about one frame in ten (GPU p99 17.5 ms, the splat's own p99 12 ms), cause not traced. Hulls are still drawn whole rather than culled by block, and periodic copies still keep stored-shape rows rather than lattice translations of the row store; neither was started.

[^12]: Mara, Michael, and Morgan McGuire. "2D Polyhedral Bounds of a Clipped, Perspective-Projected 3D Sphere." Journal of Computer Graphics Techniques, vol. 2, no. 2, 2013, pp. 70-83. https://jcgt.org/published/0002/02/05/

## Step 7: compact culling blocks, a measured curve bound, the capsule stick test, and the far view's tail (2026-11-29)

**This section records the first three of the reviewer's ranked close-view items (`doc/05`), what they changed in the benchmark, which items were not built, and what the perspective far view's missed intervals coincide with.** Figures come from the session's runner over `web/scripts/md60.bench.mjs` with every effect on, the new bundle and the step-6 bundle measured back to back, because the laptop ran 10 to 20 per cent slower than in step 6 (the step-6 bundle gave 46 and 38 fps orthographic, where it had given 55.8 and 45.4).

### What changed

**Two files at the line limit were split by responsibility first, with no change of behaviour.** `gpu/backend.ts` (500 lines) lost the renderer choice to `gpu/backend-choice.ts`, the record of what was drawn to `gpu/backend-drawn.ts`, the tiled WebGPU picture to `gpu/backend-tiles.ts` and two scene helpers to `gpu/scene-items.ts` (393 lines left). `gpu/drawer-encode.ts` (485) lost the near-copy lists, the stored-shape pass, the parts depth, the splat call, the pass names and the regions' passes to `gpu/drawer-encode-steps.ts` (394 left).

**Rows are now sorted along a Hilbert curve of 8 A cells, and every block of 256 rows keeps four boxes, one for each run of 64 rows.** The Morton order of step 4 jumps across the crystal where a run crosses an octant; the Hilbert curve visits face-adjacent cells only.[^14] The index is computed by Skilling's transpose algorithm[^13] (`gpu/row-store-cells.ts` `hilbertIndex`). On M2's first frame the mean block box fell from 16,817 to 5,885 cubic A and its largest extent from 252 to 35 A; a 64-row box averages 1,392 cubic A. `slotBoxes` reduces the four quarters at once, `BLOCK_COMBINE` combines each quarter, and `blocksTest` tests the block's union and then each quarter, listing the block with a 4-bit mask; a row of a masked quarter is not tested (`gpu/shader-cull-blocks.ts`). The four boxes cost 96 bytes more a block a frame, 2.5 MB more card memory far and 5.4 MB close. Using the curve for culling blocks and the quarter masks are this project's own construction.

**A curve's block box is now bounded by the tween of its two heaviest frames, widened by the largest distance any site lies from that tween, measured while the sites are blended.** The Catmull-Rom weights[^15] go negative, so a curve does not lie in the box of its four frames. The existing combine was already correct: it is an interval sum that swaps a box's corners under a negative weight,[^6] and the fog band and coverage range (`gl/detail-measure.ts`, `gl/detail-box-range.ts`) use the same interval sum, so no unsound combination was found. The interval sum is wide, though: up to a quarter of a box's width more at mid-step. The reviewer's tween-plus-second-difference identity needs a bound on the second differences; on M2 the raw XTC coordinates are wrapped, so the second difference reaches the cell length (504 A) for over 0.1 per cent of the sites a step, and only after the stream's placement at the image nearest each site's first position does it fall to 1.1 A. A precomputed scalar was therefore not safe in general. Instead the positions stage's curve pass (`gpu/positions-stage.ts` `blendCurve`) computes, for every site it blends, the distance from the tween of the slots with the two largest positive weights, reduces it over each workgroup and keeps the largest with one atomic a workgroup (`deviationOf`). `BLOCK_COMBINE` intersects the interval sum with the tween's box (both weights positive, so no corner swaps) widened by that distance and by 4e-6 of the terms' size plus 1e-6 A for rounding. The bound holds for any weights, including the merged slots at the run's ends, and is this project's own construction; it cost no measurable blend time (positions 1.94 against 2.04 ms close).

**A stick's culling test now bounds its pixels by the capsule round its shown stretch, not by its quad.** The fragment shades a pixel only where the ray through its centre meets the cylinder between the shown ends, so under an orthographic camera the pixels lie within the radius of the projected stretch. Under perspective the projected capsule is the convex hull of the two end spheres' silhouettes, since a projection keeps convex hulls of points in front of the camera, so the capsule as wide as the larger end's silhouette disc holds it, the argument Mara and McGuire make for one sphere.[^12] A group drawing back faces keeps the quad's bound, because its back faces are not trimmed by the atoms. A pixel box of at most 8 pixels a side no longer reads the pyramid coarse before its walk, which read the same texels again. Rows wholly behind the camera are now left out by the test, and such a stick is given no quad (it had the whole screen). These are this project's own derivations.

### Measured effect

**Close views gained 3 fps and up to 2.3 ms of GPU time, mostly in the perspective culling test; far views did not change beyond the laptop's spread.** Runs s7-a3 (new) and s7-b6 (step 6), back to back.

| View | Step 6 fps | New fps | New interval p50 / p95 (ms) | GPU step 6 / new (ms) | Cull step 6 / new (ms) | Seeds step 6 / new (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| Orthographic far | 46.1 | 51.5 | 18.0 / 35.8 | 7.48 / 7.56 | 0.38 / 0.44 | 0.12 / 0.12 |
| Orthographic close | 38.1 | 40.9 | 18.1 / 53.1 | 15.86 / 15.41 | 4.08 / 3.75 | 4.19 / 3.92 |
| Perspective far | 45.1 | 47.0 | 18.3 / 37.0 | 8.11 / 8.30 | 0.67 / 0.83 | 0.15 / 0.15 |
| Perspective close | 36.0 | 38.9 | 18.3 / 53.4 | 18.49 / 16.16 | 4.74 / 3.74 | 3.66 / 2.94 |

**The compact blocks shrank the rows tested less than predicted, because the costly rows are the ones inside the view.** A timed close frame now reports the blocks listed (`Timing.rows`): 1,041 of 4,380 atom blocks and 1,003 of 5,028 bond blocks. Rows of a listed block that fall off the frame are rejected after a projection, which is cheap; the cost is the in-view rows hidden behind the front, each walking its pixel box against a pyramid that sees through the pores. The quarters remove mostly cheap rows, so the orthographic cull fell by 0.3 ms, not the 1.3 to 2.0 ms the byte model predicted. The perspective close view gained most from the capsule, which keeps fewer bonds (seeds and drawn fell by 1.0 ms together).

### Correctness

**Every picture check passes on the final bundle.** `engine-pictures.mjs` on the 4 x 4 x 4 supercell with outline and occlusion, in both projections: culled equals whole, and every view (including the three stills parked on the curve) equals the stored-shape reference to the byte. `governed-pictures.mjs` at share 0.35 (orthographic) and 0.5 (perspective) with the effects, `gpu-parity.mjs` in both projections (with the supercell under perspective) and the size bin's scratch check at four zooms in both projections pass. One perspective parity run showed one pixel apart between culled and whole on the supercell's fitted view; the step-6 bundle shows the same pixel intermittently, so it predates this step. New unit tests: `row-store.test.ts` (the Hilbert index visits an aligned cube cell by cell), `cull-blocks.test.ts` (the tween pair, the bound holding every blended site inside the interval sum, the quarter mask). An early-out read added to the size bin's owner pass was withdrawn: it changed no time and moved 919 pixels at one zoom.

### Not built

**Items 2, 4 and the affine depth were assessed and left, and items 3 and 5 were not reached.** Blending only the sites near the frustum (item 2) is sound only if every reader of the blend reads sites inside the listed blocks; with polyhedra and periodic context on, hull corners and periodic copies read home sites through lattice offsets the engine's blocks do not see, so a stale site could be drawn in view. A safe form needs every reader's offsets in the site test. Blending from packed 16-bit frames (item 4) needs the stream's packed frames on the card, where only float mirrors exist now. The affine depth saves under 0.1 ms and would change depth bits against the reference.

### The perspective far view's missed intervals

**The missed intervals coincide with stretches where the playhead waits for data frames, during which the size bin runs 2.5 times slower; the GPU frame alone does not explain them.** A trace of 384 presents (`probe.gpu`, one present in four timed) gave 49 to 59 intervals of about 36 ms. The governor's share stayed at 0.35 throughout. The size bin's pass took 3.4 to 3.9 ms or 7 to 12 ms, in about 30 per cent of timed frames, and every slow one fell in a stretch with no blend (the run held, waiting for frames), none in a blended stretch. Skipping the owner pass's atomics where a pixel was already taken changed nothing, so contention on the owner words is not the cause. During those stretches the page fetches, composes and uploads frames, and on this shared-memory GPU that traffic competes with the bin's memory-bound passes; this reading is a hypothesis from correlation, not a measurement of the memory bus. Several long intervals also follow presents of 6 ms GPU and 4 ms page time, so the compositor's deadline is missed for reasons outside the frame as well. The likely remedies are fewer bytes a played frame (item 4) and pacing playback to the stream so it is not starved.

[^13]: Skilling, John. "Programming the Hilbert Curve." AIP Conference Proceedings, vol. 707, 2004, pp. 381-387. https://doi.org/10.1063/1.1751381
[^14]: Niedermeier, Rolf, Klaus Reinhardt, and Peter Sanders. "Towards Optimal Locality in Mesh-Indexings." Discrete Applied Mathematics, vol. 117, no. 1-3, 2002, pp. 211-237. https://doi.org/10.1016/S0166-218X(00)00326-7
[^15]: Catmull, Edwin, and Raphael Rom. "A Class of Local Interpolating Splines." Computer Aided Geometric Design, edited by Robert E. Barnhill and Richard F. Riesenfeld, Academic Press, 1974, pp. 317-326. https://doi.org/10.1016/B978-0-12-079050-8.50020-5

## Step 8: a steady benchmark, the single-level Hi-Z test measured, and cheaper culling bookkeeping (2026-11-29)

**This section records the coordinator's step-8 items: a warm phase in the benchmark, the single-level hierarchical depth test in place of the per-row walk, the close views' seeds, and what was measured and kept.** Figures come from the session's runner over `web/scripts/md60.bench.mjs` with every effect on, and from a scratch probe that loads M2 once per variant, plays it warm at the close view for 6 s and reads the probe's pass medians. The laptop slowed by up to a third during the session, so only runs made back to back are compared, and each comparison names its runs.

### A warm phase in the benchmark

**The benchmark now measures each view twice, cold right after load and warm once every frame is held, and the warm runs are the acceptance numbers.** After the cold runs, `warmUp` plays at the far zoom until `frameStream().buffered` is one run over all 64 frames with nothing in flight or queued, at most 180 s (`WARMUP`), and stops early if the page heap passes 2,500 MB (`HEAP_CAP`); the session's RAM watchdog stays the last guard. `WARMUP=0` measures cold only and `COLD=0` warm only. This is this project's own procedure.

**On this laptop the stream already holds the whole run when the cold runs end, and the warm far views are not faster, because every present then blends.** In runs s8-base-o and s8-base-p (step-7 bundle) the warm-up took under a second. Warm presents waited for data 4 to 7 times in 8 s instead of about 300, but every present blended a curve (354 against 90 in the orthographic far view), the page's tick rose from 4.4 to 9.2 ms (upload 0.7 to 3.3 ms) and the far views lost 3 fps. The far views' doubled intervals are therefore not only frames waiting for data.

| View (step-7 bundle) | Cold fps | Cold p95 (ms) | Warm fps | Warm p95 (ms) | Warm GPU (ms) | Warm page tick (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| Orthographic far | 47.9 | 36.2 | 44.6 | 36.9 | 9.41 | 9.2 |
| Orthographic close | 34.4 | 54.8 | 37.4 | 54.3 | 15.88 | 7.8 |
| Perspective far | 45.8 | 37.1 | 42.4 | 37.3 | 11.89 | 10.5 |
| Perspective close | 36.0 | 54.5 | 40.3 | 53.6 | 15.71 | 6.7 |

### The single-level Hi-Z test was built, measured and not adopted

**A row's pixel box can now also be tested by a hierarchical depth descent that starts with the single-level test, but the walk stays the default because it measured faster.** The single-level test is the hierarchical z-buffer of Greene et al.[^2] as GPU-driven pipelines use it:[^1] read the pyramid level whose texels are at least the box's extent a side, so the box covers at most 2 x 2 of them, and pass the row over when all four hold something nearer. Where that read fails, `keptDescent` (`gpu/shader-cull-hiz.ts`) goes down Greene's pyramid texel by texel, depth first on a stack of packed words, through only the texels that may still show, to pixel centres; a depth limit, a box size under which it does not descend and a cap on texels read make it keep the row early. Every texel holds the farthest depth under it, so any setting keeps culled equal to whole; the box bound is the step-6 and step-7 one (the silhouette capsule after Mara and McGuire[^12] for atoms, the capsule round a stick's shown stretch). `window.__CAVITAS_HIZ_CULL__ = true`, or an object `{ depth, small, reads }`, turns it on.

**Every variant cost more than the walk, because the walk is not what the cull pass spends its time on.** One probe session, close view, warm, share 0.35:

| Pixel test | Orthographic cull / seeds / GPU (ms) | Perspective cull / seeds / GPU (ms) |
| --- | --- | --- |
| Walk (step 7) | 3.34 / 3.80 / 14.88 | 3.58 / 2.85 / 16.15 |
| Descent to the pixels (exact) | 4.52 / 4.10 / 16.41 | 4.41 / 2.92 / 18.15 |
| Single level, kept when it fails | 3.31 / 5.38 / 16.70 | 3.40 / 3.78 / 17.11 |
| Two levels down, boxes over 16 px only | 3.20 / 5.47 / 16.55 | 3.53 / 3.87 / 17.21 |
| Descent, at most 32 texels | 3.99 / 3.86 / 15.98 | 3.91 / 2.79 / 16.74 |

**A breakdown of the orthographic close cull showed where its time goes.** With a temporary switch in the row pass (removed after), keeping every row of a listed block cost 1.62 ms (block test, verdicts, scan and scatter), computing each row's shape as well 2.24 ms, the single-level read 3.47 ms and the walk 3.79 ms, in one session. The walk adds only 0.3 ms over a four-texel read and saves 1.5 ms of seeds; the descent's stack in private memory costs more than it saves on this GPU. At a forced share of 0.7 (one later, slower session) the walk still won on the frame: cull 10.2, 9.3 and 7.0 ms for walk, exact descent and single level, but seeds 15.7, 17.4 and 23.3 ms. The cull also scales with the share (3.05, 4.13 and 8.68 ms at 0.2, 0.35 and 0.7 in one session), as do the seeds (3.4, 5.4 and 13.6 ms): about half of the seeds' time at the floor share is fragments.

### Cheaper verdict bookkeeping

**A block's kept rows are now counted and placed by counting set bits, not by reductions and a scan in workgroup memory, and the lists are the same.** Each lane sets its verdict bits in the block's eight words with a workgroup `atomicOr`; the block's kept and fresh counts are the words' population counts. In the scatter, a kept row's place in its block is the number of set bits before its own, in the words below its word and in its own word under a mask, and the same with last frame's words complemented for the fresh list (`gpu/shader-cull.ts` `recordVerdicts`, `scatterBlock`). This replaces, per listed block, a 32-step loop, an eight-step tree reduction and an eight-step scan of two arrays with 16 barriers. Ranking by population count is the stream compaction of Billeter et al.,[^16] used here over a workgroup's words without subgroup operations, so it needs no optional feature. The rows stay in row order, so the drawn picture is unchanged.

**The contour's composite reads the pixel past a neighbour only once the neighbour itself stands nearer.** The test is a conjunction, so the result is identical; it saves depth reads where the contour reaches three pixels, as it does under perspective close up (`gpu/shader-effects.ts` `ring`). This is this project's own reordering.

### Measured effect

**Back to back, the bookkeeping took 0.7 to 2.3 ms off the close cull and the close views gained 1 to 4 fps, but no view reaches the ceiling, and the laptop ran slow throughout.** Runs s8-b7-o2 and s8-a2-o2, then s8-a2-p and s8-b7-p, warm; the step-7 perspective run fell in a slower stretch (page tick 14.7 ms far), so its gap overstates the gain.

| View, warm | Step 7 fps | Step 8 fps | Step 8 p50 / p95 (ms) | GPU step 7 / step 8 (ms) | Cull step 7 / step 8 (ms) |
| --- | --- | --- | --- | --- | --- |
| Orthographic far | 43.0 | 42.5 | 18.1 / 39.2 | 8.95 / 9.18 | 0.54 / 0.50 |
| Orthographic close | 32.4 | 33.2 | 20.0 / 54.9 | 18.24 / 17.03 | 5.47 / 3.71 |
| Perspective far | 32.4 | 38.5 | 18.4 / 37.7 | 14.99 / 12.19 | 1.23 / 0.92 |
| Perspective close | 27.1 | 31.4 | 34.6 / 54.8 | 22.36 / 17.57 | 6.11 / 3.86 |

**An earlier pair in a faster stretch agrees.** The probe session with the bundles swapped (runs of probe V4) gave orthographic close cull 4.83 ms on step 7 and 4.13 on step 8. A run of step 8 early in the session (s8-a2-o) gave warm orthographic far 45.9 fps and close 39.9 (GPU 15.04 ms, cull 2.84), against 44.6 and 37.4 (cull 3.52) for step 7 at the session's start (s8-base-o). The perspective composite fell by about 0.3 to 0.5 ms (effects 2.17 against 2.73 ms in the pair, within the spread).

### Correctness

**The new bookkeeping and the composite's reordering change no pixel.** `engine-pictures.mjs` on the 4 x 4 x 4 supercell with outline and occlusion gave culled equal to whole and equal to the stored-shape reference in every view, with kept counts identical to the step-7 bundle's (for example atoms 7006 of 7414 and bonds 6470 of 8246 fitted); the exact descent gave the same counts. `gpu-parity.mjs` with the supercell and outline and occlusion, run on the step-7 and the step-8 bundles with OUTDIR, wrote 24 raw pictures a projection that are byte for byte the same between the two bundles in both projections; culled equals whole except one pixel on the perspective fitted view, which both bundles show and step 7 recorded. `shader-cull-hiz.test.ts` covers the boot switch's settings; `cull-blocks.test.ts`, `row-store.test.ts` and `screen-effects-view.test.ts` pass.

### Not built

**Shapes computed once for the seeds, tighter perspective quads and items 3 to 5 were assessed and left.** At the floor share about half of the seeds' time does not scale with the share, and each of a row's four vertices computes its whole shape; a compute pass writing each listed row's shape once would cut that, at a few megabytes of card memory and new bindings in every quad pipeline, which did not fit this step. A quad fitted to the perspective silhouette ellipse saves at most about a tenth of an atom's fragments near the frame's edge. The single-pass splat word (item 3) needs 64-bit atomics this GPU lacks or a depth too coarse to keep the picture exact; the linear tween (item 5) would save under 1 ms of a far frame that is not GPU-bound; blending from packed frames (item 4) needs the stream's packed frames on the card.

### Open

**The close views are held by work that does not shrink with the share, and the far views by the page and the present, not by the GPU.** The close frame is still 15 to 17 ms of GPU time at the floor share: positions 2.0, seeds 3.8 to 4.2, cull 2.8 to 3.7, drawn 1.6 to 1.8, perspective effects 1.8 to 2.2. The far views' GPU frame is 9 to 12 ms, yet about one interval in four is doubled; the warm page tick of 7 to 9 ms with 3 ms of slice uploads a present is the likelier cause, and the next measurement should trace a warm far run.

[^16]: Billeter, Markus, Ola Olsson, and Ulf Assarsson. "Efficient Stream Compaction on Wide SIMD Many-Core Architectures." Proceedings of the Conference on High Performance Graphics 2009, ACM, 2009, pp. 159-166. https://doi.org/10.1145/1572769.1572795


## Step 9: what a warm present costs the page, uploads through mapped buffers, listed rows' records and tight perspective quads (2026-11-29)

**This section records the coordinator's two step-9 levers: making the far views' presents cheaper on the page (lever A), and computing each kept row's shape once a frame for the quads that draw it (lever B), with tight perspective quads tried beside it.** Figures come from the session's runner over `web/scripts/md60.bench.mjs` with every effect on, from one Chrome trace of a warm orthographic far run, and from the picture checks. Runs s9-base-o, s9-a-o and s9-b-o were made back to back (the step-8 bundle, lever A, levers A and B); the laptop's speed moved by up to a half between them, so GPU milliseconds are compared pass by pass and only within a run.

### What a warm far present does on the page

**A warm far present is held by the page's main thread, not by the card, and nothing in the frame waits for the card.** The trace (`trace-warm.mjs` in the session's scratch folder: Chrome's gpu, v8 and timeline categories, a sampling profile at 0.25 ms, long-animation-frame entries[^8] and the probe's phases, 5 s of playing and turning after every frame was held) found the renderer's main thread busy 88 % of the time and the GPU process's main thread 64 %. The sampling profiler about doubles the page's times, so the table gives shares as well as milliseconds a present (166 presents).

| Work on the main thread | ms a present (traced) | What it is |
| --- | --- | --- |
| Slice uploads (`writeBuffer` of packed frames) | 6.1 | about 1.5 MB a present into fresh shared memory |
| Fog band and camera front from brick boxes | 2.9 | group boxes made again for all four slots at each data step, then the branch and bound search[^5] |
| Encoding and submitting the frame | 2.9 | bind groups, passes and draws; nothing proportional to the sites |
| Gizmo redrawn by React (2.1), then style, layout and paint (3.9) | 6.0 | each present laid out the whole page (631 objects) from the document root |
| WebGL's laid frame, planning, the rest | 1.4 | |

**No call on the frame path waits for the card.** `getCurrentTexture` took 0.17 ms a present, no `mapAsync` or `onSubmittedWorkDone` is awaited inside a present, and the timestamp read-back of a probed frame resolves on a later task. The CPU and GPU are not serialised by a wait; the main thread simply has more to do than one display interval allows, and when a data step adds its uploads and box groups the present slips to the next interval. None of the work above is proportional to the sites except the uploads, which are proportional to the frames played.

### Lever A: what changed

**Staged slices now go to the card through a ring of mapped staging buffers, so the page copies into memory the card has already mapped.** `gpu/staging-ring.ts` keeps eight buffers of 1 MiB, made mapped at the first write; a slice is copied into as many as are ready, one submitted copy each moves it into its target, and each buffer is mapped again without waiting. Where none is ready the rest goes by `writeBuffer` as before. In a scratch page on this laptop 2 MiB cost 1.1 ms by `writeBuffer` and 0.4 ms through mapped buffers. In the warm far run 84 % of the bytes went through the ring (510 of 609 MB in 8 s). This is this project's own construction over the WebGPU buffer-mapping interface.[^17] It costs 8 MiB of card memory and as much shared memory, only once a frame is staged.

**A frame's brick group boxes are now made once a frame, not once a slot.** A data step moves every frame one slot along, and the group boxes of `gl/detail-box-range.ts` were made again for each slot. They are now kept by the frame's own brick boxes (`Positions.boxes`), so a frame boxed in one slot is not boxed again in the next: 96 groupings in the 8 s warm far run, one a data step. The range found is the same (`detail-box-range.test.ts` moves frames between slots and compares with every brick). This is this project's own memoisation.

**The gizmo is laid out on its own.** Its wrapper has `contain: size layout style`, the CSS containment of the W3C module,[^18] so the triad redrawn on every turn no longer lays out the whole page. Its picture is unchanged.

### Lever B: listed rows' records

**Each culled engine group's quads now read their row's shape from a record made once a frame in compute, where they made it in each of four vertices.** Before the seeds, a compute pass writes a record for each row of last frame's kept list, at the row's place in the list; after the culling test it writes the fresh list's (`gpu/listed-shapes.ts`, `gpu/listed-shapes-wgsl.ts`, timed `seed-shapes` and `fresh-shapes`). An atom's record is two vec4 (its shape in the mesh's own space; its alpha with its site's presence, its veil and its style texel), a stick's four (its shape, with its style texel in place of the trims its style holds). The vertex stage reads the record at its instance (`Group.flags` bit 32) and applies the camera, the size rule and the size bin as before; a row past the records' capacity computes its own. The capacity follows the lists' lengths, read back without waiting every eight frames, as a quarter more than the longer list in steps of 4,096 rows (M2 close: 4.5 MB of records; far, 0.13 MB). Records are made by the very functions the vertices used (`SITE_SHAPES`), so the floats are the same. Plain atom and stick shaders only; a group with sectors or a parts cut keeps the old path. This is this project's own construction, in the manner of GPU-driven pipelines that prepare their visible instances in compute before drawing them.[^1] `window.__CAVITAS_LISTED_SHAPES__ = false` turns it off.

**Under perspective a sphere on a one-sample frame is drawn on the rectangle round its silhouette ellipse, not on the square round its centre.** The rectangle has the ellipse's centre and axes (the tangent cone's section, as Mara and McGuire bound a projected sphere[^12]) widened by 0.71 pixels (`gpu/shader-draw.ts` `ellipseCorner`). At one sample a pixel is shaded where its centre lies in the quad, and both quads hold every pixel centre whose ray meets the sphere, so the same pixels are shaded. A four-sample frame keeps the square: its rim samples would be covered differently. The frame uniform now carries its sample count (`Frame.samples`).

### Measured effect

**Lever A took the warm far view's page tick from 14.2 to 9.6 ms and its upload from 5.6 to 2.3 ms a present, and the view gained 3.5 fps; with lever B's bundle in the next run the warm far view reached 49 fps, the best warm far figure so far, though that run also ran faster.** Warm runs, orthographic, every effect on:

| View, warm | Step 8 fps | A fps | A+B fps | p50 / p95 ms (step 8; A; A+B) | GPU ms (step 8; A; A+B) | Page tick ms (step 8; A; A+B) |
| --- | --- | --- | --- | --- | --- | --- |
| Orthographic far | 39.1 | 42.6 | 49.0 | 19.0 / 38.2; 18.5 / 37.2; 18.0 / 36.3 | 9.9; 8.3; 7.2 | 14.2; 9.6; 6.8 |
| Orthographic close | 29.1 | 39.0 | 40.6 | 36.5 / 56.1; 18.3 / 53.4; 18.2 / 40.4 | 20.8; 13.3; 12.6 | 16.6; 6.7; 6.5 |

**Cold, the far views did not move and the close views moved with the laptop.** Cold orthographic far 49.5, 49.5 and 49.1 fps (p95 36.6, 36.1, 36.4 ms); cold close 40.0, 31.1 and 36.0 fps, the second run in a slow stretch (GPU 14.3, 18.3 and 13.7 ms).

**Lever B's records saved about as much vertex time as they cost.** In the warm close runs the seeds took 4.01 ms with A and 3.63 with A+B, the fresh rows' draw 1.65 and 1.54, and the two record passes 0.44; the run with B was about 5 % faster throughout (positions 1.88 against 1.97 ms). So on the Iris Xe the quads' vertex work is not where the close view's seeds spend their time: the seeds are held by fragments (each writes its depth, so none is rejected early) and by per-quad setup. The records stay on because the pictures are equal and they cost little memory, but a back-to-back on and off probe in one session is needed before claiming a gain.

**The perspective views could not be measured this step.** The session's RAM watchdog stopped both perspective runs with polyhedra (free memory 352 to 557 MB) and a run without polyhedra at load (385 MB), as other programmes held about 21 GB committed and left 1.7 to 2.7 GB free; per the session's rules the runs were not repeated. The tight perspective quad's effect is therefore not measured.

### Correctness

**Every change leaves pictures unchanged, and the checks show it.** `engine-pictures.mjs` on the 4 x 4 x 4 supercell with outline and occlusion: culled equals whole equals the stored-shape reference in all nine views in both projections, with the record passes running and kept counts identical to step 8 (atoms 7006 of 7414, bonds 6470 of 8246 fitted); its capacity of 4,096 rows exercised both records and the fallback. `gpu-parity.mjs` with OUTDIR, the same scene and style: all 48 raw pictures (24 a projection) are byte for byte those of the step-8 bundle. `governed-pictures.mjs` at a share of 0.35 in both projections: culled equals whole at rest and moving. The tight quad acts only on one-sample frames, which those checks capture at rest only, so a scratch capture (`moving-pictures.mjs`) drew the moving frames at a share of 0.35 under perspective, culled and whole, at three zooms, with the A+B bundle and with the tight quad: all twelve pictures equal to the byte. Unit tests: `stage-upload.test.ts` (the ring copies in chunks, falls back, takes a buffer again once mapped), `detail-box-range.test.ts` (frames moved between slots), and `cull-blocks`, `row-store`, `screen-effects-view`, `splat-engine`, `shader-cull-hiz` pass.

### Open

**The far views are now nearer the ceiling on the page and the close views are held by fragments.** A warm far present still spends about 7 ms of page time (uploads 1.6, fog range 1.4, encoding 1.9 in the A+B run) beside the unprobed gizmo; a worker cannot hold the WebGPU device, so the next step for uploads is fewer bytes (blending from packed frames on the card), and for the fog range a box reduced on the card and read back a frame late, which would be a stated simplification. The close view's seeds are fragment-bound: a conservative depth output, where a device offers it, would let the card reject hidden fragments early. The perspective views, the tight quad and a clean records on and off probe wait for a session with memory to spare.

[^17]: W3C GPU for the Web Working Group. "WebGPU." W3C Candidate Recommendation, 2024, section "Buffer Mapping". https://www.w3.org/TR/webgpu/#buffer-mapping
[^18]: W3C CSS Working Group. "CSS Containment Module Level 2." W3C Working Draft, 2022. https://www.w3.org/TR/css-contain-2/

## Step 10: the tails, the gizmo without React, and a data step's work made ahead (2026-11-29)

**This section records the coordinator's step-10 levers on the long display intervals and the page's time a present: what was measured, the three changes made, and what the M2 benchmark could and could not show.** Figures come from the session's runner over `web/scripts/md60.bench.mjs` with every effect on, from a scratch diagnosis script (`md60-tail.mjs` in the session's scratch folder) that records each display interval beside the probe's phases, swaps, uploads and GPU passes and a filtered Chrome trace (renderer and GPU main threads, garbage collection, layout and paint, long animation frames[^8]), and from sampling CPU profiles taken through the Chrome DevTools Protocol.[^19] Free memory on this laptop stood at 3.0 to 4.5 GB during this step, against about 5 GB earlier in the session, and the RAM watchdog stopped five M2 runs and one run of a 511,000-site synthetic trajectory; most diagnosis was therefore done on synthetic streamed runs of the sample framework repeated 10 and 13 times along each axis (104,000 and 228,000 sites, 64 jittered frames), which keep the M2 code paths (streamed pieces, the composer, staged slices, the engine, every effect but polyhedra).

### What the long intervals coincide with

**On the smaller runs a swap present cost the page and the card no more than any other, so M2's doubled intervals do not reproduce at reduced scale.** With every present timed on the card (`__CAVITAS_PROBE_EVERY__ = 1`, new), the passes of a swap present and of the others were equal to 0.1 ms at 104,000 sites (GPU 7.1 ms), the renderer's main thread was busy 5 ms of a long interval as of a normal one, and no garbage collection fell in long intervals. Long intervals there were 21 to 26 ms, not two display intervals, and a swap present was two to four times as likely to be one; the interval p95 stayed between 18.5 and 26 ms from run to run of the same bundle, which is the laptop's clocks. What scales with the sites on a swap present was found in the code and the probe's counters instead, below.

**A staged frame's last slice fell on the present of its own swap.** The clock asks for the rest of a staged frame when one present is left before the step, so the swap's present also carried the last slice, its decode on the card and the new frame's block boxes (about 2 ms at M2, step 4). Block boxes made ahead (below) found a present of their own for 6 of 169 swaps.

### What changed

**The gizmo at rest writes its triad onto its elements instead of rendering.** `viewer/gizmo-figure.ts` computes every number of an arm (`armFigure`), which `GizmoFace` now renders from; on a turn with nothing hovered or held, and with the arms in the same paint order and of the same kinds (`triadKey`), `Axes` writes those numbers onto the elements it found once after the last render (`triadPainter`), each attribute only where its text changed. A hover, a drag or a change of order renders as before, and a render always reads the latest arms. In a CPU profile of the 104,000-site run the gizmo's script time a present fell from 1.39 ms (its React render and commit, 16 per cent of the page's script) to 0.34 ms. This is this project's own construction; the gizmo stays a CSS containment root.[^18]

**A staged frame is now whole a present before its swap.** `Positions.trickle` spreads the rows over the presents left less the step's own (`gl/positions.ts`), so slices are about a quarter larger at M2's 4.7 presents a data step and the swap's present sends nothing. This is this project's own construction.

**The new frame's block boxes and fog-range group boxes are made before the swap.** In the culling pass, once a staged frame's mirror holds all of it and no slot has taken it (`stagedWaiting`), each engine group makes its block boxes from that buffer under the key the swap will give the texture (`swappedKeyOf`: one more counted write), so the swap's present finds them made (`gpu/cull-blocks.ts` `boxAhead`). The page makes the staged frame's fog-range group boxes (a pass over every brick, 0.44 ms a step at 104,000 sites and 2.9 ms traced at M2 in step 9) from its brick boxes (`Positions.stagedBoxes`, new) a quarter of the groups a present, and a swap that comes first finishes them (`gl/detail-box-range.ts` `boxAhead`). On the 104,000-site run the block boxes made ahead followed the swaps (83 for 87 swaps far, 166 for 86 close, where atoms and bonds are two engine groups), while those made on a swap present rose by 3 and 8 over the same windows, where 1.5 a swap were made before the slices were moved; every fog grouping of the measured windows was made ahead and none was regrouped. Both are this project's own construction, over the cluster culling of GPU-driven pipelines[^1] and the branch and bound search of step 4.[^5]

### Measured effect

**M2 could not be measured warm: the RAM watchdog stopped every M2 run of this step.** Three runs with polyhedra were stopped while loading (3.3 to 3.4 GB free at the start), and two without polyhedra, made back to back once 3.9 and 4.5 GB were free, were stopped at the cold close view (step-9 bundle) and at the start of the warm-up (new bundle). Per the session's rules no further runs were made. The cold far views they did measure are single samples and within the spread of earlier runs. On the 228,000-site run, measured in alternating pairs, the interval p95 of either bundle moved between 18.5 and 26 ms with the laptop's clocks, and its p99 between 19 and 47 ms, so no difference could be shown there either.

| Run (every effect but polyhedra) | Free at start (MB) | Cold far fps, p50 / p95 (ms) | Cold close fps, p50 / p95 (ms) | Stopped |
| --- | --- | --- | --- | --- |
| Step-9 bundle (s10-base-onp) | 3,867 | 52.1, 18.2 / 28.4 | - | at the cold close view |
| New bundle (s10-new-onp) | 4,482 | 49.5, 18.1 / 35.6 | 46.3, 18.2 / 36.6 | at the warm-up |

### Correctness

**No change alters a picture, and the checks show it.** On the 104,000-site streamed run a scratch check (`staged-pictures.mjs`) paused playback at twelve moments, far and close, after every frame was held, and compared the culled with the whole WebGPU picture: all 960,000 pixels equal each time, with the block boxes of the frames shown made ahead and none made again during the captures. Screenshots of the gizmo at seven poses, end on included, were byte for byte the same with `__CAVITAS_GIZMO_REACT__ = true` and with the painter, and so were its elements' attributes. `engine-pictures.mjs` on the 4 x 4 x 4 supercell with outline and occlusion gave culled equal to whole equal to the stored-shape reference in every view, and `gpu-parity.mjs` passed. New unit tests: `gizmo-figure.test.ts` (a triad painted from one pose equals a render of the next, end on included, across turns), `cull-blocks.test.ts` (a staged frame waiting and its key after the swap), `detail-box-range.test.ts` (group boxes made ahead in full or in part give every brick's range); `packed-positions.test.ts` was updated for the step's present left free.

### Open

**M2 itself is the open item, and the close seeds' fragments were not reached.** The levers above remove from a swap's present the work that grows with the run, but whether that was what doubled one M2 interval in four needs M2 runs on a machine with about 4.5 GB free; the perspective views have not been measured since step 8, and a synthetic run of about 500,000 sites, which this laptop could not hold during the session, would be the cheaper next probe. A cheaper sphere fragment would change depth bits against the reference, and conservative depth output is not a WebGPU feature, so the seeds were left.

[^19]: Google. "Chrome DevTools Protocol: Profiler and Tracing Domains." 2024. https://chromedevtools.github.io/devtools-protocol/

## Continued

**This log continues in `doc/06_md60-implementation-log-2.md` from step 11 (memory of the whole M2 session, 2026-11-29).**
