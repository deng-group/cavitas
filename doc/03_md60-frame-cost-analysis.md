# Million-atom MD frame cost: where the frame goes and what to change

## Scope

**This report reads the WebGPU renderer's code on branch md60-engine to explain the measured cost of the ALF run M2 and to rank changes towards 60 fps.** The run has 1,107,392 sites, about 1.27 million bonds and 64 frames, and is drawn orthographically in a 2160 x 1290 device-pixel canvas on an Intel Iris Xe. No browser or benchmark was run; every figure below is either a measurement quoted from the task or an estimate from the code, and estimates are marked as such. File references are to web/src/viewer unless another root is named. The proposed engine of doc/02 and the survey of doc/01 are taken as given.

## 1. Why zooming in grows rows, shapes and batches, and why the close view does not cull

**The extra bytes in the close view are the bonds, which the far view does not draw at all.** The default stick radius is 0.12 A (settings/schema-structure.ts:153). At zoom 1 the 250 A crystal fills the canvas at roughly 3.5 device pixels per angstrom, so a stick is about 0.42 px across its radius. That is under the 0.5 px size rule (gl/primitives.ts:50), and choose() leaves the whole bond mesh out when its shown radius is under that rule (gl/primitives.ts:123, with the stick radius passed as shown at gl/scene.ts:761). A mesh left out is not an item (gpu/backend.ts:338-340), so WebGPU never mirrors its rows. At zoom 10 the stick is about 4 px and the bond mesh appears. The arithmetic matches the measurement exactly, as the table shows.

| Card buffer | Far (MB) | Close (MB) | Rule in code |
| --- | --- | --- | --- |
| Atom rows | 53.2 | 53.2 | 3 texels of 16 B a row (gl/instances.ts:50) |
| Bond rows | 0 | 142.2 | 7 texels of 16 B a row (gl/instances.ts:52) |
| Atom shapes | 17.7 | 17.7 | 16 B a row (gpu/drawer-resources.ts:282) |
| Bond shapes | 0 | 81.3 | 64 B a row (same line) |
| Culling lists | 13.6 | 28.9 | three lists of 4 B a row plus two bits (gpu/drawer-resources.ts:297-310) |

**Periodic context and copies are not the cause.** The atom rows are 53.2 MB in both views, which is one row a site; the periodic-context copies of a played run add only the few images that cross a face (periodic-context.ts:66-78). The batch count is the item count (gpu/backend.ts:397), so 4 to 6 is the two bond meshes that appear, one for each drawn group, most likely the run's own group and its periodic-context group.

**The close view skips culling because the frame-cost governor drops it to one sample, and one sample turns culling off.** The governor steps the canvas share down whenever the card's frame cost is over 18 ms (gl/governor.ts:29, 110-115), and a frame at a reduced share is drawn at one sample (gpu/drawer-context.ts:114-119, called at gpu/drawer-handle.ts:37). The encoder then sets whole for any one-sample frame (gpu/drawer-encode.ts:48), so the culled list is empty (gpu/drawer-encode.ts:350) and seeds, pyramid and cull never run. Items stay marked culled (gpu/scene-items.ts:89), so their shapes stay stored and the shape pass still runs (gpu/drawer-encode.ts:221). The close frame therefore pays for stored shapes and gets no culling in return: every one of the 2.4 million rows goes through the vertex stage although about 1 to 2 per cent of them are on screen at zoom 10. The 30 MB of culling buffers come from the few frames drawn at full share after a pause.

**The governor also churns the card's surfaces, which explains the 89 to 110 ms p95.** A gap of 100 ms or three frame costs counts as a pause and resets the share to 1 (gl/governor.ts:99-103). The next frame is then drawn at four samples with culling, costs far more, and steps down again. Each change of share or sample count resizes the WebGPU canvas (gpu/drawer-handle.ts:31-35) and drops and remakes the colour, depth and pyramid targets (gpu/drawer-resources.ts:327-366). The governor's own comment says each change of size can stall the frames after it (gl/governor.ts:5-8). The governor is this project's own construction.

## 2. The shape pass

**The shape pass costs 3.7 ms far and 14.4 ms close because it is a memory pass whose size doubles once the bonds appear.** For each atom it reads three row texels (48 B), the site's position from up to four frames (64 B, gpu/shader-common.ts:153-165), and writes one vec4 (gpu/shader-shapes.ts:13-20, 73-77). For each bond it reads seven texels (112 B), two sites, and for a multiple bond a third, each from four frames, solves the lane shift and the trims buried inside the end atoms, and writes four vec4s (gpu/shader-shapes.ts:29-52, 79-85). Each 256-row block also reduces its bounding box in workgroup memory for the cull's block test (gpu/shader-shapes.ts:87-100).

| Rows | Bytes moved a row | Total a frame | Time at 38 GB/s |
| --- | --- | --- | --- |
| 1.11 M atoms | about 128 B | 142 MB | 3.7 ms (measured 3.7) |
| 1.27 M bonds | about 300 to 370 B | 390 to 470 MB | 10 to 12 ms |
| Both | | 530 to 610 MB | 14 to 16 ms (measured 14.4) |

**It runs on every display frame on which the playhead moves.** A row's shapes are recomputed when shapedFrom changes (gpu/drawer-encode.ts:221-233), and that key holds the four curve weights and phase (gpu/drawer-resources.ts:378-384). Smooth curve playback writes new Catmull-Rom weights on every animation frame (playback.ts:606-616, viewport-rebuild.tsx:351-357), so every non-held frame reruns the pass; only held frames and pure camera turns skip it. The four-frame blend is the Catmull-Rom spline[^1]; the stored-shape pass itself is this project's own construction. The same per-site blend is repeated for every row that names the site, so a site with four bonds is blended five times a frame.

## 3. Hooks and between on the main thread

**Between is mostly the draw itself, because playback draws synchronously inside it.** The clock times between around the playback step (drive-frames.ts:101, 129), and the step ends in scene.present, which calls viewer.draw() at once (viewport-rebuild.tsx:368-372). Viewer.draw times hooks and draw inside it (gl/viewer.ts:385-388). So between (16.1 ms close) is hooks (9.8) plus draw (4.9) plus about 1.4 ms of rail updates, curve weights and frame swaps. On held frames the picture is drawn by the camera's own animation-frame draw instead, outside the tick, which is why the far tick (5.9 ms) is smaller than hooks plus draw.

**Hooks are the before-draw callbacks, and the main one recomputes camera-dependent state from the CPU copy of the scene every frame.** The large callback (viewport-lifecycle.tsx:136-191) asks the brick planner for the structure's depth range to set the fog band (viewport-lifecycle.tsx:124-135, gl/detail-measure.ts:94-153). That call first combines every brick's box under the new curve weights (gl/detail-measure.ts:57-82), about 33,000 bricks times 3 axes times 4 frames, then places the atoms of the bricks that can hold the front or back from CPU positions. When a frame arrives without its tile boxes, measureSlot walks all 1.1 million sites (gl/detail-measure.ts:27-43), and reading positions.data decodes the whole packed frame into floats first (gl/packed-textures.ts:62-71). The callback then writes fog, outline and guest-edge uniforms into every material (gl/scene.ts:994-1018, 848-907), lays out badges and, when any text is shown, plans and paints the text overlay. Two smaller hooks run as well (viewport-camera.ts:86-90 and lib/automation.ts:319). The code does not show which of these takes most of the 5 to 10 ms; the brick work, the frame decode on arrival and garbage collection of a 0.6 to 1.0 GB heap are the likely parts, and each hook should get its own probe phase before it is changed.

**Draw repeats scene-graph work that WebGPU does not need.** Each draw calls itemsOf over the whole scene twice (gpu/backend.ts:326, 339), sorts the items (gpu/backend.ts:355, gpu/scene-items.ts:142-158), and runs a full three.js WebGL render with the subject hidden only to set matrices and clear the WebGL canvas (gpu/backend.ts:251-258, 334). That WebGL canvas was created with 4x MSAA (gl/renderer.ts:68-74), so every frame also clears and resolves a hidden multisampled framebuffer on the same GPU. The encoder then builds fresh bind groups for every draw of every pass (gpu/drawer-encode.ts:127-136, gpu/drawer-resources.ts:445-447) and a fresh uniform ArrayBuffer (gpu/drawer-resources.ts:388, 410), which feeds the collector.

**These can leave the per-frame path in four steps.** Cache the item list and its order on a scene-graph version and rebuild only when it changes. Replace layOnly's render with a matrix and uniform update, and make the WebGL context non-multisampled and 1 x 1 while WebGPU draws, resizing it only for a WebGL export. Write fog, outline and edge uniforms only when their inputs change, and take the fog band from the per-tile boxes the stream already sends, or from the GPU block bounds, instead of from CPU positions. Cache bind groups and reuse the uniform staging arrays. Together these should bring hooks under 1 ms and draw to about 1.5 ms. They may matter twice on this laptop, where the CPU and the integrated GPU share one power budget.

## 4. Seeds and the two-phase cull

**Seeds costs 17 ms in the far view because it is the frame's real picture, drawn at four samples with fragment depth.** The two-phase scheme draws last frame's kept rows first (seeds), builds a depth pyramid, tests every row against it, and then draws only the rows newly kept (gpu/drawer-encode.ts:405-475). This is the two-phase occlusion culling of Haar and Aaltonen,[^3] over the hierarchical depth buffer of Greene et al.;[^4] the per-row test and its lists are this project's implementation. Seeds therefore draws nearly every visible atom: at zoom 1 the atoms are about 2 to 3 px in radius, so each is two tiny triangles. Each fragment writes its own depth, which turns off early depth rejection, and each is shaded in 2 x 2 quads, so small triangles waste most lanes.[^5] At four samples every covered sample is written, and Intel's guide for this GPU advises against multisampling for that bandwidth.[^2] The draw is fragment-bound, not vertex-bound.

**The cull adds 11.3 ms to that picture, and on this scene it costs more than it saves.** The pyramid's first level reads all four samples of the 2160 x 1290 depth, 44.6 MB, with sixteen texture loads a thread (gpu/shader-cull.ts:11-20); that is 5.4 ms. The test, scan and scatter over 1.1 million atoms is 5.9 ms (gpu/shader-cull.ts:253-302). A culled frame is therefore about 3.7 + 17.1 + 5.4 + 5.9, roughly 32 ms, against about 3.7 + 15.5, roughly 19 ms, for a whole frame at the governor's reduced share and one sample. The comparison is not like for like, because the whole frames are drawn smaller, but it shows that the sample count and the per-fragment cost, not the number of rows, decide the far frame. Culling does pay in the close view, where 98 per cent of the rows are off screen; today the governor prevents it there.

## 5. The points path and the shared small-primitive stage

**The points path draws a whole scene as atoms on a pixel word, not as rows.** It is chosen only from 2,000,000 sites (points/eligible.ts:17). Its points are sorted by 8 A tile (points/wgsl.ts:5-7). A classify pass lists the tiles in the frustum; a splat pass gives each listed tile a workgroup and each point a lane, and an atom of at most 1.25 px radius (points/frame.ts:25) writes, at every pixel centre its sphere covers, a 32-bit word of 20-bit depth, 4-bit element and 8-bit light with one atomicMax (points/wgsl.ts:48-56, points/wgsl-splat.ts:38-57). Larger atoms are listed for quads, an occluder grid removes hidden quads and sticks (points/occlude.ts), and a full-screen resolve shades each pixel's word once into every sample. A played run is decoded in the shader from four packed frames (points/wgsl.ts:68-80, points/frames.ts). The device test and cost policy choose the word writer and tile batch per machine (points/device-profile.ts, points/cost-policy.ts). The single-word form is the 32-bit compute rasterisation of Schuetz et al.;[^6] the rest is this project's own design. The ordinary path has a second, general splat behind a boot switch that is off by default (gpu/splat.ts:21-25); it uses two passes, nearest depth then owner id, so it keeps per-row colour.

**The refusals fall into three groups, and each needs a specific piece of the shared engine.** The table lists the points path's refusals (points/eligible.ts:53-77) and the structural limits behind them.

| Refusal or limit | Where | What sharing needs |
| --- | --- | --- |
| Colour only per element, at most 16 elements; no per-atom alpha, veil, tint, sectors, mixed sites or atom channels | points/wgsl.ts:15, 48-56; eligible.ts:55, 67, 74 | An id word instead of an element word: the two-pass 32-bit depth-then-owner form gpu/splat.ts already uses, or one 64-bit atomic where the adapter offers atomic-vec2u-min-max[^7] |
| Scene-wide switch at 2 M sites; source built from document columns, not from groups and rows | eligible.ts:17; points/source.ts | A per-primitive size bin inside the ordinary path, reading the same rows, so any scene and any group can splat its small atoms |
| Played runs only from worker-packed frames, with a frame ring of its own | eligible.ts:58-60; stream-composer.ts:31; points/frames.ts | One shared positions stage that every primitive reads |
| Periodic context, repeat past one cell, boundary padding, molecule copies | eligible.ts:60-66 | Copies as a site index plus a lattice image (instancing[^8]), which the ordinary rows already carry |
| Guests, parts, translucent framework | eligible.ts:64-65, 70-72 | Per-group material and opacity in the id lookup; translucent groups stay on the raster path |
| Outline, polyhedra | eligible.ts:68-69 | A screen-space outline from depth and id edges[^9]; polyhedra drawn by the raster path over the same depth |
| Bonds of order two or more | eligible.ts:75, 80-90 | Lanes in the stick bin, as stickShapeOf does |
| Cut plane on a played run, split pane on a page canvas | eligible.ts:56, 62 | The cut in the positions stage; panes on the WebGPU channel |
| The ordinary splat refuses copies, untested rows, translucent, stencilled, sectored, parts-cut, in-front, contour and marker rows, and pictures | gpu/splat.ts:35-55 | The same id lookup, a stencil-free contour (above), and a tiled resolve for pictures |

**For M2 at zoom 1 a size bin helps only partly.** Its atoms are about 2 to 3 px in radius, above the 1.25 px point limit, so only the hydrogens and the far side of a zoomed-out view would splat. The far view gains more from a single-sample visibility buffer than from the splat itself (section 7).

## 6. Where memory goes

**On the card the close view holds about 600 MB, of which a third is buffers a different design would not need.** The figures are from the code; the GPU process total of 0.8 to 1.0 GB also holds staging, swap chains and freed surfaces awaiting release.

| GPU item | Close (MB) | Far (MB) | Note |
| --- | --- | --- | --- |
| Rows | 198 | 54 | 48 B an atom, 112 B a bond |
| Stored shapes | 101 | 18 | recomputable each frame |
| Culling lists | 30 | 14 | |
| Position frames | 35 to 88 | 35 to 88 | 17.7 MB a float frame, 2 to 5 held |
| WebGPU 4x colour and depth | 89 to 134 | 89 to 134 | depth counted at 8 B a sample by held() |
| Depth pyramid | 4 | 4 | |
| Hidden WebGL 4x framebuffer | about 100 | about 100 | gl/renderer.ts:68-74, cleared every frame |
| Governor's remade targets | varies | varies | gpu/drawer-resources.ts:331 |

**On the page the largest single waste is that every row array is kept although the card holds it.** letGo empties each row texture once uploaded (gpu/drawer-handle.ts:125-139), but the same Float32Array is still held as prepared.texels (gl/instances.ts:177, 200, 228; gl/prepared-rows.ts:12-16), kept for atom-channel layers (gl/instances.ts:126-129). That is 53 MB of atom rows and 142 MB of bond rows; in the far view the bond rows were never uploaded at all.

| Page item | MB (estimate) | Where |
| --- | --- | --- |
| Retained row arrays | 195 | gl/instances.ts:177-260 |
| Brick planner sets, list textures and row bits, used only by WebGL | about 50 | gl/detail-geometry.ts:96-132, gl/instances.ts:352-360 |
| Coverage radii and lists | about 15 | gl/instances.ts:131-133 |
| Drawn entries, one object an atom, and site homes | about 100 | periodic-context.ts:95-101, drawn.ts:136 |
| Packed position frames, and floats decoded on demand | 38, plus up to 88 | gl/positions.ts:74-78, gl/packed-textures.ts:62-71 |
| Composed-frame window and CPU frames | up to 32 and 64 | state/stream-texels.ts:26, 196-197 |
| Reference frame, site column, bond table | about 40 | state/stream.ts:121 |
| Stream pieces in the composer worker | about 430 (whole run held) | state/stream.ts:27-30, 52-54 |

**The stream hold is the largest item in the renderer process outside the main heap.** A looping run whose chunks fit under the 1 GB ceiling is held whole (state/stream.ts:27-30, 54); at about 6.6 MB a frame M2 fits, so the worker keeps about 430 MB, although the frame store already keeps the run on disk. With polyhedra on, a further cost appears: each hull corner is a separate 76 B vertex on the card and on the page (gpu/shader-shapes.ts:161, gl/shapes.ts:494-502), about 155 MB each if every one of the 85,184 aluminium atoms carries an octahedron.

## 7. Ranked plan

**The eight changes below are ranked by gain per unit of risk; the figures are code estimates to be confirmed with the benchmark.** Each line gives the files, the mechanism, the expected saving far and close, the risk to the picture and how it carries to other GPUs.

| Rank | Change and files | Mechanism | GPU and CPU saved, far / close | MB saved | Picture risk | Other GPUs |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Cull at any sample count, fixed surfaces: gpu/drawer-encode.ts:48, gpu/shader-cull.ts:5-31, gpu/drawer-resources.ts:327-366, gpu/drawer-handle.ts:31-35, gl/governor.ts | A one-sample pyramid variant; draw a reduced share into a viewport of fixed-size targets; step back up with hysteresis | far: p95 spikes gone; close: drawn 36.7 to about 10 ms | none | none, the cull is conservative | all |
| 2 | Main-thread trim: gpu/backend.ts:251-258, 326-355, gl/renderer.ts:68-74, gpu/drawer-encode.ts:127-136, viewport-lifecycle.tsx:136-191, gl/detail-measure.ts:27-43 | Section 3 | CPU 7 to 12 / 12 to 13 ms; GPU about 1 ms | about 100 GPU | none | all |
| 3 | Shared positions stage, no stored shapes: gpu/shader-shapes.ts, gpu/shader-common.ts:146-178, gpu/drawer-encode.ts:220-233, gpu/shader-draw.ts, gpu/shader-cull.ts | Blend each site once a frame (88 MB of traffic); rows read blended positions; block bounds from the stream's tile boxes | 3.7 to 2 / 14.4 to 2 ms | 18 / 99 GPU | lanes and trims must match stickShapeOf | all, plain compute |
| 4 | Tile-ordered compact rows: gl/instances.ts:174-260, rows.ts, gpu/copy-rows.ts | Sort rows by stream tile; 8 B atoms and 16 B bonds with element and style tables, exceptions in a side table | 1 to 2 ms each, from tighter blocks and less traffic | 45 / 170 GPU, 195 page | per-atom overrides need the side table | all |
| 5 | Visibility buffer at one sample with screen-space effects: gpu/shader-draw.ts, gpu/drawer-encode.ts, new effect passes; gl/scene.ts:702-777 contour meshes | Raster writes depth and id; one resolve shades fog, outline from id edges, and half-resolution GTAO[^10][^11] | seeds 17 to about 8, pyramid 5.4 to 1.5, plus 3 to 4 for effects; with outline on it also avoids a second unculled draw of 2.4 M rows | about 67 GPU | edges within half a pixel; outline look changes | keep MSAA on Apple by device profile |
| 6 | Shared size bin: gpu/splat.ts, points/ | Two-pass 32-bit splat (one 64-bit pass where offered) for atoms under about 1.5 px at any scene size; retire the 2 M switch | 2 to 5 ms far at smaller zoom; 0 close | the points path's duplicate rings | depth ties at 20 or 32 bits | profile-chosen writer |
| 7 | Hulls and cell in the shared engine: gl/shapes.ts:484-520, gpu/shader-shapes.ts:170-208 | Indexed corners reading the positions stage, culled by tile | with polyhedra on, several ms | about 130 GPU and page | none | all |
| 8 | Release page copies and cap the hold: gl/instances.ts, gl/prepared-rows.ts, gl/detail-geometry.ts, state/stream.ts:52-54 | Drop prepared texels after upload and restore from the card on demand; skip WebGL planner data; cap the worker hold at 256 MB | GC pauses shorter | about 250 page, 175 worker | none | all |

**Together the first five bring both views within reach of the 16.7 ms budget on paper.** The far frame would be about 2 (positions) + 8 (visibility raster of kept rows) + 1.5 (pyramid) + 3 (cull, tighter with tile order) + 3 to 4 (resolve, outline, AO), roughly 18 ms before the size bin, and the close frame about 2 + 10 + 2 + 4, roughly 18 ms, so changes 6 and 7 and the device profile's sample choice decide the last few milliseconds. Each stage is plain WebGPU with optional features detected at run time, so the same engine serves Apple and discrete GPUs, with the thresholds and the antialiasing method taken from the device profile.

[^1]: Catmull, Edwin, and Raphael Rom. "A Class of Local Interpolating Splines." Computer Aided Geometric Design, edited by Robert E. Barnhill and Richard F. Riesenfeld, Academic Press, 1974, pp. 317-326. https://doi.org/10.1016/B978-0-12-079050-8.50020-5
[^2]: Intel. "Intel Processor Graphics Xe-LP API Developer and Optimization Guide." https://www.intel.com/content/www/us/en/developer/articles/guide/lp-api-developer-optimization-guide.html
[^3]: Haar, Ulrich, and Sebastian Aaltonen. "GPU-Driven Rendering Pipelines." Advances in Real-Time Rendering in Games, SIGGRAPH 2015. https://advances.realtimerendering.com/s2015/
[^4]: Greene, Ned, Michael Kass, and Gavin Miller. "Hierarchical Z-Buffer Visibility." Proceedings of SIGGRAPH 93, ACM, 1993, pp. 231-238. https://doi.org/10.1145/166117.166147
[^5]: Fatahalian, Kayvon, et al. "Reducing Shading on GPUs Using Quad-Fragment Merging." ACM Transactions on Graphics, vol. 29, no. 4, 2010. https://graphics.stanford.edu/papers/fragmerging/shade_sig10.pdf
[^6]: Schuetz, Markus, Bernhard Kerbl, and Michael Wimmer. "Rendering Point Clouds with Compute Shaders and Vertex Order Optimization." Computer Graphics Forum, vol. 40, no. 4, 2021, pp. 115-126. https://arxiv.org/abs/2104.07526
[^7]: Schuetz, Markus, Bernhard Kerbl, and Michael Wimmer. "Software Rasterization of 2 Billion Points in Real Time." Proceedings of the ACM on Computer Graphics and Interactive Techniques, vol. 5, no. 3, 2022. https://arxiv.org/abs/2204.01287
[^8]: Falk, Martin, Michael Krone, and Thomas Ertl. "Atomistic Visualization of Mesoscopic Whole-Cell Simulations Using Ray-Casted Instancing." Computer Graphics Forum, vol. 32, no. 8, 2013, pp. 195-206. https://doi.org/10.1111/cgf.12197
[^9]: Saito, Takafumi, and Tokiichiro Takahashi. "Comprehensible Rendering of 3-D Shapes." Proceedings of SIGGRAPH 90, ACM, 1990, pp. 197-206. https://doi.org/10.1145/97880.97901
[^10]: Burns, Christopher A., and Warren A. Hunt. "The Visibility Buffer: A Cache-Friendly Approach to Deferred Shading." Journal of Computer Graphics Techniques, vol. 2, no. 2, 2013, pp. 55-69. https://jcgt.org/published/0002/02/04/
[^11]: Jimenez, Jorge, Xian-Chun Wu, Angelo Pesce, and Adrian Jarabo. "Practical Realtime Strategies for Accurate Indirect Occlusion." SIGGRAPH 2016 course notes. https://www.activision.com/cdn/research/PracticalRealtimeStrategiesTRfinal.pdf
