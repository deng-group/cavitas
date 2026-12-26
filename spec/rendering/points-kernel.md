# Points kernels for the camera, frame and pixel size

## Demand

Improve ten-million-site rendering on the user's laptop, including dense, close and channel views.
The user requested work on this rendering problem. *(user, 2026-10-24)*

Improve the candidate across all
five paths, both cameras and all three general scenes; a win on one path does not offset a regression elsewhere.
Keep the reference default until that comparison passes. *(user, 2026-10-25)*

Also address scenes with millions of exposed atoms alongside the current overdraw work. Savings from burial
culling do not establish cheaper visible-atom rendering; measure the two costs separately. *(user, 2026-10-25)*

Implement the mathematical approach: isolate classification, splatting and pixel updates; test local exact
maximum reduction and choose equivalent writers using measured costs. Preserve pictures, and retain direct
writes where reduction overhead does not pay. *(user, 2026-10-25)*

## Behaviour

- Hidden-geometry culling must preserve the existing close-view savings without slowing views where little
  is hidden. *(user, 2026-10-26: "When culling hides little, its extra passes cost more than they save. Solve this")* Dispatch its atom work from this frame's GPU quad count, including
  zero, rather than the source's total atom count. A capped dispatch strides over every listed quad;
  the existing record capacity and conservative coverage/depth tests remain unchanged. No previous-frame
  visibility result may omit geometry. Compare main and the candidate in repeated ABBA runs on all three
  scenes, both projections and all five paths, and compare every pixel of their pictures.
  For sticks, try the existing centre-cell rejection before constructing the projected rectangle: a failed
  depth test keeps the stick immediately. Invalid projected centres keep the stick too. Passing this cheap
  rejection still requires the complete existing coverage proof; it never authorizes an omission itself.
  A coarse depth query may return false as soon as one of its existing cells fails the strict depth test.
  It may return true only after visiting every cell in the original rectangle at the original pyramid level.
  Non-positive or invalid query depths keep geometry. A failed coarse stick query retains its fine-cell fallback.
- Avoid regressions before pushing and seek another large speed improvement. *(user, 2026-10-25)*
  The tile batch and the word writer are not learned from the user's frames: the device test measures them
  once per machine on generated scenes, and every frame looks its view kind and tile fill up in that profile
  (`device-profile.md`, which replaces the earlier in-view trials). Without a profile a frame keeps the
  conservative layout: one tile a workgroup on a whole view, the occupancy's batch on a cut. For clipped sources whose occupancy offers no sparse
  batch, normal automatic mode uses the original generic kernel and bond bounds. Manual benchmark
  overrides still isolate alternatives. Report and audit the actually bound kernel; compare fallback
  pictures to the pinned old generic renderer and specialized pictures to the pinned specialized renderer,
  with zero byte tolerance. This is an explicit fallback, not an image-tolerance change.
- A static perspective view may also use point-only scheduling when a conservative float32 bound proves
  every uploaded radius is at or below the existing point cutoff. Bound the nearest centre depth over
  the source AABB using the uploaded float32 model-view coefficients; include matrix arithmetic and
  flush-to-zero error, then bound pixel-size multiplication and both divisions. Reject nonfinite, extreme,
  near-camera or unsupported inputs. Packed perspective frames retain the general path because static
  bounds do not cover their interpolation. Keep the existing perspective hit/coverage arithmetic.
  Unproved mixed/quad frames retain their original list order. Independent GPU radius calculations must
  establish that a claimed point-only view never contains a larger atom.
- Aim for a large improvement (user asks at least 50%, 2026-10-25) by removing wasted lane work, keeping
  scientific density. A proved orthographic point-only frame may pack multiple logical tiles into one
  64-lane workgroup. Divide its lanes evenly among a power-of-two number of tiles, advancing each tile's
  atoms by that lane subset's size. Cover every listed tile/atom exactly once, including empty, partial
  and two-dimensional indirect dispatches. Every lane still reaches the local flush barrier.
  Batch selection uses nonempty-tile occupancy, never structure names or material-specific constants.
  Keep reference, mixed, quad-only and unproved perspective scheduling unchanged: unordered quad list writes can
  affect equal-depth hardware ties. No new geometry pass, atom omission, per-hit floating change or buffer.
  A private benchmark override compares batching with the identical unbatched candidate. Record the
  actual bound batch and complete warmup; 50% is a measurement target, not an established result.
- The opt-in candidate can independently measure direct, guarded and workgroup-local pixel-word writers.
  Local reduction groups the complete uint32 maximum by pixel address. Initialize shared keys/words before
  any insertion, use bounded probing with direct fallback on collisions/full tables, and flush only after
  every lane finishes. Initialization precedes execution; all lanes reach the flush barrier, including empty/partial tiles.
  An unsuccessful weak compare-exchange must never claim ownership of an empty key. Opaque and coverage
  addresses remain distinct. No input atom, sample, tie-break, floating hit calculation or image changes.
- Diagnostic profiling separates native clears, classify/arguments, splatting and stick listing. Extra pass
  boundaries and word counters are measurement-only and explicitly identified in results; ordinary frames
  retain their pass structure. Compare direct/guard/local with matching instrumentation before attributing
  regressions. Raw counters and GPU cost measurements guide a per-device writer choice; no scene-name or
  material-specific constants select a kernel. Generic remains the default pending physical-device acceptance.
- The writer is chosen with the batch, by the device profile (`device-profile.md`): the device test times
  direct, guarded and local writing at the chosen batch, and keeps a guarded or local writer only when its
  repeated cost range is below direct writing. Overlap, invalid timing or unavailable timestamp queries keep
  direct. This is only a cost decision; GPU per-atom size and visibility tests are unchanged.
- Shared depth, pixel-size and silhouette helpers in the candidate compute module specialize perspective.
  Use the original runtime camera header for orthographic and reference pipelines, and a separate
  perspective module with a constant camera predicate. Orthographic helpers retain runtime projection
  arithmetic. The deterministic one-byte generic/specialized differences observed on Vulkan are under
  comparison with the previous committed kernel; do not attribute them to a change without that control.
  The reference keeps its runtime projection checks.
- A pixel word only increases by atomicMax between its clear and resolve. In the candidate, load it first
  and omit an atomicMax whose full 32-bit word is already no greater than the stored word. Keep complete
  depth/element/shade or coverage ordering, including ties within the 20-bit depth bin. A stale load may add
  work but cannot suppress a winning word. Retain the same per-hit floating arithmetic and no extra pass.
- Under orthographic projection, also prove when the largest uploaded radius is at or below the point
  cutoff, using the same guarded float32 bounds. A cached point-only pipeline then omits the quad-list
  branch and the unused atom-quad draw. Keep the pixel clear, resolve and coverage draws. Mixed views
  retain both paths, and perspective retains its general size test.
- Under orthographic projection, when every uploaded element radius is provably above POINT_PX at the
  full picture's pixel size, select a cached quad-only listing pipeline. This applies to static and packed
  frames because orthographic pixel size is independent of position. Use the actual float32 uniform values,
  reject non-normal/extreme inputs, and guard both divisions by eight float32 relative ULPs each (WGSL
  permits 2.5 ULP for normal-range division). Otherwise keep the mixed point/quad pipeline. When that
  proof holds there can be no point/coverage word, so omit the unused bitmap clear and full-screen
  point resolve/coverage draws. Returning to a mixed frame clears the bitmap before any word is used.
  No visible element or sample changes, and no buffer or pass is added. The independent GPU radius
  calculation and all mixed/point-only/quad-only transitions must confirm the proof.
- Select a cached compute pipeline for the actual projection and packed-frame state. A static scene's splat
  compiles without the four-frame decode branch. A camera change or playback handover selects the matching mode.
- Under the standard orthographic projection, solve the sphere's pixel hits directly with its horizontal and
  vertical offsets; compute the row's vertical offset once. Preserve float32 positions, analytic coverage,
  lighting, depth ordering, coverage colour, cut planes and the size rule. Perspective retains the general solver.
- The existing tile classifier may mark a static tile as fully inside the frustum only when its bounding sphere,
  grown by the largest atom radius and transformed conservatively, is inside all six planes. Those atoms need no
  repeated per-atom frustum check. Partial tiles and every packed moving frame retain their individual checks.
- In the candidate, shorten a bond's raster quad only by the cylinder sections wholly inside its end atoms.
  At axial distance t from an end, every cylinder surface point has squared distance t² + r² from that end.
  Thus the hidden length is sqrt(max(R² − r², 0)), rounded inward by a float32 coordinate error guard and
  a pixel margin. Keep the original endpoints for the fragment intersection, colours, depth and end-atom tests.
  A cylinder wholly covered by those two sections has a degenerate quad. Near-camera perspective cases keep
  the original full quad. Spans at or below the fragment solver's 1e-6 clamp retain their original quad too.
  No atom is removed, and the reference arm retains the original bounds.
- Tiled exports use the full picture's pixel coordinates and the tile's origin and extent. No density reduction,
  thinning, lookup-table approximation or extra visibility/culling passes are introduced.
- There is one kernel, compiled for the frame's projection, representation and size regime; the generic one it was
  measured against, and its boot switch, are gone. *(2026-10-26)* Boot-only switches still set how the work is handed
  out, for a comparison in one build: `__CAVITAS_POINTS_WORD_WRITER__`, `__CAVITAS_POINTS_TILE_BATCH__`,
  `__CAVITAS_POINTS_LINEAR__` and `__CAVITAS_POINTS_TIGHT__`. None changes a picture.
- The 33 ms target and a laptop speedup are claimed only from paired GPU pass times on the user's laptop, at
  matched cameras and density.

- Draw the whole view faster without hiding anything. *(user, 2026-10-27: "I actually want whole to be fast … aim at
  fast drawing"; "how do you draw the thing faster instead of trying to hide anything?")* Every atom is still drawn as
  today; only how the work is handed out changes. When a static frame with no cut draws only points and the CPU proves
  the source's whole box (grown by the largest radius) inside all six frustum planes, every atom would pass its
  frustum test, so the splat visits the card's slots in contiguous chunks (`LINEAR_CHUNK` slots a 64-lane workgroup,
  512 by default; `__CAVITAS_POINTS_LINEAR__` = 0 turns it off for a comparison) instead of a workgroup per batch of
  tiles. The same atoms meet the same arithmetic and the same `atomicMax`, so every word and picture is unchanged; the
  tile batch no longer matters on such frames. A frame the proof does not cover keeps the tile path.
- A perspective sphere drawn as a point looks for its pixels only within its silhouette's bounds: the two planes
  through the eye tangent to it along x and along y, taken to the picture and widened by a quarter pixel for the
  card's single precision, inside the old square (centre ± half-width + 1 pixel). Every pixel the sphere's solve can
  accept stays inside, so every word is the same; an audit (`__CAVITAS_POINTS_BOUND_AUDIT__`, the bench's `AUDIT=1`)
  solves the old square and counts every accepted pixel outside the bounds, and must count none on every view.
  `__CAVITAS_POINTS_TIGHT__` = false keeps the old square for a comparison.

## Status

Functional checks pass: 1056 units, 25 independent GPU perspective-radius rounds, 800 exact picture
pairs, 200 exports, 160 pinned old/new large images and full standard regressions. Earlier lane-visitation
and word-race checks remain recorded. The 2 GB work is deferred.

## Checks

- GPU proof drivers must resolve source file URLs as native filesystem paths, including Windows drive
  letters and encoded spaces; their numerical checks and round counts stay unchanged.

- Check each writer, and tiles batched 64 a workgroup, against direct writing a tile a workgroup over the old square
  (`points-kernel.test.mjs`) on dense triclinic and disordered scenes, under both cameras,
  tile offsets, cut/coverage/quad boundaries, packed playback, camera changes and exports. New browser checks
  run five launches of eight rounds, including a return from quad-only to point-only drawing and static
  perspective point-only scheduling. The small-atom
  probe scales camera-to-centre depth rather than the signed scene translation. Covered atoms and their data are unchanged; image differences obey the
  existing points-picture and motion bounds, derived from geometry where a numerical bound is needed.
- Race the production guarded word writer against unconditional atomicMax with prefilled/equal-depth,
  element/shade ties, coverage, zero and maximum words across many workgroups (`points-word.test.mjs`).
- Independently check the production GPU bond bounds against double-precision cylinder geometry over
  varied coordinate scales, atom/bond radii, partially exposed and wholly covered bonds (`stick-bound.test.mjs`).
- Aggregate all six scene/camera comparisons (`points-kernel.matrix.mjs`); missing/mixed runs and gains that
  hide another path's slowdown cannot establish all-path acceptance.
- Timed frames include native pixel/counter clears before classification: place the start timestamp before
  those clears in a measurement-only empty pass, and record the interval scope in the driver. Do not mix
  this interval with older point-pass-only timings or claim that upload/CPU time is measured by GPU stamps.
- Reuse the S4/dense/disordered camera paths; record splat, exact drawn pass, total GPU p50/p95 and memory.
  Never attribute a cached still's blit time to rendering all points.
- Both frontend builds and the standard regression matrix pass. The previous points-speed culling attempt
  remains parked: no unrelated culling changes are included.

## Where it lives

`web/src/viewer/points/frame.ts`, `wgsl.ts`, `wgsl-frame.ts`, `wgsl-splat.ts`, `wgsl-stick-bound.ts`, `wgsl-word.ts`, `pixel-regime.ts`, `kernels.ts`, `workgroups.ts`, `wgsl-workgroups.ts`;
shared camera arithmetic is generated by `web/src/viewer/gpu/shader-common.ts`.

The device profile is `device-profile.ts`, measured by `device-test.ts` with the plan of `cost-policy.ts`; the static perspective proof is in `perspective-regime.ts`.
