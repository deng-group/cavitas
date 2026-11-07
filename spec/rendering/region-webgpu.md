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

- Under `window.__CAVITAS_RENDERER__ = "webgpu"` (and `"auto"` once the WebGPU path passes its laptop checks,
  `webgpu.md`), a scene in Regions or Channels draws its regions in the WebGPU drawer, not in three's WebGL pass
  beside it. A scene WebGPU refuses (`webgpu.md`'s list) keeps today's WebGL regions unchanged.
- Measured on the M1 at 2880 x 1800 (the laptop numbers the user reads), against the WebGL path of 2026-11-07
  (`cavities.md`): at most the WebGL frame time with and without the outline, and no more memory a pixel.
- `window.cavitas.webGpuBytes()` lists the regions' and the outline's buffers by what they hold.

## Status: to do

Numbered in the order they unblock one another; each is done when its check passes.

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
4. **The outline's surface buffer** as the same march with no shading, writing the per-frame region numbers, view
   depth and kind (half-float) and the line's colour and fade (bytes), over the regions' box on screen only, with a
   16-bit depth (14 B/px today). On WebGPU this can be one pass with the fill: the fill writes to an offscreen colour
   target beside the surface buffer and a composite places it, so each ray is marched once, not twice. Check: bytes
   a pixel and frame time against WebGL's (+11 ms at 2880 x 1800 on the M1 for the outline today).
5. **The edge pass** (silhouette, boundary crossed over the step, cut edge, fold by the depth's second difference),
   one ring a device pixel of radius up to three, the nearer surface owning the line and its depth; or a compute pass
   reading the buffer into workgroup shared memory so each texel is fetched once rather than 24 times. Check:
   picture-diff against WebGL; frame time.
6. **Splits and pictures.** Every pane of a split and every tile of a tiled still draws them, the line width read off
   the view's CSS height as today. Check: `test:split` linked turn with regions; tiled still equals the whole.
7. **Lost device.** A lost device rebuilds the field textures and buffers as a lost WebGL context does. Check: the
   `loseWebGpu` route with regions shown.

## Where it lives

- Today (WebGL): `web/src/viewer/gl/region-layer.ts` (march, fill, surface-pass variant), `gl/region-outline.ts`
  (surface buffer and edge pass), `gl/region-fields.ts` (fields).
- WebGPU drawer: `web/src/viewer/gpu/` (`drawer*.ts`, `shader-*.ts`).

## Checks

- `web/scripts/region-outline.bench.mjs`: regions and channels, outline on and off, WebGL and WebGPU, three
  interleaved rounds, on a laptop GPU and on a desktop GPU.
- `web/scripts/gpu-parity.mjs` extended to a regions scene; `web/scripts/picture-diff.mjs`.
