# CPU interpolation over borrowed frame views

## Demand

After committing the opt-in rendering candidate, repair the next correctness bug. The known review risk is CPU
interpolation retaining views after a streamed frame reader reuses its decode buffer. The 2 GB investigation
remains deferred. *(user, 2026-10-25)*

## Behaviour

- A streamed `frame(index)` result is borrowed and valid until the next frame read. Linear interpolation,
  Catmull-Rom interpolation and the rigid-unit residual curve must consume each view before requesting another.
- A CPU pose equals the same operation over independent frame arrays: the declared frames and weights, the
  existing quaternion curve, the same endpoint poses and unchanged non-unit sites. Picking, measurements,
  fog and solved-pose uploads must not silently take the last decoded frame instead.
- Preserve the current double-precision accumulation into point vectors and final float32 upload rounding.
  Do not use a float32 output as a repeatedly rounded accumulator or change the interpolation/rotation formula.
- The caller's point vectors and upload buffer remain reusable. No four-frame coordinate snapshots or change
  to the stream's existing view-reuse contract is required. This is a correctness repair, not a memory-goal run.

## Checks

Reproduce the issue through production `cpuFrames` / `texelWindow` with real float and packed buffers, on dense
sheared and disordered coordinates. Cover linear phases, all curve endpoints and an interior phase, turning
units with non-contiguous sites, unaffected sites, caller output reuse and independent-frame controls.
Keep the existing curve and quaternion mathematics tests; run the standard builds and regression matrix.

## Where it lives

`web/src/viewer/playback-companion.ts`, `web/src/viewer/glide.ts` and the frame-view contracts in
`web/src/state/playback-data.ts` / `web/src/state/stream-types.ts`.
