# Rotating the camera during MD playback

## Demand


- Rotating the camera during MD playback must keep playback active; it may slow with rendering/data costs but
  must not intentionally hold the trajectory until the pointer is released. *(user, 2026-10-24)*

## Behaviour

- A camera move may reuse a visibility plan that omitted no brick as buried only when a geometric check of the
  current frame's brick spheres proves that the visible brick set is unchanged. Changed visibility, canvas height,
  mesh visibility or opacity requires replanning. A reused plan retains the same rows and stream demand.
- Every visible atom remains drawn; no camera-angle rounding, delayed camera updates, frame thinning or
  structure-specific bounds are introduced. The usual pose-motion bounds and exact-plan diagnostic remain valid.

## Where it lives and checks

`web/src/viewer/gl/detail-plan.ts` and `detail-frustum.ts` own plan reuse.
`web/scripts/detail-frustum.test.ts` compares the membership check with a fresh sphere oracle on triclinic and
disordered bricks, periodic offsets and both camera projections. `detail-kept.test.ts` verifies unchanged camera
membership, changed visibility, pose bounds, canvas height and material/mesh visibility. The browser regression
`rotate-playback.test.mjs` checks five launches of five cached M2 rotation rounds, then the same rounds with the
fresh-plan diagnostic enabled: frames advance, the camera turns, unchanged membership avoids replanning and
no newly visible brick is omitted.
