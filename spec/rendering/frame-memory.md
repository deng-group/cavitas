# Memory owned by played frame representations

## Demand

- A ten-million-site MD run's renderer stays within 2 GB; preserve playback and numerical output while removing
  avoidable retained allocations. The user asked to move on to the next major optimization. *(user, 2026-10-24)*

## Behaviour

- The points renderer reads packed frames directly, including exports. Binding or staging such a frame must not
  reserve a full RGBA float array on the CPU. Texture dimensions and frame identity still describe the full frame.
- A CPU reader may explicitly request a full float frame; decode that slot alone, preserving xyz and presence.
  A single-site read and the compact declined-contact layers decode their needed sites directly from the packing.
- Replacing a packed frame releases its internally held float mirror. Other frames, staging, handover and GPU-ring
  readiness continue to use packed bytes; CPU readback does not force unrelated slots to materialize.
- WebGL and the general WebGPU path keep their upload/decode fallbacks, but from 2026-11-29 (`spec/rendering/md60.md`,
  the second implementation log) a packed frame's texture reserves no float array there either: `floatsOf` makes it when WebGL or a CPU
  reader first wants the floats, and the texture keeps it for later frames; WebGPU's mirror is sized by the texture.
- Allocation capacity and resident memory are measured separately. Reduced reservation alone does not establish
  that the 2 GB renderer target is met; full playback residency and speed require controlled GPU measurement.

## Never

- Returning zeros or reference coordinates instead of decoding the requested frame.
- Changing quantization, curve weights, presence, scientific inputs, visibility or requested playback rate.
- Discarding a buffer while a CPU reader or an active GPU upload still owns it.

## Where it lives

`web/src/viewer/gl/positions.ts`, `packed-textures.ts`, `position-texture.ts`,
`web/src/viewer/viewport-rebuild.tsx`, `web/src/viewer/points/dashes.ts`.

## Checks

CPU allocation/coordinate regressions cover packed adoption/staging/replacement, per-slot readback, handover,
compact declined-contact coordinates and the legacy float path. Browser validation must cover playback, seek,
style rebuild, export and device recovery on dense triclinic and disordered scenes; new browser checks run 5 × 5.
