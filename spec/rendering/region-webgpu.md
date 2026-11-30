# Rendering: cavity regions, channels and their outline on WebGPU

## Demand

- **The regions, the channels and their outline drawn with WebGPU, and very efficient in both speed and memory.**
  *(user, 2026-11-07, while the outline was being built: "performance wise remember to optimize with webgpu and make it
  very efficient (both speed and memory"; then, of the WebGPU port named as a separate job: "then create a todo list
  spec"; and "tell codex subsession to add webgpu support to its task list")* The work is the Codex session
  `astra-frames`' (asked the same day).
- The pictures are the WebGL path's: the same surface, colours, cut faces, far side, fades, playback curve and outline
  (`cavities.md`, the outline's bullet and its references). *(from design, 2026-11-07)*
- The two rules of `spec/README.md` hold: a linked operation changes every linked scene at once, and nothing drawn is
  traded for speed. *(from the standing rules)*

## Behaviour (what done looks like)

### Continuation demands (user, 2026-11-07, after the M1 measurement)

- Regions without an outline and channels with/without it must be no slower than WebGL on the M1. The supplied
  the first M1 measurement of e957e141 is the baseline. Software adapters prove correctness only; M1 acceptance
  requires the next paired Mac run. The device-loss badge defect remains open and is outside this continuation.
- The cavity field represents an infinitely repeated material, in calculation, label lookup, interpolation,
  rendering and any mesh/export consumer. Sample all faces, edges and corners periodically, including triclinic
  cells. A displayed block is a crop of that field, not independent surfaces capped at every unit cell.
  The crop follows the fractional window origin as well as repeat counts; moving the box does not move or clamp
  the underlying field. Internal cell faces cannot create cracks or caps. Only the outside of the displayed block, and an explicit cut
  plane, create 2-D sections. A single cropped cell has the same periodic neighbourhood as a repeated block.
- Replace the cubic/nearest-cell appearance with a conforming tetrahedral interpolant (six tetrahedra per grid
  cube, with consistent shared face diagonals). Its level surfaces are triangles. The current proxy boxes are
  already two triangles per face; merely changing their raster primitives would not change the field's square
  structure. Four scalar corners define each tetrahedron; smoothing and categorical label votes remain periodic.
  This changes the former trilinear interpolant intentionally in both WebGL and WebGPU, not scientific search
  thresholds or resolutions. Existing genuinely periodic triangular CPU meshes need not be replaced blindly.
- Channels draw their 3-D wall/2-D section border at outer block faces and the cut plane whenever their outline is
  enabled, including silhouette mode; `regionOutline=none` still explicitly turns all lines off. Internal cell
  joins produce neither a cut surface nor a cut border. The surface engine produces depth/kind once for fill and
  every line consumer. A solid-channel seam fixture must have no background pixels inside its analytic silhouette,
  including exact-face and grazing views, one/repeated cells and triclinic geometry.

### Cost model guiding this continuation

At 2880x1800 there are 5,184,000 pixels. The 82,944,000-byte colour attachment is RGBA8 x4 MSAA (16 B/px);
the equally sized depth attachment is depth32float x4 (16 B/px). Dropping MSAA or reducing depth precision can
change atom edges or depth ties, so those require picture evidence, not a size-only decision. For a frame that
uses one scene render pass and no depth-reading culling, transient render-only MSAA attachments can retain the
same formats/samples without persistent backing; load/store passes or culling must keep persistent attachments.
Detect support and report transient capacity separately from resident logical bytes. Source: GPUWeb's merged
[transient attachment proposal](https://github.com/gpuweb/gpuweb/blob/main/proposals/transient-attachments.md),
checked 2026-11-07 (proposal created 2025-11-19), and Chrome's
[149–150 validation update](https://developer.chrome.com/blog/new-in-webgpu-149-150), checked 2026-11-07.

The M1 data has zero uploads per measured frame. The direct fill-only march occupies the scene's multisample
pass (regions drawn interval ~25–33 ms); the single-sample outlined producer is ~17–23 ms before its cheap
consumers. Channels' producer is ~40–42 ms, so removing only presentation overhead cannot solve their case.
These intervals overlap on Metal and must not be added as if serial. Test a single-sample producer also for fill
only (8 B/px colour/depth scratch), remove duplicate endpoint field/label/palette reads, specialize invariant
channel/curve/endpoint policies in the shared program, and avoid near-gradient work on a flat cut face. Preserve
one march and the reference far-side appearance. Periodic tetrahedral sampling is a deliberate cost. Evaluate each tetrahedron
with two filtered axial-edge samples (two barycentric pairs), rather than four vertex loads. Zero-label scalar
vertices are zeroed once during field packing, and a hidden region's when its frame's field is made for drawing
(`cavities.md`, `drawnField`), so the two reads are algebraically identical to the four loads; this does not gate
a continuous field with a discontinuous nearest-cell visibility test. Measure the total rather than assuming it free.

The Mac runner must warm the complete repeated pose cycle, keep identical poses in each arm, interleave short
matched blocks in ABBA order over multiple rounds, and report per-block paired ratios and spread (not only pooled
frame medians). Normal whole-frame results decide acceptance; optional isolated-stage probes, serialized completion
and timestamp overlap diagnostics identify costs without disguising diagnostic overhead as normal performance.

- Surface building is a dedicated, reusable GPU engine, rather than a region feature in the drawer. *(user,
  2026-11-07: "make surface building a specialized gpu engine instead of building niche use")*
  Regions, channels and outlines consume the same first-hit result. A future field supplies sampling and styling
  functions, not another ray march. The engine owns field residency, conservative bricks, traversal and output
  storage; the region adapter owns label votes, palette, playback and the reference drawing style.

### Surface engine interface and budget

`gpu/surface-engine.ts` accepts a device, borrowed immutable fields and a `SurfaceProgram` (WGSL, binding
layout, label-output requirement and pipeline specialization constants). `field()` uploads by byte-array identity,
sharing the texture and conservative 8-voxel brick extrema between every consumer. RGBA8 scalar/curve volumes
have periodic halo extrema; R32F per-cell opacity lookup textures need no extrema. `retain()` releases retired
fields and targets. A field entering the resident frame pair/curve uploads once, rather than once per pass; a
later return after eviction uploads again. Independent devices cannot share GPU textures.

`layer()` reserves reusable output textures by surface identity and pane capacity; `build()` encodes a producer
at one sample per pixel. `bind()` caches bindings by resource identity. `resize()` releases pane outputs while
retaining fields. Consumers borrow views until resize/release. `held()` reports logical bytes and `dispose()`
destroys owned resources. `draw()` remains a diagnostic direct-to-MSAA ablation of the same program, selected by
`FILL=direct` in the benchmark; normal fill-only rendering now also uses the cached producer. No engine code
imports a Three material or a region setting.

`gpu/shader-surface.ts` provides the shared traversal: camera ray, intersection with the displayed fractional
block and Cartesian cut half-space, conservative empty-brick intervals on the original sample lattice, first
crossing and six bisections. `surfaceConfig()` supplies inverse transforms, step, `low/high`, cut plane and enable
flag. Programs provide `surfaceInside(f)` and `surfaceEmptyUntil(f,d)`. `SurfaceHit` carries fractional position,
ray, entry/section kind, distance and view position. `surfaceSample(hit)` supplies shading, signed depth and labels;
`surfacePosition(pixel)` supplies the crop origin. A future field/style supplies these functions and the shared
frame/group layout/fullscreen vertex, without a new march. The adapter adds the reference far-side search for
shading inside that producer. The step budget derives from ray length rather than truncating long blocks at 2048. Step spacing uses the
perpendicular distance between reciprocal-lattice planes, not vector length; an acute triclinic cell cannot skip
several planes in a single step.

| Normal region or channel consumer | Hit storage | Edge ownership | Full-pane logical bytes at 2880x1800 | Reserved 2944x1920 capacity |
| --- | ---: | ---: | ---: | ---: |
| Fill, no outline | RGBA8 + signed R32F, 8 B/px | 0 | 41,472,000 (39.55 MiB) | 45,219,840 (43.13 MiB) |
| Fill + tiled outline | 8 B + RG8UI labels, 10 B/px | R32UI, 4 B/px | 72,576,000 (69.21 MiB) | 79,134,720 (75.47 MiB) |
| Fill + direct-neighbour outline | 10 B/px | 0 | 51,840,000 (49.44 MiB) | 56,524,800 (53.91 MiB) |

These costs are identical for regions and channels. All repeated cells in one displayed block use one producer
and the same storage: there is no per-cell march/cap or nearest-gather buffer. A block contributes 12 proxy-box
triangles (432 position bytes), plus `4 * displayedCellCount` bytes of opacity lookup; the implicit six tetrahedra
per grid cube allocate no triangle mesh or index buffer. A transition showing two different volume sets streams
through one scratch layer (8 B/px without lines; 10 B/px with lines), consuming each fill before overwriting it.
An outlined transition additionally gathers nearest depth/labels/tone in 14 B/px, for 24 B/px total; it is a
multi-pass scene and keeps persistent MSAA attachments. Its storage scales with pane capacity, not cell count.

Capacity grows in 128-pixel steps and covers the pane plus outline/tile halo, so camera motion allocates no
surface GPU textures, buffers, views or bindings. A pane/export mode change, newly resident field, outline width
change or changed block may reserve resources. Per-frame surface uniform writes are `(volumeSets + outlined) *
512` bytes, beside drawer frame/group uniforms. CPU scratch for those writes is retained; the existing drawer
still owns its unrelated atom/bond resources. No volume is copied per consumer. Restyles with the same crop retain their meshes, materials and cell-opacity
texture instead of invalidating GPU hit storage and bindings through new material identities.

Resident fields cost `4 * (voxels A + voxels B + curve voxels)`, counting identical arrays once. The curve packs
four scalar frames in RGBA. Scalar high bricks cost one byte per brick; curve min/max bricks cost eight. A palette
costs 2048 B. The direct-CIF 46³ static input holds 389,344 field bytes, 224 brick bytes (including the empty curve's
bounds), a 4-byte curve placeholder, a 2048-byte palette, one 4-byte cell opacity and 1024 bytes of surface uniforms.

At 2880x1800, the old shared scene attachments cost 165,888,000 bytes combined: RGBA8 x4 colour and depth32float x4
depth, 82,944,000 each. Normal one-pass scenes now request transient render-only attachments with clear/discard;
MSAA resolve writes the existing single-sample canvas/capture texture. Dawn's Metal backend explicitly maps the
flag to `MTLStorageModeMemoryless` ([source](https://dawn.googlesource.com/dawn/+/d7100a8e25e2c23538b233052e4e327ef646096c/src/dawn/native/metal/TextureMTL.mm),
checked 2026-11-07). Thus the intended M1 saving is the two persistent full-pane backings, without reducing samples
or depth precision. The ledger reports **transient capacity separately**, not a measured physical memory saving.
Unsupported browsers, depth-reading culling, splats, split diagnostic passes and multi-volume streams retain the
persistent path. The engine's R32F distance cannot alias a four-sample depth attachment with incompatible format
and lifetime. The canvas/capture's resolved RGBA8 is 20,736,000 B and is not counted as an owned scene attachment.

Work per frame is one producer per pixel of the projected block, independent of its fill/edge consumers:
`O(covered pixels * ray samples)`, with empty interval volume reads skipped. Normal stills use endpoint and
channels/region pipeline constants. Every scalar field uses two filtered axial-edge samples per tetrahedral
evaluation, placed without sorting the offsets (`cavities.md`); a frame with a hidden region is read from its own
field, made with that region left out, so no step tests what is drawn. The label vote reads four vertices once at the hit; channels compile it out. Flat entry sections skip their
unused gradient. After production, fill is `O(covered pixels)`; outlined frames add a cooperative 16x16 edge pass
with halo (at most 16 KiB workgroup storage) and a line composite. Consumers never sample a volume or repeat its
march. The far-side shading search is part of production, as before. Actual M1 time requires the paired benchmark.

### Periodicity and mesh audit

Fixed nonperiodic sites:

- `gl/region-fields.ts`: axial label propagation on both CPU and compute paths now wraps, like its existing blur,
  neighbourhood votes and despiking. A scalar vertex with no label is zeroed during packing, once.
- `periodic-tetra.ts`, `gl/region-sampling.ts`, `gpu/shader-region-field.ts`: periodic face/edge/corner interpolation
  and label voting replace clamped trilinear/nearest-cell gating. Texture samplers wrap. Sampling reduces the fractional point into one periodic cell before tetrahedral
  interpolation; explicit loads then correct only its one-vertex halo, avoiding integer remainder in the hot loop.
- `gpu/surface-bricks.ts`, `shader-surface.ts`: brick halo bounds and exits include periodic neighbours and repeat
  within the displayed block; a brick can never skip across a cell without checking the next periodic brick.
- `gl/region-domain.ts`, `region-layer.ts` and the GPU adapter: one block replaces independent cell boxes/caps; its crop includes the previously ignored fractional window origin. Both adapters also use reciprocal-plane
  spacing for the march, so acute triclinic planes cannot be skipped by an axis-length step.
- `placed-shapes.ts`, both marches and both edge consumers: the cut plane clips the actual surface; channels also
  draw wall/section transitions in silhouette mode. No internal cell face becomes a section.

Already periodic and retained: Python `cavity/regions.py` lookup uses modulo; `cavity/network_basins.py` ascents use
`np.roll`; continuous clearance/network geometry includes lattice images; `volume.py` interpolation wraps and its
CPU/export mesher uses wrapped ghost planes plus marching-cubes **triangles**, clipped back into the cell.
`tests/test_region_periodic.py` checks lattice-translated queries and matching triangle boundary segments of a
face-crossing mesh, including triclinic geometry. No separate Python cavity-field mesher/exporter was found.
`studio/document_regions.py` deliberately labels cropped fragments for badge placement; these are not scientific
cavity identifiers. Changing them would enter the excluded badge work. Scientific search settings, cavity
partitions and the already-periodic triangular density mesher are unchanged.

Server continuation checks run short and serial under `nice -n 19` on the login node, using software Chromium for
correctness only. No GPU-node work. The Mac benchmark requires Apple/Metal and a 2880x1800 buffer; its completion
waits and GPU timestamps are measurements, not predictions from software-adapter timings. M1 speed acceptance
remains pending until the user runs it; do not enable this path in auto by changing that gate.

- Under `window.__CAVITAS_RENDERER__ = "webgpu"` (and `"auto"` once the WebGPU path passes its laptop checks,
  `webgpu.md`), a scene in Regions or Channels draws its regions in the WebGPU drawer, not in three's WebGL pass
  beside it. A scene WebGPU refuses (`webgpu.md`'s list) keeps today's WebGL regions unchanged.
- Measured on the M1 at 2880 x 1800 (the laptop numbers the user reads), against the WebGL path of 2026-11-07
  (`cavities.md`): at most the WebGL frame time with and without the outline, and no more memory a pixel.
- `window.cavitas.webGpuBytes()` lists the regions' and the outline's buffers by what they hold.

## Status: implementation and acceptance gates


The original acceptance gates are retained below. The engine, fields, march and edge consumers are implemented;
M1 frame-time acceptance and the later full-suite/split run remain pending. Software correctness results are
recorded after the checks, and are not M1 performance evidence.

1. **Field textures on the card.** Each frame's field (`fieldOf`: inside-ness, region number, vote weight) and the
   four-frame playback curve (`packedCurve`) uploaded as 3-D textures the drawer owns, made once per grid as today,
   with the fields ahead of the playhead made off the main thread. Check: `webGpuBytes()` names them; a played run
   uploads one curve a step.
2. **The march as a WGSL fragment (or compute) pass** over each cell's box: first crossing of the cut level, bisected,
   the smoothed label vote looked up once a hit and only for the frames the step shows, the channels' inside test
   reversed, cut faces lighter, the far side through the region, fog, the depth written on WebGPU's own linear scale
   (`webgpu.md`). Check: picture-diff against WebGL on the Al formate regions and channels, still and mid-step.
3. **Empty-space skipping.** A coarse occupancy grid (max field per brick) so a ray jumps empty bricks; on the WebGL
   path the march found the surface within a few steps here, so this is for large, sparse cells. Check: frame time on
   a 4x4x4 ALF supercell against step 2 alone.
4. **The outline's stored hit** is built with fill, with the formats and bounded scratch budget above.
   All outline consumers read that hit; no outline consumer repeats the march. Check: resident bytes, exact
   same-WebGPU reference pictures, and M1 frame time against WebGL's outline cost.
5. **The edge pass** (silhouette, boundary crossed over the step, cut edge, fold by the depth's second difference),
   one ring a device pixel of radius up to three, the nearer surface owning the line and its depth; or a compute pass
   reading the buffer into workgroup shared memory so each texel is fetched once rather than 24 times. Check:
   picture-diff against WebGL; frame time.
6. **Splits and pictures.** Every pane of a split and every tile of a tiled still draws them, the line width read off
   the view's CSS height as today. Check: `test:split` linked turn with regions; tiled still equals the whole.
7. **Lost device.** A lost device rebuilds the field textures and buffers as a lost WebGL context does. Check: the
   `loseWebGpu` route with regions shown. The inherited cbf29901 bundle also relocates some cavity badges on
   reconstruction (22,931 RGBA channels in the 320x240 first view). The new engine reproduces that same issue;
   camera and region/atom pixels are exact when badges are disabled. The user explicitly excludes fixing this defect (2026-11-07); retain it as open.

## Where it lives

- WebGL: `gl/region-layer.ts` owns layer lifecycle; `region-material.ts`/`region-sampling.ts` hold its shader,
  `region-domain.ts` its cropped block, `region-curves.ts` playback and `region-fields.ts` periodic field packing.
  `gl/region-outline.ts` owns the compatibility surface/edge passes. Production files remain below 500 lines.
- Dedicated engine: `gpu/surface-engine.ts` (resident fields, reusable targets/bindings and producer/direct
  pipelines), `gpu/shader-surface.ts` (shared traversal/output), `gpu/surface-bricks.ts` (conservative extrema).
- Region/channel adapter and consumers: `gpu/regions.ts`, `gpu/shader-region.ts`, `gpu/shader-region-edge.ts`.
  These replace the former per-region texture/target ownership, dual march paths and per-frame bindings; there
  is no separate outline march or one-cell-only fused producer anymore.
- WebGPU drawer: `web/src/viewer/gpu/` (`drawer*.ts`) schedules the common single-block build or bounded multi-volume
  build/fill/gather stream, preserving transparent item order.

## Checks

- `web/scripts/region-outline.bench.mjs`: regions and channels, outline on and off, WebGL and WebGPU, seven
  paired rounds on a laptop GPU; a software adapter proves correctness only.
- `web/scripts/gpu-parity.mjs` extended to a regions scene; `web/scripts/picture-diff.mjs`.

### Portable checks and the Mac measurement

From the repository root, prepare the existing scientific search/field implementation's real inputs:

```sh
.venv/bin/python web/scripts/prepare-region-webgpu.py
```

`alf.json` reads the 104-site CIF path directly, exactly as the Mac handoff did (46x46x46 grid here); `moving.json` is the handoff's four translated, searched frames. Both are ignored
artifacts. The helper also produces searched triclinic/disordered geometry variants and an explicitly synthetic
sparse label field. No scientific search settings are overridden. Reading an already-constructed `Structure` takes
a different input route and yields a 23x23x23 grid here; that smaller extra fixture is not the Mac benchmark input. The comparison driver accepts either document, draws five camera
poses, and reports all RGB differences, >8/>32 counts, RMSE and coverage. A named `REFERENCE` requires exact pixels
from a prior WebGPU run. Coverage uses the existing GPU suite's 1% cross-rasterizer bound; it does not imply exact
WebGL parity. `REGION_ONLY=1` removes atom/bond imposters to distinguish the surface from their rasterizer differences.
`TILES=1` requires exact tiled/whole pictures; `LIFECYCLE=1` requires exact pictures after device reconstruction.
`surface-engine.check.mjs` compiles an independent analytic scalar sphere/style against the same traversal and
checks first-hit depth/labels in 5x5 presents. Focused CPU checks cover field residency, byte accounting, bindings,
disposal, conservative bricks, region curves and cavity modes.

On the Mac, from this worktree's root with the committed bundle and prepared direct-CIF input:

```sh
python3 web/scripts/prepare-region-webgpu.py web/artifacts/region-webgpu
ROUNDS=7 FRAMES=240 POSES=60 BLOCK_FRAMES=60 WARMUP_MS=3000 \
  OUTPUT=web/artifacts/region-webgpu/mac-paired.json \
  node web/scripts/region-outline.bench.mjs web/artifacts/region-webgpu/alf.json
```

Chrome defaults to `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` with Metal flags. The runner
refuses non-Apple/Metal adapters and buffers other than 2880x1800. Each arm warms at least two complete 60-pose
cycles and three seconds. Persistent pages then alternate matched 60-frame blocks in ABBA/BAAB quartets; each
round measures 240 frames **per backend per scene**. Four scenes cover regions/channels with/without outline.
The WebGL arm inserts `fenceSync`, flushes and polls `clientWaitSync`, yielding through a reusable
MessageChannel, so there is neither a busy loop nor timer clamping. Prioritized scheduler continuations timed out
in the software smoke check; MessageChannel tasks let Chromium refresh its sync cache
([implementation](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/modules/webgl/webgl_sync.cc),
checked 2026-11-07). Chromium's
`finish()` alone returned before its software GPU process completed in the smoke check. The WebGPU arm waits on
the actual canvas device queue's
`onSubmittedWorkDone()`. A one-pixel read at a background tile does not establish full completion on every tiler.
Normal samples allocate no timestamp readbacks. A separate two-cycle GPU timestamp diagnostic runs after all
acceptance blocks for a scene, with its elapsed samples excluded from the verdict. Context loss/reconstruction
invalidates a run instead of introducing cold frames or the excluded badge recovery defect.
Wall draw-to-completion includes scene encoding, production, composition and
resolve, but not OS presentation/vsync. Identical complete camera cycles are used in every arm.

The JSON contains raw frame samples, block/round summaries (mean, median, p10/p90, IQR, MAD and range), paired
cycle and round ratios, and deterministic 95% bootstrap intervals resampling whole rounds rather than correlated
frames. Both mean and median ratio intervals must end at or below 1 for `at-least-as-fast`; a lower endpoint above
1 is `slower`, otherwise `uncertain`. Fewer than five rounds cannot pass. Interpret spread and thermal drift;
bootstrap intervals do not certify removal of all systematic bias. Uploads, attachment capacity/resident bytes,
GPU intervals, commit/dirty status, browser, Node, host and adapter accompany the samples.

For cost attribution, repeat the same command with **one** diagnostic option and a distinct output filename:

- `FILL=direct`: bypass hit storage only for fill-only scenes; isolates the producer-in-MSAA choice.
- `TRANSIENT=0`: retain the old persistent colour/depth backing with identical samples/formats and draw order.
- `PASSES=1`: split GPU scene/fill/line passes; this intentionally adds attachment store/load overhead.
- `PROBES=1`: additionally measure the non-volume scene plus resolve with all volume/outline consumers hidden, after
  normal blocks, with culling disabled consistently. This bounds presentation/base-scene cost; subtracting it is
  not an isolated additive march measurement.

All ablations and `SMOKE=1` software runs are labelled `diagnostic-only` and cannot pass acceptance. GPU timestamp
intervals can overlap on Metal; never sum them or treat the old `drawn`/producer values as causal additive costs.
A small portable control-flow check is `SMOKE=1 OUTPUT=<file> node web/scripts/region-outline.bench.mjs <alf.json>`.
This is steady-camera rendering; moving-step uploads/curves are covered by correctness checks, not claimed as
playback throughput. The M1 target remains pending the user's new JSON.

### Historical e957e141 correctness record (2026-11-07, before periodic continuation)

A Linux server login node, Node 20.20.2, Playwright 1.62.1 / Chromium 151.0.7922.34,
Google SwiftShader fallback adapter. Serial browsers and all substantive commands under `nice -n 19`;
no GPU node, queue job, speed measurement or M1 claim. Raw inputs, RGBA pairs, source hashes, commands and
`summary.json` / `validation.json` live in ignored `web/artifacts/region-webgpu/`.

- `pnpm build`, `pnpm build:lib` and their typechecks pass. Both shipped bundles were rebuilt; settings schema is
  unchanged. Focused units: **26/26** (`surface-engine`, `surface-bricks`, `region-curve`, `cavity-mode`).
- Each matrix uses five runs of five poses. The direct-CIF 46³ handoff field: **100** region/channel, outline
  on/off comparisons, maximum coverage difference **21/76,800 pixels**, RGB RMSE **0.836–3.474**. The extra 23³
  static matrix (cuts, perspective, widths, repeats included) has 200 comparisons; moving frames/curved steps
  have 100, plus a final 50 outlined comparisons. Triclinic and disordered variants: 25 each, maximum coverage
  differences 8 and 14 pixels at 240x180. Two-/four-cell matrices: 25 each; the four-cell maximum is 149/76,800.
- **50** outlined pictures equal cbf29901's shipped WebGPU bundle exactly. **25** bounded two-cell pictures equal
  the earlier retained-layer implementation exactly. **50** direct-neighbour/tiled-edge pictures are exact.
- **25** synthetic sparse skip/no-skip pairs are exact. The first implementation changed four pixels because
  `jump * step` does not reproduce sequential f32 additions. The shared traversal now skips texture reads while
  retaining every rounded addition and the original 2048-sample budget. The failed multiply version is retained
  under `sparse-skip-multiply/` with `skip-multiply-error.log`.
- **25** tiled/whole pictures are exact, including seams; **five** device rebuilds (one after the fifth pose of
  each run, respecting the existing restart limit) are exact with cavity badges disabled. The inherited full-scene
  badge issue described above remains a failed, reproducible check, not an accepted engine result.
- Independent scalar sphere/style: 25 GPU presents, **32,280** analytic hit/label samples, worst first-hit error
  **0.0001562** scene units, within the 0.01-step/six-bisection bound of 0.00017. It imports the shared traversal
  verbatim and contains no region field or new march.
- Camera turns allocate no surface GPU textures/views/bindings or re-upload fields. Two and four cells both hold
  one 983,040-byte scratch and one 1,376,256-byte nearest buffer at the test size. Both upload **50,755 bytes**
  initially (one shared 23³ field, curve placeholder, conservative bricks, palette), with zero additional camera
  uploads. The 46³ direct-CIF case uploads **391,620 bytes** initially. Uniforms scale by 384 bytes per cell,
  with one additional shared 384-byte edge buffer.

These are close cross-renderer pictures, **not bit-identical WebGL pictures**: low-level colour quantisation,
rasterization and floating-point differences remain, including a small number of high-contrast edge pixels.
The exact inherited-WebGPU comparisons isolate the refactor from those pre-existing differences. Full-suite and
shared-split acceptance is deferred to the later suite requested by the user; renderer eligibility and auto's M1
acceptance gate are unchanged. The current continuation explicitly leaves badge recovery open and requires the new paired Mac benchmark.

### Periodic continuation validation (implementation 040807e8)

Final source/bundle hashes, commands, raw RGBA images and results are in ignored
`web/artifacts/region-continuation/final/validation.json` and `summary.json`. All browsers ran serially under
`nice -n 19` on a Linux server login node, Chromium 151 / Google SwiftShader, Node 20.20.2. No GPU node was used.

- App build/typecheck and library build pass; **34** focused web units, **6** Python periodicity regressions and
  **2** benchmark-statistics tests pass. Generated UI/static bundles are committed; the generated settings schema
  has no content change.
- **500** final WebGL/WebGPU comparisons, every positive case five runs of five poses: four fill/outline modes,
  full-scene composition, moving fields, disorder, five acute triclinic seam/cut/window/fill cases, hidden labels,
  sparse skipping, persistent attachments, direct-neighbour edges and a four-cell tiled export.
- Maximum cross-renderer coverage difference: **94/43,200 pixels (0.218%)**; maximum RGB RMSE **9.8562/255**.
  These are close pictures, not bit-identical WebGL output. The largest residuals lie on high-contrast one-pixel
  borders: proxy rasterization/MSAA coverage, half-depth outline ties and floating-point hit/label ties differ.
  Cached RGBA8 shading also adds small colour rounding. Triangular interpolation and removal of internal caps
  intentionally change the previous geometry in both renderers.
- The independent CPU simplex reference solves six tetrahedron bases and uses global integer modulo, unlike the
  shader's sorting network/one-cell halo. **485,070** GPU-image reference-solid pixels have **zero background**;
  WebGL independently passes the same oracle. This includes **20 exact internal-face probes**, grazing views,
  one/repeated cells, explicit cuts, shifted windows and no-outline channels. Outer-box raster margins are two
  pixels; the field threshold uncertainty band is two UNORM code values (2/255), not a spatial seam exclusion.
  The section-line assertions require coloured lines inside the projected block in channels' silhouette mode.
- Negative controls fail as required: an injected internal crack fails the exact-face probe; changing the sampler
  to clamp fails with **9 background pixels** among 14,522 reference-solid pixels. Thus two renderers sharing a
  seam would not silently pass the reference oracle.
- **25** skip/no-skip pictures, **50** transient/persistent pictures, **25** tiled/direct-neighbour edge pictures
  and **25** tiled/whole exports are exact within WebGPU. Camera presents allocate no surface GPU textures,
  buffers, views or bindings and upload no fields. Moving steps retain their hit targets/uniform buffers; entering
  field/curve data accounts for new texture residency/uploads.
- Independent sphere program: **25** presents, **32,280** analytic hit/label samples, worst depth error
  **0.0001562** (bound 0.00017). The same fixture separately checks **21,000 exact CPU/GPU field bytes**.
- Final benchmark smoke checks pass for all four modes and for combined direct-fill, persistent-attachment,
  split-pass and base-scene probes. Normal blocks have no timestamp intervals or field uploads; intervals are
  collected separately. Every software/ablation verdict is `diagnostic-only`. The earlier finish-only and
  scheduler-yield experiments were rejected and are not performance evidence.

The >=WebGL M1 speed gate remains **unverified**, requiring the paired Mac command above. Auto still uses WebGL.
Device-loss badge recovery remains explicitly open and untouched. Full-suite/shared-split checks are deferred to
the later validation requested by the user. No Research files outside this worktree were changed.
