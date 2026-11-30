# MD60: advice, round 2 (tails, close views, governor, memory)

## Scope

**This report answers four questions about the warm M2 benchmark from the code and the saved run files; nothing was run.** It was written from `spec/rendering/md60.md`, `doc/03` to `doc/06`, the code under `web/src/viewer/gpu`, `web/src/viewer/gl`, `web/src/state` and `web/src/lib/probe.ts`, and the benchmark results kept in the session's scratch folder (runs s9-b-o, s10-base-onp, s10-new-onp, s11-base-o, s11-new-o, s11-new-p). Every saving is an estimate to be confirmed with `web/scripts/md60.bench.mjs`. The formulas were checked numerically in a scratch script, since no computer algebra service was connected.

**The main finding is that about 9 ms of every close frame's GPU work is outside the timed total, and at least 6 ms of it is the polyhedra.** The tail model, the budgets, the ranking and the governor's behaviour all follow from that, so it should be confirmed first with two more timestamps.

## 1. Where the missed intervals come from

### The untimed part of a frame

**The timed GPU frame ends at the effects composite, but the frame does not.** `gpu/drawer-encode.ts` `withEffects` reopens the render pass for the translucent items with `stamped = false`, `gpu/drawer-present.ts` `upscale` has no timestamp writes, and `gpu/drawer-handle.ts` takes the frame's total from the first stamp to the end of the last pass in `lastRan`, which is `effects`. Polyhedra are translucent at the default `polyhedraOpacity` of 0.85 (`gl/shapes.ts` `hullLayer`), so they are drawn there on every present: 681,472 triangles (85,184 octahedra), unculled, 2.04 million vertex invocations that each read three sites, and a fragment that writes `frag_depth`, so no hidden fragment is rejected before shading.

**The run files show the cost: the loop's own period exceeds the timed frame by about 9 ms with polyhedra and by at most 3 ms without.** The probe's `presents` are stamped by `performance.now()` at each playback tick, so their median spacing is the period the loop really runs at; the benchmark's intervals are `requestAnimationFrame` timestamps, which are whole display intervals. The no-polyhedra run sits near the display's floor of 17.8 ms, so its 3.2 ms is an upper bound.

| Run and view | Polyhedra | Timed GPU p50 (ms) | Tick spacing p50 (ms) | Difference (ms) | fps |
| --- | --- | --- | --- | --- | --- |
| s11-new-o, warm close, orthographic | yes | 13.74 | 22.8 | 9.1 | 38.5 |
| s11-base-o, warm close, orthographic | yes | 13.78 | 22.5 | 8.7 | 39.8 |
| s9-b-o, warm close, orthographic | yes | 12.64 | 21.9 | 9.3 | 40.6 |
| s11-new-p, warm close, perspective | yes | 14.00 | 23.6 | 9.6 | 38.0 |
| s11-new-o, cold close, orthographic | yes | 15.29 | 25.1 | 9.8 | 36.6 |
| s10-new-onp, cold close, orthographic | no | 15.51 | 18.7 | 3.2 or less | 46.2 |

**The spikes of single passes come with the polyhedra too.** In the far view the blend's p99 is 8.5 to 13.2 ms with polyhedra and 2.4 ms without (p50 2.0 to 2.3 in both), and the size bin's is 9.6 to 13.4 ms against 3.7 (s11-new-o against s10-base-onp). A timestamp is written when the card reaches a command, not when the draws before it have drained, so the unfinished hull work of one frame is charged to the first passes of the next. This reading is an inference from the correlation, not a measurement.

### Why the period follows the GPU's total

**Chrome does not begin a new main frame while the last one's swap is outstanding, so a frame whose GPU work exceeds the display interval lengthens the loop.** The compositor's scheduler throttles `BeginMainFrame` on pending swaps, and the display compositor waits for the WebGPU work its frame reads.[^cc] WebGPU gives a page no present mode and no queue depth to set,[^canvas] and the code awaits nothing, so there is no triple buffering to switch on. A median period of 22 to 25 ms, neither one display interval nor two, is the mark of a loop bound by the card. The mechanism is read from Chromium's documentation and from step 4's trace (the GPU process waiting in `Present`), not from a new trace.

**The causes below are ranked by the share of missed intervals each explains.** A second draw in one animation frame was ruled out (`gl/viewer.ts` `draw` cancels a pending invalidation), as were waits for data when warm (2 to 7 held presents of 300 to 400).

| Rank | Cause | Evidence | Far views | Close views |
| --- | --- | --- | --- | --- |
| 1 | Translucent pass (polyhedra), untimed | table above | lifts the total to about 17 ms, the display's edge | 6 of 23 ms |
| 2 | Timed passes over budget by themselves | 46 fps without polyhedra at 15.5 ms | no | 12.6 to 14.0 ms |
| 3 | Spread of GPU time and of the laptop's clocks | p99 over p50: 1.6 close, 2.0 to 2.5 far | turns the edge into 12 per cent misses | lengthens the tail |
| 4 | Other untimed work: upscale over 2.8 M pixels, other translucent items, the compositor's blend of a premultiplied full-size canvas | 3.2 ms or less | yes | yes |
| 5 | Page: tick p50 5.6 to 6.5 ms, p99 13 to 18 ms; a third of the close view's slice bytes fall back to `writeBuffer` (203 of 615 MB) | probe phases, work counters | 1 to 2 per cent | 1 to 2 per cent |
| 6 | Block boxes still made on a swap's present | 60 made late against 136 ahead in 8 s close; 13 against 84 far | small | about 2 ms on a third of swaps |
| 7 | Major collection (one of 46 ms in 8 s, step 4's trace) | trace | one tripled interval | one tripled interval |
| 8 | Governor | at the floor on every present | none | none |

### A model of the frame rate

**Let a frame's GPU-side work be $G = G_t + G_x + G_0$: the timed passes, the translucent pass and the rest.** With the display interval $T = 17.8$ ms, the loop is bound by the display while $G \le T$ and by the card above it. An overshoot is carried into the next frames as the waiting time of a single-server queue, Lindley's recursion,[^lindley] $W_{i+1} = \max(0,\ W_i + G_i - T)$, and every $T$ of carried overshoot costs one display interval. The share $q$ of doubled intervals and the frame rate are then

$$q = \frac{E\big[(G - T)^+\big]}{T}, \qquad \text{fps} = \frac{1}{T\,(1 + q)} .$$

**For a lognormal $G$ with median $m$ and log deviation $\sigma$ the overshoot has a closed form, and it reproduces four measured views.** $E[(G-T)^+] = m\,e^{\sigma^2/2}\,\Phi(d) - T\,\Phi(d - \sigma)$ with $d = (\ln(m/T) + \sigma^2)/\sigma$; for a normal $G$ it is $\sigma[\varphi(z) - z(1 - \Phi(z))]$ with $z = (T - \mu)/\sigma$. Applying the queue to this loop is this project's own construction; $\sigma$ is taken from each view's p99 over p50.

| View | $m$ (ms) | $\sigma$ | Predicted fps | Measured fps |
| --- | --- | --- | --- | --- |
| Close, warm | 22.8 | 0.36 | 39.8 | 38.0 to 40.6 |
| Far, warm (7.5 + 6 + 3.2) | 16.7 | 0.30 | 50.7 | 46.4 to 50.3 |
| Far orthographic, step 6 (5.1 + 6.4 + 3.2) | 14.7 | 0.20 | 55.1 | 55.8 |
| Close, cold, no polyhedra | 18.7 | 0.20 | 50.0 | 46.2 |

**A p95 under 20 ms needs $q < 0.05$ and 55 fps needs $q \le 0.022$; the table gives the median that meets each.** The strict column assumes no carry at all, $P(G > T) < 0.05$, which is $m \le T e^{-1.645\sigma}$; for a normal $G$ the same rule is $\mu + 1.645\,\sigma \le 17.8$ ms, so $\mu \le 15.3$, 14.3, 13.4 and 11.9 ms at $\sigma/\mu$ of 0.10, 0.15, 0.20 and 0.30.

| $\sigma$ | Median for 55 fps, with carry (ms) | Median, strict (ms) |
| --- | --- | --- |
| 0.10 | 17.0 | 15.1 |
| 0.15 | 15.9 | 13.9 |
| 0.20 | 14.8 | 12.8 |
| 0.30 | 12.6 | 10.9 |

**Each view must bring its whole GPU frame to a median of 14 ms, which is 10 ms of timed passes once the translucent pass costs 1 ms.** At $\sigma = 0.2$ a median of 14 ms gives $q = 0.012$ and leaves 0.01 for the page; a stretch 15 per cent slower still gives about 54 fps. The page's own budget is a tick of 5 ms at the median and 12 ms at p99, so that the tick, style, paint and commit fit one interval.

| View | Timed now (ms) | Whole now (ms) | Whole budget (ms) | Timed budget (ms) | Still to find besides the polyhedra (ms) |
| --- | --- | --- | --- | --- | --- |
| Far orthographic | 7.5 | about 16.7 | 14 | 10 | none |
| Far perspective | 8.3 | about 17.5 | 14 | 10 | none |
| Close orthographic | 12.6 to 13.7 | 21.9 to 22.8 | 14 | 10 | 2.6 to 3.7 |
| Close perspective | 14.0 | 23.6 | 14 | 10 | 4.0 |

**Two stamps and one record would settle the model.** Add `translucent` and `present` to `gpu/pass-timing.ts` `PASSES`, stamp the reopened pass and the upscale, and push each present's `finishedIn` into the probe beside its interval; the pair $(G_i,\ \text{next interval})$ tests the recursion directly, and a one-pixel scissor on the translucent pass splits its vertex cost from its fragment cost.

## 2. Cheapest changes for the close views

### The translucent pass

**Draw only the hull triangles whose 32 A cube meets the frustum.** Sort the triangles by cube when they are packed (`gpu/hull-corners.ts` `packHullCorners`) and keep each cube's vertex range; `gpu/drawer-encode.ts` `everyRow` already draws merged ranges for `cellRanges`. A cube's box is the union of the frame boxes of every tile its corner sites belong to, each moved by its lattice offset, combined under the blend weights as `gl/detail-box-range.ts` combines brick groups, so no corner can lie outside it. A scratch count over a full turn of the benchmark's close camera found 16 to 20 per cent of the 512 cubes in view (the column is 3.7 per cent of the volume, so 16 A cubes would do better). This is this project's own construction, and its bound is none.

**Under an orthographic camera a planar triangle needs no fragment depth, and without it the card rejects hidden fragments before shading.** There `depthOf` is an affine map of the view depth, so the rasteriser's interpolated depth is the value `surfaceFragment` and `lineFragment` write (`gpu/shader-shapes.ts`); WGSL has no conservative depth output,[^wgsl] so writing it forces the test after shading. By the Beer-Lambert estimate of `doc/05`,[^boolean] $(1 - e^{-\sigma L})/(\sigma L) = 0.11$ of hull fragments stand in front of the opaque depth at $\sigma = 0.037$ per A and $L = 250$ A. The bound is float rounding of the depth, which can move the edge pixels where a face cuts a sphere. Perspective keeps the output, because the buffer holds linear depth; a buffer of reversed hyperbolic depth[^reed] would lift that but touches every pass, and is not advised now.

**Six indexed corners a hull, with the face normal from screen-space derivatives, cut the vertex stage's reads from about 204 MB to 29 MB a frame.** Today each of a hull's 24 vertices reads its triangle's three sites to compute one corner and the normal. With an index buffer over six corner records a hull, the normal is $\mathrm{normalize}(\partial_x p \times \partial_y p)$ of the interpolated view position, which is exact for a plane up to rounding.[^wgsl] At the 35 GB/s of `doc/05`'s cost model that is 5.8 ms against 0.8 ms. It helps the far views, where every hull is in the frustum. This is this project's own construction on a standard technique.

### Alternating the blend and the cull

**While the frame is over budget at the floor share, let odd presents blend and draw the seeds only, and even presents keep the pose and cull.** The first kind saves the cull, the pyramid and the fresh rows (about 3.5 ms), the second the blend (about 2.1 ms): 2.8 ms a frame on average, and under the carry model the average is what counts. The played pose is then sampled at half the present rate, every atom one present late together, so each picture is a true pose of the run at most 17.8 ms old; the camera still moves every present. A row that becomes visible appears at most one present late and never at a wrong depth, because the seeds are depth tested. A data step due on a culling present waits for the next one. This is this project's own construction over two-phase culling;[^haar] it goes in `viewer/drive-frames.ts` (hold the phase), `gpu/drawer-encode.ts` (skip `pyramidPass`, `cullingPass` and the fresh draw, keep `one.side`) and `gl/governor.ts` (the switch).

### Quads and fragment mathematics at one sample

**A stick's quad needs no 0.71 pixel margin on a one-sample frame.** `MARGIN` covers every sample position of a pixel; at one sample a pixel is covered where its centre lies in the quad,[^raster] and a centre whose ray meets the cylinder lies inside the projected capsule, so a rounding margin of 0.05 pixel is enough (vertex positions snap to 1/256 pixel). For a stick of 1.5 pixel radius and 12 pixels shown, the quad falls from 72.6 to 46.8 square pixels. The same holds for `ellipseCorner`'s `widen`. It goes in `gpu/shader-draw.ts` `stickCorner`; the bound is none, and the derivation is this project's own.

**A moving-frame variant of the two fragment shaders can drop about a third of their operations.** Pipelines are already made per sample count. Under an orthographic camera the ray is constant, so the stick's axis, span and $1/a$ can be flat varyings; the two cover tests can compare squared distances; the normal is the offset from the axis divided by the radius; and the depth is $d = \tfrac12(P_{22}z + P_{32}) + \tfrac12$. Plain groups can leave out the grain and shell branches. The depth then differs by a few units in the last place, so pixels where two surfaces nearly tie may change, of the order of the blend's stated bound (about 100 of 388,800).

**A sphere's fragment depth cannot be dropped with every effect on.** For disjoint convex bodies the chords a ray cuts are disjoint intervals, so their order along the ray is the order of their midpoints; under an orthographic camera a sphere's chord midpoint is its centre's depth, constant over its quad, so disjoint spheres would sort exactly by a flat quad with early rejection. This is this project's own derivation. It fails where bodies intersect: hull faces pass through atom centres, cell bars cross atoms, and the outline and occlusion read the surface's depth.

### Outline, occlusion and the present path

**The outline's composite can leave most pixels after four reads.** `gpu/shader-effects.ts` `ring` reads up to 28 neighbours at a reach of three pixels. A level holding the nearest depth of each 4 by 4 block, made by one small compute pass like the pyramid's, lets a pixel with nothing nearer within reach stop at once; the result is identical. The hierarchy is that of Greene et al.[^greene] with the nearest depth in place of the farthest. Occlusion (0.5 ms) is left as it is.

**The present path has two small unmeasured items.** `gpu/drawer-setup.ts` configures the canvas with `alphaMode: "premultiplied"`, so the compositor blends a full-size canvas over the page each frame; with an opaque background `"opaque"` lets it treat the canvas as opaque.[^canvas] The upscale writes 2.8 million pixels a present. Both sit inside the 3.2 ms and should be stamped before they are changed.

**On the page, slices and work made ahead can leave the frame's task.** Sent in a task after the animation frame's, they no longer delay the frame's commands (tick about 1.5 ms shorter); more staging buffers than eight would end the close view's fallback to `writeBuffer`; and a swap whose block boxes are not ready should hold the pose one present instead of making them on the swap (`gl/positions.ts` `trickle`, `gpu/staging-ring.ts`, `gpu/cull-blocks.ts` `boxAhead`).

## 3. The governor

**The governor is not counterproductive; it is saturated and misled.** Its signal, `finishedIn`, is the wall clock from submission to completion, so it sees the whole 17 to 23 ms: that is why the share sits at 0.35 on every present even in the far view, whose timed frame is 7.5 ms. `SLOW_MS` is 18 ms, above the display interval, so it steps down only once intervals are already missed. And it reads cost as proportional to area, while a least-squares fit to step 8's forced shares gives seeds $= 2.6 + 22.6\,s^2$ and cull $= 2.6 + 12.5\,s^2$ ms (residuals under 0.1 ms): in the close view about 5.6 of 22.8 ms move with the share. A floor of 0.25 would save 2.7 ms and still miss.

**It should hold the whole frame's cost under a budget with headroom, with an affine cost model.** Let $a = s^2$ be the share of area and $c_k$ the whole frame's cost. Fit $c = F + K a$ by least squares[^bjorck] with exponential forgetting over the areas visited. Smooth the cost as Jacobson's round-trip estimator does,[^jacobson] $m \leftarrow m + (c - m)/8$ and $v \leftarrow v + (|c - m| - v)/4$, and ask for $m + 2v \le B$ with $B = 0.8\,T_d$, where $T_d$ is the display interval measured at rest (14 ms here). The share is then

$$a^* = \frac{B - 2v - \hat F}{\hat K}, \qquad s = \text{the largest step with } s^2 \le a^* ,$$

**A step up is taken only after $s_{j-1}^2 \le 0.9\,a^*$ for two windows, a step undone still doubles the wait, and the loop's gain has a known limit.** The model and the rule are this project's own construction. In integral form, $a_{k+1} = a_k + \gamma\,(B - c_{k-d})/\hat K$, the loop is stable for $0 < \gamma < 2\sin\!\big(\pi/(2(2d+1))\big)$, which is 1.0, 0.62 and 0.45 for a cost that arrives $d = 1$, 2 and 3 presents late; $\gamma = 0.3$ is safe. This limit is this project's own derivation from the characteristic equation $z^{d+1} - z^d + \gamma = 0$, checked by its roots. No proportional or derivative term is wanted: the cost follows the share at once, so the plant is a delay with no dynamics, and a derivative of a noisy cost only adds steps.[^astrom]

**When $a^*$ falls below the floor, the share cannot help and the governor should say so.** It then holds its integrator (anti-windup[^astrom]), switches on the alternation of section 2, and only after that, if the user allows it, takes steps of 0.30 and 0.25: the close view's timed frame is about $7.0 + 46\,s^2$ ms by this report's reading of the pass table, which is 12.6, 11.1 and 9.9 ms at 0.35, 0.30 and 0.25.

## 4. Memory

**The next three levers are on the page, in the first lap, and in the hold, in order of rising risk.** The figures are those of `doc/06` and of the benchmark's `bytes`.

| Lever | Saves | Where | Risk |
| --- | --- | --- | --- |
| Build followed hulls compact from the polyhedra columns, so the page never holds 57 floats a triangle | 149 to 155 MB of page arrays, steady | `viewer/shape-hulls.ts`, `gl/shapes.ts` `hullLayer`, `gpu/hull-corners.ts` | Low to medium: a WebGL fallback or export rebuilds them on demand |
| Write the frame store from the worker that holds the pieces, through a synchronous file handle[^opfs] | about 430 MB of collectable copies in the first lap (peak) | `state/stream.ts` `heldPiece`, `state/frame-store.ts`, `state/stream-composer.worker.ts` | Low to medium: one writer, the store's format unchanged |
| Hold a window of the run and read ahead from the store inside the worker | 350 to 450 of the hold's 530 MB | `state/stream-limits.ts`, `state/stream.ts`, `state/stream-hold.ts` | High: 256 MB stood M2 still (Never); safe only once reads never cross the page's thread, and a loop's eviction is then first in, first out, which is Belady's rule for it[^belady] |
| Fallback for the third: blend from packed frames on the card (`doc/05` item 4) | 53 MiB of GPU memory (six float buffers, 101 to 48 MiB) and the decode pass | `gpu/unpack.ts`, `gpu/positions-stage.ts`, `gpu/stage-upload.ts` | Medium |

## Ranked changes

**The eight changes below are ranked by expected milliseconds of the whole GPU frame; together they bring the close views to about 13 to 14.5 ms and the far views to about 12 ms.** Ranges are estimates; rank 1's split between vertices and fragments is not known until the pass is stamped, and rank 4's lower steps act only when the others do not reach the budget.

| Rank | Change | Far ortho | Far persp | Close ortho | Close persp | Picture bound | Effort | Where |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Stamp the translucent pass and the upscale; hull triangles by cube in the frustum; no fragment depth for planar triangles under an orthographic camera | 0.5 to 2 | 0 | 5 to 6 | 4 to 5.5 | None; depth rounding at face and sphere edges | Low to medium | `gpu/pass-timing.ts`, `gpu/drawer-encode.ts`, `gpu/hull-corners.ts`, `gpu/shader-shapes.ts`, `gpu/drawer-setup.ts` |
| 2 | Indexed hull corners, normal from derivatives | 3 to 5 | 3 to 5 | 0.3 | 0.3 | Normal within rounding | Medium | `gpu/hull-corners.ts`, `gpu/shader-shapes.ts` `SURFACE` |
| 3 | Alternate blend and cull on moving frames over budget | 1.0 | 1.0 | 2.8 | 2.8 | Pose and newly visible rows at most one present late | Low to medium | `viewer/drive-frames.ts`, `gpu/drawer-encode.ts`, `gl/governor.ts` |
| 4 | Governor on the whole frame's cost, affine model, budget 14 ms; steps 0.30 and 0.25 as a last resort | 0 | 0 | 1.5 to 2.7 | 1.5 to 2.7 | Moving frame 2.2 to 2.7 CSS pixels a drawn pixel | Low to medium | `gl/governor.ts`, `gpu/drawer-handle.ts` |
| 5 | Present path and page: opaque canvas, slices after the frame's task, boxes never on a swap | 0.5 to 1.5 | 0.5 to 1.5 | 0.5 to 1.5 | 0.5 to 1.5 | None | Low | `gpu/drawer-setup.ts`, `gl/positions.ts`, `gpu/staging-ring.ts`, `gpu/cull-blocks.ts` |
| 6 | Outline's early exit on a nearest-depth level | 0.1 | 0.1 | 0.2 to 0.3 | 0.8 to 1.2 | None | Medium | `gpu/shader-effects.ts` `ring`, `gpu/drawer-targets.ts` |
| 7 | One-sample quads without the sample margin | 0 | 0 | 0.3 to 0.5 | 0.3 to 0.5 | None | Low | `gpu/shader-draw.ts` `stickCorner`, `ellipseCorner` |
| 8 | Moving-frame fragment variant | 0 | 0 | 0.3 to 0.6 | 0.2 to 0.4 | Depth within a few units in the last place | Medium | `gpu/shader-draw.ts`, `gpu/drawer-setup.ts` |

## For the user to confirm

**Four choices in this report are assumptions until the user confirms them.** First, that polyhedra at their default opacity of 0.85 are the "all effects" case to meet. Second, that on moving frames the played pose and newly visible rows may lag by one present. Third, whether moving frames may be drawn below a share of 0.35. Fourth, that a median of 14 ms for the whole GPU frame, with $\sigma = 0.2$ and a display interval of 17.8 ms, is the budget to design to.

[^cc]: Chromium Authors. "How cc Works." Chromium Source Documentation, 2024. https://chromium.googlesource.com/chromium/src/+/main/docs/how_cc_works.md
[^canvas]: W3C GPU for the Web Working Group. "WebGPU." W3C Candidate Recommendation, 2024, section "Canvas Configuration". https://www.w3.org/TR/webgpu/#canvas-configuration
[^lindley]: Lindley, D. V. "The Theory of Queues with a Single Server." Mathematical Proceedings of the Cambridge Philosophical Society, vol. 48, no. 2, 1952, pp. 277-289. https://doi.org/10.1017/S0305004100027638
[^wgsl]: W3C GPU for the Web Working Group. "WebGPU Shading Language." W3C Candidate Recommendation, 2024, sections "Built-in Values" and "Derivative Built-in Functions". https://www.w3.org/TR/WGSL/
[^boolean]: Chiu, Sung Nok, Dietrich Stoyan, Wilfrid S. Kendall, and Joseph Mecke. Stochastic Geometry and Its Applications. 3rd ed., Wiley, 2013. https://doi.org/10.1002/9781118658222
[^reed]: Reed, Nathan. "Depth Precision Visualized." NVIDIA Developer, 2015. https://developer.nvidia.com/content/depth-precision-visualized
[^haar]: Haar, Ulrich, and Sebastian Aaltonen. "GPU-Driven Rendering Pipelines." Advances in Real-Time Rendering in Games, SIGGRAPH 2015. https://advances.realtimerendering.com/s2015/
[^raster]: W3C GPU for the Web Working Group. "WebGPU." W3C Candidate Recommendation, 2024, section "Rasterization". https://www.w3.org/TR/webgpu/#rasterization
[^greene]: Greene, Ned, Michael Kass, and Gavin Miller. "Hierarchical Z-Buffer Visibility." Proceedings of SIGGRAPH 93, ACM, 1993, pp. 231-238. https://doi.org/10.1145/166117.166147
[^bjorck]: Bjorck, Ake. Numerical Methods for Least Squares Problems. Society for Industrial and Applied Mathematics, 1996. https://doi.org/10.1137/1.9781611971484
[^jacobson]: Jacobson, Van. "Congestion Avoidance and Control." Proceedings of SIGCOMM 88, ACM, 1988, pp. 314-329. https://doi.org/10.1145/52324.52356
[^astrom]: Astrom, Karl Johan, and Richard M. Murray. Feedback Systems: An Introduction for Scientists and Engineers. Princeton University Press, 2008. https://fbswiki.org/
[^opfs]: WHATWG. "File System Standard." Living Standard, 2024, section "FileSystemSyncAccessHandle". https://fs.spec.whatwg.org/
[^belady]: Belady, L. A. "A Study of Replacement Algorithms for a Virtual-Storage Computer." IBM Systems Journal, vol. 5, no. 2, 1966, pp. 78-101. https://doi.org/10.1147/sj.52.0078
